'use client'
import { useState, useEffect, use } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Edit, Clock, ClipboardList, Receipt, BookOpen, Printer, FlaskConical, Plus, Trash2, Pencil, FileText } from 'lucide-react'
import { BrandSpinner } from '@/components/ui/brand-spinner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Modal } from '@/components/ui/modal'
import { Select } from '@/components/ui/select'
import { useAuthStore } from '@/store/auth.store'
import { formatCurrency, formatDateTime, formatDate } from '@/lib/utils'
import { RepairEmailPrompt } from '@/components/repairs/email-prompt-modal'
import { ConditionChecklist } from '@/components/repairs/condition-checklist'
import { LabelPicker } from '@/components/repairs/label-picker'
import { EstimatesPanel } from '@/components/repairs/estimates-panel'
import { RepairInvoiceModal } from '@/components/repairs/invoice-modal'
import { RepairSlipModal } from '@/components/repairs/slip-modal'
import { CustomFieldRenderer, useCustomFieldDefs } from '@/components/shared/custom-field-renderer'
import { PatternLock } from '@/components/ui/pattern-lock'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { repairStatusChip } from '@/components/repairs/repair-status-chip'
import { AddPartModal } from '@/components/repairs/add-part-modal'
import { RepairHistory, type EditLogRow } from '@/components/repairs/repair-history'
import { DiagnosticReportPanel } from '@/components/repairs/diagnostic-report-panel'


interface Technician {
  id: string
  first_name: string
  last_name: string | null
  role: string | null
}

interface RepairDetail {
  id: string
  job_number: string
  branch_id: string
  customer_id: string | null
  status: string
  device_type: string | null
  device_brand: string | null
  device_model: string | null
  serial_number: string | null
  issue: string
  diagnosis: string | null
  lock_type: string | null
  passcode: string | null
  estimated_cost: number | null
  actual_cost: number | null
  discount_type: 'fixed' | 'percent'
  discount_value: number
  discount_amount: number
  lab_fee: number
  deposit_paid: number
  notify_customer: boolean
  created_at: string
  collected_at: string | null
  label_ids: string[]
  assigned_to: string | null
  created_by: string | null // general purpose, all verticals — who booked the job
  profiles: { full_name: string | null } | null // booked-by staff name, all verticals
  // Mobile tyre-fitting vertical only
  vehicle_id: string | null
  tyre_size: string | null
  tyre_quantity: number | null
  tyre_quality: string | null
  location_notes: string | null
  scheduled_start: string | null
  scheduled_end: string | null
  vehicles: { registration_number: string; make: string | null; model: string | null; colour: string | null; tyre_size: string | null } | null
  customers: { first_name: string; last_name: string | null; email: string | null; phone: string | null } | null
  employees: { id: string; first_name: string; last_name: string | null } | null
  repair_items: {
    id: string
    name: string
    quantity: number
    unit_price: number
    discount_amount: number
    warranty_days: number
    warranty_starts_at: string | null
  }[]
  repair_payments: {
    id: string
    amount: number
    method: string
    created_at: string
  }[]
  repair_status_history: {
    id: string
    new_status: string
    old_status: string | null
    note: string | null
    email_sent: boolean
    created_at: string
    profiles: { full_name: string | null } | null
  }[]
  custom_fields: Record<string, any> | null
  is_rush?: boolean | null
  // Permanent change log (migration 215) — [] until that migration is applied.
  edit_log?: EditLogRow[]
}

