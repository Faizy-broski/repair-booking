'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Plus, Search, LayoutGrid, List, AlertTriangle, Clock, ChevronLeft, Eye, Pencil, Trash2, FileText, Receipt, ChevronDown, FileDown, FileSpreadsheet, Printer, Columns, Lock, X, Mail, Send, RefreshCw, MoreHorizontal, Wallet, Star, ClipboardCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/shared/data-table'
import { AsyncEmployeeSelect, type EmployeeOption, type EmployeeSelectHandle } from '@/components/shared/async-employee-select'
import { Modal } from '@/components/ui/modal'
import { KanbanBoard } from '@/components/repairs/kanban-board'
import { CreatableCombobox } from '@/components/ui/creatable-combobox'
import { MultiComboInput } from '@/components/shared/multi-combo-input'
import { useAuthStore } from '@/store/auth.store'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { formatCurrency, getCurrencySymbol, formatDateTime, formatDate, formatStatus, cn } from '@/lib/utils'
import { Select } from '@/components/ui/select'
import type { ColumnDef, VisibilityState } from '@tanstack/react-table'
import type { Repair } from '@/types/database'
import { RepairEmailPrompt } from '@/components/repairs/email-prompt-modal'
import { EmailComposeModal } from '@/components/repairs/email-compose-modal'
import { RepairSlipModal } from '@/components/repairs/slip-modal'
import { toast } from 'sonner'
import { RepairInvoiceModal } from '@/components/repairs/invoice-modal'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { PatternLock } from '@/components/ui/pattern-lock'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { VehiclePicker, type VehicleValue } from '@/components/vehicles/vehicle-picker'
import { buildPaymentSplits, defaultSingleTender, paymentSplitTotal } from '@/lib/payment-splits'
import { PageHeader } from '@/components/shared/page-header'
import { SegmentedControl } from '@/components/shared/ui-kit'
import { repairStatusChip } from '@/components/repairs/repair-status-chip'

interface SelectedCustomer {
  id: string
  first_name: string
  last_name: string | null
  phone: string | null
  email: string | null
  business_name?: string | null
  address?: string | null
}

interface RepairRow extends Repair {
  customers?: { first_name: string; last_name: string | null; phone: string | null; email: string | null } | null
  vehicles?: { registration_number: string } | null
  employees?: { first_name: string; last_name: string | null } | null
  is_rush?: boolean
}

interface RepairCustomStatus { id: string; name: string; color: string; sort_order: number; created_at: string; business_id: string }
interface RepairFault        { id: string; name: string; sort_order: number; created_at: string; business_id: string }
interface RepairMeta {
  customStatuses: RepairCustomStatus[]
  faults:         RepairFault[]
}
interface RepairListResponse {
  data: RepairRow[]
  meta: { total: number; page: number; limit: number }
}

const EMPTY_NEW_CUST = { first_name: '', last_name: '', business_name: '', email: '', phone: '', address: '' }

// Mobile tyre-fitting vertical: common extras staff add to almost every job.
// These are just presets/shortcuts — not a fixed list. Any extra not shown here
// can still be added the same way as any other part, via the inventory search
// box below (search-and-add if it's already a catalogue item, or type a new
// name to quick-add it as a one-off line — same mechanism these presets use).
const TYRE_EXTRAS_PRESETS = ['Wheel Balancing', 'Valve Replacement', 'Tyre Disposal']
const EMPTY_JOB = {
  device_name: '', device_type: '', device_brand: '', device_model: '',
  imei: '', faults: [] as string[],
  job_fee: '', estimated_cost: '', deposit_paid: '',
  due_date: '', customer_note: '', staff_note: '',
  status: '', assigned_to: '',
  // Tyre jobs sent to an outside fitter. Phone lives in custom_fields; the cost
  // uses lab_fee so it reduces profit the same way as a device-repair lab fee.
  outsourced: false, outsourced_phone: '', lab_fee: '',
  // Mobile tyre-fitting vertical only — the actual tyre (size/brand/price) is
  // picked from inventory in Repair Parts below, not typed here.
  location_notes: '', scheduled_start: '', scheduled_end: '',
  lock_type: '' as '' | 'passcode' | 'pattern',
  passcode: '',
  price_pending: false,
  payment_methods: [] as ('cash' | 'card' | 'store_credit' | 'loyalty_points')[],
  payment_amounts: { cash: '', card: '' },
  credit_apply_input: '',
  loyalty_apply_input: '',
  discount_type: 'fixed' as 'fixed' | 'percent',
  discount_value: '',
}

function ActionsMenu({ onEdit, onSlip, onInvoice, onDelete, onMessage, onEmail, canEmail, onOpen, diagnosticHref }: {
  onEdit: () => void
  /** Job page anchored at the Diagnostic Report card */
  diagnosticHref: string
  onSlip: () => void
  onInvoice: () => void
  onDelete: () => void
  onMessage: () => void
  onEmail: () => void
  canEmail: boolean
  /** Fired when the menu opens — used to warm the invoice before "Invoice" is clicked */
  onOpen?: () => void
}) {
  const item = 'flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-sm text-on-surface-variant hover:bg-surface-container-low focus:outline-none transition-colors'

  return (
    <DropdownMenu.Root onOpenChange={(open) => { if (open) onOpen?.() }}>
      <DropdownMenu.Trigger asChild>
        <button className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-on-surface hover:bg-surface-container hover:text-black transition-colors focus:outline-none">
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="z-50 w-48 rounded-lg border border-outline-variant bg-surface shadow-lg overflow-hidden p-0 animate-in fade-in zoom-in-95 duration-100"
          sideOffset={5}
          align="end"
        >
          <DropdownMenu.Item className={item} onSelect={onEdit}>
            <Pencil className="h-3.5 w-3.5 text-primary" /> Edit
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onSlip}>
            <Receipt className="h-3.5 w-3.5 text-primary" /> Slip
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onInvoice}>
            <FileText className="h-3.5 w-3.5 text-on-surface-variant" /> Invoice
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} asChild>
            <Link href={diagnosticHref}>
              <ClipboardCheck className="h-3.5 w-3.5 text-violet-600" /> Diagnostic report
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onMessage}>
            <Mail className="h-3.5 w-3.5 text-primary" /> Message
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className={cn(item, !canEmail && 'cursor-not-allowed opacity-40 hover:bg-transparent')}
            onSelect={(e) => { if (!canEmail) { e.preventDefault(); return } onEmail() }}
          >
            <Send className="h-3.5 w-3.5 text-primary" /> Email
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="h-px bg-surface-container" />
          <DropdownMenu.Item className={`${item} text-red-600 hover:bg-red-500/5`} onSelect={onDelete}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

type DeviceData = {
  types: string[]
  brands: string[]
  models: string[]
  raw: { device_type: string | null; device_brand: string | null; device_model: string | null }[]
  brandIdMap: Record<string, string>
  typeIdMap:  Record<string, string>
  modelIdMap: Record<string, string>
}

interface RepairLineItem {
  tempId: string
  product_id: string | null
  variant_id: string | null
  name: string
  qty: number
  unit_price: number
  unit_cost: number
  max_stock: number | null
  discount_type: 'fixed' | 'percent'
  discount_value: number
  /** A job-level extra (Wheel Balancing/Valve Replacement/Tyre Disposal
   * presets, "Add More", "+ Tyre Size") — never becomes a catalog Product on
   * the backend, unlike a regular quick-added part. Undefined/false for
   * anything picked from or typed into "Search inventory parts…", which
   * keeps today's behaviour of becoming a trackable part. */
  is_extra?: boolean
  /** Edit mode: the saved repair_items.id this line was loaded from. Lines
   * without it are new and get added (with stock) on save. */
  existing_id?: string
}

// ISO timestamp -> local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">.
function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

