import { adminSupabase } from '@/backend/config/supabase'
import type { InsertTables, UpdateTables } from '@/types/database'
import { escapeIlike } from '@/backend/utils/search'
import { isTerminalRepairStatus, buildPosOverrideMap } from '@/backend/services/repair-financials.service'

const db = (t: string): any => (adminSupabase as any).from(t)
const rpc = (fn: string, args?: Record<string, unknown>): any => (adminSupabase as any).rpc(fn, args)

export const RepairService = {
  async list(branchId: string | undefined, params: { page?: number; limit?: number; status?: string; search?: string; businessId?: string; customerId?: string }) {
    const { page = 1, limit = 20, status, search, businessId, customerId } = params
    let q = adminSupabase
      .from('repairs')
      .select('*, customers(first_name,last_name,phone,email), vehicles(registration_number), employees!assigned_to(first_name,last_name)', { count: 'exact' })
      .order('is_rush', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .range((page - 1) * limit, page * limit - 1)

    if (branchId) {
      q = q.eq('branch_id', branchId)
    } else if (businessId) {
      // Owner sees all branches: fetch branch IDs in parallel while building the query
      const { data: branches } = await adminSupabase
        .from('branches')
        .select('id')
        .eq('business_id', businessId)
        .eq('is_active', true)
      const ids = (branches ?? []).map((b) => b.id)
      if (ids.length > 0) q = q.in('branch_id', ids)
    }

    if (status) q = q.eq('status', status)
    if (customerId) q = q.eq('customer_id', customerId)
    if (search) {
      const term = `%${escapeIlike(search)}%`
      // Look up customer IDs (email/phone) and vehicle IDs (plate — mobile tyre
      // fitting vertical) that match, so job search covers both.
      const [{ data: matchedCustomers }, { data: matchedVehicles }] = await Promise.all([
        adminSupabase.from('customers').select('id').or(`email.ilike.${term},phone.ilike.${term}`).limit(50),
        adminSupabase.from('vehicles').select('id').ilike('registration_number', term).limit(50),
      ])
      const customerIds = (matchedCustomers ?? []).map((c) => c.id)
      const vehicleIds = (matchedVehicles ?? []).map((v) => v.id)

      const orClauses = [`job_number.ilike.${term}`, `device_model.ilike.${term}`]
      if (customerIds.length > 0) orClauses.push(`customer_id.in.(${customerIds.join(',')})`)
      if (vehicleIds.length > 0) orClauses.push(`vehicle_id.in.(${vehicleIds.join(',')})`)
      q = q.or(orClauses.join(','))
    }

    const { data, error, count } = await q
    if (error) throw error
    return { data, count }
  },

  async getById(id: string, branchId?: string) {
    let q = adminSupabase
      .from('repairs')
      .select(
        // customers(*) is intentional — detail view shows full customer profile
        // repair_status_history: exclude sms_sent and repair_id (redundant noise)
        // profiles!created_by: "booked by" stamp — ALL verticals, not tyre-specific
        // vehicles(*): mobile tyre-fitting vertical only — null/harmless elsewhere
        '*, customers(*), vehicles(*), profiles!created_by(full_name), repair_items(*), repair_payments(id,amount,method,created_at), repair_status_history(id,new_status,old_status,note,created_at,email_sent,profiles!changed_by(full_name))'
      )
      .eq('id', id)
    // branchId is null/empty for business owners who have access to all branches
    if (branchId) q = q.eq('branch_id', branchId)
    const { data, error } = await q.single()
    if (error) throw error
    return data
  },

  // Lean variant of getById for invoice rendering — only the relations the
  // invoice reads (no status history / profiles / vehicles), so the PDF path
  // pulls far less data per request.
  async getForInvoice(id: string, branchId?: string) {
    let q = adminSupabase
      .from('repairs')
      .select('*, customers(*), repair_items(*), repair_payments(id,amount,method,created_at)')
      .eq('id', id)
    if (branchId) q = q.eq('branch_id', branchId)
    const { data, error } = await q.single()
    if (error) throw error
    return data
  },

  // Soft double-booking check for the assigned fitter/technician: returns the
  // conflicting job (if any) so the UI can warn but still let staff assign
  // anyway — this never blocks create/update, it's purely advisory.
  async checkFitterConflict(assignedTo: string, scheduledStart: string, scheduledEnd: string, excludeId?: string) {
    let q = db('repairs')
      .select('id, job_number, scheduled_start, scheduled_end, status')
      .eq('assigned_to', assignedTo)
      .not('scheduled_start', 'is', null)
      .not('scheduled_end', 'is', null)
      .lt('scheduled_start', scheduledEnd)
      .gt('scheduled_end', scheduledStart)
    if (excludeId) q = q.neq('id', excludeId)
    const { data } = await q
    const conflict = (data ?? []).find((r: { status: string }) => !isTerminalRepairStatus(r.status))
    return conflict ?? null
  },

  async create(payload: Omit<InsertTables<'repairs'>, 'job_number'>) {
    // Auto-generate job number
    const { data: jobNum } = await rpc('generate_job_number', {
      p_branch_id: payload.branch_id,
    })

    const { data, error } = await db('repairs')
      .insert({ ...payload, job_number: jobNum })
      .select()
      .single()

    if (error) throw error
    return data
  },

  // userId is stamped as last_edited_by/last_edited_at so the repair_edit_log
  // trigger (migration 215) credits the change to this person. A write that
  // doesn't stamp is logged as "System", so every caller should pass it.
  async update(id: string, branchId: string | undefined, payload: UpdateTables<'repairs'>, userId?: string | null) {
    const run = (body: Record<string, unknown>) => {
      let q = db('repairs').update(body).eq('id', id)
      if (branchId) q = q.eq('branch_id', branchId)
      return q.select().single()
    }
    const stamped = userId
      ? { ...payload, last_edited_by: userId, last_edited_at: new Date().toISOString() }
      : payload
    let { data, error } = await run(stamped as Record<string, unknown>)
    // Before migration 215 is applied the stamp columns don't exist yet —
    // save the edit itself rather than failing it.
    if (error && userId && /last_edited/.test(error.message ?? '')) {
      ;({ data, error } = await run(payload as Record<string, unknown>))
    }
    if (error) throw error
    return data
  },

  // Permanent change history for one job (migration 215), newest first.
  // Returns [] if the table doesn't exist yet so the ticket still loads.
  async getEditLog(repairId: string) {
    const { data, error } = await db('repair_edit_log')
      .select('id, action, field, label, old_value, new_value, details, created_at, profiles!changed_by(full_name)')
      .eq('repair_id', repairId)
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) return []
    return data ?? []
  },

  // Stamp who is deleting just before the delete, so the job_deleted history
  // row (written by a trigger) names them. Best-effort.
  async stampEditor(id: string, userId: string) {
    await db('repairs')
      .update({ last_edited_by: userId, last_edited_at: new Date().toISOString() })
      .eq('id', id)
      .then(() => {}, () => {})
  },

  async updateStatus(id: string, newStatus: string, note: string, changedBy: string) {
    const { error } = await rpc('update_repair_status', {
      p_repair_id: id,
      p_new_status: newStatus,
      p_note: note,
      p_changed_by: changedBy,
    })
    if (error) throw error
  },

  async getStatusHistory(repairId: string) {
    const { data, error } = await adminSupabase
      .from('repair_status_history')
      .select('*, profiles!changed_by(full_name)')
      .eq('repair_id', repairId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data
  },

  async remove(id: string, branchId?: string) {
    const { error } = await rpc('delete_repair', {
      p_repair_id: id,
      p_branch_id: branchId ?? null,
    })
    if (error) throw error
  },

  // Revenue/refund totals for repair jobs in a date range, deduped against
  // POS-paid amounts — same formula as /api/repairs/stats, but returns a
  // separate refund figure (needed by the Sales page's Refund Amount card)
  // instead of netting refunds into revenue. See that route for the terminal-
  // status / dedup rationale.
  async getRevenueStats(branchId: string, params: { from?: string; to?: string }) {
    const { from, to } = params
    const db = adminSupabase as any

    let repairsQ = db.from('repairs')
      .select('id, status, deposit_paid, actual_cost, estimated_cost, discount_amount, refund_amount')
      .eq('branch_id', branchId)
    if (from) repairsQ = repairsQ.gte('created_at', from)
    if (to)   repairsQ = repairsQ.lte('created_at', to)

    let saleItemsQ = db.from('sale_items')
      .select('repair_id, total, sales!inner(is_refund, branch_id, created_at)')
      .eq('sales.branch_id', branchId)
      .not('repair_id', 'is', null)
    if (from) saleItemsQ = saleItemsQ.gte('sales.created_at', from)
    if (to)   saleItemsQ = saleItemsQ.lte('sales.created_at', to)

    const [repairsRes, saleItemsRes] = await Promise.all([repairsQ, saleItemsQ])
    const repairs: any[] = repairsRes.data ?? []

    // Net amount actually charged through POS per repair (refund sales subtract)
    const posRepairAmounts = buildPosOverrideMap((saleItemsRes.data ?? []) as any[])

    let revenue = 0
    let refundAmount = 0
    let count = 0
    let refundCount = 0

    for (const r of repairs) {
      const posAmt = posRepairAmounts.get(r.id)
      if (posAmt !== undefined) {
        // Already reflected in the `sales` table's own stats — skip entirely
        // here so it isn't counted twice between the two sources.
        continue
      }

      const s        = (r.status ?? '').toLowerCase().trim()
      const deposit   = r.deposit_paid  ?? 0
      const fullCost  = r.actual_cost != null ? r.actual_cost : Math.max(0, (r.estimated_cost ?? 0) - (r.discount_amount ?? 0))
      const refund    = r.refund_amount ?? 0

      if (s === 'refunded') {
        const net = Math.max(0, deposit - refund)
        revenue += net
        refundAmount += Math.min(deposit, refund)
        refundCount += 1
      } else if (isTerminalRepairStatus(s)) {
        revenue += fullCost
        count += 1
      } else if (deposit > 0) {
        revenue += deposit
        count += 1
      }
    }

    return { revenue, refundAmount, count, refundCount }
  },
}