export default function RepairDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { activeBranch, verticalTemplateSlug } = useAuthStore()
  const isRetail = verticalTemplateSlug === 'retail-store'
  const isTyreShop = verticalTemplateSlug === 'mobile-tyre-fitting'
  const queryClient = useQueryClient()

  // ── UI-only state ─────────────────────────────────────────────────────────────
  const [statusModalOpen, setStatusModalOpen] = useState(false)
  const [newStatus, setNewStatus] = useState('')
  const [statusNote, setStatusNote] = useState('')
  const [updating, setUpdating] = useState(false)
  const [emailPrompt, setEmailPrompt] = useState<{ repairId: string; jobNumber: string; currentStatus: string } | null>(null)
  const [labelIds, setLabelIds] = useState<string[]>([])
  const [showCannedPicker, setShowCannedPicker] = useState(false)
  const [assigningTech, setAssigningTech] = useState(false)
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, unknown>>({})
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false)
  const [slipOpen, setSlipOpen] = useState(false)
  const [editingNotes, setEditingNotes] = useState(false)
  const [customerNoteDraft, setCustomerNoteDraft] = useState('')
  const [staffNoteDraft, setStaffNoteDraft] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [addPartOpen, setAddPartOpen] = useState(false)
  const [removingPartId, setRemovingPartId] = useState<string | null>(null)

  // ── Main repair data ──────────────────────────────────────────────────────────
  const { data: repair, isLoading: loading } = useQuery<RepairDetail | null>({
    queryKey: ['repair-detail', id],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/${id}`)
      const j = await res.json()
      return j.data ?? null
    },
    enabled: !!id,
  })

  // Opened from the list's "Diagnostic report" action → jump to that card once it renders
  const hasRepair = !!repair
  useEffect(() => {
    if (!hasRepair || window.location.hash !== '#diagnostic-report') return
    requestAnimationFrame(() => document.getElementById('diagnostic-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }, [hasRepair])

  // Sync derived local state once when this repair first loads
  useEffect(() => {
    if (repair) {
      setNewStatus(repair.status)
      setLabelIds(repair.label_ids ?? [])
      setCustomFieldValues((repair.custom_fields as Record<string, unknown>) ?? {})
      setCustomerNoteDraft((repair.custom_fields?.customer_note as string | null) ?? '')
      setStaffNoteDraft((repair.custom_fields?.staff_note as string | null) ?? '')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repair?.id])

  // ── Store credit / loyalty applied to this repair's deposit/payments ─────────
  const { data: creditLoyaltyApplied } = useQuery({
    queryKey: ['repair-credit-loyalty', repair?.customer_id, id],
    queryFn: async () => {
      const customerId = repair!.customer_id!
      const [creditRes, loyaltyRes] = await Promise.all([
        fetch(`/api/customers/${customerId}/store-credits`).then((r) => r.json()),
        fetch(`/api/customers/${customerId}/loyalty`).then((r) => r.json()),
      ])
      type Txn = { reference_type?: string; reference_id?: string; amount?: number; points?: number }
      const creditAmount = ((creditRes.data?.transactions ?? []) as Txn[])
        .filter((t) => t.reference_type === 'repair' && t.reference_id === id)
        .reduce((sum, t) => sum + Math.abs(t.amount ?? 0), 0)
      const loyaltyPoints = ((loyaltyRes.data?.transactions ?? []) as Txn[])
        .filter((t) => t.reference_type === 'repair' && t.reference_id === id)
        .reduce((sum, t) => sum + Math.abs(t.points ?? 0), 0)
      return { creditAmount, loyaltyPoints }
    },
    enabled: !!repair?.customer_id,
  })

  // ── Custom statuses — reuses the same cache as the repairs list page ──────────
  // If the user navigated here from the list, this is already populated (0 requests).
  const { data: metaData } = useQuery({
    queryKey: ['repairs-meta', activeBranch?.id],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/meta?branch_id=${activeBranch!.id}`)
      const j = await res.json()
      return j.data || { customStatuses: [], faults: [], employees: [] }
    },
    enabled: !!activeBranch,
    staleTime: Infinity,
  })
  const customStatuses = (metaData?.customStatuses ?? []) as { name: string; color: string }[]

  // ── Employees — shared cache key with the repairs list page ──────────────────
  const { data: technicians = [] } = useQuery<Technician[]>({
    queryKey: ['employees', activeBranch?.id],
    queryFn: async () => {
      const res = await fetch(`/api/employees?branch_id=${activeBranch!.id}&limit=100`)
      const j = await res.json()
      return j.data ?? []
    },
    enabled: !!activeBranch,
    staleTime: Infinity,
  })

  // ── Canned responses — warm cache, shared across pages ───────────────────────
  const { data: cannedResponses = [] } = useQuery<{ id: string; title: string; body: string }[]>({
    queryKey: ['canned-responses', 'note'],
    queryFn: async () => {
      const res = await fetch('/api/canned-responses?type=note')
      const j = await res.json()
      return j.data ?? []
    },
    staleTime: Infinity,
  })

  // ── Custom field defs — deferred until repair loads so device_type is known ──
  // Passing enabled=!!repair prevents the initial "no category" fetch that fires
  // before the repair data arrives, which was causing a double request.
  const repairCategory = repair?.device_type ?? null
  const { defs: customFieldDefs } = useCustomFieldDefs('repairs', repairCategory, !!repair)

  // ── Mutations ─────────────────────────────────────────────────────────────────
  async function saveCustomFields(values: Record<string, unknown>) {
    const prev = customFieldValues
    setCustomFieldValues(values)  // optimistic — UI updates instantly
    const res = await fetch(`/api/repairs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      // Merge onto the stored blob so due_date / notes / payment_method kept
      // alongside the custom-field values are never wiped by this save.
      body: JSON.stringify({ custom_fields: { ...(repair?.custom_fields ?? {}), ...values } }),
    })
    if (!res.ok) setCustomFieldValues(prev)  // rollback on failure
    else queryClient.invalidateQueries({ queryKey: ['repair-detail', id] })
  }

  function refreshRepair() {
    queryClient.invalidateQueries({ queryKey: ['repair-detail', id] })
    queryClient.invalidateQueries({ queryKey: ['repairs', activeBranch?.id] })
    queryClient.invalidateQueries({ queryKey: ['repairs-stats', activeBranch?.id], exact: true })
  }

  async function removePart(item: { id: string; name: string; quantity: number; unit_price: number; discount_amount: number }) {
    const lineTotal = Math.max(0, item.unit_price * item.quantity - (item.discount_amount || 0))
    if (!window.confirm(`Remove "${item.name}" from this job? Its stock goes back into inventory.`)) return
    const removeFromBill = lineTotal > 0
      ? window.confirm(`Also take ${formatCurrency(lineTotal)} off the customer's bill?\n\nOK = yes, reduce the job total\nCancel = no, keep the price as it is`)
      : false
    setRemovingPartId(item.id)
    try {
      const res = await fetch(`/api/repairs/${id}/parts/${item.id}?remove_from_bill=${removeFromBill}`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error?.message ?? json?.message ?? 'Failed to remove part')
      toast.success(`Removed ${item.name}`)
      refreshRepair()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setRemovingPartId(null)
    }
  }

  // Customer/staff notes live in custom_fields.customer_note / .staff_note (this is what
  // the repair receipt/invoice templates read) — merge onto the existing blob so we don't
  // clobber due_date/payment_method/other custom fields stored alongside them.
  async function saveNotes() {
    if (!repair) return
    setSavingNotes(true)
    try {
      const res = await fetch(`/api/repairs/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          custom_fields: {
            ...(repair.custom_fields ?? {}),
            customer_note: customerNoteDraft || null,
            staff_note: staffNoteDraft || null,
          },
        }),
      })
      if (!res.ok) throw new Error('Failed to save notes')
      await queryClient.invalidateQueries({ queryKey: ['repair-detail', id] })
      setEditingNotes(false)
    } catch {
      toast.error('Failed to save notes.')
    } finally {
      setSavingNotes(false)
    }
  }

  async function assignTechnician(employeeId: string | null) {
    const prev = queryClient.getQueryData<RepairDetail | null>(['repair-detail', id])
    const newEmployee = employeeId ? (technicians.find((t) => t.id === employeeId) ?? null) : null

    // Optimistic: dropdown reflects new assignment instantly
    queryClient.setQueryData<RepairDetail | null>(['repair-detail', id], (old) => {
      if (!old) return old
      return {
        ...old,
        assigned_to: employeeId,
        employees: newEmployee
          ? { id: newEmployee.id, first_name: newEmployee.first_name, last_name: newEmployee.last_name }
          : null,
      }
    })

    setAssigningTech(true)
    const res = await fetch(`/api/repairs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assigned_to: employeeId }),
    })
    if (!res.ok) {
      // Rollback
      if (prev !== undefined) queryClient.setQueryData(['repair-detail', id], prev)
      toast.error('Failed to update technician.')
    }
    setAssigningTech(false)
  }

  async function updateStatus() {
    if (!repair) return
    const prev = queryClient.getQueryData<RepairDetail | null>(['repair-detail', id])
    const statusBeingSet = newStatus
    const noteBeingSent  = statusNote  // capture before clearing

    // Optimistic: flip status badge and close modal instantly
    queryClient.setQueryData<RepairDetail | null>(['repair-detail', id], (old) =>
      old ? { ...old, status: statusBeingSet } : old
    )
    setStatusModalOpen(false)
    setStatusNote('')

    setUpdating(true)
    const res = await fetch(`/api/repairs/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: statusBeingSet, note: noteBeingSent }),
    })
    if (res.ok) {
      queryClient.invalidateQueries({ queryKey: ['repair-detail', id] })
      queryClient.invalidateQueries({ queryKey: ['repairs', activeBranch?.id] })
      queryClient.invalidateQueries({ queryKey: ['repairs-stats', activeBranch?.id], exact: true })
      if (repair.customers?.email) {
        setEmailPrompt({ repairId: id, jobNumber: repair.job_number, currentStatus: statusBeingSet })
      }
    } else {
      // Rollback
      if (prev !== undefined) queryClient.setQueryData(['repair-detail', id], prev)
      toast.error('Failed to update status.')
    }
    setUpdating(false)
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-container" />
          <div className="flex-1 space-y-1.5">
            <div className="h-5 w-40 animate-pulse rounded bg-surface-container-high" />
            <div className="h-3.5 w-28 animate-pulse rounded bg-surface-container" />
          </div>
          <div className="h-7 w-24 animate-pulse rounded-full bg-surface-container-high" />
          <div className="h-9 w-32 animate-pulse rounded-lg bg-surface-container" />
        </div>
        <div className="flex items-center justify-center py-8">
          <div className="flex items-center gap-3 text-outline">
            <BrandSpinner size="sm" />
            <span className="text-sm">Loading repair details…</span>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {[1, 2].map((i) => <div key={i} className="h-48 animate-pulse rounded-xl bg-surface-container" />)}
        </div>
        <div className="h-32 animate-pulse rounded-xl bg-surface-container" />
      </div>
    )
  }

  if (!repair) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-outline">
        <p>Repair not found</p>
        <Button variant="outline" className="mt-4" onClick={() => router.back()}>Go back</Button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="space-y-3">
        <PageHeader
          title={`Job #${repair.job_number}`}
          description={formatDateTime(repair.created_at)}
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                // Opened from a link/new tab there is no history — go to the list instead.
                onClick={() => (window.history.length > 1 ? router.back() : router.push('/repairs'))}
                className="shrink-0"
              >
                <ArrowLeft className="h-4 w-4" strokeWidth={2.5} />
                Back
              </Button>
              {(() => {
                const sc = customStatuses.find((cs) => cs.name === repair.status)
                return (
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${repairStatusChip(repair.status)}`}>
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" style={sc?.color ? { backgroundColor: sc.color } : undefined} />
                    {repair.status}
                  </span>
                )
              })()}
              <Button variant="outline" onClick={() => setInvoiceModalOpen(true)} size="sm" className="shrink-0">
                <Receipt className="h-4 w-4" />
                <span className="hidden sm:inline">Invoice</span>
              </Button>
              <Button variant="outline" onClick={() => setSlipOpen(true)} size="sm" className="shrink-0">
                <Printer className="h-4 w-4" />
                <span className="hidden sm:inline">Print Slip</span>
              </Button>
              <Button variant="outline" onClick={() => router.push(`/repairs?edit=${repair.id}`)} size="sm" className="shrink-0">
                <Pencil className="h-4 w-4" />
                <span className="hidden sm:inline">Edit</span>
              </Button>
              <Button onClick={() => setStatusModalOpen(true)} size="sm" className="shrink-0">
                <Edit className="h-4 w-4" />
                <span className="hidden sm:inline">Update Status</span>
              </Button>
            </>
          }
        />
        <div>
          <LabelPicker repairId={repair.id} selectedIds={labelIds} onChange={setLabelIds} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Device / Item info */}
        <Card>
          <CardHeader><CardTitle className="text-sm">{isTyreShop ? 'Vehicle & Tyres' : isRetail ? 'Item' : 'Device'}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {isTyreShop ? (
              <>
                <InfoRow label="Registration" value={repair.vehicles?.registration_number?.toUpperCase()} />
                <InfoRow label="Make / Model" value={[repair.vehicles?.make, repair.vehicles?.model].filter(Boolean).join(' ') || null} />
                <InfoRow label="Tyre Size" value={repair.tyre_size ?? repair.vehicles?.tyre_size} />
                <InfoRow label="Quantity" value={repair.tyre_quantity ? String(repair.tyre_quantity) : null} />
                <InfoRow label="Quality" value={repair.tyre_quality} />
                <InfoRow label="Location" value={repair.location_notes} />
                {repair.custom_fields?.outsourced && <InfoRow label="Outsourced" value={repair.custom_fields?.outsourced_phone} />}
                <InfoRow label="Dispatch Start" value={repair.scheduled_start ? formatDateTime(repair.scheduled_start) : null} />
                <InfoRow label="Dispatch End" value={repair.scheduled_end ? formatDateTime(repair.scheduled_end) : null} />
                <InfoRow label="Job" value={repair.issue} />
              </>
            ) : isRetail ? (
              <>
                <InfoRow label="Category" value={repair.device_type} />
                <InfoRow label="Brand" value={repair.device_brand} />
                <InfoRow label="Description" value={repair.device_model} />
                <InfoRow label="Serial / Ref." value={repair.serial_number || (repair.custom_fields?.imei as string)} />
                <InfoRow label="Issue" value={repair.issue} />
                {repair.diagnosis && <InfoRow label="Diagnosis" value={repair.diagnosis} />}
                {repair.custom_fields?.item_attributes && Object.keys(repair.custom_fields.item_attributes as Record<string, string>).length > 0 && (
                  <>
                    <hr className="border-outline-variant" />
                    {Object.entries(repair.custom_fields.item_attributes as Record<string, string>).map(([k, v]) => (
                      <InfoRow key={k} label={k} value={v} />
                    ))}
                  </>
                )}
              </>
            ) : (
              <>
                <InfoRow label="Type" value={repair.device_type} />
                <InfoRow label="Brand" value={repair.device_brand} />
                <InfoRow label="Model" value={repair.device_model} />
                <InfoRow label="Serial / IMEI" value={repair.serial_number || (repair.custom_fields?.imei as string)} />
                <InfoRow label="Issue" value={repair.issue} />
                {repair.diagnosis && <InfoRow label="Diagnosis" value={repair.diagnosis} />}
                {repair.lock_type === 'passcode' && <InfoRow label="Passcode" value={repair.passcode} />}
                {repair.lock_type === 'pattern' && repair.passcode && (
                  <div className="flex gap-2">
                    <span className="w-28 shrink-0 text-outline">Pattern</span>
                    <div className="rounded-lg border border-outline-variant bg-surface-container-low overflow-hidden pointer-events-none w-fit">
                      <PatternLock value={repair.passcode} size={150} readOnly />
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Customer & Financial */}
        <Card>
          <CardHeader><CardTitle className="text-sm">Customer & Financials</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {repair.customers && (
              <>
                <InfoRow label="Name" value={`${repair.customers.first_name} ${repair.customers.last_name ?? ''}`} />
                <InfoRow label="Email" value={repair.customers.email} />
                <InfoRow label="Phone" value={repair.customers.phone} />
              </>
            )}
            <hr className="border-outline-variant" />
            <InfoRow label="Estimated" value={repair.estimated_cost ? formatCurrency(repair.estimated_cost) : null} />
            <InfoRow label="Actual cost" value={repair.actual_cost ? formatCurrency(repair.actual_cost) : null} />
            {(() => {
              const partsDiscount = repair.repair_items.reduce((s, i) => s + (i.discount_amount || 0), 0)
              const totalDiscount = (repair.discount_amount || 0) + partsDiscount
              if (!totalDiscount) return null
              return (
                <InfoRow
                  label="Discount"
                  value={`-${formatCurrency(totalDiscount)}${repair.discount_type === 'percent' && repair.discount_amount > 0 ? ` (incl. ${repair.discount_value}% overall)` : ''}`}
                />
              )
            })()}
            <InfoRow label="Deposit paid" value={formatCurrency(repair.deposit_paid)} />
            {(() => {
              // actual_cost, when set, is the final agreed amount (discount already
              // accounted for); estimated_cost is the fixed gross total, so discount
              // is only subtracted when falling back to it.
              const partsDiscount = repair.repair_items.reduce((s, i) => s + (i.discount_amount || 0), 0)
              const totalDiscount = (repair.discount_amount || 0) + partsDiscount
              const total = repair.actual_cost != null
                ? repair.actual_cost
                : Math.max(0, (repair.estimated_cost ?? 0) - totalDiscount)
              if (!total && !repair.deposit_paid) return null
              const balanceDue = Math.max(0, total - (repair.deposit_paid || 0))
              return <InfoRow label="Balance due" value={formatCurrency(balanceDue)} />
            })()}
            {repair.lab_fee > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-xs">
                <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="text-amber-700">
                  <span className="font-semibold">{isTyreShop ? 'Outsourced Cost' : 'Lab / 3rd-Party Fee'}: {formatCurrency(repair.lab_fee)}</span>
                  <br />
                  Paid to an outsourced {isTyreShop ? 'job' : 'lab'} — deducted from business revenue/profit in reports, not part of the customer&apos;s balance above.
                </span>
              </div>
            )}
            {repair.repair_payments && repair.repair_payments.length > 0 && (
              <div className="flex flex-wrap items-start gap-x-2 gap-y-1 py-0.5">
                <span className="w-24 shrink-0 text-outline">Payments</span>
                <div className="flex-1 space-y-0.5">
                  {repair.repair_payments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-xs text-on-surface-variant">
                      <span className="capitalize">{p.method.replace('_', ' ')}</span>
                      <span className="text-outline">{formatDate(p.created_at)}</span>
                      <span className="font-medium text-on-surface">{formatCurrency(p.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {!!creditLoyaltyApplied?.creditAmount && (
              <InfoRow label="Store credit used" value={formatCurrency(creditLoyaltyApplied.creditAmount)} />
            )}
            {!!creditLoyaltyApplied?.loyaltyPoints && (
              <InfoRow label="Loyalty points used" value={`${creditLoyaltyApplied.loyaltyPoints} pts`} />
            )}
            <InfoRow label="Due Date" value={repair.custom_fields?.due_date ? formatDate(repair.custom_fields.due_date) : null} />
            {repair.profiles?.full_name && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="w-24 shrink-0 text-outline">Booked by</span>
                <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                  {repair.profiles.full_name}
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
              <span className="w-24 shrink-0 text-outline">Assigned</span>
              <div className="flex flex-1 items-center gap-2">
                {assigningTech && <span className="text-xs text-outline">Saving…</span>}
                <select
                  value={repair.assigned_to ?? ''}
                  onChange={(e) => assignTechnician(e.target.value || null)}
                  disabled={assigningTech}
                  className="h-8 min-w-0 flex-1 rounded-md border border-outline-variant bg-surface px-2 text-sm text-on-surface-variant focus:border-primary focus:outline-none disabled:opacity-50"
                >
                  <option value="">— Unassigned —</option>
                  {technicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.first_name} {t.last_name ?? ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Notes */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Notes</CardTitle>
            {!editingNotes && (
              <button
                type="button"
                onClick={() => {
                  setCustomerNoteDraft((repair.custom_fields?.customer_note as string | null) ?? '')
                  setStaffNoteDraft((repair.custom_fields?.staff_note as string | null) ?? '')
                  setEditingNotes(true)
                }}
                className="flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <Edit className="h-3 w-3" /> Edit
              </button>
            )}
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {editingNotes ? (
              <>
                <div>
                  <label className="text-xs font-medium text-on-surface-variant">Customer Note (Public)</label>
                  <textarea
                    rows={2}
                    value={customerNoteDraft}
                    onChange={(e) => setCustomerNoteDraft(e.target.value)}
                    placeholder="Visible to customer…"
                    className="mt-1 w-full resize-none rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-outline transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-on-surface-variant">Staff Note (Internal)</label>
                  <textarea
                    rows={2}
                    value={staffNoteDraft}
                    onChange={(e) => setStaffNoteDraft(e.target.value)}
                    placeholder="Internal only…"
                    className="mt-1 w-full resize-none rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-outline transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditingNotes(false)} disabled={savingNotes}>Cancel</Button>
                  <Button size="sm" onClick={saveNotes} disabled={savingNotes}>{savingNotes ? 'Saving…' : 'Save'}</Button>
                </div>
              </>
            ) : (repair.custom_fields?.customer_note || repair.custom_fields?.staff_note) ? (
              <>
                {repair.custom_fields?.customer_note && (
                  <div>
                    <label className="text-xs font-medium text-on-surface-variant">Customer Note (Public)</label>
                    <p className="mt-1 rounded-xl bg-surface-container-low p-3 text-on-surface">{repair.custom_fields.customer_note}</p>
                  </div>
                )}
                {repair.custom_fields?.staff_note && (
                  <div>
                    <label className="text-xs font-medium text-on-surface-variant">Staff Note (Internal)</label>
                    <p className="mt-1 rounded-xl bg-surface-container-low p-3 text-on-surface">{repair.custom_fields.staff_note}</p>
                  </div>
                )}
              </>
            ) : (
              <p className="text-outline">No notes yet.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Custom Fields */}
      {customFieldDefs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Additional Details</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomFieldRenderer
                values={customFieldValues}
                definitions={customFieldDefs}
                onSave={saveCustomFields}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Parts used */}
      {(
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Parts / Services Used</CardTitle>
            <Button variant="outline" size="sm" onClick={() => setAddPartOpen(true)} className="h-7 px-2 text-xs">
              <Plus className="h-3.5 w-3.5" /> Add part
            </Button>
          </CardHeader>
          <CardContent>
            {repair.repair_items.length === 0 ? (
              <p className="text-sm text-outline">No parts or services added yet.</p>
            ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-outline-variant text-xs text-on-surface-variant">
                  <th className="py-1 text-left">Item</th>
                  <th className="py-1 text-right">Qty</th>
                  <th className="py-1 text-right">Price</th>
                  <th className="w-8 py-1" />
                </tr>
              </thead>
              <tbody>
                {repair.repair_items.map((item) => {
                  const itemDiscount = item.discount_amount || 0
                  const netUnitPrice = item.unit_price - (item.quantity > 0 ? itemDiscount / item.quantity : itemDiscount)
                  return (
                    <tr key={item.id} className="border-b border-outline-variant">
                      <td className="py-1.5">{item.name}</td>
                      <td className="py-1.5 text-right">{item.quantity}</td>
                      <td className="py-1.5 text-right">
                        {itemDiscount > 0 && (
                          <span className="mr-1.5 text-outline line-through">{formatCurrency(item.unit_price)}</span>
                        )}
                        {formatCurrency(netUnitPrice)}
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => removePart(item)}
                          disabled={removingPartId === item.id}
                          title="Remove part"
                          className="rounded p-1 text-outline hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Full history: status changes + every edit, part, payment */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Clock className="h-4 w-4" />
            History
          </CardTitle>
        </CardHeader>
        <CardContent>
          <RepairHistory
            statusHistory={repair.repair_status_history}
            editLog={repair.edit_log ?? []}
            statusColor={(st) => customStatuses.find((cs) => cs.name === st)?.color}
          />
        </CardContent>
      </Card>

      {/* Parts warranty display */}
      {repair.repair_items.some((i) => i.warranty_days > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Receipt className="h-4 w-4" />
              Warranty
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              {repair.repair_items
                .filter((i) => i.warranty_days > 0)
                .map((item) => {
                  let daysLeft: number | null = null
                  if (item.warranty_starts_at) {
                    const started = new Date(item.warranty_starts_at)
                    const expires = new Date(started.getTime() + item.warranty_days * 86400000)
                    daysLeft = Math.ceil((expires.getTime() - Date.now()) / 86400000)
                  }
                  return (
                    <div key={item.id} className="flex items-center justify-between">
                      <span className="text-on-surface-variant">{item.name}</span>
                      <span className={`text-xs font-medium ${
                        daysLeft === null ? 'text-outline' :
                        daysLeft > 30 ? 'text-green-600' :
                        daysLeft > 0 ? 'text-amber-600' : 'text-red-600'
                      }`}>
                        {daysLeft === null
                          ? `${item.warranty_days}d (starts on collection)`
                          : daysLeft > 0
                          ? `${daysLeft}d remaining`
                          : 'Expired'}
                      </span>
                    </div>
                  )
                })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pre/Post Condition Checklists */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ClipboardList className="h-4 w-4" />
            Condition Checklists
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <ConditionChecklist repairId={repair.id} stage="pre" title="Pre-repair Condition" />
          <ConditionChecklist repairId={repair.id} stage="post" title="Post-repair Condition" />
        </CardContent>
      </Card>

      {/* Customer diagnostic report (PDF + public page) */}
      <Card id="diagnostic-report" className="scroll-mt-20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileText className="h-4 w-4" />
            Diagnostic Report
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DiagnosticReportPanel
            repairId={repair.id}
            customFields={repair.custom_fields}
            phone={repair.customers?.phone}
            email={repair.customers?.email}
            onSaved={() => queryClient.invalidateQueries({ queryKey: ['repair-detail', id] })}
          />
        </CardContent>
      </Card>

      {/* Estimates */}
      {repair.customers && repair.customer_id && (
        <Card>
          <CardContent className="pt-4">
            <EstimatesPanel
              repairId={repair.id}
              customerId={repair.customer_id}
              branchId={repair.branch_id}
            />
          </CardContent>
        </Card>
      )}

      {/* Update status modal */}
      <Modal open={statusModalOpen} onClose={() => setStatusModalOpen(false)} title="Update Status" size="sm">
        <div className="space-y-4">
          <Select
            options={customStatuses.map((cs) => ({ value: cs.name, label: cs.name }))}
            value={newStatus}
            onValueChange={setNewStatus}
            placeholder="Select status"
          />
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-sm font-medium text-on-surface-variant">Note (optional)</label>
              {cannedResponses.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowCannedPicker((v) => !v)}
                    className="flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <BookOpen className="h-3 w-3" /> Use template
                  </button>
                  {showCannedPicker && (
                    <div className="absolute right-0 z-50 mt-1 w-56 rounded-lg border border-outline-variant bg-surface shadow-lg">
                      {cannedResponses.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-container-low"
                          onClick={() => {
                            setStatusNote(c.body)
                            setShowCannedPicker(false)
                          }}
                        >
                          {c.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <textarea
              rows={3}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Describe the update..."
              className="w-full rounded-lg border border-outline px-3 py-2 text-sm focus:border-primary focus:outline-none"
            />
          </div>
          <Button className="w-full" loading={updating} onClick={updateStatus}>
            Save Status
          </Button>
        </div>
      </Modal>

      {/* Non-blocking email prompt */}
      {emailPrompt && (
        <RepairEmailPrompt
          repairId={emailPrompt.repairId}
          jobNumber={emailPrompt.jobNumber}
          currentStatus={emailPrompt.currentStatus}
          onClose={() => setEmailPrompt(null)}
        />
      )}

      <AddPartModal
        open={addPartOpen}
        onClose={() => setAddPartOpen(false)}
        onAdded={refreshRepair}
        repairId={repair.id}
        branchId={repair.branch_id}
      />

      <RepairInvoiceModal
        open={invoiceModalOpen}
        onClose={() => setInvoiceModalOpen(false)}
        repair={repair}
      />
      {slipOpen && (
        <RepairSlipModal repair={repair as any} onClose={() => setSlipOpen(false)} />
      )}
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-0.5">
      <span className="w-24 shrink-0 text-outline">{label}</span>
      <span className="flex-1 break-words text-on-surface">{value}</span>
    </div>
  )
}