// "Now" in the shape <input type="datetime-local"> expects (local time,
// minute precision, no timezone) — used both as the `min` bound (so the
// native picker can't scroll to a past date/time) and to validate the
// selected value on change/submit.
function nowForDatetimeLocal(): string {
  const d = new Date()
  d.setSeconds(0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function lineDiscountAmount(qty: number, unitPrice: number, discountType: 'fixed' | 'percent', discountValue: number) {
  const gross = qty * unitPrice
  const amt = discountType === 'percent' ? gross * (discountValue / 100) : discountValue
  return Math.max(0, Math.min(gross, amt || 0))
}

function lineNetTotal(qty: number, unitPrice: number, discountType: 'fixed' | 'percent', discountValue: number) {
  return qty * unitPrice - lineDiscountAmount(qty, unitPrice, discountType, discountValue)
}

// Job Fee (labour) + net parts total (after per-line discounts), minus the overall
// job discount — mirrors the estimated_cost composition already used for job_fee/parts.
function computeJobTotal(jobFee: number, parts: RepairLineItem[], discountType: 'fixed' | 'percent', discountValue: number) {
  const partsNet = parts.reduce((s, p) => s + lineNetTotal(p.qty, p.unit_price, p.discount_type, p.discount_value), 0)
  const subtotal = jobFee + partsNet
  const discountAmount = discountType === 'percent' ? subtotal * (discountValue / 100) : discountValue
  const total = Math.max(0, subtotal - Math.max(0, discountAmount || 0))
  return { partsNet, subtotal, discountAmount: Math.max(0, Math.min(subtotal, discountAmount || 0)), total }
}

function ComboInput({ value, onChange, options, placeholder }: {
  value: string
  onChange: (v: string) => void
  options: string[]
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const filtered = options.filter((o) => o.toLowerCase().includes(value.toLowerCase()) && o !== value)

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} className="relative">
      <input
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="h-8 w-full rounded-md border border-outline-variant bg-surface px-2.5 text-sm text-on-surface placeholder:text-outline transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
      />
      {open && filtered.length > 0 && (
        <ul className="absolute z-50 mt-1 max-h-44 w-full overflow-y-auto rounded-lg border border-outline-variant bg-surface shadow-lg">
          {filtered.map((o) => (
            <li key={o}>
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-container-low"
                onMouseDown={(e) => { e.preventDefault(); onChange(o); setOpen(false) }}
              >
                <span className="text-on-surface-variant">{o}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const EXPORTABLE_COLUMNS = ['Job #', 'Customer', 'Phone', 'Email', 'Type', 'Brand', 'Model', 'Fault', 'Status', 'Due Date', 'Cost', 'Created']

function buildExportRow(r: RepairRow): (string | number)[] {
  const cf = (r.custom_fields as any) ?? {}
  return [
    r.job_number,
    r.customers ? `${r.customers.first_name} ${r.customers.last_name ?? ''}`.trim() : 'N/A',
    r.customers?.phone ?? 'N/A',
    r.customers?.email ?? 'N/A',
    r.device_type ?? 'N/A',
    r.device_brand ?? 'N/A',
    r.device_model ?? 'N/A',
    r.issue && r.issue.toLowerCase() !== 'not specified' ? r.issue : 'N/A',
    r.status,
    cf.due_date ? formatDate(cf.due_date) : 'N/A',
    r.actual_cost != null ? r.actual_cost : Math.max(0, (r.estimated_cost ?? 0) - (((r as any).discount_amount ?? 0))),
    r.created_at ? formatDate(r.created_at) : 'N/A'
  ]
}

function exportCSV(repairs: RepairRow[]) {
  const rows = [
    EXPORTABLE_COLUMNS.join(','),
    ...repairs.map((r) => buildExportRow(r).map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
  ]
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `repairs_export_${new Date().toISOString().split('T')[0]}.csv`
  a.click()
}

function exportExcel(repairs: RepairRow[]) {
  const rows = [
    EXPORTABLE_COLUMNS,
    ...repairs.map((r) => buildExportRow(r))
  ]
  const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Repairs"><Table>${rows.map((r) => `<Row>${r.map((v) => `<Cell><Data ss:Type="String">${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `repairs_export_${new Date().toISOString().split('T')[0]}.xls`
  a.click()
}

function exportPDF(repairs: RepairRow[]) {
  const html = `<html><head><title>Repairs Export</title><style>body{font-family:sans-serif;font-size:12px;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;text-align:left}th{background:#0d7070;color:#fff}</style></head><body><h2>Repair Jobs Report</h2><p>Generated on: ${new Date().toLocaleString()}</p><table><thead><tr>${EXPORTABLE_COLUMNS.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${repairs.map(r => `<tr>${buildExportRow(r).map((v, i) => `<td>${i === 10 ? '$' : ''}${v}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`
  const w = window.open('', '_blank')
  if (!w) return
  w.document.write(html)
  w.document.close()
  w.print()
}

// ── Compact stat tiles (repairs header strip) ─────────────────────────────────

function StatTile({ label, accent, children }: { label: string; accent: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4">
      <p className="flex items-center gap-2 truncate text-sm text-on-surface-variant">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${accent}`} aria-hidden />
        {label}
      </p>
      {children}
    </div>
  )
}

function StatValue({ value }: { value: number | undefined }) {
  return value === undefined
    ? <div className="mt-3 h-7 w-12 rounded bg-surface-container animate-pulse" />
    : <p className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-on-surface tabular-nums">{value}</p>
}

function StatSub({ loading, title, children }: { loading: boolean; title?: string; children: React.ReactNode }) {
  return loading
    ? <div className="mt-2 h-3 w-24 rounded bg-surface-container animate-pulse" />
    : <p className="mt-1.5 truncate text-xs text-on-surface-variant" title={title}>{children}</p>
}

function StatPair({ loading, rows }: { loading: boolean; rows: { label: string; value: string; tone?: string; title?: string }[] }) {
  if (loading) return <div className="mt-3 h-9 w-full rounded bg-surface-container animate-pulse" />
  return (
    <div className="mt-2 space-y-1">
      {rows.map((r) => (
        <p key={r.label} className="flex items-baseline justify-between gap-2 text-sm" title={r.title}>
          <span className="truncate text-on-surface-variant">{r.label}</span>
          <span className={`shrink-0 whitespace-nowrap font-bold ${r.tone ?? 'text-on-surface'}`}>{r.value}</span>
        </p>
      ))}
    </div>
  )
}

const STATS_OPEN_KEY = 'repairs.statsOpen'


export default function RepairsPage() {
  const { activeBranch, verticalTemplateSlug } = useAuthStore()
  const isRetail = verticalTemplateSlug === 'retail-store'
  const isTyreShop = verticalTemplateSlug === 'mobile-tyre-fitting'
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [pageSize, setPageSize] = useState(20)
  const [statsPeriod, setStatsPeriod] = useState<'today' | 'month' | '3months' | '6months' | 'year'>('month')
  // Stats strip can be hidden to give the jobs table the room — remembered per browser
  const [statsOpen, setStatsOpen] = useState<boolean>(() => {
    try { return typeof window === 'undefined' || window.localStorage.getItem(STATS_OPEN_KEY) !== '0' } catch { return true }
  })
  function toggleStats() {
    setStatsOpen((open) => {
      try { window.localStorage.setItem(STATS_OPEN_KEY, open ? '0' : '1') } catch { /* storage unavailable */ }
      return !open
    })
  }

  // URL-based state
  const page = parseInt(searchParams.get('page') || '0', 10)
  const view = (searchParams.get('view') as 'list' | 'kanban') || 'list'

  const setPage = useCallback((newPage: number) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('page', String(newPage))
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }, [searchParams, pathname, router])

  const setView = useCallback((newView: 'list' | 'kanban') => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('view', newView)
    params.set('page', '0')
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }, [searchParams, pathname, router])
  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  // Set when the Add Job Sheet form is opened to EDIT an existing job (same
  // form, pre-filled). Holds what was saved so the save can diff against it.
  const [editingJob, setEditingJob] = useState<{
    id: string
    jobNumber: string
    priorDeposit: number
    status: string
    customFields: Record<string, unknown>
    customerId: string | null
    paidWithCreditOrPoints: boolean
    items: { id: string; qty: number; unit_price: number; unit_cost: number; discount_type: 'fixed' | 'percent'; discount_value: number }[]
  } | null>(null)
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null)
  const [modalStep, setModalStep] = useState<1 | 2>(1)
  const [selectedCustomer, setSelectedCustomer] = useState<SelectedCustomer | null>(null)
  const [newCust, setNewCust] = useState(EMPTY_NEW_CUST)
  const [phoneError, setPhoneError] = useState('')
  const [jobData, setJobData] = useState(EMPTY_JOB)
  const [showDiscount, setShowDiscount] = useState(false)
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleValue | null>(null)
  const [fitterConflict, setFitterConflict] = useState<{ id: string; job_number: string } | null>(null)
  const [outsourcedPhoneError, setOutsourcedPhoneError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [step1Error, setStep1Error] = useState('')
  const [chargesError, setChargesError] = useState('')
  const [paymentSplitError, setPaymentSplitError] = useState('')
  // Store credit / loyalty balances for the attached customer (job creation)
  const [creditBalance, setCreditBalance] = useState<number | null>(null)
  const [loyaltyBalance, setLoyaltyBalance] = useState<number | null>(null)
  const [loyaltyRate, setLoyaltyRate] = useState(0.01)
  // Customer autocomplete
  const [custSuggestions, setCustSuggestions] = useState<SelectedCustomer[]>([])
  const [showSuggestions, setShowSuggestions] = useState<'name' | 'phone' | 'email' | null>(null)
  const [custSearchLoading, setCustSearchLoading] = useState(false)
  const custSearchRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const recentCustCache = useRef<SelectedCustomer[]>([])

  // Repair parts state
  const [repairParts, setRepairParts] = useState<RepairLineItem[]>([])
  const [partQuery, setPartQuery] = useState('')
  const [partResults, setPartResults] = useState<Array<{ id: string; name: string; selling_price: number | null; cost_price: number | null; next_batch_cost?: number | null; on_hand?: number; is_service?: boolean; has_variants?: boolean; variant_count?: number }>>([])
  const [showPartDrop, setShowPartDrop] = useState(false)
  const [partSearchLoading, setPartSearchLoading] = useState(false)
  const partSearchRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const partSearchAbortRef = useRef<AbortController | null>(null)
  const partDropRef = useRef<HTMLDivElement>(null)
  const [quickPartPrice, setQuickPartPrice] = useState('')
  const [quickPartCost, setQuickPartCost] = useState('')
  // Tyre-shop only: lets staff record a size against an ad-hoc quick-added
  // part/extra (e.g. a tyre bought in for this job that isn't in inventory) —
  // folded into the line item's name since repair_items has no dedicated
  // size column, same free-text approach the name field already uses.
  const [quickPartTyreSize, setQuickPartTyreSize] = useState('')
  // Tyre-shop "Add More" — lets staff add a one-off extra by name/price without
  // going through the inventory search box (for anything not already stocked
  // and not one of the preset chips above it).
  const [showCustomExtra, setShowCustomExtra] = useState(false)
  const partInputRef = useRef<HTMLInputElement>(null)
  const [customExtraName, setCustomExtraName] = useState('')
  const [customExtraPrice, setCustomExtraPrice] = useState('')
  const [customExtraTyreSize, setCustomExtraTyreSize] = useState('')
  // "+ Tyre" preset — unlike the other presets, a tyre always needs a size
  // before it means anything, so this one opens a small prompt instead of
  // adding instantly.
  const [showNewTyre, setShowNewTyre] = useState(false)
  const [newTyreSize, setNewTyreSize] = useState('')
  const [newTyrePrice, setNewTyrePrice] = useState('')
  // Tyre-shop "+ New Fitter" — standalone button beside the Fitter field
  // (separate from AsyncEmployeeSelect's own inline create-in-dropdown option,
  // which is easy to miss since it only appears after typing a search query).
  const [newFitterSelection, setNewFitterSelection] = useState<EmployeeOption | null>(null)
  // Optimistic fitter creation: temp id ("pending:…") → in-flight save resolving to the real id (or null on failure)
  const pendingFitters = useRef(new Map<string, Promise<string | null>>())
  // "+ New" chip → fitterPicker.startCreate() focuses the picker ready to type a name
  const fitterPickerRef = useRef<EmployeeSelectHandle | null>(null)
  // Variant drill-down — set when a search result with variants is clicked;
  // the dropdown swaps from search results to this product's variant list.
  const [variantsFor, setVariantsFor] = useState<{ id: string; name: string } | null>(null)
  const [variantOptions, setVariantOptions] = useState<Array<{ id: string; name: string; sku?: string | null; selling_price?: number | null; cost_price?: number | null; stock?: number | null }>>([])
  const [variantsLoading, setVariantsLoading] = useState(false)
  const [deviceError, setDeviceError] = useState('')
  const [dispatchError, setDispatchError] = useState('')

  // Retail-mode state
  const [retailCategories, setRetailCategories] = useState<{ id: string; name: string }[]>([])
  const [retailBrands, setRetailBrands] = useState<{ id: string; name: string }[]>([])
  const [retailCategoryId, setRetailCategoryId] = useState('')
  const [categoryAttrs, setCategoryAttrs] = useState<{ name: string; values: string[] }[]>([])
  const [itemAttributes, setItemAttributes] = useState<Record<string, string>>({})

  const [emailPrompt, setEmailPrompt] = useState<{ repairId: string; jobNumber: string; currentStatus: string } | null>(null)
  const [emailCompose, setEmailCompose] = useState<{ repairId: string; jobNumber: string; customerEmail: string; customerName: string } | null>(null)
  const [slipRepair, setSlipRepair] = useState<RepairRow | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{ id: string, jobNumber: string } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [colVisibility, setColVisibility] = useState<VisibilityState>({})
  const [colMenuOpen, setColMenuOpen] = useState(false)
  const colMenuRef = useRef<HTMLDivElement>(null)

  // Edit Job Sheet modal
  const [editOpen, setEditOpen] = useState(false)
  const [editRepair, setEditRepair] = useState<RepairRow | null>(null)
  const [editData, setEditData] = useState({ due_date: '', estimated_cost: '', deposit_paid: '', payment_methods: [] as ('cash' | 'card' | 'store_credit' | 'loyalty_points')[], payment_amounts: { cash: '', card: '' }, status: '', credit_apply_input: '', loyalty_apply_input: '', discount_type: 'fixed' as 'fixed' | 'percent', discount_value: '', lab_fee: '', outsourced: false, outsourced_phone: '' })
  const [editPaymentSplitError, setEditPaymentSplitError] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [editErrors, setEditErrors] = useState<{ due_date?: string; estimated_cost?: string; deposit_paid?: string; outsourced_phone?: string }>({})
  // Store credit / loyalty balances for the repair's customer (editing)
  const [editCreditBalance, setEditCreditBalance] = useState<number | null>(null)
  const [editLoyaltyBalance, setEditLoyaltyBalance] = useState<number | null>(null)
  const [editLoyaltyRate, setEditLoyaltyRate] = useState(0.01)

  // Declare before the lazy queries that use them as enabled guards
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false)

  const [selectedInvoiceRepair, setSelectedInvoiceRepair] = useState<RepairRow | null>(null)
  // True only when the invoice modal was auto-opened right after job creation
  // (shows the "Job Created Successfully" banner) — false for the normal
  // manual "Invoice" row action.
  const [justCreatedInvoice, setJustCreatedInvoice] = useState(false)

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setColMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (partDropRef.current && !partDropRef.current.contains(e.target as Node)) {
        setShowPartDrop(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Fetch categories + brands for retail mode
  useEffect(() => {
    if (!isRetail) return
    fetch('/api/categories').then(r => r.json()).then(j => setRetailCategories(j.data ?? []))
    fetch('/api/brands').then(r => r.json()).then(j => setRetailBrands(j.data ?? []))
  }, [isRetail])

  // Fetch category attributes when category changes (retail)
  useEffect(() => {
    if (!isRetail || !retailCategoryId) { setCategoryAttrs([]); return }
    fetch(`/api/categories/${retailCategoryId}/attributes`)
      .then(r => r.json())
      .then(j => {
        const attrs = (j.data ?? []) as { name: string; product_attribute_values?: { value: string }[] }[]
        setCategoryAttrs(attrs.map(a => ({ name: a.name, values: (a.product_attribute_values ?? []).map(v => v.value) })))
        setItemAttributes({})
      })
  }, [isRetail, retailCategoryId])

  // Fetch store credit / loyalty balance for the customer attached to a new job
  useEffect(() => {
    if (!modalOpen || !selectedCustomer) {
      setCreditBalance(null)
      setLoyaltyBalance(null)
      return
    }
    const id = selectedCustomer.id
    fetch(`/api/customers/${id}/store-credits`).then(r => r.json()).then(j => setCreditBalance(j.data?.balance ?? 0)).catch(() => {})
    fetch(`/api/customers/${id}/loyalty`).then(r => r.json()).then(j => {
      setLoyaltyBalance(j.data?.balance ?? 0)
      setLoyaltyRate(j.data?.redeem_rate ?? 0.01)
    }).catch(() => {})
  }, [modalOpen, selectedCustomer])

  // Fetch store credit / loyalty balance for the repair's customer when editing
  useEffect(() => {
    if (!editOpen || !editRepair?.customer_id) {
      setEditCreditBalance(null)
      setEditLoyaltyBalance(null)
      return
    }
    const id = editRepair.customer_id
    fetch(`/api/customers/${id}/store-credits`).then(r => r.json()).then(j => setEditCreditBalance(j.data?.balance ?? 0)).catch(() => {})
    fetch(`/api/customers/${id}/loyalty`).then(r => r.json()).then(j => {
      setEditLoyaltyBalance(j.data?.balance ?? 0)
      setEditLoyaltyRate(j.data?.redeem_rate ?? 0.01)
    }).catch(() => {})
  }, [editOpen, editRepair])

  const queryClient = useQueryClient()
  const repairsQueryKey     = ['repairs', activeBranch?.id, page, pageSize, search, statusFilter, view] as const
  const repairsBaseKey      = ['repairs', activeBranch?.id] as const

  // ── Repairs Query — fires immediately, table shows as soon as this returns ──
  const { data: repairResponse, isLoading: repairsLoading, isFetching: repairsFetching, refetch: fetchRepairs } = useQuery<RepairListResponse>({
    queryKey: repairsQueryKey,
    queryFn: async () => {
      const params = new URLSearchParams({
        branch_id: activeBranch!.id,
        page: String(view === 'kanban' ? 1 : page + 1),
        limit: view === 'kanban' ? '200' : String(pageSize),
      })
      if (search) params.set('search', search)
      if (statusFilter && view === 'list') params.set('status', statusFilter)

      const res = await fetch(`/api/repairs?${params}`)
      if (!res.ok) throw new Error('Failed to fetch repairs')
      return res.json()
    },
    enabled: !!activeBranch,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  })

  const repairs = repairResponse?.data ?? []
  const total = repairResponse?.meta?.total ?? 0
  const [loading, setLoading] = useState(false)

  // Use local loading only for actions, use repairsLoading for initial data
  useEffect(() => { setLoading(repairsLoading) }, [repairsLoading])

  // ── Single meta call: custom-statuses + faults ─────────────────────────────
  // Fires in parallel with repairs — staleTime: Infinity means it's fetched
  // once per session and never refetched unless explicitly invalidated.
  const { data: metaData } = useQuery<RepairMeta>({
    queryKey: ['repairs-meta', activeBranch?.id],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/meta?branch_id=${activeBranch!.id}`)
      const json = await res.json()
      return json.data || { customStatuses: [], faults: [] }
    },
    enabled: !!activeBranch,
    staleTime: Infinity,
  })
  const customStatuses = metaData?.customStatuses ?? []
  const faults         = metaData?.faults         ?? []

  // ── Device catalogue — fires in parallel; staleTime:Infinity so fetched once ──
  const { data: deviceData = { types: [], brands: [], models: [], raw: [], brandIdMap: {}, typeIdMap: {}, modelIdMap: {} } } = useQuery<DeviceData>({
    queryKey: ['device-data', activeBranch?.id],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/devices?branch_id=${activeBranch!.id}`)
      const json = await res.json()
      return json.data || { types: [], brands: [], models: [], raw: [], brandIdMap: {}, typeIdMap: {}, modelIdMap: {} }
    },
    enabled: !!activeBranch,
    staleTime: Infinity,
  })

  // ── Repair stats — fires in parallel with repairs ─────────────────────────
  const { data: repairStats = null } = useQuery({
    queryKey: ['repairs-stats', activeBranch?.id, statsPeriod],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/stats?branch_id=${activeBranch!.id}&period=${statsPeriod}`)
      const json = await res.json()
      return json.data ?? null
    },
    enabled: !!activeBranch,
    staleTime: 5 * 60_000,
    select: (d: any) => {
      if (!d) return null
      return {
        total_repairs:     d.repairs_total,
        repairs_open:      d.repairs_open,
        repairs_completed: d.repairs_completed,
        repairs_urgent:    d.repairs_urgent,
        total_sales:       d.repairs_revenue ?? 0,
        repairs_profit:    d.repairs_profit  ?? 0,
        cash_deposits:     d.repairs_cash_deposits  ?? 0,
        card_deposits:     d.repairs_card_deposits  ?? 0,
        other_deposits:    d.repairs_other_deposits ?? 0,
        // Reference-only figures matching the P&L report's definition
        // (completed-in-period) — shown alongside, never replacing, Revenue/Profit above.
        revenue_completed: d.repairs_revenue_completed ?? 0,
        profit_completed:  d.repairs_profit_completed  ?? 0,
      }
    },
  })

  function invalidateStats() {
    queryClient.invalidateQueries({ queryKey: ['repairs-stats', activeBranch?.id, statsPeriod], exact: true })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  // Auto-populate total charges = job fee + net parts total (gross, discount applied separately)
  useEffect(() => {
    setJobData((prev) => {
      const fee = parseFloat(prev.job_fee) || 0
      const discountValue = parseFloat(prev.discount_value) || 0
      const { subtotal } = computeJobTotal(fee, repairParts, prev.discount_type, discountValue)
      return { ...prev, estimated_cost: subtotal.toFixed(2) }
    })
  }, [repairParts])

  function deleteRepair(repairId: string, jobNumber: string) {
    setConfirmDelete({ id: repairId, jobNumber })
  }

  // Warm the server's invoice caches (data → rendered PDF) as soon as a row's
  // action menu opens, so clicking "Invoice" is usually a cache hit. Fire and
  // forget, at most once per job per 30s.
  const invoicePrefetchedAt = useRef(new Map<string, number>())
  function prefetchInvoice(repairId: string) {
    const last = invoicePrefetchedAt.current.get(repairId) ?? 0
    if (Date.now() - last < 30_000) return
    invoicePrefetchedAt.current.set(repairId, Date.now())
    fetch(`/api/repairs/${repairId}/pdf?fallback=json`).catch(() => {})
  }

  function handleOpenInvoice(r: RepairRow) {
    setSelectedInvoiceRepair(r)
    setJustCreatedInvoice(false)
    setInvoiceModalOpen(true)
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return
    const target = { ...confirmDelete }

    // Snapshot for rollback
    const prev = queryClient.getQueryData<RepairListResponse>(repairsQueryKey)

    // Optimistic: close modal + remove row instantly
    setConfirmDelete(null)
    queryClient.setQueryData<RepairListResponse>(repairsQueryKey, (old) => {
      if (!old?.data) return old
      return {
        ...old,
        data: old.data.filter((r) => r.id !== target.id),
        meta: { ...old.meta, total: Math.max(0, old.meta.total - 1) },
      }
    })

    setIsDeleting(true)
    const res = await fetch(`/api/repairs/${target.id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(`Repair ${target.jobNumber} deleted.`)
      queryClient.invalidateQueries({ queryKey: repairsBaseKey })
      invalidateStats()
    } else {
      // Rollback
      if (prev) queryClient.setQueryData(repairsQueryKey, prev)
      if (res.status === 403) {
        toast.error("Permission Denied: You don't have permission to delete repair jobs.")
      } else {
        toast.error('Failed to delete repair. Please try again.')
      }
    }
    setIsDeleting(false)
  }

  async function handleStatusChange(repairId: string, newStatus: string) {
    const previousData = queryClient.getQueryData<RepairListResponse>(repairsQueryKey)

    // Optimistic: status badge in the list row flips instantly.
    queryClient.setQueryData<RepairListResponse>(repairsQueryKey, (old) => {
      if (!old?.data) return old
      return { ...old, data: old.data.map((r: RepairRow) => r.id === repairId ? { ...r, status: newStatus } : r) }
    })

    const res = await fetch(`/api/repairs/${repairId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus, note: '', send_email: false }),
    })

    if (!res.ok) {
      if (previousData) queryClient.setQueryData(repairsQueryKey, previousData)
      queryClient.invalidateQueries({ queryKey: repairsBaseKey })
      if (res.status === 403) {
        toast.error("Permission Denied: You don't have permission to update repair status.")
      } else {
        toast.error('Failed to update status.')
      }
    } else {
      // Invalidate the other view's cache (kanban ↔ list) so switching views shows updated data
      queryClient.invalidateQueries({ queryKey: repairsBaseKey })
      invalidateStats()
      toast.success('Status updated · Customer notified by email', {
        icon: '✉️',
        duration: 3500,
      })
    }
  }

  // Quick-set from the Payment column dropdown. Only Paid/Unpaid are offered
  // here — Paid sets the amount paid to the full total, Unpaid sets it to
  // zero. A specific partial amount still goes through the existing Edit Job
  // modal's Deposit field, same as today; this doesn't add a new status
  // field, it just writes deposit_paid (the same field Edit Job already
  // writes) to one of its two "obvious" values.
  //
  // Marking Paid also records the payment method (see the inline Cash/Card
  // prompt this triggers, below) as a repair_payments ledger entry — without
  // it the system has no way to know which method was used, which is why the
  // Deposits by Method dashboard tile stays at zero for jobs marked paid this
  // way. Unpaid needs no method (nothing was paid) and stays one-click.
  async function handlePaymentStatusChange(repairId: string, newStatus: 'Paid' | 'Unpaid', total: number, priorDeposit: number, method?: 'cash' | 'card') {
    const newDeposit = newStatus === 'Paid' ? total : 0
    const previousData = queryClient.getQueryData<RepairListResponse>(repairsQueryKey)

    queryClient.setQueryData<RepairListResponse>(repairsQueryKey, (old) => {
      if (!old?.data) return old
      return { ...old, data: old.data.map((r: RepairRow) => r.id === repairId ? { ...r, deposit_paid: newDeposit } : r) }
    })

    const paymentDue = newStatus === 'Paid' ? Math.max(0, newDeposit - priorDeposit) : 0
    const payment_splits = method && paymentDue > 0 ? [{ method, amount: paymentDue }] : []

    const res = await fetch(`/api/repairs/${repairId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deposit_paid: newDeposit, payment_splits }),
    })

    if (!res.ok) {
      if (previousData) queryClient.setQueryData(repairsQueryKey, previousData)
      toast.error('Failed to update payment status.')
    } else {
      queryClient.invalidateQueries({ queryKey: repairsBaseKey })
      invalidateStats()
      toast.success(`Marked as ${newStatus}.`)
    }
  }

  // Fetch supporting data replaced by React Query above

  function openEdit(r: RepairRow) {
    setEditRepair(r)
    const cf = (r.custom_fields as any) ?? {}
    const rAny = r as any
    setEditData({
      due_date: cf.due_date ?? '',
      estimated_cost: r.estimated_cost != null ? String(r.estimated_cost) : '',
      deposit_paid: r.deposit_paid != null ? String(r.deposit_paid) : '',
      payment_methods: [],
      payment_amounts: { cash: '', card: '' },
      status: r.status ?? '',
      credit_apply_input: '',
      loyalty_apply_input: '',
      discount_type: (rAny.discount_type as 'fixed' | 'percent') ?? 'fixed',
      discount_value: rAny.discount_value != null ? String(rAny.discount_value) : '',
      lab_fee: rAny.lab_fee != null ? String(rAny.lab_fee) : '',
      outsourced: !!cf.outsourced || Number(rAny.lab_fee) > 0,
      outsourced_phone: cf.outsourced_phone ?? '',
    })
    setEditErrors({})
    setEditPaymentSplitError('')
    setEditOpen(true)
  }

  async function saveEdit() {
    if (!editRepair) return
    // Validate required fields
    const errs: { due_date?: string; estimated_cost?: string; deposit_paid?: string; outsourced_phone?: string } = {}
    // Tyre jobs use scheduled_start/scheduled_end (dispatch slot) instead of a
    // generic due date, so it isn't collected/required for that vertical.
    if (!isTyreShop) {
      // Only a NEWLY chosen date must not be in the past — an older job keeps
      // its original due date, otherwise past jobs could never be edited.
      const originalDue = ((editRepair.custom_fields as any)?.due_date ?? '').slice(0, 10)
      if (!editData.due_date) errs.due_date = 'Due date is required.'
      else if (editData.due_date !== originalDue && editData.due_date < new Date().toISOString().split('T')[0]) errs.due_date = 'Due date cannot be in the past.'
    }
    const costVal = parseFloat(editData.estimated_cost)
    if (editData.estimated_cost.trim() === '' || isNaN(costVal) || costVal < 0)
      errs.estimated_cost = 'Total Repair Charges is required and must be a valid amount.'
    const depositVal = parseFloat(editData.deposit_paid)
    if (editData.deposit_paid.trim() === '' || isNaN(depositVal) || depositVal < 0)
      errs.deposit_paid = 'Deposit is required and must be a valid amount.'
    else if (depositVal < (editRepair.deposit_paid ?? 0) - 0.005)
      errs.deposit_paid = `£${(editRepair.deposit_paid ?? 0).toFixed(2)} is already paid and can't be lowered here. To give money back, mark the job Refunded.`
    if (isTyreShop && editData.outsourced && !editData.outsourced_phone.trim())
      errs.outsourced_phone = 'Enter the phone number of who this job is outsourced to.'
    if (Object.keys(errs).length > 0) { setEditErrors(errs); return }
    setEditErrors({})

    const editDelta = Math.max(0, depositVal - (editRepair.deposit_paid ?? 0))
    const editSplits = buildPaymentSplits(editData.payment_methods, editData.payment_amounts, editData.credit_apply_input, editData.loyalty_apply_input, editLoyaltyRate)
    if (editSplits.length > 0 && Math.abs(paymentSplitTotal(editSplits) - editDelta) >= 0.01) {
      setEditPaymentSplitError(`Payment split amounts (£${paymentSplitTotal(editSplits).toFixed(2)}) must add up to the new payment (£${editDelta.toFixed(2)}).`)
      return
    }
    setEditPaymentSplitError('')
    setEditSaving(true)
    try {
      const cf = (editRepair.custom_fields as any) ?? {}
      const res = await fetch(`/api/repairs/${editRepair.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          estimated_cost: editData.estimated_cost === '' ? null : parseFloat(editData.estimated_cost),
          deposit_paid: editData.deposit_paid === '' ? 0 : parseFloat(editData.deposit_paid),
          discount_type: editData.discount_type,
          discount_value: parseFloat(editData.discount_value) || 0,
          discount_amount: (() => {
            const gross = parseFloat(editData.estimated_cost) || 0
            const raw = editData.discount_type === 'percent' ? gross * ((parseFloat(editData.discount_value) || 0) / 100) : (parseFloat(editData.discount_value) || 0)
            return Math.max(0, Math.min(gross, raw))
          })(),
          lab_fee: parseFloat(editData.lab_fee) || 0,
          status: editData.status || undefined,
          custom_fields: {
            ...cf,
            due_date: editData.due_date || null,
            ...(isTyreShop ? { outsourced: editData.outsourced || undefined, outsourced_phone: editData.outsourced_phone.trim() || null } : {}),
            payment_method: editData.payment_methods.length === 1 ? editData.payment_methods[0] : editData.payment_methods.length > 1 ? 'split' : (cf.payment_method ?? null),
          },
          store_credit_applied: editData.payment_methods.includes('store_credit') ? (parseFloat(editData.credit_apply_input) || 0) : undefined,
          loyalty_points_applied: editData.payment_methods.includes('loyalty_points') ? (parseInt(editData.loyalty_apply_input) || 0) : undefined,
          payment_splits: editSplits,
        }),
      })
      
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        throw new Error(errorData.error?.message || 'Failed to update repair')
      }

      const j = await res.json().catch(() => ({}))
      toast.success('Repair job updated successfully.')
      if (j.data?.credit_apply_warning) toast.error(j.data.credit_apply_warning)
      setEditOpen(false)
      fetchRepairs()
      invalidateStats()
    } catch (err: any) {
      console.error('Save edit error:', err)
      toast.error(err.message || 'An error occurred while saving.')
    } finally {
      setEditSaving(false)
    }
  }

  function openModal() {
    setEditingJob(null)
    setModalStep(1)
    setSelectedCustomer(null)
    setNewCust(EMPTY_NEW_CUST)
    setJobData(EMPTY_JOB)
    setShowDiscount(false)
    setSelectedVehicle(null)
    setFitterConflict(null)
    setStep1Error('')
    setPhoneError('')
    setChargesError('')
    setPaymentSplitError('')
    setDeviceError('')
    setDispatchError('')
    setCustSuggestions([])
    setShowSuggestions(null)
    setRepairParts([])
    setPartQuery('')
    setPartResults([])
    setShowPartDrop(false)
    setQuickPartPrice('')
    setQuickPartCost('')
    setRetailCategoryId('')
    setCategoryAttrs([])
    setItemAttributes({})
    setModalOpen(true)
    // Pre-fetch recent customers so the dropdown is instant on focus
    if (recentCustCache.current.length === 0) {
      fetch('/api/customers?limit=6&sort=created_at')
        .then((r) => r.json())
        .then((j) => { recentCustCache.current = j.data ?? [] })
        .catch(() => {})
    }
  }

  // Open the SAME form used to book a job, pre-filled with everything saved
  // on it, so any detail can be changed after booking.
  async function openEditFull(r: Pick<RepairRow, 'id'>) {
    setLoadingEditId(r.id)
    try {
      const res = await fetch(`/api/repairs/${r.id}`)
      const j = await res.json()
      const d = j.data
      if (!res.ok || !d) throw new Error(j?.error?.message ?? 'Could not load this job')
      openModal()
      const cf = (d.custom_fields ?? {}) as Record<string, any>
      const items = (d.repair_items ?? []) as any[]
      const parts: RepairLineItem[] = items.map((it) => ({
        tempId: it.id,
        existing_id: it.id,
        product_id: it.product_id ?? null,
        variant_id: it.variant_id ?? null,
        name: it.name,
        qty: Number(it.quantity) || 1,
        unit_price: Number(it.unit_price) || 0,
        unit_cost: Number(it.unit_cost) || 0,
        max_stock: null,
        discount_type: (it.discount_type ?? 'fixed') as 'fixed' | 'percent',
        discount_value: Number(it.discount_value ?? it.discount_amount ?? 0) || 0,
        is_extra: !it.product_id,
      }))
      const partsNet = parts.reduce((sum, p) => sum + lineNetTotal(p.qty, p.unit_price, p.discount_type, p.discount_value), 0)
      const est = Number(d.estimated_cost ?? 0)
      const discVal = Number(d.discount_value ?? 0)

      if (d.customers && d.customer_id) {
        const c = { id: d.customer_id, ...d.customers } as SelectedCustomer
        setSelectedCustomer(c)
        setNewCust({
          first_name: [c.first_name, c.last_name].filter(Boolean).join(' '),
          last_name: '',
          business_name: c.business_name ?? '',
          email: c.email ?? '',
          phone: c.phone ?? '',
          address: c.address ?? '',
        })
      }
      if (d.vehicles && d.vehicle_id) setSelectedVehicle({ id: d.vehicle_id, ...d.vehicles })
      setRepairParts(parts)
      setShowDiscount(discVal > 0)
      if (cf.item_attributes) setItemAttributes(cf.item_attributes as Record<string, string>)
      setJobData({
        ...EMPTY_JOB,
        device_type: d.device_type ?? '',
        device_brand: d.device_brand ?? '',
        device_model: d.device_model ?? '',
        imei: d.serial_number ?? cf.imei ?? '',
        faults: String(d.issue ?? '').split(/,\s*/).map((x: string) => x.trim()).filter(Boolean),
        job_fee: d.estimated_cost != null ? Math.max(0, est - partsNet).toFixed(2) : '',
        estimated_cost: d.estimated_cost != null ? String(d.estimated_cost) : '',
        deposit_paid: String(d.deposit_paid ?? 0),
        due_date: String(cf.due_date ?? '').slice(0, 10),
        customer_note: cf.customer_note ?? '',
        staff_note: cf.staff_note ?? '',
        status: d.status ?? '',
        assigned_to: d.assigned_to ?? '',
        outsourced: !!cf.outsourced,
        outsourced_phone: cf.outsourced_phone ?? '',
        lab_fee: Number(d.lab_fee) > 0 ? String(d.lab_fee) : '',
        location_notes: d.location_notes ?? '',
        scheduled_start: isoToDatetimeLocal(d.scheduled_start),
        scheduled_end: isoToDatetimeLocal(d.scheduled_end),
        lock_type: (d.lock_type ?? '') as '' | 'passcode' | 'pattern',
        passcode: d.passcode ?? '',
        price_pending: !!cf.price_pending,
        discount_type: (d.discount_type ?? 'fixed') as 'fixed' | 'percent',
        discount_value: discVal > 0 ? String(discVal) : '',
      })
      setEditingJob({
        id: d.id,
        jobNumber: d.job_number,
        priorDeposit: Number(d.deposit_paid ?? 0),
        status: d.status ?? '',
        customFields: cf,
        customerId: d.customer_id ?? null,
        paidWithCreditOrPoints: Array.isArray(d.payment_splits)
          && d.payment_splits.some((x: { method?: string }) => x?.method === 'store_credit' || x?.method === 'loyalty_points'),
        items: parts.map((p) => ({ id: p.existing_id!, qty: p.qty, unit_price: p.unit_price, unit_cost: p.unit_cost, discount_type: p.discount_type, discount_value: p.discount_value })),
      })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoadingEditId(null)
    }
  }

  // Open the edit form if ?edit=<repairId> is in the URL (the job page's Edit button)
  useEffect(() => {
    const editId = searchParams.get('edit')
    if (editId) {
      openEditFull({ id: editId })
      const newParams = new URLSearchParams(searchParams.toString())
      newParams.delete('edit')
      router.replace(`${pathname}?${newParams.toString()}`)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, pathname, router])

  // Open modal if ?new=true is in the URL
  useEffect(() => {
    if (searchParams.get('new') === 'true') {
      openModal()
      const newParams = new URLSearchParams(searchParams.toString())
      newParams.delete('new')
      router.replace(`${pathname}?${newParams.toString()}`)
    }
  }, [searchParams, pathname, router])

  // Mobile tyre-fitting vertical: advisory-only double-booking check — never
  // blocks saving, just warns so staff can confirm the fitter really is free.
  useEffect(() => {
    if (!isTyreShop || !jobData.assigned_to || jobData.assigned_to.startsWith('pending:') || !jobData.scheduled_start || !jobData.scheduled_end) {
      setFitterConflict(null)
      return
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/repairs/check-conflict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assigned_to: jobData.assigned_to,
            scheduled_start: new Date(jobData.scheduled_start).toISOString(),
            scheduled_end: new Date(jobData.scheduled_end).toISOString(),
          }),
        })
        const json = await res.json()
        setFitterConflict(json.data?.conflict ?? null)
      } catch { /* advisory only — ignore failures */ }
    }, 400)
    return () => clearTimeout(timer)
  }, [isTyreShop, jobData.assigned_to, jobData.scheduled_start, jobData.scheduled_end])

  /** Allow digits, +, spaces, hyphens, parentheses — min 6 digits, max 15 digits (E.164 standard) */
  function validatePhone(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (/[a-zA-Z]/.test(trimmed)) return 'Phone number must not contain letters.'
    const digits = trimmed.replace(/\D/g, '')
    if (digits.length < 6) return 'Phone number is too short (minimum 6 digits).'
    if (digits.length > 15) return 'Phone number is too long (maximum 15 digits).'
    if (!/^[+\d][\d\s\-().]*$/.test(trimmed)) return 'Phone number contains invalid characters.'
    return ''
  }

  async function goToStep2() {
    setStep1Error('')
    setShowSuggestions(null)
    if (selectedCustomer) { setModalStep(2); return }
    if (!newCust.first_name.trim()) { setStep1Error('Customer name is required.'); return }
    const pErr = validatePhone(newCust.phone)
    if (pErr) { setPhoneError(pErr); return }
    setPhoneError('')
    setModalStep(2)
  }

  function triggerCustSearch(q: string, field: 'name' | 'phone' | 'email') {
    if (custSearchRef.current) clearTimeout(custSearchRef.current)
    if (!q.trim() || q.length < 2) { setCustSuggestions([]); setShowSuggestions(null); return }
    setCustSearchLoading(true)
    custSearchRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/customers?search=${encodeURIComponent(q)}&limit=5`)
        const json = await res.json()
        const data = (json.data ?? []) as SelectedCustomer[]
        setCustSuggestions(data)
        setShowSuggestions(data.length > 0 ? field : null)
      } finally {
        setCustSearchLoading(false)
      }
    }, 250)
  }

  function fetchRecentCustomers(field: 'name' | 'phone' | 'email') {
    if (selectedCustomer) return
    // Show cached results instantly
    if (recentCustCache.current.length > 0) {
      setCustSuggestions(recentCustCache.current)
      setShowSuggestions(field)
      return
    }
    // First time — fetch and cache
    fetch('/api/customers?limit=6&sort=created_at')
      .then((r) => r.json())
      .then((j) => {
        const data = (j.data ?? []) as SelectedCustomer[]
        recentCustCache.current = data
        if (data.length > 0) { setCustSuggestions(data); setShowSuggestions(field) }
      })
      .catch(() => {})
  }

  function searchParts(q: string) {
    if (partSearchRef.current) clearTimeout(partSearchRef.current)
    setVariantsFor(null)
    setVariantOptions([])
    if (!q.trim()) { setPartResults([]); setShowPartDrop(false); return }
    setPartSearchLoading(true)
    partSearchRef.current = setTimeout(async () => {
      // Cancel a still-in-flight previous search before firing this one, so a
      // slow older request can't resolve later and overwrite a newer query's
      // results (no debounce-timer clear alone can prevent that once fetch
      // has actually started).
      partSearchAbortRef.current?.abort()
      const ctrl = new AbortController()
      partSearchAbortRef.current = ctrl
      try {
        const params = new URLSearchParams({ branch_id: activeBranch!.id, search: q, limit: '8', skip_count: 'true' })
        const res = await fetch(`/api/products?${params}`, { signal: ctrl.signal })
        const json = await res.json()
        setPartResults(json.data ?? [])
        setShowPartDrop(true)
      } catch (e) {
        if ((e as Error).name !== 'AbortError') throw e
      } finally {
        if (partSearchAbortRef.current === ctrl) setPartSearchLoading(false)
      }
    }, 300)
  }

  // Drill into a variant-parent product's variants — mirrors
  // ProductVariantPicker.loadVariants() (src/components/inventory/product-variant-picker.tsx),
  // inline here instead of a modal so the fast live-search flow (incl. the
  // free-text quick-add row) keeps working unchanged.
  function loadPartVariants(product: { id: string; name: string }) {
    setVariantsFor(product)
    setVariantOptions([])
    setVariantsLoading(true)
    fetch(`/api/products/${product.id}/variants?branch_id=${activeBranch!.id}`)
      .then((r) => r.json())
      .then((j) => setVariantOptions(j.data ?? []))
      .finally(() => setVariantsLoading(false))
  }

  function addPartFromInventory(
    p: { id: string; name: string; selling_price?: number | null; cost_price?: number | null; next_batch_cost?: number | null; on_hand?: number; is_service?: boolean },
    variant?: { id: string; name: string; sku?: string | null; selling_price?: number | null; cost_price?: number | null; stock?: number | null } | null
  ) {
    const maxStock = variant ? (variant.stock ?? 0) : p.is_service ? null : (p.on_hand ?? 0)
    const name = variant ? `${p.name} – ${variant.name}` : p.name
    setRepairParts((prev) => {
      const existing = prev.find((r) => r.product_id === p.id && r.variant_id === (variant?.id ?? null))
      if (existing) {
        const cap = existing.max_stock ?? Infinity
        if (existing.qty >= cap) {
          toast.error(`Only ${cap} in stock for "${existing.name}"`)
          return prev
        }
        return prev.map((r) => r === existing ? { ...r, qty: Math.min(r.qty + 1, cap) } : r)
      }
      if (maxStock !== null && maxStock <= 0) {
        toast.error(`"${name}" is out of stock`)
        return prev
      }
      return [...prev, {
        tempId: Math.random().toString(36).slice(2),
        product_id: p.id,
        variant_id: variant?.id ?? null,
        name,
        qty: 1,
        unit_price: (variant ? variant.selling_price : p.selling_price) ?? 0,
        unit_cost: (variant ? variant.cost_price : (p.next_batch_cost ?? p.cost_price)) ?? 0,
        max_stock: maxStock,
        discount_type: 'fixed',
        discount_value: 0,
      }]
    })
    setPartQuery('')
    setPartResults([])
    setShowPartDrop(false)
    setVariantsFor(null)
    setVariantOptions([])
  }

  function addQuickPart() {
    const rawName = partQuery.trim()
    const size = quickPartTyreSize.trim()
    const name = isTyreShop && size ? `${rawName} — ${size}` : rawName
    const price = parseFloat(quickPartPrice) || 0
    const cost  = parseFloat(quickPartCost)  || 0
    if (!rawName) return
    setRepairParts((prev) => [...prev, {
      tempId: Math.random().toString(36).slice(2),
      product_id: null,
      variant_id: null,
      name,
      qty: 1,
      unit_price: price,
      unit_cost: cost,
      max_stock: null,
      discount_type: 'fixed',
      discount_value: 0,
    }])
    setPartQuery('')
    setQuickPartPrice('')
    setQuickPartCost('')
    setQuickPartTyreSize('')
    setShowPartDrop(false)
  }

  // Tyre-shop preset extra (Wheel Balancing / Valve Replacement / Tyre Disposal).
  // If the business already stocks a matching inventory product/service under
  // this name, use it (so pricing + stock decrement stay in sync with Inventory).
  // Otherwise falls back to a zero-priced ad-hoc line the same way typing a new
  // name into the parts search and quick-adding it already works — staff can
  // fill in the price inline afterwards.
  async function addPresetExtra(name: string) {
    // Always a plain extra — never looked up against or linked to the real
    // product catalog, regardless of whether a product with this name
    // happens to exist (it doesn't need to; an extra has no stock concept).
    const existing = repairParts.find((r) => r.name.toLowerCase() === name.toLowerCase())
    if (existing) {
      setRepairParts((prev) => prev.map((r) => r === existing ? { ...r, qty: r.qty + 1 } : r))
      return
    }
    setRepairParts((prev) => [...prev, {
      tempId: Math.random().toString(36).slice(2),
      product_id: null,
      variant_id: null,
      name,
      qty: 1,
      unit_price: 0,
      unit_cost: 0,
      max_stock: null,
      discount_type: 'fixed',
      discount_value: 0,
      is_extra: true,
    }])
  }

  // Tyre-shop "instant fitter" — creates a real employee (role: Fitter) on the
  // spot from just a typed name, so booking a job never blocks on a trip to
  // the Employees page first. Splits on the first space; a single word is
  // taken as the first name with no surname.
  // Returns a temporary fitter immediately so the picker selects it with no wait;
  // the real employee is created in the background. createRepair() awaits the
  // pending save before submitting, so a job is never saved with a temp id.
  function createInstantFitter(name: string): Promise<EmployeeOption | null> {
    if (!activeBranch) return Promise.resolve(null)
    const [first, ...rest] = name.trim().split(/\s+/)
    const tempId = `pending:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const temp: EmployeeOption = { id: tempId, first_name: first, last_name: rest.join(' ') || null, role: 'Fitter' }

    const save = (async (): Promise<string | null> => {
      try {
        const res = await fetch('/api/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ branch_id: activeBranch.id, first_name: temp.first_name, last_name: temp.last_name, role: 'Fitter' }),
        })
        const json = await res.json()
        if (!res.ok || !json.data?.id) throw new Error(json.error?.message ?? 'Failed to create fitter. Please try again.')
        const real: EmployeeOption = { id: json.data.id, first_name: json.data.first_name, last_name: json.data.last_name ?? null, role: json.data.role ?? 'Fitter' }
        // Swap the temp id for the real one — only if the user hasn't picked someone else meanwhile
        setJobData((p) => (p.assigned_to === tempId ? { ...p, assigned_to: real.id } : p))
        setNewFitterSelection((prev) => (prev?.id === tempId ? real : prev))
        queryClient.invalidateQueries({ queryKey: ['employee-search'] })
        return real.id
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to create fitter. Please try again.')
        setJobData((p) => (p.assigned_to === tempId ? { ...p, assigned_to: '' } : p))
        setNewFitterSelection((prev) => (prev?.id === tempId ? null : prev))
        return null
      }
    })()

    pendingFitters.current.set(tempId, save)
    setNewFitterSelection(temp)
    return Promise.resolve(temp)
  }

  function addNewTyre() {
    const size = newTyreSize.trim()
    if (!size) return
    setRepairParts((prev) => [...prev, {
      tempId: Math.random().toString(36).slice(2),
      product_id: null,
      variant_id: null,
      name: size,
      qty: 1,
      unit_price: parseFloat(newTyrePrice) || 0,
      unit_cost: 0,
      max_stock: null,
      discount_type: 'fixed',
      discount_value: 0,
      is_extra: true,
    }])
    setNewTyreSize('')
    setNewTyrePrice('')
    setShowNewTyre(false)
  }

  function addCustomExtra() {
    const rawName = customExtraName.trim()
    const size = customExtraTyreSize.trim()
    if (!rawName) return
    setRepairParts((prev) => [...prev, {
      tempId: Math.random().toString(36).slice(2),
      product_id: null,
      variant_id: null,
      name: size ? `${rawName} — ${size}` : rawName,
      qty: 1,
      unit_price: parseFloat(customExtraPrice) || 0,
      unit_cost: 0,
      max_stock: null,
      discount_type: 'fixed',
      discount_value: 0,
      is_extra: true,
    }])
    setCustomExtraName('')
    setCustomExtraPrice('')
    setCustomExtraTyreSize('')
    setShowCustomExtra(false)
  }

  function handleCustSuggestionSelect(c: SelectedCustomer) {
    setSelectedCustomer(c)
    setNewCust({
      first_name: [c.first_name, c.last_name].filter(Boolean).join(' '),
      last_name: '',
      business_name: c.business_name ?? '',
      email: c.email ?? '',
      phone: c.phone ?? '',
      address: c.address ?? '',
    })
    setCustSuggestions([])
    setShowSuggestions(null)
    setStep1Error('')
    setPhoneError('')
  }

  async function createRepair() {
    if (!activeBranch) return
    // Device / item / vehicle selection required
    if (isTyreShop) {
      if (!selectedVehicle || !selectedVehicle.registration_number.trim()) {
        setDeviceError('A vehicle is required.')
        return
      }
    } else if (isRetail) {
      if (!jobData.device_type) {
        setDeviceError('Category is required.')
        return
      }
    } else if (!jobData.device_type || !jobData.device_brand || !jobData.device_model) {
      setDeviceError('Device Type, Brand and Model are all required.')
      return
    }
    setDeviceError('')
    if (isTyreShop && (jobData.scheduled_start || jobData.scheduled_end)) {
      const now = nowForDatetimeLocal()
      // Editing an older job: its saved dispatch slot may already be in the past.
      if (!editingJob && jobData.scheduled_start && jobData.scheduled_start < now) {
        setDispatchError('Dispatch start cannot be in the past.')
        return
      }
      if (!editingJob && jobData.scheduled_end && jobData.scheduled_end < now) {
        setDispatchError('Dispatch end cannot be in the past.')
        return
      }
      if (jobData.scheduled_start && jobData.scheduled_end && jobData.scheduled_end < jobData.scheduled_start) {
        setDispatchError('Dispatch end must be after the start time.')
        return
      }
    }
    setDispatchError('')
    if (jobData.faults.length === 0) return
    if (!jobData.price_pending) {
      const totalVal = parseFloat(jobData.estimated_cost)
      if (!jobData.estimated_cost.trim() || isNaN(totalVal) || totalVal < 0) {
        setChargesError('Total Charges is required and must be a valid amount.')
        return
      }
    }
    setChargesError('')

    if (isTyreShop && jobData.outsourced && !jobData.outsourced_phone.trim()) {
      setOutsourcedPhoneError('Enter the phone number of who this job is outsourced to.')
      return
    }
    setOutsourcedPhoneError('')

    const depositVal = parseFloat(jobData.deposit_paid) || 0
    // Editing: money already taken is in the payment ledger and can't be
    // reduced here (that's a Refund); only the NEW amount needs a method.
    if (editingJob && depositVal < editingJob.priorDeposit - 0.005) {
      setPaymentSplitError(`£${editingJob.priorDeposit.toFixed(2)} is already paid and can't be lowered here. To give money back, mark the job Refunded.`)
      return
    }
    const paymentDueNow = editingJob ? Math.max(0, depositVal - editingJob.priorDeposit) : depositVal
    const splits = defaultSingleTender(
      buildPaymentSplits(jobData.payment_methods, jobData.payment_amounts, jobData.credit_apply_input, jobData.loyalty_apply_input, loyaltyRate),
      jobData.payment_methods, paymentDueNow,
    )
    if (!jobData.price_pending && paymentDueNow > 0.005 && splits.length === 0) {
      setPaymentSplitError(`Choose how the customer paid the £${paymentDueNow.toFixed(2)} (Cash, Card…) so it shows in the till and reports.`)
      return
    }
    if (splits.length > 0 && Math.abs(paymentSplitTotal(splits) - paymentDueNow) >= 0.01) {
      setPaymentSplitError(`Payment split amounts (£${paymentSplitTotal(splits).toFixed(2)}) must add up to the ${editingJob ? 'new payment' : 'deposit'} (£${paymentDueNow.toFixed(2)}).`)
      return
    }
    setPaymentSplitError('')
    setSubmitting(true)

    let assignedTo: string | null = jobData.assigned_to || null
    if (assignedTo?.startsWith('pending:')) {
      const realId = await pendingFitters.current.get(assignedTo)
      if (!realId) {
        toast.error('The new fitter could not be saved — pick or add the fitter again before creating the job.')
        setSubmitting(false)
        return
      }
      assignedTo = realId
    }

    let customerId = selectedCustomer?.id ?? null

    // Create new customer if no existing customer was selected
    if (!customerId) {
      const custRes = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: newCust.first_name.trim(),
          last_name: newCust.last_name.trim() || null,
          business_name: newCust.business_name.trim() || null,
          email: newCust.email.trim() || null,
          phone: newCust.phone.trim() || null,
          address: newCust.address.trim() || null,
          branch_id: activeBranch.id,
        }),
      })
      const custJson = await custRes.json()
      if (!custRes.ok || !custJson.data?.id) {
        const errMsg = typeof custJson.error === 'string' ? custJson.error : (custJson.error?.message ?? 'Failed to create customer. Please try again.')
        toast.error(errMsg)
        setSubmitting(false)
        return
      }
      customerId = custJson.data.id
    }

    // Mobile tyre-fitting vertical: resolve the vehicle — create it now if the
    // staff picked "new vehicle" rather than an existing one on file.
    let vehicleId = selectedVehicle?.id ?? null
    if (isTyreShop && selectedVehicle && !vehicleId) {
      const vehRes = await fetch('/api/vehicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          registration_number: selectedVehicle.registration_number,
          make: selectedVehicle.make || null,
          model: selectedVehicle.model || null,
          colour: selectedVehicle.colour || null,
          tyre_size: selectedVehicle.tyre_size || null,
          notes: selectedVehicle.notes || null,
        }),
      })
      const vehJson = await vehRes.json()
      if (!vehRes.ok || !vehJson.data?.id) {
        toast.error(vehJson.error?.message ?? 'Failed to save vehicle. Please try again.')
        setSubmitting(false)
        return
      }
      vehicleId = vehJson.data.id
    }

    const total = parseFloat(jobData.estimated_cost) || 0
    const deposit = parseFloat(jobData.deposit_paid) || 0
    const faultText = jobData.faults.join(', ')
    const jobFeeVal = parseFloat(jobData.job_fee) || 0
    const discountValueVal = parseFloat(jobData.discount_value) || 0
    const { discountAmount } = computeJobTotal(jobFeeVal, repairParts, jobData.discount_type, discountValueVal)

    if (editingJob) {
      const newTotal = Math.max(0, total - discountAmount)
      if (!jobData.price_pending && deposit - newTotal > 0.005 && !window.confirm(
        `The customer has paid £${deposit.toFixed(2)}, but the new total is £${newTotal.toFixed(2)}. ` +
        `You'll owe them £${(deposit - newTotal).toFixed(2)}. Save anyway?`
      )) {
        setSubmitting(false)
        return
      }
      await saveEditedJob({ customerId, vehicleId, assignedTo, total, deposit, faultText, discountValueVal, discountAmount, splits })
      setSubmitting(false)
      return
    }

    const res = await fetch('/api/repairs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch_id: activeBranch.id,
        customer_id: customerId,
        issue: faultText,
        device_type: isTyreShop ? null : (jobData.device_type || null),
        device_brand: isTyreShop ? null : (jobData.device_brand || null),
        device_model: isTyreShop ? null : (jobData.device_model || jobData.device_name || null),
        serial_number: jobData.imei || null,
        vehicle_id: isTyreShop ? vehicleId : undefined,
        location_notes: isTyreShop ? (jobData.location_notes || null) : undefined,
        scheduled_start: isTyreShop ? (jobData.scheduled_start ? new Date(jobData.scheduled_start).toISOString() : null) : undefined,
        scheduled_end: isTyreShop ? (jobData.scheduled_end ? new Date(jobData.scheduled_end).toISOString() : null) : undefined,
        estimated_cost: total || null,
        deposit_paid: deposit,
        discount_type: jobData.discount_type,
        discount_value: discountValueVal,
        discount_amount: discountAmount,
        assigned_to: assignedTo,
        lab_fee: isTyreShop ? parseFloat(jobData.lab_fee) || 0 : undefined,
        status: jobData.status || undefined,
        lock_type: jobData.lock_type || null,
        passcode: jobData.passcode.trim() || null,
        store_credit_applied: jobData.payment_methods.includes('store_credit') ? (parseFloat(jobData.credit_apply_input) || 0) : undefined,
        loyalty_points_applied: jobData.payment_methods.includes('loyalty_points') ? (parseInt(jobData.loyalty_apply_input) || 0) : undefined,
        payment_splits: splits,
        custom_fields: {
          imei: jobData.imei || null,
          due_date: jobData.due_date || null,
          customer_note: jobData.customer_note || null,
          staff_note: jobData.staff_note || null,
          ...(isTyreShop && jobData.outsourced ? { outsourced: true, outsourced_phone: jobData.outsourced_phone.trim() } : {}),
          price_pending: jobData.price_pending || undefined,
          payment_method: jobData.payment_methods.length === 1 ? jobData.payment_methods[0] : jobData.payment_methods.length > 1 ? 'split' : null,
          ...(isRetail && Object.keys(itemAttributes).length > 0 ? { item_attributes: itemAttributes } : {}),
        },
        parts: repairParts.map((p) => ({
          product_id: p.product_id,
          variant_id: p.variant_id,
          name: p.name,
          quantity: p.qty,
          unit_cost: p.unit_cost,
          unit_price: p.unit_price,
          discount_type: p.discount_type,
          discount_value: p.discount_value,
          discount_amount: lineDiscountAmount(p.qty, p.unit_price, p.discount_type, p.discount_value),
          is_extra: p.is_extra ?? false,
        })),
      }),
    })

    if (res.ok) {
      const j = await res.json().catch(() => ({}))
      setModalOpen(false)
      setPage(0)
      queryClient.invalidateQueries({ queryKey: repairsBaseKey })
      invalidateStats()
      if (repairParts.length > 0) {
        // Repair creation deducts part stock server-side (deduct_repair_parts RPC);
        // refresh inventory so the stock cards reflect the new quantities.
        queryClient.invalidateQueries({ queryKey: ['inventory-stats'] })
        queryClient.invalidateQueries({ queryKey: ['inventory'] })
      }
      if (j.data?.credit_apply_warning) toast.error(j.data.credit_apply_warning)
      // Auto-open the invoice modal (in "just created" mode) instead of a
      // plain toast, so staff can immediately Print/Email/WhatsApp it — the
      // banner inside is the success signal. Built from data already in
      // scope (POST response + the customer form state) — no extra GET.
      const custInfo = selectedCustomer
        ? { first_name: selectedCustomer.first_name, last_name: selectedCustomer.last_name, phone: selectedCustomer.phone, email: selectedCustomer.email }
        : { first_name: newCust.first_name, last_name: newCust.last_name || null, phone: newCust.phone || null, email: newCust.email || null }
      setSelectedInvoiceRepair({ id: j.data?.id, job_number: j.data?.job_number, customers: custInfo } as unknown as RepairRow)
      setJustCreatedInvoice(true)
      setInvoiceModalOpen(true)
    } else {
      const j = await res.json().catch(() => ({}))
      const errMsg = typeof j.error === 'string' ? j.error : (j.error?.message ?? 'Failed to create repair. Please try again.')
      toast.error(errMsg)
    }
    setSubmitting(false)
  }

  // Edit mode save: parts first (stock moves per line via the parts endpoints,
  // never billed separately — the form's total is the price), then one PATCH
  // with every field. The server logs each change to the job's history.
  async function saveEditedJob(v: {
    customerId: string | null; vehicleId: string | null; assignedTo: string | null
    total: number; deposit: number; faultText: string
    discountValueVal: number; discountAmount: number
    splits: ReturnType<typeof buildPaymentSplits>
  }) {
    if (!editingJob) return
    const job = editingJob
    const errorOf = async (res: Response, fallback: string) => {
      const j = await res.json().catch(() => ({}))
      return typeof j.error === 'string' ? j.error : (j.error?.message ?? fallback)
    }

    // Checks the server would also make, done first so nothing is half-saved.
    if (v.customerId !== job.customerId && job.paidWithCreditOrPoints) {
      toast.error("This job was paid with store credit or loyalty points, so its customer can't be changed.")
      return
    }
    if (String(job.status).toLowerCase().trim() === 'refunded' && v.deposit > job.priorDeposit + 0.005) {
      toast.error('This job was refunded. Take new payments on a new job.')
      return
    }

    // ── Parts diff ──
    // Removed line            → DELETE (stock + cost layer go back)
    // Quantity changed        → DELETE + POST (stock moves for the real qty)
    // Price/discount/cost only → PATCH in place (no stock movement)
    // New line                → POST (stock taken, FIFO cost frozen)
    // Never billed separately: the form's total is saved in the PATCH below.
    const original = new Map(job.items.map((i) => [i.id, i]))
    const kept = new Set<string>()
    const toRemove: string[] = []
    const toAdd: RepairLineItem[] = []
    const toUpdate: RepairLineItem[] = []
    for (const p of repairParts) {
      if (!p.existing_id) { toAdd.push(p); continue }
      const o = original.get(p.existing_id)
      if (!o) { toAdd.push({ ...p, existing_id: undefined }); continue }
      kept.add(p.existing_id)
      if (o.qty !== p.qty) { toRemove.push(p.existing_id); toAdd.push(p); continue }
      if (o.unit_price !== p.unit_price || o.discount_type !== p.discount_type
          || o.discount_value !== p.discount_value || o.unit_cost !== p.unit_cost) toUpdate.push(p)
    }
    for (const id of original.keys()) if (!kept.has(id)) toRemove.push(id)

    let partsChanged = false
    // A step failed after earlier ones were saved: reload the job so the form
    // shows what is really on it now, instead of re-sending stale changes.
    const failAfterPartial = async (msg: string) => {
      toast.error(msg)
      if (partsChanged) {
        queryClient.invalidateQueries({ queryKey: repairsBaseKey })
        queryClient.invalidateQueries({ queryKey: ['repair-detail', job.id] })
        await openEditFull({ id: job.id })
        toast.message('Some part changes were saved. The form now shows the job as it is.')
      }
    }

    for (const p of toUpdate) {
      const res = await fetch(`/api/repairs/${job.id}/parts/${p.existing_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unit_price: p.unit_price, discount_type: p.discount_type, discount_value: p.discount_value, unit_cost: p.unit_cost }),
      })
      if (!res.ok) { await failAfterPartial(await errorOf(res, `Failed to update ${p.name}.`)); return }
      partsChanged = true
    }
    for (const itemId of toRemove) {
      const res = await fetch(`/api/repairs/${job.id}/parts/${itemId}?remove_from_bill=false`, { method: 'DELETE' })
      if (!res.ok) { await failAfterPartial(await errorOf(res, 'Failed to remove a part.')); return }
      partsChanged = true
    }
    for (const p of toAdd) {
      const res = await fetch(`/api/repairs/${job.id}/parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_id: p.product_id,
          variant_id: p.variant_id,
          name: p.name,
          quantity: p.qty,
          unit_price: p.unit_price,
          discount_type: p.discount_type,
          discount_value: p.discount_value,
          add_to_bill: false,
          // Only used for lines without stock; stocked parts take FIFO cost.
          unit_cost: p.product_id ? null : p.unit_cost,
        }),
      })
      if (!res.ok) { await failAfterPartial(await errorOf(res, `Failed to add ${p.name}.`)); return }
      partsChanged = true
    }

    // ── Job fields ──
    const cf = job.customFields
    const res = await fetch(`/api/repairs/${job.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: v.customerId,
        issue: v.faultText,
        device_type: isTyreShop ? null : (jobData.device_type || null),
        device_brand: isTyreShop ? null : (jobData.device_brand || null),
        device_model: isTyreShop ? null : (jobData.device_model || jobData.device_name || null),
        serial_number: jobData.imei || null,
        ...(isTyreShop ? {
          vehicle_id: v.vehicleId,
          location_notes: jobData.location_notes || null,
          scheduled_start: jobData.scheduled_start ? new Date(jobData.scheduled_start).toISOString() : null,
          scheduled_end: jobData.scheduled_end ? new Date(jobData.scheduled_end).toISOString() : null,
        } : {}),
        estimated_cost: v.total || null,
        deposit_paid: v.deposit,
        discount_type: jobData.discount_type,
        discount_value: v.discountValueVal,
        discount_amount: v.discountAmount,
        assigned_to: v.assignedTo,
        lab_fee: parseFloat(jobData.lab_fee) || 0,
        ...(jobData.status && jobData.status !== job.status ? { status: jobData.status } : {}),
        lock_type: jobData.lock_type || null,
        passcode: jobData.passcode.trim() || null,
        store_credit_applied: jobData.payment_methods.includes('store_credit') ? (parseFloat(jobData.credit_apply_input) || 0) : undefined,
        loyalty_points_applied: jobData.payment_methods.includes('loyalty_points') ? (parseInt(jobData.loyalty_apply_input) || 0) : undefined,
        payment_splits: v.splits,
        custom_fields: {
          ...cf,
          imei: jobData.imei || null,
          due_date: jobData.due_date || null,
          customer_note: jobData.customer_note || null,
          staff_note: jobData.staff_note || null,
          ...(isTyreShop ? { outsourced: jobData.outsourced || undefined, outsourced_phone: jobData.outsourced ? jobData.outsourced_phone.trim() : null } : {}),
          price_pending: jobData.price_pending || undefined,
          payment_method: jobData.payment_methods.length === 1 ? jobData.payment_methods[0] : jobData.payment_methods.length > 1 ? 'split' : (cf.payment_method ?? null),
          ...(isRetail && Object.keys(itemAttributes).length > 0 ? { item_attributes: itemAttributes } : {}),
        },
      }),
    })
    if (!res.ok) { await failAfterPartial(await errorOf(res, 'Failed to save changes.')); return }

    const j = await res.json().catch(() => ({}))
    if (j.data?.credit_apply_warning) toast.error(j.data.credit_apply_warning)
    toast.success(`Job ${job.jobNumber} updated.`)
    setModalOpen(false)
    setEditingJob(null)
    queryClient.invalidateQueries({ queryKey: repairsBaseKey })
    queryClient.invalidateQueries({ queryKey: ['repair-detail', job.id] })
    invalidateStats()
    if (partsChanged) {
      queryClient.invalidateQueries({ queryKey: ['inventory-stats'] })
      queryClient.invalidateQueries({ queryKey: ['inventory'] })
    }
  }

  // ── Inline Creators for Device Catalogue (Optimistic / Fire-and-forget) ──
  async function createDeviceType(name: string) {
    if (!activeBranch) return
    setJobData((p) => ({ ...p, device_type: name, device_brand: '', device_model: '' }))
    // Optimistically add to types list (id unknown until API responds)
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old || old.types.includes(name)) return old
      return { ...old, types: [...old.types, name] }
    })
    const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
    try {
      const res = await fetch('/api/services/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug, display_order: 0, show_on_pos: true, retail_margin: 0 }),
      })
      if (res.ok) {
        const json = await res.json()
        const newId = json.data?.id
        if (newId) {
          // Persist the real DB id into typeIdMap so brand creation can link to it
          queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
            if (!old) return old
            return { ...old, typeIdMap: { ...old.typeIdMap, [name]: newId } }
          })
        } else {
          queryClient.invalidateQueries({ queryKey: ['device-data'] })
        }
      }
    } catch { /* fire-and-forget */ }
  }

  async function createDeviceBrand(name: string) {
    if (!activeBranch) return
    // Capture current type before any async gap
    const deviceType = jobData.device_type
    setJobData((p) => ({ ...p, device_brand: name, device_model: '' }))
    // Optimistically add brand + raw type→brand association
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old || old.brands.includes(name)) return old
      const newRaw = deviceType
        ? [...old.raw, { device_type: deviceType, device_brand: name, device_model: null }]
        : old.raw
      return { ...old, brands: [...old.brands, name], raw: newRaw }
    })
    const categoryId = deviceType ? (deviceData.typeIdMap ?? {})[deviceType] : undefined
    try {
      const res = await fetch('/api/services/manufacturers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, ...(categoryId ? { category_id: categoryId } : {}) }),
      })
      if (res.ok) {
        const json = await res.json()
        const newId = json.data?.id
        if (newId) {
          // Persist the real DB id into brandIdMap so model creation can link to it
          queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
            if (!old) return old
            return { ...old, brandIdMap: { ...old.brandIdMap, [name]: newId } }
          })
        } else {
          queryClient.invalidateQueries({ queryKey: ['device-data'] })
        }
      }
    } catch { /* fire-and-forget */ }
  }

  function createDeviceModel(name: string) {
    if (!activeBranch) return
    const deviceBrand = jobData.device_brand
    const deviceType  = jobData.device_type
    setJobData((p) => ({ ...p, device_model: name }))
    // Optimistically add model + raw brand→model association
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old || old.models.includes(name)) return old
      const newRaw = [...old.raw, { device_type: deviceType || null, device_brand: deviceBrand || null, device_model: name }]
      return { ...old, models: [...old.models, name], raw: newRaw }
    })
    if (deviceBrand) {
      const manufacturerId = (deviceData.brandIdMap ?? {})[deviceBrand]
      const categoryId     = deviceType ? (deviceData.typeIdMap ?? {})[deviceType] : undefined
      if (manufacturerId) {
        fetch('/api/services/devices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            manufacturer_id: manufacturerId,
            ...(categoryId ? { category_id: categoryId } : {}),
          }),
        }).then(res => {
          if (res.ok) queryClient.invalidateQueries({ queryKey: ['device-data'] })
        }).catch(() => {})
      }
    }
  }

  // ── Rename/Delete for Device Catalogue (Type/Brand/Model) ──────────────────
  async function renameDeviceType(oldName: string, newName: string) {
    if (!activeBranch) return false
    const id = (deviceData.typeIdMap ?? {})[oldName]
    if (!id) { toast.error('Could not find this type to rename.'); return false }
    const res = await fetch(`/api/services/categories/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to rename this (requires manager access)." : 'Failed to rename type. Please try again.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return {
        ...old,
        types: old.types.map(v => v === oldName ? newName : v),
        raw: old.raw.map(r => r.device_type === oldName ? { ...r, device_type: newName } : r),
      }
    })
    if (jobData.device_type === oldName) setJobData((p) => ({ ...p, device_type: newName }))
    toast.success('Type renamed.')
  }

  async function deleteDeviceType(name: string) {
    if (!activeBranch) return false
    const id = (deviceData.typeIdMap ?? {})[name]
    if (!id) { toast.error('Could not find this type to delete.'); return false }
    const res = await fetch(`/api/services/categories/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to delete this (requires manager access)." : 'Failed to delete type. It may still be in use.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return { ...old, types: old.types.filter(v => v !== name) }
    })
    if (jobData.device_type === name) setJobData((p) => ({ ...p, device_type: '', device_brand: '', device_model: '' }))
    toast.success('Type deleted.')
  }

  async function renameDeviceBrand(oldName: string, newName: string) {
    if (!activeBranch) return false
    const id = (deviceData.brandIdMap ?? {})[oldName]
    if (!id) { toast.error('Could not find this brand to rename.'); return false }
    const res = await fetch(`/api/services/manufacturers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to rename this (requires manager access)." : 'Failed to rename brand. Please try again.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return {
        ...old,
        brands: old.brands.map(v => v === oldName ? newName : v),
        raw: old.raw.map(r => r.device_brand === oldName ? { ...r, device_brand: newName } : r),
      }
    })
    if (jobData.device_brand === oldName) setJobData((p) => ({ ...p, device_brand: newName }))
    toast.success('Brand renamed.')
  }

  async function deleteDeviceBrand(name: string) {
    if (!activeBranch) return false
    const id = (deviceData.brandIdMap ?? {})[name]
    if (!id) { toast.error('Could not find this brand to delete.'); return false }
    const res = await fetch(`/api/services/manufacturers/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to delete this (requires manager access)." : 'Failed to delete brand. It may still be in use.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return { ...old, brands: old.brands.filter(v => v !== name) }
    })
    if (jobData.device_brand === name) setJobData((p) => ({ ...p, device_brand: '', device_model: '' }))
    toast.success('Brand deleted.')
  }

  async function renameDeviceModel(oldName: string, newName: string) {
    if (!activeBranch) return false
    const id = (deviceData.modelIdMap ?? {})[oldName]
    if (!id) { toast.error('Could not find this model to rename.'); return false }
    const res = await fetch(`/api/services/devices/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to rename this (requires manager access)." : 'Failed to rename model. Please try again.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return {
        ...old,
        models: old.models.map(v => v === oldName ? newName : v),
        raw: old.raw.map(r => r.device_model === oldName ? { ...r, device_model: newName } : r),
      }
    })
    if (jobData.device_model === oldName) setJobData((p) => ({ ...p, device_model: newName }))
    toast.success('Model renamed.')
  }

  async function deleteDeviceModel(name: string) {
    if (!activeBranch) return false
    const id = (deviceData.modelIdMap ?? {})[name]
    if (!id) { toast.error('Could not find this model to delete.'); return false }
    const res = await fetch(`/api/services/devices/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      toast.error(res.status === 403 ? "You don't have permission to delete this (requires manager access)." : 'Failed to delete model. It may still be in use.')
      return false
    }
    queryClient.setQueryData<DeviceData>(['device-data', activeBranch.id], (old) => {
      if (!old) return old
      return { ...old, models: old.models.filter(v => v !== name) }
    })
    if (jobData.device_model === name) setJobData((p) => ({ ...p, device_model: '' }))
    toast.success('Model deleted.')
  }

  // All statuses come from DB — no hardcoded fallbacks
  const allStatusOptions = customStatuses.map((cs) => ({ value: cs.name, label: formatStatus(cs.name), color: cs.color }))

  // Map status name → color for badge rendering (case-insensitive)
  const statusColorMap = Object.fromEntries(customStatuses.map((cs) => [cs.name.toLowerCase(), cs.color]))

  const columns: ColumnDef<RepairRow>[] = [
    {
      accessorKey: 'job_number', header: 'Job #', cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Link href={`/repairs/${row.original.id}`} className="font-mono text-sm font-semibold text-primary hover:underline hover:text-primary transition-colors whitespace-nowrap">
            {row.original.job_number}
          </Link>
          {row.original.is_rush && <span className="inline-flex items-center rounded-full bg-orange-500/10 px-2 py-0.5 text-xs font-medium text-orange-600" title="Rush Job">Rush</span>}
        </div>
      )
    },
    {
      accessorKey: 'customers', header: 'Customer', cell: ({ getValue }) => {
        const c = getValue() as RepairRow['customers']
        return c ? `${c.first_name} ${c.last_name ?? ''}` : '—'
      }
    },
    {
      id: 'customer_phone', header: 'Phone', cell: ({ row }) => {
        const c = row.original.customers
        return c?.phone ? (
          <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()} className="text-xs text-primary hover:underline whitespace-nowrap">{c.phone}</a>
        ) : '—'
      }
    },
    {
      id: 'customer_email', header: 'Email', cell: ({ row }) => {
        const c = row.original.customers
        return c?.email ? (
          <a href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()} className="text-xs text-primary hover:underline max-w-[160px] truncate block">{c.email}</a>
        ) : '—'
      }
    },
    ...(isTyreShop ? [
      {
        id: 'vehicle', header: 'Vehicle', cell: ({ row }: { row: { original: RepairRow } }) => row.original.vehicles?.registration_number?.toUpperCase() || '—'
      },
      {
        id: 'assigned_to', header: 'Fitter', cell: ({ row }: { row: { original: RepairRow } }) => {
          const e = row.original.employees
          if (!e) return <span className="text-outline">Unassigned</span>
          return <span className="text-xs text-on-surface-variant">{e.first_name} {e.last_name ?? ''}</span>
        }
      },
    ] as ColumnDef<RepairRow>[] : [
      {
        accessorKey: 'device_type', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—'
      },
      {
        accessorKey: 'device_brand', header: 'Brand', cell: ({ getValue }) => (getValue() as string) || '—'
      },
      {
        accessorKey: 'device_model', header: 'Model', cell: ({ getValue }) => (getValue() as string) || '—'
      },
    ] as ColumnDef<RepairRow>[]),
    {
      accessorKey: 'issue', header: 'Fault', size: 180,
      cell: ({ getValue }) => {
        const v = getValue() as string
        if (!v || v.toLowerCase() === 'not specified') return <span className="text-outline">—</span>
        return (
          <span className="inline-block max-w-[170px] rounded-full bg-surface-container px-2.5 py-0.5 text-xs font-medium leading-snug text-on-surface-variant break-words whitespace-normal">
            {v}
          </span>
        )
      }
    },
    {
      accessorKey: 'status', header: 'Status', size: 140, cell: ({ getValue, row }) => {
        const s = getValue() as string
        const customColor = statusColorMap[s.toLowerCase()]
        return (
          <div className="relative group inline-block">
            <select
              value={s}
              onChange={(e) => {
                e.stopPropagation()
                handleStatusChange(row.original.id, e.target.value)
              }}
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            >
              {allStatusOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <span
              className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium transition-all group-hover:ring-2 group-hover:ring-offset-2 group-hover:ring-primary/30 ${repairStatusChip(s)}`}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" style={customColor ? { backgroundColor: customColor } : undefined} />
              {formatStatus(s)}
              <ChevronDown className="h-3 w-3 opacity-70" />
            </span>
          </div>
        )
      }
    },
    isTyreShop ? {
      id: 'scheduled', header: 'Scheduled', size: 130, cell: ({ row }: { row: { original: RepairRow } }) => {
        const start = row.original.scheduled_start
        if (!start) return '—'
        const s = new Date(start)
        const end = row.original.scheduled_end ? new Date(row.original.scheduled_end) : null
        const time = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
        const date = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
        // A dispatch slot spanning past midnight (e.g. a late job booked from
        // 7 Aug into 8 Aug) needs both dates shown — otherwise it looks like a
        // same-day booking that just happens to end "before" it starts.
        const spansDays = !!end && s.toDateString() !== end.toDateString()
        return (
          <div className="text-[11px] leading-tight">
            <div className="font-semibold text-on-surface">
              {spansDays ? `${date(s)} – ${date(end!)}` : date(s)}
            </div>
            <div className="text-on-surface-variant">{time(s)}{end ? `–${time(end)}` : ''}</div>
          </div>
        )
      }
    } : {
      id: 'due_date', header: 'Due Date', size: 120, cell: ({ row }) => {
        const cf = (row.original.custom_fields as any) ?? {}
        if (!cf.due_date) return '—'
        const d = new Date(cf.due_date)
        return (
          <div className="text-[11px] leading-tight">
            <div className="font-semibold text-on-surface">
              {d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
            </div>
            <div className="text-on-surface-variant">{d.getFullYear()}</div>
          </div>
        )
      }
    },
    {
      accessorKey: 'actual_cost', header: 'Cost', cell: ({ getValue, row }) => {
        const v = getValue() as number | null
        if (v) return formatCurrency(v)
        const est = row.original.estimated_cost
        if (!est) return '—'
        const net = Math.max(0, est - (((row.original as any).discount_amount ?? 0)))
        return `~${formatCurrency(net)}`
      }
    },
    {
      // Derived, not stored — deposit_paid is a running cumulative total paid
      // to date (repair.controller.ts treats every update's deposit_paid as
      // the new total, not a delta), so Paid/Partial/Unpaid falls straight
      // out of comparing it to the same net total the Cost column shows.
      id: 'payment_status', header: 'Payment', size: 100, cell: ({ row }: { row: { original: RepairRow } }) => {
        const r = row.original
        const total = r.actual_cost ?? (r.estimated_cost ? Math.max(0, r.estimated_cost - ((r as any).discount_amount ?? 0)) : null)
        if (total == null) return '—'
        const paid = r.deposit_paid ?? 0
        const status = paid <= 0 ? 'Unpaid' : paid >= total - 0.01 ? 'Paid' : 'Partial'
        const styles: Record<string, string> = {
          Paid: 'bg-emerald-500/10 text-emerald-600',
          Partial: 'bg-amber-500/10 text-amber-600',
          Unpaid: 'bg-surface-container text-on-surface-variant',
        }
        const item = 'flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-on-surface-variant hover:bg-surface-container-low focus:outline-none transition-colors'
        return (
          <DropdownMenu.Root>
            {/* Unpaid is one-click (writes deposit_paid to zero). Partial needs
                an actual amount, so picking it opens Edit Job instead — same
                Deposit field staff already use. Paid needs a Cash/Card pick:
                without knowing the method, the Deposits by Method dashboard
                tile has nothing to attribute the payment to. */}
            <DropdownMenu.Trigger asChild onClick={(e: React.MouseEvent) => e.stopPropagation()}>
              <span
                className={`inline-flex cursor-pointer items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium transition-all hover:ring-2 hover:ring-offset-1 hover:ring-primary/30 ${styles[status]}`}
              >
                {status}
                <ChevronDown className="ml-1 h-3 w-3 opacity-70" />
              </span>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="z-50 w-32 rounded-lg border border-outline-variant bg-surface shadow-lg overflow-hidden p-0 animate-in fade-in zoom-in-95 duration-100"
                sideOffset={5}
                align="start"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Money already taken lives in repair_payments (register,
                    ledger, reports) — dropping it to Unpaid would orphan those
                    rows, so once anything is paid, giving it back is a Refund. */}
                <DropdownMenu.Item
                  className={`${item} ${paid > 0 ? 'cursor-not-allowed opacity-40' : ''}`}
                  disabled={paid > 0}
                  title={paid > 0 ? 'Already paid — use Refund to give money back' : undefined}
                  onSelect={() => handlePaymentStatusChange(r.id, 'Unpaid', total, paid)}
                >
                  Unpaid
                </DropdownMenu.Item>
                <DropdownMenu.Item className={item} onSelect={() => openEditFull(r)}>
                  Partial
                </DropdownMenu.Item>
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger className={item}>
                    Paid
                    <ChevronDown className="ml-auto h-3 w-3 -rotate-90 opacity-70" />
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent
                      className="z-50 w-28 rounded-lg border border-outline-variant bg-surface shadow-lg overflow-hidden p-0 animate-in fade-in zoom-in-95 duration-100"
                      sideOffset={2}
                    >
                      <DropdownMenu.Item className={item} onSelect={() => handlePaymentStatusChange(r.id, 'Paid', total, paid, 'cash')}>
                        Cash
                      </DropdownMenu.Item>
                      <DropdownMenu.Item className={item} onSelect={() => handlePaymentStatusChange(r.id, 'Paid', total, paid, 'card')}>
                        Card
                      </DropdownMenu.Item>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )
      }
    },
    {
      accessorKey: 'created_at', header: 'Created', size: 110, cell: ({ getValue }) => {
        const d = new Date(getValue() as string)
        return (
          <div className="text-[11px] leading-tight">
            <div className="font-semibold text-on-surface whitespace-nowrap">
              {d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
            </div>
            <div className="text-on-surface-variant">
              {d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>
        )
      }
    },
    {
      id: 'actions',
      header: 'Action',
      size: 60,
      cell: ({ row }) => {
        const r = row.original
        return (
          <ActionsMenu
            onEdit={() => openEditFull(r)}
            onSlip={() => setSlipRepair(r)}
            onInvoice={() => handleOpenInvoice(r)}
            diagnosticHref={`/repairs/${r.id}#diagnostic-report`}
            onOpen={() => prefetchInvoice(r.id)}
            onDelete={() => deleteRepair(r.id, r.job_number)}
            onMessage={() => setEmailPrompt({ repairId: r.id, jobNumber: r.job_number, currentStatus: r.status ?? 'received' })}
            canEmail={!!r.customers?.email}
            onEmail={() => setEmailCompose({
              repairId: r.id,
              jobNumber: r.job_number,
              customerEmail: r.customers?.email ?? '',
              customerName: `${r.customers?.first_name ?? ''} ${r.customers?.last_name ?? ''}`.trim(),
            })}
          />
        )
      }
    },
  ]

  const TOGGLEABLE_COLS = isTyreShop
    ? ['customers', 'customer_phone', 'customer_email', 'vehicle', 'assigned_to', 'issue', 'status', 'actual_cost', 'payment_status', 'created_at']
    : ['customers', 'customer_phone', 'customer_email', 'device_type', 'device_brand', 'device_model', 'issue', 'status', 'actual_cost', 'payment_status', 'created_at']
  const COL_LABELS: Record<string, string> = {
    customers: 'Customer',
    customer_phone: 'Phone',
    customer_email: 'Email',
    device_type: 'Type',
    device_brand: 'Brand',
    device_model: 'Model',
    vehicle: 'Vehicle',
    assigned_to: 'Fitter',
    issue: 'Fault',
    status: 'Status',
    actual_cost: 'Cost',
    payment_status: 'Payment',
    created_at: 'Created',
  }
  // Hide phone/email by default — user can toggle on from Columns menu
  const effectiveColVisibility: VisibilityState = { customer_phone: false, customer_email: false, ...colVisibility }

  const visibleColumns = columns.filter((col) => {
    const key = (col as { accessorKey?: string }).accessorKey ?? col.id
    return key === undefined || effectiveColVisibility[key] !== false
  })

  return (
    <div className="space-y-6">

      {/* Header + stats read as one block (tight gap); sections below get space-y-6 */}
      <div className="space-y-4">
        {/* ── Header: title + period + stats toggle on one line ── */}
        <PageHeader
          title="Repairs"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {statsOpen && (
                <SegmentedControl
                  size="sm"
                  options={[
                    { value: 'today', label: 'Today' },
                    { value: 'month', label: 'Month' },
                    { value: '3months', label: '3M' },
                    { value: '6months', label: '6M' },
                    { value: 'year', label: 'Year' },
                  ]}
                  value={statsPeriod}
                  onChange={(p) => setStatsPeriod(p as typeof statsPeriod)}
                />
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={toggleStats}
                aria-expanded={statsOpen}
              >
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${statsOpen ? 'rotate-180' : ''}`} />
                {statsOpen ? 'Hide stats' : 'Show stats'}
              </Button>
              <button
                onClick={() => router.push('/repairs/settings')}
                className="text-sm font-medium text-primary transition-colors hover:underline"
              >
                Settings
              </button>
            </div>
          }
        />

        {/* ── Compact stats strip — every figure from the old cards, ~70px tall.
            Two-figure tiles (Revenue / Margin / Deposits) keep both numbers at
            equal weight: they update at different moments (booking vs
            completion), so neither is "the" number. ── */}
        {statsOpen && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            <StatTile label="Total Repairs" accent="bg-primary">
              <StatValue value={repairStats?.total_repairs} />
              <StatSub loading={!repairStats}>{repairStats?.repairs_completed} completed this period</StatSub>
            </StatTile>

            <StatTile label="Open Jobs" accent="bg-brand-yellow">
              <StatValue value={repairStats?.repairs_open} />
              <StatSub loading={!repairStats} title="All currently active jobs — ignores the period filter">All active · any date</StatSub>
            </StatTile>

            <StatTile label="Completed Jobs" accent="bg-primary">
              <StatValue value={repairStats?.repairs_completed} />
              <StatSub loading={!repairStats}>
                {repairStats?.repairs_completed === 0 ? 'None completed yet' : 'Booked this period, now done'}
              </StatSub>
            </StatTile>

            <StatTile label="Revenue" accent="bg-tertiary">
              <StatPair loading={!repairStats} rows={[
                { label: 'P&L',    value: formatCurrency(repairStats?.revenue_completed ?? 0), title: "Updates once a job is marked complete — matches Reports' Total Revenue" },
                { label: 'Booked', value: formatCurrency(repairStats?.total_sales ?? 0),       title: "Updates as soon as a new job is booked, even before it's finished" },
              ]} />
            </StatTile>

            <StatTile label="Repair Margin" accent="bg-green-500">
              <StatPair loading={!repairStats} rows={[
                { label: 'P&L',    value: formatCurrency(repairStats?.profit_completed ?? 0), tone: (repairStats?.profit_completed ?? 0) >= 0 ? 'text-green-600' : 'text-error', title: 'Revenue minus parts cost and lab fees for jobs completed this period — excludes business expenses & salaries (see Net Profit on Reports for the full P&L figure)' },
                { label: 'Booked', value: formatCurrency(repairStats?.repairs_profit ?? 0),   tone: (repairStats?.repairs_profit ?? 0) >= 0 ? 'text-green-600' : 'text-error', title: "Updates as soon as a new job is booked, even before it's finished" },
              ]} />
            </StatTile>

            <StatTile label="Deposits · this period" accent="bg-tertiary">
              <StatPair loading={!repairStats} rows={[
                { label: 'Cash', value: formatCurrency(repairStats?.cash_deposits ?? 0) },
                { label: 'Card', value: formatCurrency(repairStats?.card_deposits ?? 0) },
              ]} />
            </StatTile>
          </div>
        )}
      </div>

      <RepairInvoiceModal
        open={invoiceModalOpen}
        onClose={() => { setInvoiceModalOpen(false); setJustCreatedInvoice(false) }}
        repair={selectedInvoiceRepair}
        justCreated={justCreatedInvoice}
      />

      {/* ── Toolbar ──
          row 1: search + status (left) · New Repair (right)
          row 2: export tools (left)   · view toggle + refresh (right) */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          {view === 'list' && (
            <>
              <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" />
                <input
                  type="search"
                  placeholder="Search job #, device, phone…"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0) }}
                  className="h-9 w-full rounded-lg border border-outline bg-surface pl-8 pr-3 text-sm focus:border-primary focus:outline-none"
                />
              </div>
              {/* Select's root is w-full — pin its width so it sits beside the search box */}
              <div className="w-40 shrink-0">
                <Select
                  options={[
                    { value: '', label: 'All Statuses' },
                    ...allStatusOptions.map((o) => ({ value: o.value, label: o.label })),
                  ]}
                  value={statusFilter}
                  onValueChange={(v) => { setStatusFilter(v); setPage(0) }}
                  placeholder="All Statuses"
                  className="w-40"
                />
              </div>
            </>
          )}
          <div className="ml-auto shrink-0">
            <Button onClick={openModal}>
              <Plus className="h-4 w-4" />
              New Repair
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view === 'list' && (
            <>
            <Button variant="outline" size="sm" onClick={() => exportCSV(repairs)}>
              <FileDown className="h-3.5 w-3.5" /> Export CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => exportExcel(repairs)}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
            </Button>
            <Button variant="outline" size="sm" onClick={() => exportPDF(repairs)}>
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
            <div className="relative" ref={colMenuRef}>
              <Button variant="outline" size="sm" onClick={() => setColMenuOpen((v) => !v)}>
                <Columns className="h-3.5 w-3.5" /> Columns
              </Button>
              {colMenuOpen && (
                <div className="absolute left-0 top-full z-20 mt-1 w-48 rounded-xl border border-outline-variant bg-surface-container-lowest py-2 shadow-lg">
                  <p className="mb-1 px-3 text-xs font-medium text-on-surface-variant">Toggle columns</p>
                  {TOGGLEABLE_COLS.map((key) => {
                    const isCustomerDetail = key === 'customer_phone' || key === 'customer_email'
                    const checked = effectiveColVisibility[key] !== false
                    return (
                      <label key={key} className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs text-on-surface transition-colors hover:bg-surface-container-low ${isCustomerDetail ? 'pl-6' : ''}`}>
                        <span className={isCustomerDetail ? 'text-outline' : ''}>{isCustomerDetail ? '↳ ' : ''}{COL_LABELS[key]}</span>
                        <span className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-outline-variant'}`}>
                          <span className={`inline-block h-3 w-3 transform rounded-full bg-surface shadow transition-transform ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                          <input
                            type="checkbox"
                            className="absolute inset-0 opacity-0 cursor-pointer"
                            checked={checked}
                            onChange={(e) => setColVisibility((v) => ({ ...v, [key]: e.target.checked }))}
                          />
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
            </>
          )}
          <div className="ml-auto flex items-center gap-2">
            {/* View toggle */}
            <div className="flex rounded-lg border border-outline-variant bg-surface-container-low p-0.5">
              <button
                onClick={() => setView('list')}
                className={`flex items-center gap-1.5 rounded-md h-7 px-2.5 text-xs font-medium transition-colors ${view === 'list' ? 'bg-surface-container-lowest shadow-sm text-on-surface' : 'text-on-surface-variant hover:text-on-surface'
                  }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
              <button
                onClick={() => setView('kanban')}
                className={`flex items-center gap-1.5 rounded-md h-7 px-2.5 text-xs font-medium transition-colors ${view === 'kanban' ? 'bg-surface-container-lowest shadow-sm text-on-surface' : 'text-on-surface-variant hover:text-on-surface'
                  }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Kanban
              </button>
            </div>
            <button
              onClick={() => fetchRepairs()}
              disabled={repairsFetching}
              className="flex items-center h-8 w-8 justify-center rounded-lg border border-outline-variant bg-surface text-sm font-medium text-on-surface-variant hover:border-outline hover:text-on-surface transition-colors disabled:opacity-50"
              title="Refresh repairs"
            >
              <RefreshCw className={`h-4 w-4 ${repairsFetching ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* List or Kanban */}
      {view === 'list' ? (
        <DataTable
          data={repairs}
          columns={visibleColumns}
          isLoading={loading}
          totalCount={total}
          pageIndex={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => { setPageSize(s); setPage(0) }}
          emptyMessage="No repair jobs found. Create your first one!"
        />
      ) : (
        <div className="overflow-x-auto">
          {loading ? (
            <div className="flex gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-64 w-60 shrink-0 animate-pulse rounded-lg bg-surface-container" />
              ))}
            </div>
          ) : (
            <KanbanBoard repairs={repairs} onStatusChange={handleStatusChange} customStatuses={customStatuses} />
          )}
        </div>
      )}

      <ConfirmModal
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Repair Job?"
        description={confirmDelete ? `Are you sure you want to delete repair ${confirmDelete.jobNumber}? This action cannot be undone.` : ''}
        confirmLabel="Delete"
        loading={isDeleting}
      />

      {/* ── 2-Step New Repair Modal ── */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingJob ? `Edit Job Sheet — ${editingJob.jobNumber}` : 'Add Job Sheet'} size="2xl">
        {/* Step indicator */}
        <div className="mb-5 flex items-center gap-2">
          {[1, 2].map((s) => (
            <div key={s} className="flex items-center gap-2">
              <div className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${modalStep === s ? 'bg-primary text-white' : modalStep > s ? 'bg-green-500 text-white' : 'bg-surface-container-high text-on-surface-variant'}`}>
                {s}
              </div>
              <span className={`text-sm font-medium ${modalStep === s ? 'text-on-surface' : 'text-outline'}`}>
                {s === 1 ? 'Customer' : 'Job Details'}
              </span>
              {s < 2 && <div className="mx-1 h-px w-8 bg-surface-container-high" />}
            </div>
          ))}
        </div>

        {/* ── STEP 1: Customer ── */}
        {modalStep === 1 && (
          <div className="space-y-4">

            {/* Existing-customer pill — shown once a suggestion is selected */}
            {selectedCustomer && (
              <div className="flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
                  {selectedCustomer.first_name.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-on-surface truncate">
                    {selectedCustomer.first_name} {selectedCustomer.last_name ?? ''}
                  </p>
                  <p className="text-xs text-primary truncate">{selectedCustomer.phone ?? selectedCustomer.email ?? 'Existing customer'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedCustomer(null); setNewCust(EMPTY_NEW_CUST); setSelectedVehicle(null); setStep1Error(''); setPhoneError('') }}
                  className="shrink-0 rounded-md p-1 text-primary hover:bg-primary/10 transition-colors"
                  title="Change customer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Name + Email */}
            <div className="grid grid-cols-2 gap-3">
              {/* Customer Name — autocomplete on type */}
              <div className="relative">
                <label className="mb-1.5 block text-sm font-medium text-on-surface-variant">
                  Customer Name <span className="text-red-400">*</span>
                </label>
                <input
                  readOnly={!!selectedCustomer}
                  value={newCust.first_name}
                  onChange={(e) => {
                    setNewCust((p) => ({ ...p, first_name: e.target.value }))
                    triggerCustSearch(e.target.value, 'name')
                  }}
                  onFocus={() => { if (!newCust.first_name) fetchRecentCustomers('name') }}
                  onBlur={() => setTimeout(() => setShowSuggestions(null), 150)}
                  placeholder="Enter Customer Name"
                  className={`h-9 w-full rounded-lg border px-3 text-sm transition focus:outline-none focus:ring-2 ${
                    selectedCustomer
                      ? 'border-outline-variant bg-surface-container-low text-on-surface-variant cursor-not-allowed'
                      : 'border-outline focus:border-on-surface focus:ring-on-surface/10'
                  }`}
                />
                {custSearchLoading && showSuggestions === null && newCust.first_name.length >= 2 && (
                  <div className="absolute right-3 top-8 h-4 w-4 animate-spin rounded-full border-2 border-outline border-t-transparent" />
                )}
                {showSuggestions === 'name' && custSuggestions.length > 0 && (
                  <div className="absolute z-50 mt-1 w-full rounded-lg border border-outline-variant bg-surface shadow-lg">
                    <ul className="max-h-52 overflow-y-auto py-1">
                      {custSuggestions.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); handleCustSuggestionSelect(c) }}
                            className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-container-low transition-colors"
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-container-high text-xs font-bold text-on-surface-variant">
                              {c.first_name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-on-surface truncate">
                                {c.first_name} {c.last_name ?? ''}
                              </p>
                              <p className="text-xs text-on-surface-variant truncate">{c.phone ?? c.email ?? ''}</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Email */}
              <div className="relative">
                <label className="mb-1.5 block text-sm font-medium text-on-surface-variant">Customer Email</label>
                <input
                  type="email"
                  readOnly={!!selectedCustomer}
                  value={newCust.email}
                  onChange={(e) => {
                    setNewCust((p) => ({ ...p, email: e.target.value }))
                    triggerCustSearch(e.target.value, 'email')
                  }}
                  onFocus={() => { if (!newCust.email) fetchRecentCustomers('email') }}
                  onBlur={() => setTimeout(() => setShowSuggestions(null), 150)}
                  placeholder="Enter Customer Email"
                  className={`h-9 w-full rounded-lg border px-3 text-sm transition focus:outline-none focus:ring-2 ${
                    selectedCustomer
                      ? 'border-outline-variant bg-surface-container-low text-on-surface-variant cursor-not-allowed'
                      : 'border-outline focus:border-on-surface focus:ring-on-surface/10'
                  }`}
                />
                {showSuggestions === 'email' && custSuggestions.length > 0 && (
                  <div className="absolute z-50 mt-1 w-full rounded-lg border border-outline-variant bg-surface shadow-lg">
                    <ul className="max-h-52 overflow-y-auto py-1">
                      {custSuggestions.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); handleCustSuggestionSelect(c) }}
                            className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-container-low transition-colors"
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-container-high text-xs font-bold text-on-surface-variant">
                              {c.first_name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-on-surface truncate">
                                {c.first_name} {c.last_name ?? ''}
                              </p>
                              <p className="text-xs text-on-surface-variant truncate">{c.email ?? c.phone ?? ''}</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* Business Name + Phone */}
            <div className="grid grid-cols-2 gap-3">
              {/* Business Name */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-on-surface-variant">Business Name</label>
                <input
                  readOnly={!!selectedCustomer}
                  value={newCust.business_name}
                  onChange={(e) => setNewCust((p) => ({ ...p, business_name: e.target.value }))}
                  placeholder="Enter Business Name"
                  className={`h-9 w-full rounded-lg border px-3 text-sm transition focus:outline-none focus:ring-2 ${
                    selectedCustomer
                      ? 'border-outline-variant bg-surface-container-low text-on-surface-variant cursor-not-allowed'
                      : 'border-outline focus:border-on-surface focus:ring-on-surface/10'
                  }`}
                />
              </div>

              {/* Phone Number — autocomplete on type */}
              <div className="relative">
                <label className="mb-1.5 block text-sm font-medium text-on-surface-variant">
                  Phone Number
                </label>
                <input
                  type="tel"
                  readOnly={!!selectedCustomer}
                  value={newCust.phone}
                  onChange={(e) => {
                    const filtered = e.target.value.replace(/[^\d+\s\-().]/g, '')
                    setNewCust((p) => ({ ...p, phone: filtered }))
                    if (phoneError) setPhoneError(validatePhone(filtered))
                    triggerCustSearch(filtered, 'phone')
                  }}
                  onFocus={() => { if (!newCust.phone) fetchRecentCustomers('phone') }}
                  onBlur={() => {
                    if (!selectedCustomer) setPhoneError(validatePhone(newCust.phone))
                    setTimeout(() => setShowSuggestions(null), 150)
                  }}
                  placeholder="e.g. +44 7911 123456"
                  maxLength={20}
                  className={`h-9 w-full rounded-lg border px-3 text-sm transition focus:outline-none focus:ring-2 ${
                    selectedCustomer
                      ? 'border-outline-variant bg-surface-container-low text-on-surface-variant cursor-not-allowed'
                      : phoneError
                        ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20'
                        : 'border-outline focus:border-on-surface focus:ring-on-surface/10'
                  }`}
                />
                {phoneError && !selectedCustomer && (
                  <p className="mt-1 text-xs text-red-500">{phoneError}</p>
                )}
                {showSuggestions === 'phone' && custSuggestions.length > 0 && (
                  <div className="absolute z-50 mt-1 w-full rounded-lg border border-outline-variant bg-surface shadow-lg">
                    <ul className="max-h-52 overflow-y-auto py-1">
                      {custSuggestions.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); handleCustSuggestionSelect(c) }}
                            className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-container-low transition-colors"
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-container-high text-xs font-bold text-on-surface-variant">
                              {c.first_name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-on-surface truncate">
                                {c.first_name} {c.last_name ?? ''}
                              </p>
                              <p className="text-xs text-on-surface-variant truncate">{c.phone ?? c.email ?? ''}</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* Address — full width */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-on-surface-variant">Customer Address</label>
              <textarea
                rows={2}
                readOnly={!!selectedCustomer}
                value={newCust.address}
                onChange={(e) => setNewCust((p) => ({ ...p, address: e.target.value }))}
                placeholder="Enter Customer Address"
                className={`w-full rounded-lg border px-3 py-2 text-sm transition focus:outline-none focus:ring-2 resize-none ${
                  selectedCustomer
                    ? 'border-outline-variant bg-surface-container-low text-on-surface-variant cursor-not-allowed'
                    : 'border-outline focus:border-on-surface focus:ring-on-surface/10'
                }`}
              />
            </div>

            {step1Error && (
              <p className="rounded-lg bg-red-500/5 border border-red-500/20 px-3 py-2 text-sm text-red-600">{step1Error}</p>
            )}

            <div className="flex justify-end gap-2 border-t border-outline-variant pt-3">
              <Button variant="outline" onClick={() => setModalOpen(false)}>Close</Button>
              <Button onClick={goToStep2}>Next →</Button>
            </div>
          </div>
        )}

        {/* ── STEP 2: Job Details ── */}
        {modalStep === 2 && (() => {
          // STRICT cascade: Type → Brand → Model
          // Each level only shows items associated with the parent selection.
          // No fallbacks to "all" — if a brand has no models yet, the dropdown
          // is empty and the user creates a new one via the combobox.
          const filteredBrands = jobData.device_type
            ? [...new Set(
                deviceData.raw
                  .filter((d) => d.device_type === jobData.device_type)
                  .map((d) => d.device_brand)
                  .filter(Boolean) as string[]
              )]
            : deviceData.brands

          const filteredModels = jobData.device_brand
            ? [...new Set(
                deviceData.raw
                  .filter((d) => d.device_brand === jobData.device_brand)
                  .map((d) => d.device_model)
                  .filter(Boolean) as string[]
              )]
            : jobData.device_type
            ? [...new Set(
                deviceData.raw
                  .filter((d) => d.device_type === jobData.device_type)
                  .map((d) => d.device_model)
                  .filter(Boolean) as string[]
              )]
            : deviceData.models
          const jobDiscountAmount = jobData.discount_type === 'percent'
            ? (parseFloat(jobData.estimated_cost) || 0) * ((parseFloat(jobData.discount_value) || 0) / 100)
            : (parseFloat(jobData.discount_value) || 0)
          const remaining = (parseFloat(jobData.estimated_cost) || 0) - Math.max(0, jobDiscountAmount) - (parseFloat(jobData.deposit_paid) || 0)
          const pricePending = jobData.price_pending
          // Soft, single-pixel borders + sentence-case labels keep this long form calm to scan
          const inp = 'h-9 w-full rounded-lg border border-[var(--outline-variant)] bg-surface-container-lowest px-3 text-sm text-on-surface placeholder:text-on-surface-variant/70 transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-brand-teal/15'
          const sel = `${inp} appearance-none`
          const lbl = 'mb-1 block text-xs font-medium text-on-surface-variant'

          return (
            <div className="space-y-5">

              {/* Row A: Device / Item identification */}
              <div>

                {isTyreShop ? (
                  /* ── Mobile tyre fitting: vehicle + tyre details + stranded location ── */
                  <div className="space-y-2">
                    <VehiclePicker
                      customerId={selectedCustomer?.id ?? null}
                      value={selectedVehicle}
                      onChange={setSelectedVehicle}
                    />
                    <div>
                      <label className={lbl}>Vehicle Location</label>
                      <textarea
                        rows={2}
                        value={jobData.location_notes}
                        onChange={(e) => setJobData((p) => ({ ...p, location_notes: e.target.value }))}
                        placeholder="e.g. M25 Junction 10, northbound hard shoulder"
                        className="w-full rounded-md border-2 border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface placeholder:text-outline transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none"
                      />
                    </div>
                  </div>
                ) : isRetail ? (
                  /* ── Retail: Category → Brand → Item description + optional ref ── */
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      {/* CATEGORY */}
                      <div>
                        <label className={lbl}>Category <span className="text-red-400">*</span></label>
                        <CreatableCombobox
                          options={retailCategories.map(c => ({ value: c.id, label: c.name }))}
                          value={retailCategoryId}
                          onChange={(id, label) => {
                            setRetailCategoryId(id)
                            setJobData((p) => ({ ...p, device_type: label ?? id, device_brand: '', device_model: '' }))
                          }}
                          placeholder="e.g. Clothing…"
                          createLabel=""
                        />
                      </div>
                      {/* BRAND */}
                      <div>
                        <label className={lbl}>Brand</label>
                        <CreatableCombobox
                          options={retailBrands.map(b => ({ value: b.name, label: b.name }))}
                          value={jobData.device_brand}
                          onChange={(v) => setJobData((p) => ({ ...p, device_brand: v }))}
                          placeholder="e.g. Nike…"
                          createLabel=""
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {/* ITEM DESCRIPTION */}
                      <div>
                        <label className={lbl}>Item Description</label>
                        <input value={jobData.device_model} onChange={(e) => setJobData((p) => ({ ...p, device_model: e.target.value }))} placeholder="e.g. Red Jacket…" className={inp} />
                      </div>
                      {/* REF / SERIAL */}
                      <div>
                        <label className={lbl}>Serial / Ref. No.</label>
                        <input value={jobData.imei} onChange={(e) => setJobData((p) => ({ ...p, imei: e.target.value }))} placeholder="Optional reference…" className={inp} />
                      </div>
                    </div>

                    {/* Dynamic category attributes */}
                    {categoryAttrs.length > 0 && (
                      <div>
                        <div className="grid grid-cols-3 gap-2">
                          {categoryAttrs.map(attr => (
                            <div key={attr.name}>
                              <label className={lbl}>{attr.name}</label>
                              {attr.values.length > 0 ? (
                                <select
                                  value={itemAttributes[attr.name] ?? ''}
                                  onChange={(e) => setItemAttributes(prev => ({ ...prev, [attr.name]: e.target.value }))}
                                  className={sel}
                                >
                                  <option value="">— Select —</option>
                                  {attr.values.map(v => <option key={v} value={v}>{v}</option>)}
                                </select>
                              ) : (
                                <input
                                  value={itemAttributes[attr.name] ?? ''}
                                  onChange={(e) => setItemAttributes(prev => ({ ...prev, [attr.name]: e.target.value }))}
                                  placeholder={`Enter ${attr.name}…`}
                                  className={inp}
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* ── Repair shop: Type → Brand → Model → IMEI ── */
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {/* TYPE */}
                    <div>
                      <label className={lbl}>Type <span className="text-red-400">*</span></label>
                      <CreatableCombobox
                        options={deviceData.types.map(t => ({ value: t, label: t }))}
                        value={jobData.device_type}
                        onChange={(v) => setJobData((p) => ({ ...p, device_type: v, device_brand: '', device_model: '' }))}
                        onCreate={createDeviceType}
                        onEdit={renameDeviceType}
                        onDelete={deleteDeviceType}
                        placeholder="Phone…"
                        createLabel="Add type"
                      />
                    </div>

                    {/* BRAND — locked until type chosen */}
                    <div>
                      <label className={`${lbl} flex items-center gap-1`}>
                        Brand <span className="text-red-400">*</span>
                        {!jobData.device_type && <Lock className="h-2.5 w-2.5 text-outline-variant" />}
                      </label>
                      {jobData.device_type ? (
                        <CreatableCombobox
                          options={filteredBrands.map(b => ({ value: b, label: b }))}
                          value={jobData.device_brand}
                          onChange={(v) => setJobData((p) => ({ ...p, device_brand: v, device_model: '' }))}
                          onCreate={createDeviceBrand}
                          onEdit={renameDeviceBrand}
                          onDelete={deleteDeviceBrand}
                          placeholder="Apple…"
                          createLabel="Add brand"
                        />
                      ) : (
                        <div className="flex h-9 w-full cursor-not-allowed items-center gap-2 rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-3 text-sm text-outline-variant select-none">
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          Select type first
                        </div>
                      )}
                    </div>

                    {/* MODEL — locked until brand chosen */}
                    <div>
                      <label className={`${lbl} flex items-center gap-1`}>
                        Model <span className="text-red-400">*</span>
                        {!jobData.device_brand && <Lock className="h-2.5 w-2.5 text-outline-variant" />}
                      </label>
                      {jobData.device_brand ? (
                        <CreatableCombobox
                          options={filteredModels.map(m => ({ value: m, label: m }))}
                          value={jobData.device_model}
                          onChange={(v) => setJobData((p) => ({ ...p, device_model: v }))}
                          onCreate={createDeviceModel}
                          onEdit={renameDeviceModel}
                          onDelete={deleteDeviceModel}
                          placeholder="iPhone 15…"
                          createLabel="Add model"
                        />
                      ) : (
                        <div className="flex h-9 w-full cursor-not-allowed items-center gap-2 rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-3 text-sm text-outline-variant select-none">
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          Select brand first
                        </div>
                      )}
                    </div>

                    {/* IMEI */}
                    <div>
                      <label className={lbl}>IMEI / Serial</label>
                      <input value={jobData.imei} onChange={(e) => setJobData((p) => ({ ...p, imei: e.target.value }))} placeholder="Enter IMEI…" className={inp} />
                    </div>
                  </div>
                )}

                {deviceError && (
                  <p className="mt-1.5 text-xs text-red-500 bg-red-500/5 border border-red-500/20 rounded-md px-3 py-1.5">{deviceError}</p>
                )}
              </div>

              <div className="h-px bg-outline-variant/30" />

              {/* REPAIR PARTS */}
              <div>

                {isTyreShop && !selectedVehicle && (
                  <p className="mb-2 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-600">
                    Select a vehicle above to add tyres & extras.
                  </p>
                )}
                {!isRetail && !isTyreShop && (!jobData.device_type || !jobData.device_brand || !jobData.device_model) && (
                  <p className="mb-2 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-600">
                    Select Device Type, Brand and Model above to add repair parts.
                  </p>
                )}

                {/* Quick-add presets — shortcuts onto the same parts list below.
                    Not an exhaustive list: anything else can still be typed into
                    the search box beneath and quick-added the same way. */}
                {isTyreShop && selectedVehicle && (
                  <div className="mb-2 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowNewTyre((v) => !v)}
                        className="flex items-center gap-1 rounded-full border border-dashed border-outline px-2.5 py-1 text-xs font-medium text-on-surface-variant hover:border-primary hover:bg-primary/5 hover:text-primary transition-colors"
                      >
                        <Plus className="h-3 w-3" /> Tyre Size
                      </button>
                      {TYRE_EXTRAS_PRESETS.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => addPresetExtra(name)}
                          className="flex items-center gap-1 rounded-full border border-dashed border-outline px-2.5 py-1 text-xs font-medium text-on-surface-variant hover:border-primary hover:bg-primary/5 hover:text-primary transition-colors"
                        >
                          <Plus className="h-3 w-3" /> {name}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setShowCustomExtra((v) => !v)}
                        title="Add another extra"
                        className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary/90 transition-colors"
                      >
                        <Plus className="h-3 w-3" /> Add More
                      </button>
                    </div>
                    {showCustomExtra && (
                      <div className="flex items-end gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-2">
                        <div className="flex-1">
                          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Extra Name</label>
                          <input
                            autoFocus
                            type="text"
                            value={customExtraName}
                            onChange={(e) => setCustomExtraName(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && addCustomExtra()}
                            placeholder="e.g. Puncture Repair"
                            className="h-8 w-full rounded-md border border-outline bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div className="w-28">
                          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Tyre Size</label>
                          <input
                            type="text"
                            value={customExtraTyreSize}
                            onChange={(e) => setCustomExtraTyreSize(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && addCustomExtra()}
                            placeholder="205/55R16"
                            className="h-8 w-full rounded-md border border-outline bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div className="w-24">
                          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Price {getCurrencySymbol()}</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={customExtraPrice}
                            onChange={(e) => setCustomExtraPrice(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && addCustomExtra()}
                            placeholder="0.00"
                            className="h-8 w-full rounded-md border border-outline bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={addCustomExtra}
                          disabled={!customExtraName.trim()}
                          className="h-8 shrink-0 rounded-md bg-primary px-3 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-40 transition-colors"
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => { setShowCustomExtra(false); setCustomExtraName(''); setCustomExtraPrice(''); setCustomExtraTyreSize('') }}
                          className="h-8 w-8 shrink-0 rounded-md text-outline hover:bg-surface-container hover:text-on-surface-variant flex items-center justify-center"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    {showNewTyre && (
                      <div className="flex items-end gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-2">
                        <div className="flex-1">
                          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Tyre Size <span className="text-red-400">*</span></label>
                          <input
                            autoFocus
                            type="text"
                            value={newTyreSize}
                            onChange={(e) => setNewTyreSize(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && addNewTyre()}
                            placeholder="e.g. 205/55R16"
                            className="h-8 w-full rounded-md border border-outline bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div className="w-24">
                          <label className="mb-1 block text-xs font-medium text-on-surface-variant">Price {getCurrencySymbol()}</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={newTyrePrice}
                            onChange={(e) => setNewTyrePrice(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && addNewTyre()}
                            placeholder="0.00"
                            className="h-8 w-full rounded-md border border-outline bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={addNewTyre}
                          disabled={!newTyreSize.trim()}
                          className="h-8 shrink-0 rounded-md bg-primary px-3 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-40 transition-colors"
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => { setShowNewTyre(false); setNewTyreSize(''); setNewTyrePrice('') }}
                          className="h-8 w-8 shrink-0 rounded-md text-outline hover:bg-surface-container hover:text-on-surface-variant flex items-center justify-center"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Parts search input */}
                <div className="relative" ref={partDropRef}>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-outline" />
                      <input
                        value={partQuery}
                        onChange={(e) => { setPartQuery(e.target.value); searchParts(e.target.value) }}
                        onFocus={() => { if (partResults.length > 0 || partQuery.trim()) setShowPartDrop(true) }}
                        ref={partInputRef}
                        placeholder="Search inventory parts…"
                        className={`${inp} pl-7`}
                        disabled={isTyreShop ? !selectedVehicle : !jobData.device_model}
                      />
                      {partSearchLoading && (
                        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin rounded-full border-2 border-outline border-t-transparent" />
                      )}
                    </div>
                    {!isTyreShop && (
                      <button
                        type="button"
                        onClick={() => partInputRef.current?.focus()}
                        disabled={!jobData.device_model}
                        title="Search for a part below, or type a new name to add it"
                        className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-primary px-3 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-40 transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Part
                      </button>
                    )}
                    {isTyreShop && (
                      <button
                        type="button"
                        onClick={() => setShowCustomExtra((v) => !v)}
                        disabled={!selectedVehicle}
                        title="Add a product/extra manually"
                        className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-primary px-3 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-40 transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Product
                      </button>
                    )}
                  </div>

                  {showPartDrop && (
                    <div className="absolute z-50 mt-1 w-full rounded-lg border border-outline-variant bg-surface shadow-lg">
                      {variantsFor ? (
                        <div>
                          <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); setVariantsFor(null); setVariantOptions([]) }}
                            className="flex w-full items-center gap-1 border-b border-outline-variant px-3 py-2 text-left text-xs font-semibold text-on-surface-variant hover:text-on-surface-variant"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> {variantsFor.name} — select variant
                          </button>
                          <ul className="max-h-44 overflow-y-auto py-1">
                            {variantsLoading ? (
                              <li className="px-3 py-2 text-xs italic text-outline">Loading variants…</li>
                            ) : variantOptions.length === 0 ? (
                              <li className="px-3 py-2 text-xs italic text-outline">No variants found</li>
                            ) : (
                              variantOptions.map((v) => (
                                <li key={v.id}>
                                  <button
                                    type="button"
                                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-container-low transition-colors"
                                    onMouseDown={(e) => { e.preventDefault(); addPartFromInventory(variantsFor, v) }}
                                  >
                                    <span className="min-w-0 flex-1 truncate text-on-surface-variant">{v.name}</span>
                                    <span className={`shrink-0 text-xs font-medium ${(v.stock ?? 0) > 0 ? 'text-outline' : 'text-red-500'}`}>
                                      {(v.stock ?? 0) > 0 ? `${v.stock} in stock` : 'Out of stock'}
                                    </span>
                                    <span className="shrink-0 text-xs font-semibold text-primary">{formatCurrency(v.selling_price ?? 0)}</span>
                                  </button>
                                </li>
                              ))
                            )}
                          </ul>
                        </div>
                      ) : (
                      <ul className="max-h-44 overflow-y-auto py-1">
                        {partResults.map((p) => (
                          <li key={p.id}>
                            <button
                              type="button"
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-container-low transition-colors"
                              onMouseDown={(e) => { e.preventDefault(); if (p.has_variants) loadPartVariants(p); else addPartFromInventory(p) }}
                            >
                              <span className="min-w-0 flex-1 truncate text-on-surface-variant">{p.name}</span>
                              {p.has_variants ? (
                                <span className="shrink-0 text-xs font-semibold text-primary">Select variant →</span>
                              ) : (
                                <>
                                  {!p.is_service && (
                                    <span className={`shrink-0 text-xs font-medium ${(p.on_hand ?? 0) > 0 ? 'text-outline' : 'text-red-500'}`}>
                                      {(p.on_hand ?? 0) > 0 ? `${p.on_hand} in stock` : 'Out of stock'}
                                    </span>
                                  )}
                                  <span className="shrink-0 text-xs font-semibold text-primary">{formatCurrency(p.selling_price ?? 0)}</span>
                                </>
                              )}
                            </button>
                          </li>
                        ))}
                        {partQuery.trim() && (
                          <li className="border-t border-outline-variant">
                            <div className="flex flex-col gap-1.5 px-3 py-2">
                              <span className="text-xs italic text-on-surface-variant">Add &quot;{partQuery.trim()}&quot;</span>
                              {isTyreShop && (
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-xs font-medium text-on-surface-variant">Tyre Size</span>
                                  <input
                                    type="text"
                                    value={quickPartTyreSize}
                                    onChange={(e) => setQuickPartTyreSize(e.target.value)}
                                    placeholder="e.g. 205/55R16"
                                    className="h-7 w-full rounded border border-outline-variant bg-surface-container-low px-2 text-xs text-on-surface"
                                    onMouseDown={(e) => e.stopPropagation()}
                                  />
                                </div>
                              )}
                              <div className="flex items-center gap-2">
                                <div className="flex flex-1 flex-col gap-0.5">
                                  <span className="text-xs font-medium text-on-surface-variant">Cost {getCurrencySymbol()}</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={quickPartCost}
                                    onChange={(e) => setQuickPartCost(e.target.value)}
                                    placeholder="0.00"
                                    className="h-7 w-full rounded border border-outline-variant bg-surface-container-low px-2 text-xs text-on-surface"
                                    onMouseDown={(e) => e.stopPropagation()}
                                  />
                                </div>
                                <div className="flex flex-1 flex-col gap-0.5">
                                  <span className="text-xs font-medium text-on-surface-variant">Price {getCurrencySymbol()}</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={quickPartPrice}
                                    onChange={(e) => setQuickPartPrice(e.target.value)}
                                    placeholder="0.00"
                                    className="h-7 w-full rounded border border-outline px-2 text-xs text-on-surface"
                                    onMouseDown={(e) => e.stopPropagation()}
                                  />
                                </div>
                                <button
                                  type="button"
                                  className="mt-4 shrink-0 rounded bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90 transition-colors"
                                  onMouseDown={(e) => { e.preventDefault(); addQuickPart() }}
                                >
                                  Add
                                </button>
                              </div>
                            </div>
                          </li>
                        )}
                        {partResults.length === 0 && !partSearchLoading && (
                          <li className="px-3 py-2 text-xs italic text-outline">
                            {partQuery.trim() ? 'No inventory parts found — use quick-add above.' : 'Type to search parts…'}
                          </li>
                        )}
                      </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* Parts line items table */}
                {repairParts.length > 0 && (
                  <div className="mt-2 overflow-hidden rounded-lg border border-outline-variant">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-surface-container-low font-semibold text-on-surface-variant">
                          <th className="px-3 py-1.5 text-left">Part</th>
                          <th className="w-16 px-2 py-1.5 text-center">Qty</th>
                          <th className="w-20 px-2 py-1.5 text-right text-outline">Cost {getCurrencySymbol()}</th>
                          <th className="w-20 px-2 py-1.5 text-right">Price {getCurrencySymbol()}</th>
                          <th className="w-24 px-2 py-1.5 text-right">Discount</th>
                          <th className="w-20 px-2 py-1.5 text-right">Total</th>
                          <th className="w-8" />
                        </tr>
                      </thead>
                      <tbody>
                        {repairParts.map((p) => (
                          <tr key={p.tempId} className="border-t border-outline-variant">
                            <td className="px-3 py-1.5 text-on-surface-variant">{p.name}</td>
                            <td className="px-2 py-1.5 text-center">
                              <input
                                type="number"
                                min="1"
                                max={p.max_stock ?? undefined}
                                value={p.qty}
                                onChange={(e) => setRepairParts((prev) => prev.map((r) => {
                                  if (r.tempId !== p.tempId) return r
                                  const cap = r.max_stock ?? Infinity
                                  const requested = Math.max(1, parseInt(e.target.value) || 1)
                                  if (requested > cap) toast.error(`Only ${cap} in stock for "${r.name}"`)
                                  return { ...r, qty: Math.min(requested, cap) }
                                }))}
                                className="h-6 w-12 rounded border border-outline-variant px-1 text-center text-xs"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={p.unit_cost}
                                onChange={(e) => setRepairParts((prev) => prev.map((r) => r.tempId === p.tempId ? { ...r, unit_cost: parseFloat(e.target.value) || 0 } : r))}
                                className="h-6 w-16 rounded border border-outline-variant bg-surface-container-low px-1 text-right text-xs text-on-surface-variant"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={p.unit_price}
                                onChange={(e) => setRepairParts((prev) => prev.map((r) => r.tempId === p.tempId ? { ...r, unit_price: parseFloat(e.target.value) || 0 } : r))}
                                className="h-6 w-16 rounded border border-outline-variant px-1 text-right text-xs"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <div className="flex items-center justify-end gap-0.5">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={p.discount_value}
                                  onChange={(e) => setRepairParts((prev) => prev.map((r) => r.tempId === p.tempId ? { ...r, discount_value: parseFloat(e.target.value) || 0 } : r))}
                                  className="h-6 w-14 rounded border border-outline-variant px-1 text-right text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => setRepairParts((prev) => prev.map((r) => r.tempId === p.tempId ? { ...r, discount_type: r.discount_type === 'percent' ? 'fixed' : 'percent' } : r))}
                                  title={p.discount_type === 'percent' ? 'Switch to fixed amount' : 'Switch to percentage'}
                                  className="h-6 w-6 shrink-0 rounded border border-outline-variant text-[10px] font-semibold text-on-surface-variant hover:bg-surface-container-low transition-colors"
                                >
                                  {p.discount_type === 'percent' ? '%' : getCurrencySymbol()}
                                </button>
                              </div>
                            </td>
                            <td className="px-2 py-1.5 text-right font-semibold text-on-surface-variant">{formatCurrency(lineNetTotal(p.qty, p.unit_price, p.discount_type, p.discount_value))}</td>
                            <td className="px-1 py-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setRepairParts((prev) => prev.filter((r) => r.tempId !== p.tempId))}
                                className="text-red-400 hover:text-red-600 transition-colors"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-outline-variant bg-surface-container-low">
                          <td colSpan={5} className="px-3 py-1.5 text-right text-xs font-bold text-on-surface-variant">Parts Total:</td>
                          <td className="px-2 py-1.5 text-right text-xs font-bold text-on-surface">
                            {formatCurrency(repairParts.reduce((s, p) => s + lineNetTotal(p.qty, p.unit_price, p.discount_type, p.discount_value), 0))}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>

              <div className="h-px bg-outline-variant/30" />

              {/* Row B: Fault | Due Date | Status | Assigned To */}
              <div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="col-span-2">
                    <label className={lbl}>Fault <span className="text-red-400">*</span></label>
                    <MultiComboInput
                      values={jobData.faults}
                      onAdd={(v) => {
                        setJobData((p) => ({ ...p, faults: [...p.faults, v] }))
                        const isNew = !faults.some((f) => f.name.toLowerCase() === v.toLowerCase())
                        if (isNew) {
                          // Optimistically add to cache so it shows instantly in the dropdown
                          queryClient.setQueryData<RepairMeta>(['repairs-meta', activeBranch?.id], (old) => {
                            if (!old) return old
                            const tempFault: RepairFault = { id: `temp-${Date.now()}`, name: v, sort_order: 0, created_at: new Date().toISOString(), business_id: '' }
                            return { ...old, faults: [...old.faults, tempFault] }
                          })
                          fetch('/api/repairs/faults', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ name: v }),
                          }).then((r) => { if (r.ok) queryClient.invalidateQueries({ queryKey: ['repairs-meta', activeBranch?.id] }) }).catch(() => {})
                        }
                      }}
                      onRemove={(v) => setJobData((p) => ({ ...p, faults: p.faults.filter((f) => f !== v) }))}
                      options={faults.map((f) => f.name)}
                      placeholder="Select or type fault…"
                    />
                  </div>
                  {/* Due Date is redundant for tyre jobs — Dispatch Start/End below
                      already says when the fitter is scheduled to attend. */}
                  {!isTyreShop && <div>
                    <label className={lbl}>Due Date</label>
                    <input
                      type="date"
                      min={new Date().toISOString().split('T')[0]}
                      value={jobData.due_date}
                      onChange={(e) => setJobData((p) => ({ ...p, due_date: e.target.value }))}
                      className={inp}
                    />
                  </div>}
                  <div>
                    <label className={lbl}>Status</label>
                    <select value={jobData.status} onChange={(e) => setJobData((p) => ({ ...p, status: e.target.value }))} className={sel}>
                      <option value="">— Status —</option>
                      {customStatuses.map((cs) => <option key={cs.id} value={cs.name}>{cs.name}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              <div className="h-px bg-outline-variant/30" />

              {/* Row C: Total | Deposit | Remaining | Assigned To */}
              <div>
                {/* Price Pending toggle — device-repair verticals only. A tyre job always
                    has a known price (tyres/labour are priced up front), so "no fault
                    found" has no equivalent here. */}
                {!isTyreShop && <label className="mb-2 flex cursor-pointer items-center gap-2.5 w-fit">
                  <div
                    onClick={() => setJobData((p) => ({ ...p, price_pending: !p.price_pending, estimated_cost: !p.price_pending ? '' : p.estimated_cost, deposit_paid: !p.price_pending ? '' : p.deposit_paid }))}
                    className={`relative flex h-5 w-9 items-center rounded-full transition-colors ${pricePending ? 'bg-amber-500' : 'bg-surface-container-highest'}`}
                  >
                    <span className={`absolute inline-block h-3.5 w-3.5 rounded-full bg-surface shadow transition-transform ${pricePending ? 'translate-x-4.5' : 'translate-x-0.5'}`} />
                  </div>
                  <span className="text-[11px] font-semibold text-on-surface-variant">
                    {pricePending ? (
                      <span className="flex items-center gap-1 text-amber-600"><span>⚠</span> Issue Not Found — Price TBD</span>
                    ) : 'No fault found / Price TBD'}
                  </span>
                </label>}
                <div className={`grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 ${showDiscount ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
                  {/* Job Fee (labour) */}
                  <div>
                    <label className={lbl}>Job Fee (Labour)</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">£</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={pricePending}
                        value={jobData.job_fee}
                        onChange={(e) => {
                          const fee = e.target.value
                          const { subtotal } = computeJobTotal(parseFloat(fee) || 0, repairParts, jobData.discount_type, parseFloat(jobData.discount_value) || 0)
                          setJobData((p) => ({ ...p, job_fee: fee, estimated_cost: subtotal.toFixed(2) }))
                        }}
                        placeholder="0.00"
                        className={`${inp} pl-6 ${pricePending ? 'opacity-40 cursor-not-allowed' : ''}`}
                      />
                    </div>
                  </div>
                  {/* Overall Discount — only shown once "Apply discount" is ticked */}
                  {showDiscount && <div>
                    <label className={lbl}>Discount</label>
                    <div className="flex gap-1">
                      <div className="relative flex-1">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">
                          {jobData.discount_type === 'percent' ? '%' : '£'}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={pricePending}
                          value={jobData.discount_value}
                          onChange={(e) => {
                            const discountValue = e.target.value
                            setJobData((p) => ({ ...p, discount_value: discountValue }))
                          }}
                          placeholder="0.00"
                          className={`${inp} pl-6 ${pricePending ? 'opacity-40 cursor-not-allowed' : ''}`}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={pricePending}
                        onClick={() => {
                          const nextType = jobData.discount_type === 'percent' ? 'fixed' : 'percent'
                          setJobData((p) => ({ ...p, discount_type: nextType }))
                        }}
                        title={jobData.discount_type === 'percent' ? 'Switch to fixed amount' : 'Switch to percentage'}
                        className={`h-9 w-9 shrink-0 rounded-lg border text-xs font-semibold transition-colors ${pricePending ? 'opacity-40 cursor-not-allowed border-outline-variant text-outline-variant' : 'border-outline text-on-surface-variant hover:bg-surface-container-low'}`}
                      >
                        {jobData.discount_type === 'percent' ? '%' : '£'}
                      </button>
                    </div>
                  </div>}
                  {/* Total Charges = job fee + parts - discount */}
                  <div>
                    <label className={lbl}>Total Charges {!pricePending && <span className="text-red-400">*</span>}</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">£</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={pricePending}
                        value={jobData.estimated_cost}
                        onChange={(e) => {
                          setJobData((p) => ({ ...p, estimated_cost: e.target.value }))
                          if (chargesError) {
                            const v = parseFloat(e.target.value)
                            setChargesError(!e.target.value.trim() || isNaN(v) || v < 0 ? 'Total Charges is required and must be a valid amount.' : '')
                          }
                        }}
                        onBlur={(e) => {
                          if (!pricePending) {
                            const v = parseFloat(e.target.value)
                            setChargesError(!e.target.value.trim() || isNaN(v) || v < 0 ? 'Total Charges is required and must be a valid amount.' : '')
                          }
                        }}
                        placeholder={pricePending ? 'TBD' : '0.00'}
                        className={`${inp} pl-6 ${pricePending ? 'opacity-40 cursor-not-allowed' : ''} ${chargesError ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20' : ''}`}
                      />
                    </div>
                    {chargesError && (
                      <p className="mt-1 text-xs text-red-500">{chargesError}</p>
                    )}
                  </div>
                  <div>
                    <label className={lbl}>Deposit</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">£</span>
                      <input type="number" step="0.01" min={editingJob ? editingJob.priorDeposit : 0} disabled={pricePending} value={jobData.deposit_paid} onChange={(e) => setJobData((p) => ({ ...p, deposit_paid: e.target.value }))} placeholder={pricePending ? 'TBD' : '0.00'} className={`${inp} pl-6 ${pricePending ? 'opacity-40 cursor-not-allowed' : ''}`} />
                    </div>
                    {editingJob && editingJob.priorDeposit > 0 && (
                      <p className="mt-1 text-[11px] text-outline">£{editingJob.priorDeposit.toFixed(2)} already paid. Raise it to take a new payment.</p>
                    )}
                  </div>
                  <div>
                    <label className={lbl}>Remaining</label>
                    <div className={`flex h-9 items-center rounded-lg border px-3 text-sm font-semibold ${
                      pricePending
                        ? 'border-amber-500/20 bg-amber-500/5 text-amber-600'
                        : remaining > 0 ? 'border-orange-500/20 bg-orange-500/5 text-orange-600' : 'border-emerald-500/20 bg-emerald-500/5 text-green-600'
                    }`}>
                      {pricePending ? 'TBD' : `£${remaining.toFixed(2)}`}
                    </div>
                  </div>
                  {isTyreShop && (
                    <>
                      <div>
                        <div className="flex items-baseline justify-between gap-2">
                          <label className={lbl}>Dispatch Start <span className="font-normal text-outline">(optional)</span></label>
                          {jobData.scheduled_start && (
                            <button
                              type="button"
                              onClick={() => { setJobData((p) => ({ ...p, scheduled_start: '' })); setDispatchError('') }}
                              className="mb-1 text-xs font-medium text-on-surface-variant hover:text-on-surface"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <input
                          type="datetime-local"
                          min={nowForDatetimeLocal()}
                          value={jobData.scheduled_start}
                          onChange={(e) => {
                            const val = e.target.value
                            setJobData((p) => ({ ...p, scheduled_start: val }))
                            setDispatchError(
                              val && val < nowForDatetimeLocal() ? 'Dispatch start cannot be in the past.'
                              : jobData.scheduled_end && val && val > jobData.scheduled_end ? 'Dispatch start must be before the end time.'
                              : ''
                            )
                          }}
                          className={`${inp} ${dispatchError ? 'border-red-400' : ''}`}
                        />
                      </div>
                      <div>
                        <div className="flex items-baseline justify-between gap-2">
                          <label className={lbl}>Dispatch End <span className="font-normal text-outline">(optional)</span></label>
                          {jobData.scheduled_end && (
                            <button
                              type="button"
                              onClick={() => { setJobData((p) => ({ ...p, scheduled_end: '' })); setDispatchError('') }}
                              className="mb-1 text-xs font-medium text-on-surface-variant hover:text-on-surface"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <input
                          type="datetime-local"
                          min={jobData.scheduled_start || nowForDatetimeLocal()}
                          value={jobData.scheduled_end}
                          onChange={(e) => {
                            const val = e.target.value
                            setJobData((p) => ({ ...p, scheduled_end: val }))
                            setDispatchError(
                              val && val < nowForDatetimeLocal() ? 'Dispatch end cannot be in the past.'
                              : jobData.scheduled_start && val && val < jobData.scheduled_start ? 'Dispatch end must be after the start time.'
                              : ''
                            )
                          }}
                          className={`${inp} ${dispatchError ? 'border-red-400' : ''}`}
                        />
                      </div>
                    </>
                  )}
                  {/* Apply discount — a grid cell, so it sits on the Dispatch row,
                      bottom-aligned with the inputs */}
                  {!pricePending && (
                    <div className="flex items-end">
                      <SwitchChip
                        label="Apply discount"
                        checked={showDiscount}
                        onChange={(on) => {
                          setShowDiscount(on)
                          // Switching off removes the discount, so a hidden value can never apply silently
                          if (!on) setJobData((p) => ({ ...p, discount_value: '' }))
                        }}
                      />
                    </div>
                  )}
                </div>
                {isTyreShop && dispatchError && (
                  <p className="mt-2 rounded-lg bg-red-500/5 border border-red-500/20 px-3 py-2 text-xs text-red-600">{dispatchError}</p>
                )}
                {isTyreShop && fitterConflict && (
                  <p className="mt-2 rounded-lg bg-amber-500/5 border border-amber-500/20 px-3 py-2 text-xs text-amber-700">
                    ⚠ This fitter is already booked on job #{fitterConflict.job_number} during this time slot. You can still assign them — just confirm they&apos;re actually available.
                  </p>
                )}
                <div className="mt-5">
                  <label className={lbl}>Payment Method <span className="font-normal normal-case text-outline-variant">(opt, select multiple to split)</span></label>
                  <div className="flex flex-wrap gap-2">
                    {(['cash', 'card', 'store_credit', 'loyalty_points'] as const).map((m) => {
                      const disabled = (m === 'store_credit' || m === 'loyalty_points') && !selectedCustomer
                      const active = jobData.payment_methods.includes(m)
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={disabled}
                          title={disabled ? 'Select an existing customer first' : undefined}
                          onClick={() => !disabled && setJobData((p) => {
                            const active = p.payment_methods.includes(m)
                            const payment_methods = active ? p.payment_methods.filter((x) => x !== m) : [...p.payment_methods, m]
                            const payment_amounts = m === 'cash' || m === 'card' ? { ...p.payment_amounts, [m]: active ? '' : p.payment_amounts[m] } : p.payment_amounts
                            const credit_apply_input = m === 'store_credit' && active ? '' : p.credit_apply_input
                            const loyalty_apply_input = m === 'loyalty_points' && active ? '' : p.loyalty_apply_input
                            return { ...p, payment_methods, payment_amounts, credit_apply_input, loyalty_apply_input }
                          })}
                          className={`flex h-8 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium capitalize transition-colors ${
                            active
                              ? 'border-primary bg-primary text-white'
                              : disabled
                                ? 'border-outline-variant text-outline-variant cursor-not-allowed'
                                : 'border-outline-variant bg-surface text-on-surface-variant hover:bg-surface-container-low'
                          }`}
                        >
                          {m === 'store_credit' && <Wallet className="h-3 w-3" />}
                          {m === 'loyalty_points' && <Star className="h-3 w-3" />}
                          {m.replace('_', ' ')}
                        </button>
                      )
                    })}
                  </div>

                  {jobData.payment_methods.includes('cash') && (
                    <div className="mt-2">
                      <input
                        type="number" min="0" step="0.01" placeholder="Cash amount"
                        value={jobData.payment_amounts.cash}
                        onChange={(e) => setJobData((p) => ({ ...p, payment_amounts: { ...p.payment_amounts, cash: e.target.value } }))}
                        className={inp}
                      />
                    </div>
                  )}

                  {jobData.payment_methods.includes('card') && (
                    <div className="mt-2">
                      <input
                        type="number" min="0" step="0.01" placeholder="Card amount"
                        value={jobData.payment_amounts.card}
                        onChange={(e) => setJobData((p) => ({ ...p, payment_amounts: { ...p.payment_amounts, card: e.target.value } }))}
                        className={inp}
                      />
                    </div>
                  )}

                  {jobData.payment_methods.includes('store_credit') && (
                    <div className="mt-2 space-y-1.5">
                      {creditBalance !== null && (
                        <p className="text-xs text-on-surface-variant">Available balance: <span className="font-semibold text-on-surface">£{creditBalance.toFixed(2)}</span></p>
                      )}
                      <div className="flex gap-2">
                        <input
                          type="number" min="0" step="0.01" placeholder="Amount to use"
                          value={jobData.credit_apply_input}
                          onChange={(e) => setJobData((p) => ({ ...p, credit_apply_input: e.target.value }))}
                          className={`${inp} flex-1`}
                        />
                        <Button variant="outline" size="sm" onClick={() => {
                          const due = parseFloat(jobData.deposit_paid) || 0
                          const amount = Math.min(parseFloat(jobData.credit_apply_input) || 0, creditBalance ?? 0, due)
                          setJobData((p) => ({ ...p, credit_apply_input: String(amount) }))
                        }}>Apply</Button>
                      </div>
                    </div>
                  )}

                  {jobData.payment_methods.includes('loyalty_points') && (
                    <div className="mt-2 space-y-1.5">
                      {loyaltyBalance !== null && (
                        <p className="text-xs text-on-surface-variant">
                          Points balance: <span className="font-semibold text-on-surface">{loyaltyBalance} pts</span> (≈ £{(loyaltyBalance * loyaltyRate).toFixed(2)})
                        </p>
                      )}
                      <div className="flex gap-2">
                        <input
                          type="number" min="0" step="1" placeholder="Points to redeem"
                          value={jobData.loyalty_apply_input}
                          onChange={(e) => setJobData((p) => ({ ...p, loyalty_apply_input: e.target.value }))}
                          className={`${inp} flex-1`}
                        />
                        <Button variant="outline" size="sm" onClick={() => {
                          const due = parseFloat(jobData.deposit_paid) || 0
                          const pts = Math.min(parseInt(jobData.loyalty_apply_input) || 0, loyaltyBalance ?? 0)
                          const capped = Math.min(pts * loyaltyRate, due)
                          setJobData((p) => ({ ...p, loyalty_apply_input: String(Math.round(capped / loyaltyRate)) }))
                        }}>Apply</Button>
                      </div>
                    </div>
                  )}

                  {jobData.payment_methods.length > 0 && (() => {
                    const splits = buildPaymentSplits(jobData.payment_methods, jobData.payment_amounts, jobData.credit_apply_input, jobData.loyalty_apply_input, loyaltyRate)
                    const applied = paymentSplitTotal(splits)
                    const due = parseFloat(jobData.deposit_paid) || 0
                    const remaining = due - applied
                    return (
                      <p className={`mt-2 text-xs font-medium ${Math.abs(remaining) < 0.01 ? 'text-green-600' : 'text-amber-600'}`}>
                        Applied £{applied.toFixed(2)} / £{due.toFixed(2)} {Math.abs(remaining) >= 0.01 && `· Remaining £${remaining.toFixed(2)}`}
                      </p>
                    )
                  })()}
                  {paymentSplitError && <p className="mt-1 text-xs text-red-500">{paymentSplitError}</p>}
                </div>

                {/* Assigned To — moved out of the narrow 6-col grid above so the
                    selected employee's full name/role isn't clipped. */}
                <div className="mt-5 flex flex-wrap items-start gap-4">
                <div className="w-full max-w-xs">
                  <div className="mb-0.5 flex items-center justify-between">
                    <label className={`${lbl} !mb-0`}>{isTyreShop ? 'Fitter' : 'Assigned To'} <span className="font-normal normal-case text-outline-variant">(opt)</span></label>
                    {isTyreShop && (
                      <button
                        type="button"
                        onClick={() => fitterPickerRef.current?.startCreate()}
                        title="Add a new fitter — type a name and press Enter"
                        className="flex items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-primary/90 transition-colors"
                      >
                        <Plus className="h-2.5 w-2.5" /> New
                      </button>
                    )}
                  </div>
                  {activeBranch && (
                    <AsyncEmployeeSelect
                      branchId={activeBranch.id}
                      value={jobData.assigned_to ?? ''}
                      onChange={(id) => setJobData((p) => ({ ...p, assigned_to: id }))}
                      label=""
                      placeholder={isTyreShop ? 'Search or type a new fitter…' : 'Search employee...'}
                      onCreateNew={isTyreShop ? createInstantFitter : undefined}
                      createLabel="Add fitter"
                      externalSelection={newFitterSelection}
                      controlRef={fitterPickerRef}
                    />
                  )}
                </div>

                {/* Lab / 3rd-party fee — device shops, edit mode (it used to be set
                    from the old Edit Job Sheet). Never billed to the customer. */}
                {!isTyreShop && editingJob && (
                  <div className="min-w-[200px]">
                    <label className={lbl}>Lab / 3rd-Party Fee</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">£</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={jobData.lab_fee}
                        onChange={(e) => setJobData((p) => ({ ...p, lab_fee: e.target.value }))}
                        placeholder="0.00"
                        className={`${inp} pl-6`}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-outline">Paid to an outside lab. Reduces profit; not on the customer&apos;s bill.</p>
                  </div>
                )}

                {/* Outsourced — tyre jobs sent to an outside fitter */}
                {isTyreShop && (
                  <div className="min-w-[240px] flex-1">
                    <SwitchChip
                      label="Outsourced"
                      className="mb-2"
                      checked={jobData.outsourced}
                      onChange={(on) => {
                        setOutsourcedPhoneError('')
                        setJobData((p) => ({ ...p, outsourced: on, ...(on ? {} : { outsourced_phone: '', lab_fee: '' }) }))
                      }}
                    />
                    {jobData.outsourced && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className={lbl}>Phone <span className="text-red-500">*</span></label>
                          <input
                            type="tel"
                            value={jobData.outsourced_phone}
                            onChange={(e) => {
                              setOutsourcedPhoneError('')
                              setJobData((p) => ({ ...p, outsourced_phone: e.target.value }))
                            }}
                            placeholder="07123 456789"
                            className={inp}
                          />
                        </div>
                        <div>
                          <label className={lbl}>Cost <span className="font-normal normal-case text-outline-variant">(opt)</span></label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={jobData.lab_fee}
                            onChange={(e) => setJobData((p) => ({ ...p, lab_fee: e.target.value }))}
                            placeholder="0.00"
                            className={inp}
                          />
                        </div>
                        <p className="col-span-2 text-xs text-outline">Reduces your profit in reports. Not added to the customer&apos;s bill.</p>
                        {outsourcedPhoneError && <p className="col-span-2 text-xs text-red-500">{outsourcedPhoneError}</p>}
                      </div>
                    )}
                  </div>
                )}
                </div>
              </div>

              {!isRetail && !isTyreShop && <div className="h-px bg-outline-variant/30" />}

              {/* Row D: Lock / Passcode / Pattern — device-repair shops only.
                  Not applicable to retail (no device) or tyre jobs (no device to lock). */}
              {!isRetail && !isTyreShop && <div>
                <div className="flex items-center gap-2 mb-2">
                  {(['', 'passcode', 'pattern'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setJobData((p) => ({ ...p, lock_type: t, passcode: '' }))}
                      className={`rounded-md border px-3 py-1 text-xs font-medium capitalize transition-colors ${jobData.lock_type === t ? 'border-primary bg-primary text-white' : 'border-outline-variant bg-surface text-on-surface-variant hover:bg-surface-container-low'}`}
                    >
                      {t === '' ? 'None' : t}
                    </button>
                  ))}
                </div>
                {jobData.lock_type === 'passcode' && (
                  <div className="max-w-[200px]">
                    <label className={lbl}>Passcode / PIN</label>
                    <input
                      type="text"
                      value={jobData.passcode}
                      onChange={(e) => setJobData((p) => ({ ...p, passcode: e.target.value }))}
                      placeholder="Enter passcode…"
                      className={inp}
                    />
                  </div>
                )}
                {jobData.lock_type === 'pattern' && (
                  <div className="flex flex-col items-start gap-1">
                    <label className={lbl}>Draw Pattern</label>
                    <PatternLock
                      value={jobData.passcode}
                      onChange={(v) => setJobData((p) => ({ ...p, passcode: v }))}
                      size={180}
                    />
                    {jobData.passcode && (
                      <button
                        type="button"
                        onClick={() => setJobData((p) => ({ ...p, passcode: '' }))}
                        className="mt-1 text-xs text-outline hover:text-red-500 transition-colors"
                      >
                        Clear pattern
                      </button>
                    )}
                  </div>
                )}
              </div>}

              <div className="h-px bg-outline-variant/30" />

              {/* Row E: Customer Note | Staff Note */}
              <div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={lbl}>Customer Note</label>
                    <textarea rows={2} value={jobData.customer_note} onChange={(e) => setJobData((p) => ({ ...p, customer_note: e.target.value }))} placeholder="Visible to customer…" className="w-full resize-none rounded-lg border border-[var(--outline-variant)] bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant/70 transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-brand-teal/15" />
                  </div>
                  <div>
                    <label className={lbl}>Staff Note</label>
                    <textarea rows={2} value={jobData.staff_note} onChange={(e) => setJobData((p) => ({ ...p, staff_note: e.target.value }))} placeholder="Internal only…" className="w-full resize-none rounded-lg border border-[var(--outline-variant)] bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant/70 transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-brand-teal/15" />
                  </div>
                </div>
              </div>

              {/* Footer — sticky to the bottom of the scrolling dialog (the negative
                  offsets cancel the Modal's p-4/sm:p-6) with a fade above it, which
                  doubles as the "there's more below" cue while scrolling. */}
              <div className="sticky -bottom-4 sm:-bottom-6 z-10 -mx-4 -mb-4 sm:-mx-6 sm:-mb-6">
                <div className="pointer-events-none h-6 bg-gradient-to-t from-surface to-transparent" aria-hidden />
                <div className="flex items-center justify-between gap-3 border-t border-outline-variant/50 bg-surface px-4 pb-4 pt-3 sm:px-6 sm:pb-6">
                <button onClick={() => setModalStep(1)} className="flex items-center gap-1 text-sm text-on-surface-variant hover:text-on-surface transition-colors">
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <div className="flex items-center gap-3">
                  <p className="hidden text-right text-xs leading-tight text-on-surface-variant sm:block">
                    {pricePending ? (
                      <span className="font-medium text-amber-600">Price TBD</span>
                    ) : (
                      <>
                        <span className="block">Total <span className="font-semibold text-on-surface">£{(parseFloat(jobData.estimated_cost) || 0).toFixed(2)}</span></span>
                        <span className={remaining > 0 ? 'text-orange-600' : 'text-green-600'}>Due £{Math.max(0, remaining).toFixed(2)}</span>
                      </>
                    )}
                  </p>
                  <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
                  <Button
                    onClick={createRepair}
                    loading={submitting}
                    disabled={
                      (isTyreShop
                        ? (!selectedVehicle || !selectedVehicle.registration_number.trim())
                        : isRetail
                          ? !jobData.device_type
                          : (!jobData.device_type || !jobData.device_brand || !jobData.device_model))
                      || jobData.faults.length === 0
                      || (!jobData.price_pending && (!jobData.estimated_cost.trim() || isNaN(parseFloat(jobData.estimated_cost)) || parseFloat(jobData.estimated_cost) < 0))
                    }
                  >
                    {editingJob ? 'Save Changes' : 'Create Job'}
                  </Button>
                </div>
                </div>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* ── Edit Job Sheet Modal ── */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Job Sheet">
        {editRepair && (() => {
          const total = parseFloat(editData.estimated_cost) || 0
          const deposit = parseFloat(editData.deposit_paid) || 0
          const editDiscountAmount = Math.max(0, Math.min(total, editData.discount_type === 'percent' ? total * ((parseFloat(editData.discount_value) || 0) / 100) : (parseFloat(editData.discount_value) || 0)))
          const remaining = total - editDiscountAmount - deposit
          const inp = 'h-10 w-full rounded-lg border border-outline px-3 text-sm text-on-surface placeholder:text-outline transition focus:border-on-surface focus:outline-none focus:ring-2 focus:ring-on-surface/10'
          const lbl = 'mb-1 block text-sm font-semibold text-on-surface'
          return (
            <div className="space-y-4">
              {/* Ticket No */}
              <div>
                <label className={lbl}>Ticket No <span className="text-red-500">*</span></label>
                <input readOnly value={editRepair.job_number} className="h-10 w-full rounded-lg border border-outline-variant bg-surface-container px-3 text-sm text-on-surface-variant cursor-not-allowed" />
              </div>

              {/* Due Date — not applicable to tyre jobs, which use the dispatch
                  slot (scheduled_start/scheduled_end) for timing instead. */}
              {!isTyreShop && <div>
                <label className={lbl}>Due Date <span className="text-red-500">*</span></label>
                <input
                  type="date"
                  min={new Date().toISOString().split('T')[0]}
                  value={editData.due_date}
                  onChange={(e) => {
                    setEditData((p) => ({ ...p, due_date: e.target.value }))
                    const today = new Date().toISOString().split('T')[0]
                    setEditErrors((p) => ({ ...p, due_date: !e.target.value ? 'Due date is required.' : e.target.value < today ? 'Due date cannot be in the past.' : undefined }))
                  }}
                  onBlur={(e) => {
                    const today = new Date().toISOString().split('T')[0]
                    setEditErrors((p) => ({ ...p, due_date: !e.target.value ? 'Due date is required.' : e.target.value < today ? 'Due date cannot be in the past.' : undefined }))
                  }}
                  className={`${inp} ${editErrors.due_date ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20' : ''}`}
                />
                {editErrors.due_date && <p className="mt-1 text-xs text-red-500">{editErrors.due_date}</p>}
              </div>}

              {/* Total Repair Charges */}
              <div>
                <label className={lbl}>Total Repair Charges <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editData.estimated_cost}
                  onChange={(e) => {
                    setEditData((p) => ({ ...p, estimated_cost: e.target.value }))
                    if (editErrors.estimated_cost) {
                      const v = parseFloat(e.target.value)
                      setEditErrors((p) => ({ ...p, estimated_cost: !e.target.value.trim() || isNaN(v) || v < 0 ? 'Total Repair Charges is required and must be a valid amount.' : undefined }))
                    }
                  }}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value)
                    if (!e.target.value.trim() || isNaN(v) || v < 0) setEditErrors((p) => ({ ...p, estimated_cost: 'Total Repair Charges is required and must be a valid amount.' }))
                  }}
                  placeholder="0.00"
                  className={`${inp} ${editErrors.estimated_cost ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20' : ''}`}
                />
                {editErrors.estimated_cost && <p className="mt-1 text-xs text-red-500">{editErrors.estimated_cost}</p>}
              </div>

              {/* Discount */}
              <div>
                <label className={lbl}>Discount</label>
                <div className="flex gap-1">
                  <div className="relative flex-1">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">
                      {editData.discount_type === 'percent' ? '%' : '£'}
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editData.discount_value}
                      onChange={(e) => {
                        setEditData((p) => ({ ...p, discount_value: e.target.value }))
                      }}
                      placeholder="0.00"
                      className={`${inp} pl-6`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextType = editData.discount_type === 'percent' ? 'fixed' : 'percent'
                      setEditData((p) => ({ ...p, discount_type: nextType }))
                    }}
                    title={editData.discount_type === 'percent' ? 'Switch to fixed amount' : 'Switch to percentage'}
                    className="h-10 w-10 shrink-0 rounded-lg border border-outline text-sm font-semibold text-on-surface-variant hover:bg-surface-container-low transition-colors"
                  >
                    {editData.discount_type === 'percent' ? '%' : '£'}
                  </button>
                </div>
              </div>

              {/* Lab Fee — third-party cost, not billed to the customer.
                  Device-repair concept (outsourced lab) — no equivalent for
                  tyre jobs, which don't send anything out to a lab. */}
              {!isTyreShop && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
                  <label className={lbl}>Lab / 3rd-Party Fee</label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-outline">£</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editData.lab_fee}
                      onChange={(e) => setEditData((p) => ({ ...p, lab_fee: e.target.value }))}
                      placeholder="0.00"
                      className={`${inp} pl-6 bg-surface`}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-amber-700">
                    Paid to an outsourced lab — deducted from business revenue/profit in reports. Not billed to the customer and does not affect the charges below.
                  </p>
                </div>
              )}

              {/* Outsourced — tyre jobs sent to an outside fitter. The cost is the same
                  lab_fee as above, so it reduces profit and is never billed. */}
              {isTyreShop && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
                  <SwitchChip
                    label="Outsourced"
                    checked={editData.outsourced}
                    onChange={(on) => {
                      setEditErrors((p) => ({ ...p, outsourced_phone: undefined }))
                      setEditData((p) => ({ ...p, outsourced: on, ...(on ? {} : { outsourced_phone: '', lab_fee: '' }) }))
                    }}
                  />
                  {editData.outsourced && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div>
                        <label className={lbl}>Phone <span className="text-red-500">*</span></label>
                        <input
                          type="tel"
                          value={editData.outsourced_phone}
                          onChange={(e) => {
                            setEditErrors((p) => ({ ...p, outsourced_phone: undefined }))
                            setEditData((p) => ({ ...p, outsourced_phone: e.target.value }))
                          }}
                          placeholder="07123 456789"
                          className={`${inp} bg-surface`}
                        />
                      </div>
                      <div>
                        <label className={lbl}>Cost</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editData.lab_fee}
                          onChange={(e) => setEditData((p) => ({ ...p, lab_fee: e.target.value }))}
                          placeholder="0.00"
                          className={`${inp} bg-surface`}
                        />
                      </div>
                      <p className="col-span-2 text-xs text-amber-700">Reduces your profit in reports. Not added to the customer&apos;s bill.</p>
                      {editErrors.outsourced_phone && <p className="col-span-2 text-xs text-red-500">{editErrors.outsourced_phone}</p>}
                    </div>
                  )}
                </div>
              )}

              {/* Deposit */}
              <div>
                <label className={lbl}>Deposit <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editData.deposit_paid}
                  onChange={(e) => {
                    setEditData((p) => ({ ...p, deposit_paid: e.target.value }))
                    if (editErrors.deposit_paid) {
                      const v = parseFloat(e.target.value)
                      setEditErrors((p) => ({ ...p, deposit_paid: !e.target.value.trim() || isNaN(v) || v < 0 ? 'Deposit is required and must be a valid amount.' : undefined }))
                    }
                  }}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value)
                    if (!e.target.value.trim() || isNaN(v) || v < 0) setEditErrors((p) => ({ ...p, deposit_paid: 'Deposit is required and must be a valid amount.' }))
                  }}
                  placeholder="Enter Deposit Amount"
                  className={`${inp} ${editErrors.deposit_paid ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20' : ''}`}
                />
                {editErrors.deposit_paid && <p className="mt-1 text-xs text-red-500">{editErrors.deposit_paid}</p>}
                {remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => setEditData((p) => ({ ...p, deposit_paid: String(total - editDiscountAmount) }))}
                    className="mt-1.5 w-full rounded-md border border-emerald-500/20 bg-emerald-500/5 py-1.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/10 transition-colors"
                  >
                    Mark as Fully Paid (£{(total - editDiscountAmount).toFixed(2)})
                  </button>
                )}
              </div>

              {/* Remaining Charges */}
              <div>
                <label className={lbl}>Remaining Charges <span className="text-red-500">*</span></label>
                <input readOnly value={remaining.toFixed(2)} placeholder="Enter Remaining Charges" className={`h-10 w-full rounded-lg border px-3 text-sm cursor-not-allowed ${remaining > 0 ? 'border-orange-500/20 bg-orange-500/5 text-orange-600' : 'border-emerald-500/20 bg-emerald-500/5 text-emerald-600 font-semibold'}`} />
              </div>

              {/* Payment Method */}
              <div>
                <label className={lbl}>Payment Method <span className="font-normal normal-case text-outline-variant">(select multiple to split the new payment)</span> :</label>
                <div className="flex gap-2">
                  {(['cash', 'card', 'store_credit', 'loyalty_points'] as const).map((m) => {
                    const disabled = (m === 'store_credit' || m === 'loyalty_points') && !editRepair?.customer_id
                    const active = editData.payment_methods.includes(m)
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={disabled}
                        title={disabled ? 'This repair has no customer attached' : undefined}
                        onClick={() => !disabled && setEditData((p) => {
                          const active = p.payment_methods.includes(m)
                          const payment_methods = active ? p.payment_methods.filter((x) => x !== m) : [...p.payment_methods, m]
                          const payment_amounts = m === 'cash' || m === 'card' ? { ...p.payment_amounts, [m]: active ? '' : p.payment_amounts[m] } : p.payment_amounts
                          const credit_apply_input = m === 'store_credit' && active ? '' : p.credit_apply_input
                          const loyalty_apply_input = m === 'loyalty_points' && active ? '' : p.loyalty_apply_input
                          return { ...p, payment_methods, payment_amounts, credit_apply_input, loyalty_apply_input }
                        })}
                        className={`flex items-center gap-1.5 rounded-lg border px-6 py-2 text-sm font-medium capitalize transition-colors ${
                          active
                            ? 'border-primary bg-primary text-white'
                            : disabled
                              ? 'border-outline-variant text-outline-variant cursor-not-allowed'
                              : 'border-outline bg-surface text-on-surface-variant hover:bg-surface-container-low'
                        }`}
                      >
                        {m === 'store_credit' && <Wallet className="h-3.5 w-3.5" />}
                        {m === 'loyalty_points' && <Star className="h-3.5 w-3.5" />}
                        {m.replace('_', ' ')}
                      </button>
                    )
                  })}
                </div>

                {(() => {
                  const editDelta = Math.max(0, (parseFloat(editData.deposit_paid) || 0) - (editRepair?.deposit_paid ?? 0))
                  return (
                    <>
                      {editData.payment_methods.includes('cash') && (
                        <div className="mt-2">
                          <input
                            type="number" min="0" step="0.01" placeholder="Cash amount"
                            value={editData.payment_amounts.cash}
                            onChange={(e) => setEditData((p) => ({ ...p, payment_amounts: { ...p.payment_amounts, cash: e.target.value } }))}
                            className={inp}
                          />
                        </div>
                      )}

                      {editData.payment_methods.includes('card') && (
                        <div className="mt-2">
                          <input
                            type="number" min="0" step="0.01" placeholder="Card amount"
                            value={editData.payment_amounts.card}
                            onChange={(e) => setEditData((p) => ({ ...p, payment_amounts: { ...p.payment_amounts, card: e.target.value } }))}
                            className={inp}
                          />
                        </div>
                      )}

                      {editData.payment_methods.includes('store_credit') && (
                        <div className="mt-2 space-y-1.5">
                          {editCreditBalance !== null && (
                            <p className="text-xs text-on-surface-variant">Available balance: <span className="font-semibold text-on-surface">£{editCreditBalance.toFixed(2)}</span> · applying to new payment of £{editDelta.toFixed(2)}</p>
                          )}
                          <div className="flex gap-2">
                            <input
                              type="number" min="0" step="0.01" placeholder="Amount to use"
                              value={editData.credit_apply_input}
                              onChange={(e) => setEditData((p) => ({ ...p, credit_apply_input: e.target.value }))}
                              className={`${inp} flex-1`}
                            />
                            <Button variant="outline" size="sm" onClick={() => {
                              const amount = Math.min(parseFloat(editData.credit_apply_input) || 0, editCreditBalance ?? 0, editDelta)
                              setEditData((p) => ({ ...p, credit_apply_input: String(amount) }))
                            }}>Apply</Button>
                          </div>
                        </div>
                      )}

                      {editData.payment_methods.includes('loyalty_points') && (
                        <div className="mt-2 space-y-1.5">
                          {editLoyaltyBalance !== null && (
                            <p className="text-xs text-on-surface-variant">
                              Points balance: <span className="font-semibold text-on-surface">{editLoyaltyBalance} pts</span> (≈ £{(editLoyaltyBalance * editLoyaltyRate).toFixed(2)}) · applying to new payment of £{editDelta.toFixed(2)}
                            </p>
                          )}
                          <div className="flex gap-2">
                            <input
                              type="number" min="0" step="1" placeholder="Points to redeem"
                              value={editData.loyalty_apply_input}
                              onChange={(e) => setEditData((p) => ({ ...p, loyalty_apply_input: e.target.value }))}
                              className={`${inp} flex-1`}
                            />
                            <Button variant="outline" size="sm" onClick={() => {
                              const pts = Math.min(parseInt(editData.loyalty_apply_input) || 0, editLoyaltyBalance ?? 0)
                              const capped = Math.min(pts * editLoyaltyRate, editDelta)
                              setEditData((p) => ({ ...p, loyalty_apply_input: String(Math.round(capped / editLoyaltyRate)) }))
                            }}>Apply</Button>
                          </div>
                        </div>
                      )}

                      {editData.payment_methods.length > 0 && (() => {
                        const splits = buildPaymentSplits(editData.payment_methods, editData.payment_amounts, editData.credit_apply_input, editData.loyalty_apply_input, editLoyaltyRate)
                        const applied = paymentSplitTotal(splits)
                        const remaining = editDelta - applied
                        return (
                          <p className={`mt-2 text-xs font-medium ${Math.abs(remaining) < 0.01 ? 'text-green-600' : 'text-amber-600'}`}>
                            Applied £{applied.toFixed(2)} / £{editDelta.toFixed(2)} {Math.abs(remaining) >= 0.01 && `· Remaining £${remaining.toFixed(2)}`}
                          </p>
                        )
                      })()}
                      {editPaymentSplitError && <p className="mt-1 text-xs text-red-500">{editPaymentSplitError}</p>}
                    </>
                  )
                })()}
              </div>

              {/* Repairing Status */}
              <div>
                <label className={lbl}>Repairing Status</label>
                <select value={editData.status} onChange={(e) => setEditData((p) => ({ ...p, status: e.target.value }))} className={`${inp} appearance-none`}>
                  <option value="">— Select Status —</option>
                  {customStatuses.map((cs) => <option key={cs.id} value={cs.name}>{cs.name}</option>)}
                </select>
              </div>

              {/* Footer */}
              <div className="flex justify-end gap-2 border-t border-outline-variant pt-3">
                <button onClick={() => setEditOpen(false)} className="rounded-lg border border-outline bg-surface px-5 py-2 text-sm font-medium text-on-surface-variant hover:bg-surface-container-low transition-colors">
                  Close
                </button>
                <Button onClick={saveEdit} loading={editSaving} className="px-6">
                  Edit
                </Button>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* Non-blocking email prompt */}
      {emailPrompt && (
        <RepairEmailPrompt
          repairId={emailPrompt.repairId}
          jobNumber={emailPrompt.jobNumber}
          currentStatus={emailPrompt.currentStatus}
          modal
          onClose={() => setEmailPrompt(null)}
        />
      )}

      {emailCompose && (
        <EmailComposeModal
          repairId={emailCompose.repairId}
          jobNumber={emailCompose.jobNumber}
          customerEmail={emailCompose.customerEmail}
          customerName={emailCompose.customerName}
          onClose={() => setEmailCompose(null)}
        />
      )}

      {/* Repair slip */}
      <RepairSlipModal repair={slipRepair as any} onClose={() => setSlipRepair(null)} />
    </div>
  )
}

// On/off option shown as a pill with a switch — clearer than a bare checkbox
// for options that reveal extra fields (discount, outsourced).
function SwitchChip({ label, checked, onChange, className = '' }: { label: string; checked: boolean; onChange: (on: boolean) => void; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`inline-flex h-9 select-none items-center gap-2.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
        checked
          ? 'border-primary bg-brand-teal/10 text-primary'
          : 'border-[var(--outline-variant)] bg-surface-container-lowest text-on-surface-variant hover:border-outline'
      } ${className}`}
    >
      <span className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-outline/40'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-surface-container-lowest shadow-sm transition-all ${checked ? 'left-3.5' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  )
}
