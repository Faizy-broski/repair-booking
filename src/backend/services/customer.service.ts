import { adminSupabase } from '@/backend/config/supabase'
import type { InsertTables, UpdateTables } from '@/types/database'
import { escapeIlike } from '@/backend/utils/search'
import { normalizePhone } from '@/backend/utils/phone'
import { normalizePlate } from '@/backend/services/vehicle.service'
import { buildPosOverrideMap, computeRepairRevenue } from '@/backend/services/repair-financials.service'

export const CustomerService = {
  // Used by the call-intake ("find or create by phone") flow — a shared/reused
  // number can legitimately return more than one customer, so callers must
  // handle 0, 1, or many matches rather than assuming uniqueness.
  async findByPhone(businessId: string, phone: string) {
    const normalized = normalizePhone(phone)
    const { data, error } = await adminSupabase
      .from('customers')
      .select('*, vehicles(*)')
      .eq('business_id', businessId)
      .eq('phone', normalized)
    if (error) throw error
    return data ?? []
  },

  async list(businessId: string, params: { page?: number; limit?: number; search?: string }) {
    const { page = 1, limit = 20, search } = params
    // vehicles(registration_number) is a harmless empty array for businesses
    // outside the mobile-tyre-fitting vertical — lets the customer list surface
    // plate(s) alongside each customer without an extra round-trip.
    let q = adminSupabase
      .from('customers')
      .select('*, vehicles(registration_number)', { count: 'exact' })
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .range((page - 1) * limit, page * limit - 1)

    if (search) {
      const term = `%${escapeIlike(search)}%`
      const orClauses = [
        `first_name.ilike.${term}`, `last_name.ilike.${term}`,
        `phone.ilike.${term}`, `email.ilike.${term}`, `business_name.ilike.${term}`,
      ]

      // Also match customers by their vehicle's registration plate (tyre-fitting
      // vertical) — a customer can be found by name or by number plate.
      const { data: plateMatches } = await adminSupabase
        .from('vehicles')
        .select('customer_id')
        .eq('business_id', businessId)
        .eq('is_active', true)
        .ilike('registration_number', `%${escapeIlike(normalizePlate(search))}%`)
      const vehicleCustomerIds = [...new Set((plateMatches ?? []).map((v: { customer_id: string }) => v.customer_id))]
      if (vehicleCustomerIds.length > 0) {
        orClauses.push(`id.in.(${vehicleCustomerIds.join(',')})`)
      }

      q = q.or(orClauses.join(','))
    }

    const { data, error, count } = await q
    if (error) throw error
    return { data, count }
  },

  async getById(id: string, businessId: string) {
    const { data, error } = await adminSupabase
      .from('customers')
      .select('*')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()
    if (error) throw error
    return data
  },

  async getDetail(id: string, businessId: string) {
    const [customerRes, repairsRes, salesRes, invoicesRes, vehiclesRes, posRepairSaleItemsRes] = await Promise.all([
      adminSupabase
        .from('customers')
        .select('*')
        .eq('id', id)
        .eq('business_id', businessId)
        .single(),
      adminSupabase
        .from('repairs')
        .select('id, job_number, status, device_brand, device_model, vehicle_id, tyre_size, tyre_quantity, created_at, actual_cost, estimated_cost, discount_amount, deposit_paid, refund_amount')
        .eq('customer_id', id)
        .order('created_at', { ascending: false })
        .limit(50),
      (adminSupabase as any)
        .from('sales')
        .select('id, sale_number, total, payment_method, payment_status, amount_paid, created_at, is_refund')
        .eq('customer_id', id)
        .eq('is_refund', false)
        .order('created_at', { ascending: false })
        .limit(50),
      adminSupabase
        .from('invoices')
        .select('id, invoice_number, total, status, created_at')
        .eq('customer_id', id)
        .order('created_at', { ascending: false })
        .limit(50),
      adminSupabase
        .from('vehicles')
        .select('*')
        .eq('customer_id', id)
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
      // Amounts actually charged through POS for this customer's repair-linked
      // line items — a repair paid off through the till is already counted in
      // the sales sum below, so it must be excluded from repair revenue to
      // avoid double-counting (same rule as computeDashboardFinancials).
      (adminSupabase as any)
        .from('sale_items')
        .select('repair_id, total, sales!inner(is_refund), repairs!inner(customer_id)')
        .eq('repairs.customer_id', id)
        .not('repair_id', 'is', null),
    ])

    if (customerRes.error) throw customerRes.error

    const posOverrideMap = buildPosOverrideMap((posRepairSaleItemsRes.data ?? []) as any[])
    // Only repairs NOT paid through the till are incremental spend here — a
    // POS-paid repair is already a `sales` row, folded into totalSpend below.
    const repairsRevenueNotInPos = (repairsRes.data ?? []).reduce((s: number, r: any) => {
      if (posOverrideMap.has(r.id)) return s
      return s + computeRepairRevenue(r, posOverrideMap)
    }, 0)
    const totalSpend = (salesRes.data ?? []).reduce((s: number, r: { total: number | null }) => s + (r.total ?? 0), 0)
      + repairsRevenueNotInPos

    return {
      ...customerRes.data,
      repairs: repairsRes.data ?? [],
      sales: salesRes.data ?? [],
      invoices: invoicesRes.data ?? [],
      vehicles: vehiclesRes.data ?? [],
      stats: {
        repair_count: (repairsRes.data ?? []).length,
        sale_count: (salesRes.data ?? []).length,
        invoice_count: (invoicesRes.data ?? []).length,
        total_spend: totalSpend,
      },
    }
  },

  async create(payload: InsertTables<'customers'>) {
    if (payload.email) {
      const { data: existing } = await adminSupabase
        .from('customers')
        .select('id')
        .eq('business_id', payload.business_id)
        .eq('email', payload.email.toLowerCase().trim())
        .maybeSingle()
      if (existing) throw new Error('A customer with this email address already exists.')
    }
    const patch = payload.phone ? { ...payload, phone: normalizePhone(payload.phone) } : payload
    const { data, error } = await adminSupabase.from('customers').insert(patch).select().single()
    if (error) throw error
    return data
  },

  async update(id: string, businessId: string, payload: UpdateTables<'customers'>) {
    if (payload.email) {
      const { data: existing } = await adminSupabase
        .from('customers')
        .select('id')
        .eq('business_id', businessId)
        .eq('email', (payload.email as string).toLowerCase().trim())
        .neq('id', id)
        .maybeSingle()
      if (existing) throw new Error('A customer with this email address already exists.')
    }
    const patch = payload.phone ? { ...payload, phone: normalizePhone(payload.phone as string) } : payload
    const { data, error } = await adminSupabase
      .from('customers')
      .update(patch)
      .eq('id', id)
      .eq('business_id', businessId)
      .select()
      .single()
    if (error) throw error
    return data
  },

  // What deleting this customer would affect. Shown to staff before they
  // confirm, so nobody loses track of money owed or held.
  async getDeleteImpact(id: string, businessId: string) {
    const db = adminSupabase as any
    const count = async (table: string, extra?: (q: any) => any) => {
      let q = db.from(table).select('id', { count: 'exact', head: true }).eq('customer_id', id)
      if (extra) q = extra(q)
      const { count: c } = await q
      return c ?? 0
    }
    const [repairs, sales, invoices, unpaidInvoices, appointments, giftCards, specialOrders, credit, points, owedSales] = await Promise.all([
      count('repairs'),
      count('sales'),
      count('invoices'),
      count('invoices', (q) => q.not('status', 'in', '(paid,void,refunded)')),
      count('appointments'),
      count('gift_cards'),
      count('special_orders'),
      db.from('store_credits').select('balance').eq('business_id', businessId).eq('customer_id', id).maybeSingle(),
      db.from('loyalty_points').select('balance').eq('business_id', businessId).eq('customer_id', id).maybeSingle(),
      db.from('sales').select('total, amount_paid').eq('customer_id', id).in('payment_status', ['unpaid', 'partial']).eq('is_refund', false),
    ])
    const owedOnAccount = ((owedSales.data ?? []) as { total: number; amount_paid: number | null }[])
      .reduce((s, r) => s + Math.max(0, Number(r.total ?? 0) - Number(r.amount_paid ?? 0)), 0)
    return {
      repairs, sales, invoices, unpaid_invoices: unpaidInvoices, appointments,
      gift_cards: giftCards, special_orders: specialOrders,
      store_credit: Number(credit.data?.balance ?? 0),
      loyalty_points: Number(points.data?.balance ?? 0),
      owed_on_account: Math.round(owedOnAccount * 100) / 100,
    }
  },

  // Plain delete. Throws CUSTOMER_HAS_HISTORY when anything still points at
  // the customer (sales, repairs, invoices...), so staff can be asked first.
  async remove(id: string, businessId: string) {
    const { error } = await adminSupabase
      .from('customers')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)
    if (error) {
      if ((error as any).code === '23503') throw Object.assign(new Error('CUSTOMER_HAS_HISTORY'), { code: 'CUSTOMER_HAS_HISTORY' })
      throw error
    }
  },

  // Confirmed delete. Money records (sales, repairs, invoices, payments) are
  // KEPT for the till, ledger and reports, just without a customer attached.
  // The customer's own data goes: credit and points history, devices,
  // vehicles, portal logins, estimates.
  async removeKeepingHistory(id: string, businessId: string) {
    const db = adminSupabase as any
    const { data: cust } = await db.from('customers').select('id').eq('id', id).eq('business_id', businessId).maybeSingle()
    if (!cust) throw new Error('Customer not found')

    const step = async (label: string, run: Promise<{ error: any }>) => {
      const { error } = await run
      if (error) throw new Error(`${label}: ${error.message}`)
    }

    // Repairs linked to the customer's devices (devices are deleted below).
    const { data: assets } = await db.from('customer_assets').select('id').eq('customer_id', id)
    const assetIds = ((assets ?? []) as { id: string }[]).map((a) => a.id)
    if (assetIds.length) await step('repairs (devices)', db.from('repairs').update({ asset_id: null }).in('asset_id', assetIds))

    for (const table of ['repairs', 'sales', 'invoices', 'appointments', 'gift_cards', 'special_orders',
                         'trade_in_transactions', 'sale_payments', 'repair_payments']) {
      await step(table, db.from(table).update({ customer_id: null }).eq('customer_id', id))
    }
    for (const table of ['store_credit_transactions', 'loyalty_transactions']) {
      await step(table, db.from(table).delete().eq('customer_id', id))
    }

    const { error } = await db.from('customers').delete().eq('id', id).eq('business_id', businessId)
    if (error) {
      const where = String(error.details ?? error.message ?? '').match(/table "([^"]+)"/)?.[1]
      throw new Error(where
        ? `Still linked to "${where}". Contact support to remove this customer.`
        : (error.message ?? 'Failed to delete customer'))
    }
  },
}
