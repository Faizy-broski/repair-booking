'use client'
import { useState, use, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, User, Camera, Wrench, ShoppingBag, FileText, Phone, Mail, MapPin, Cpu, CreditCard, Star, Plus, Pencil, Trash2, Banknote, Download, Receipt, Car } from 'lucide-react'
import { BrandSpinner } from '@/components/ui/brand-spinner'
import { Button } from '@/components/ui/button'
import { Badge, REPAIR_STATUS_VARIANTS } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { toast } from 'sonner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { useAuthStore } from '@/store/auth.store'
import { UnderlineTabs, EmptyState as KitEmptyState } from '@/components/shared/ui-kit'

type Tab = 'overview' | 'repairs' | 'sales' | 'invoices' | 'assets' | 'credits' | 'vehicles'

interface CustomerDetail {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  business_name?: string | null
  custom_fields?: Record<string, unknown> | null
  created_at: string
  repairs: {
    id: string
    job_number: string
    status: string
    device_brand: string | null
    device_model: string | null
    created_at: string
    actual_cost: number | null
    estimated_cost: number | null
    discount_amount: number | null
  }[]
  sales: {
    id: string
    sale_number: string | null
    total: number
    payment_method: string
    payment_status: string | null
    amount_paid: number | null
    created_at: string
  }[]
  invoices: {
    id: string
    invoice_number: string
    total: number
    status: string
    created_at: string
  }[]
  vehicles: VehicleRow[]
  stats: {
    repair_count: number
    sale_count: number
    invoice_count: number
    total_spend: number
  }
}

const INVOICE_STATUS_COLOR: Record<string, string> = {
  unpaid:   'bg-red-500/10 text-red-600',
  partial:  'bg-amber-500/10 text-amber-700',
  paid:     'bg-emerald-500/10 text-emerald-600',
  refunded: 'bg-surface-container text-on-surface-variant',
}

// Unified "Invoices" tab: repairs, POS sales, and manually-created custom
// invoices are three separate, disconnected records in this app (no shared
// ledger table joins them — see repair-financials.service.ts /
// invoice.service.ts) but each already has its own on-the-fly PDF endpoint.
// This type merges all three into one date-sorted list at render time.
type DocumentKind = 'repair' | 'sale' | 'invoice'
interface CustomerDocument {
  kind: DocumentKind
  id: string
  number: string
  amount: number
  date: string
  status: string | null
  downloadUrl: string
}
const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  repair:  'Repair',
  sale:    'Sale',
  invoice: 'Invoice',
}
const DOCUMENT_KIND_COLOR: Record<DocumentKind, string> = {
  repair:  'bg-primary/10 text-primary',
  sale:    'bg-blue-500/10 text-blue-600',
  invoice: 'bg-surface-container text-on-surface-variant',
}

interface Asset {
  id: string; name: string; brand: string | null; model: string | null
  serial_number: string | null; imei: string | null; color: string | null; is_active: boolean
  repairs?: { id: string; job_number: string; status: string; created_at: string }[]
}
interface VehicleRow {
  id: string; registration_number: string; make: string | null; model: string | null
  colour: string | null; tyre_size: string | null; notes: string | null
}
interface CreditTxn { id: string; amount: number; type: string; note: string | null; created_at: string }
interface LoyaltyTxn { id: string; points: number; type: string; created_at: string }
interface CreditPayment { id: string; amount: number; method: string; created_at: string; is_backfilled: boolean }
interface CreditPaymentSale {
  id: string; sale_number: string | null; total: number; amount_paid: number
  payment_status: string; created_at: string; payments: CreditPayment[]
}

const emptyAssetForm = { name: '', brand: '', model: '', serial_number: '', imei: '', color: '' }
const emptyVehicleForm = { registration_number: '', make: '', model: '', colour: '', tyre_size: '', notes: '' }

export default function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()
  const initialTab = (searchParams.get('tab') as Tab | null) ?? 'overview'
  const [tab, setTab] = useState<Tab>(initialTab)
  const { verticalTemplateSlug } = useAuthStore()
  const isRetailStore = verticalTemplateSlug === 'retail-store'
  const isTyreShop = verticalTemplateSlug === 'mobile-tyre-fitting'

  // Assets
  const [assetModal,  setAssetModal]  = useState<{ open: boolean; editing: Asset | null }>({ open: false, editing: null })
  const [assetForm,   setAssetForm]   = useState(emptyAssetForm)
  const [savingAsset, setSavingAsset] = useState(false)

  // Vehicles
  const [vehicleModal,  setVehicleModal]  = useState<{ open: boolean; editing: VehicleRow | null }>({ open: false, editing: null })
  const [vehicleForm,   setVehicleForm]   = useState(emptyVehicleForm)
  const [savingVehicle, setSavingVehicle] = useState(false)
  const [confirmDeleteVehicle, setConfirmDeleteVehicle] = useState<string | null>(null)
  const [isDeletingVehicle, setIsDeletingVehicle] = useState(false)

  // Edit customer (details + photo)
  const [editOpen, setEditOpen] = useState(false)
  const [savingCustomer, setSavingCustomer] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [custForm, setCustForm] = useState({ first_name: '', last_name: '', business_name: '', email: '', phone: '', address: '', photo_url: '' })

  // Store Credits
  const [addCreditModal, setAddCreditModal] = useState(false)
  const [creditAmount,   setCreditAmount]  = useState('')
  const [creditNote,     setCreditNote]    = useState('')

  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState<string | null>(null)
  const [isDeletingAsset, setIsDeletingAsset] = useState(false)

  // ── Parallel data fetches (all fire simultaneously) ──────────────────────
  const { data: customer = null, isLoading } = useQuery<CustomerDetail | null>({
    queryKey: ['customer-detail', id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${id}?detail=true`)
      return (await res.json()).data ?? null
    },
    staleTime: 5 * 60_000,
  })

  const { data: assets = [] } = useQuery<Asset[]>({
    queryKey: ['customer-assets', id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${id}/assets`)
      return (await res.json()).data ?? []
    },
    staleTime: 2 * 60_000,
  })

  const { data: creditsData } = useQuery({
    queryKey: ['customer-credits', id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${id}/store-credits`)
      const j = await res.json()
      return j.data ? { balance: j.data.balance as number, transactions: (j.data.transactions ?? []) as CreditTxn[] } : null
    },
    staleTime: 2 * 60_000,
  })
  const creditBalance = creditsData?.balance ?? 0
  const creditTxns    = creditsData?.transactions ?? []

  const { data: loyaltyData } = useQuery({
    queryKey: ['customer-loyalty', id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${id}/loyalty`)
      const j = await res.json()
      return j.data ? { balance: j.data.balance as number, transactions: (j.data.transactions ?? []) as LoyaltyTxn[] } : null
    },
    staleTime: 2 * 60_000,
  })
  const loyaltyBalance = loyaltyData?.balance ?? 0
  const loyaltyTxns    = loyaltyData?.transactions ?? []

  // Full per-payment history for on-account sales (date/amount/method per invoice)
  const { data: creditPaymentsData } = useQuery({
    queryKey: ['customer-credit-payments', id],
    queryFn: async () => {
      const res = await fetch(`/api/customers/${id}/credit-payments`)
      const j = await res.json()
      return (j.data?.sales ?? []) as CreditPaymentSale[]
    },
    staleTime: 2 * 60_000,
  })
  const creditPaymentSales = creditPaymentsData ?? []

  const [statementFrom, setStatementFrom] = useState('')
  const [statementTo,   setStatementTo]   = useState('')
  const [creditSearch,  setCreditSearch]  = useState('')
  const [downloadingStatement, setDownloadingStatement] = useState(false)
  const [downloadingReceiptId, setDownloadingReceiptId] = useState<string | null>(null)

  // Live-filtered view of on-account sales (search + date range)
  const filteredCreditSales = creditPaymentSales.filter((s) => {
    const ref = (s.sale_number ?? s.id.slice(-8)).toLowerCase()
    if (creditSearch && !ref.includes(creditSearch.toLowerCase())) return false
    if (statementFrom) {
      const saleDate = new Date(s.created_at)
      const from = new Date(statementFrom)
      from.setHours(0, 0, 0, 0)
      if (saleDate < from) return false
    }
    if (statementTo) {
      const saleDate = new Date(s.created_at)
      const to = new Date(statementTo)
      to.setHours(23, 59, 59, 999)
      if (saleDate > to) return false
    }
    return true
  })
  const hasActiveFilters = !!(creditSearch || statementFrom || statementTo)

  // Download the sale receipt PDF — reuses the same /api/pos/sales/[id]/pdf
  // endpoint that the POS uses, so formatting is always consistent.
  async function downloadPaymentReceipt(saleId: string, paymentId: string, saleRef: string) {
    if (downloadingReceiptId) return
    setDownloadingReceiptId(paymentId)
    try {
      const res = await fetch(`/api/pos/sales/${saleId}/pdf?paymentId=${paymentId}`)
      if (!res.ok) { toast.error('Failed to generate receipt'); return }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `receipt-${saleRef}-payment-${paymentId.slice(-6)}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Failed to download receipt')
    } finally {
      setDownloadingReceiptId(null)
    }
  }

  async function downloadStatement() {
    setDownloadingStatement(true)
    try {
      const params = new URLSearchParams()
      if (statementFrom) params.set('from', statementFrom)
      if (statementTo) params.set('to', statementTo)
      const res = await fetch(`/api/customers/${id}/statement?${params.toString()}`)
      if (!res.ok) { toast.error('Failed to generate statement'); return }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `statement-${id.slice(-8)}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setDownloadingStatement(false)
    }
  }

  // Customer Credit (on-account sales) — a separate system from the prepaid
  // Store Credits wallet above: this is accounts-receivable for unpaid/partially
  // paid sales, tracked on the `sales` table and managed on the /credits page.
  const onAccountSales = (customer?.sales ?? []).filter(
    (s) => s.payment_method === 'on_account' && s.payment_status !== 'paid'
  )
  const onAccountOutstanding = onAccountSales.reduce(
    (sum, s) => sum + (Number(s.total) - Number(s.amount_paid ?? 0)), 0
  )

  // Merged, newest-first list backing the "Invoices" tab — see CustomerDocument
  // comment above for why this can't just be `customer.invoices`.
  const documents: CustomerDocument[] = customer ? [
    ...customer.repairs.map((r): CustomerDocument => ({
      kind: 'repair',
      id: r.id,
      number: r.job_number,
      amount: r.actual_cost ?? Math.max(0, (r.estimated_cost ?? 0) - (r.discount_amount ?? 0)),
      date: r.created_at,
      status: r.status,
      downloadUrl: `/api/repairs/${r.id}/pdf`,
    })),
    ...customer.sales.map((s): CustomerDocument => ({
      kind: 'sale',
      id: s.id,
      number: s.sale_number ?? s.id.slice(-8),
      amount: s.total,
      date: s.created_at,
      status: s.payment_status,
      downloadUrl: `/api/pos/sales/${s.id}/pdf`,
    })),
    ...customer.invoices.map((inv): CustomerDocument => ({
      kind: 'invoice',
      id: inv.id,
      number: inv.invoice_number,
      amount: inv.total,
      date: inv.created_at,
      status: inv.status,
      downloadUrl: `/api/invoices/${inv.id}/pdf`,
    })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()) : []

  // Reuses the same fetch→blob→download pattern as downloadPaymentReceipt
  // above, generalized to whichever PDF endpoint the document kind owns.
  async function downloadCustomerDocument(doc: CustomerDocument) {
    if (downloadingReceiptId) return
    setDownloadingReceiptId(doc.id)
    try {
      const res = await fetch(doc.downloadUrl)
      if (!res.ok) { toast.error('Failed to generate document'); return }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${doc.kind}-${doc.number.replace(/[^a-zA-Z0-9-]/g, '')}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Failed to download document')
    } finally {
      setDownloadingReceiptId(null)
    }
  }

  function openEditCustomer() {
    if (!customer) return
    setCustForm({
      first_name: customer.first_name ?? '',
      last_name: customer.last_name ?? '',
      business_name: customer.business_name ?? '',
      email: customer.email ?? '',
      phone: customer.phone ?? '',
      address: customer.address ?? '',
      photo_url: String(customer.custom_fields?.photo_url ?? ''),
    })
    setEditOpen(true)
  }

  async function uploadCustomerPhoto(file: File) {
    if (!file.type.startsWith('image/')) { toast.error('Choose an image file.'); return }
    if (file.size > 10 * 1024 * 1024) { toast.error('Image is too large (max 10 MB).'); return }
    setUploadingPhoto(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/upload/image', { method: 'POST', body: fd })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.url) { toast.error(j.error ?? 'Upload failed.'); return }
      setCustForm((f) => ({ ...f, photo_url: j.url }))
    } finally {
      setUploadingPhoto(false)
      if (photoInputRef.current) photoInputRef.current.value = ''
    }
  }

  async function saveCustomer() {
    if (!customer || !custForm.first_name.trim()) return
    const email = custForm.email.trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error('Enter a valid email address.')
      return
    }
    setSavingCustomer(true)
    try {
      const res = await fetch(`/api/customers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: custForm.first_name.trim(),
          last_name: custForm.last_name.trim() || null,
          business_name: custForm.business_name.trim() || null,
          email: email || null,
          phone: custForm.phone.trim() || null,
          address: custForm.address.trim() || null,
          // Keep every other custom field; only the photo changes here.
          custom_fields: { ...(customer.custom_fields ?? {}), photo_url: custForm.photo_url || null },
        }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast.error(typeof j.error === 'string' ? j.error : (j.error?.message ?? 'Failed to save customer.'))
        return
      }
      toast.success('Customer updated.')
      setEditOpen(false)
      queryClient.invalidateQueries({ queryKey: ['customer-detail', id] })
      queryClient.invalidateQueries({ queryKey: ['customers'] })
    } finally {
      setSavingCustomer(false)
    }
  }

  async function saveAsset() {
    setSavingAsset(true)
    const { editing } = assetModal
    const url    = editing ? `/api/customers/assets/${editing.id}` : `/api/customers/${id}/assets`
    const method = editing ? 'PUT' : 'POST'
    const prev = queryClient.getQueryData<Asset[]>(['customer-assets', id])
    if (editing) {
      queryClient.setQueryData<Asset[]>(['customer-assets', id], (old = []) =>
        old.map(a => a.id === editing.id ? { ...a, ...assetForm } : a)
      )
    } else {
      const optimistic = { id: `temp-${Date.now()}`, ...assetForm, is_active: true } as Asset
      queryClient.setQueryData<Asset[]>(['customer-assets', id], (old = []) => [...old, optimistic])
    }
    setAssetModal({ open: false, editing: null })
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(assetForm) })
    if (res.ok) {
      queryClient.invalidateQueries({ queryKey: ['customer-assets', id] })
    } else {
      if (prev !== undefined) queryClient.setQueryData(['customer-assets', id], prev)
      setAssetModal({ open: true, editing })
      toast.error('Failed to save device.')
    }
    setSavingAsset(false)
  }

  async function handleConfirmDeleteAsset() {
    if (!confirmDeleteAsset) return
    const targetId = confirmDeleteAsset
    const prev = queryClient.getQueryData<Asset[]>(['customer-assets', id])
    setConfirmDeleteAsset(null)
    queryClient.setQueryData<Asset[]>(['customer-assets', id], (old = []) =>
      old.filter(a => a.id !== targetId)
    )
    setIsDeletingAsset(true)
    const res = await fetch(`/api/customers/assets/${targetId}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success('Device deleted successfully.')
      queryClient.invalidateQueries({ queryKey: ['customer-assets', id] })
    } else {
      if (prev !== undefined) queryClient.setQueryData(['customer-assets', id], prev)
      toast.error('Failed to delete device.')
    }
    setIsDeletingAsset(false)
  }

  async function saveVehicle() {
    setSavingVehicle(true)
    const { editing } = vehicleModal
    const url    = editing ? `/api/vehicles/${editing.id}` : '/api/vehicles'
    const method = editing ? 'PATCH' : 'POST'
    const body   = editing ? vehicleForm : { ...vehicleForm, customer_id: id }
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) {
      toast.success(editing ? 'Vehicle updated.' : 'Vehicle added.')
      setVehicleModal({ open: false, editing: null })
      queryClient.invalidateQueries({ queryKey: ['customer-detail', id] })
    } else {
      toast.error('Failed to save vehicle.')
    }
    setSavingVehicle(false)
  }

  async function handleConfirmDeleteVehicle() {
    if (!confirmDeleteVehicle) return
    const targetId = confirmDeleteVehicle
    setConfirmDeleteVehicle(null)
    setIsDeletingVehicle(true)
    const res = await fetch(`/api/vehicles/${targetId}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success('Vehicle deleted successfully.')
      queryClient.invalidateQueries({ queryKey: ['customer-detail', id] })
    } else {
      toast.error('Failed to delete vehicle.')
    }
    setIsDeletingVehicle(false)
  }

  async function addCredit() {
    const amount = parseFloat(creditAmount)
    if (!amount || amount <= 0) return
    const capturedNote = creditNote
    const prevCredits = queryClient.getQueryData<{ balance: number; transactions: CreditTxn[] } | null>(['customer-credits', id])
    const optimisticTxn: CreditTxn = {
      id: `temp-${Date.now()}`,
      amount,
      type: 'manual',
      note: capturedNote || null,
      created_at: new Date().toISOString(),
    }
    queryClient.setQueryData<{ balance: number; transactions: CreditTxn[] } | null>(['customer-credits', id], (old) => {
      if (!old) return old
      return { balance: old.balance + amount, transactions: [optimisticTxn, ...old.transactions] }
    })
    setAddCreditModal(false)
    setCreditAmount('')
    setCreditNote('')
    const res = await fetch(`/api/customers/${id}/store-credits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, note: capturedNote || undefined }),
    })
    if (res.ok) {
      queryClient.invalidateQueries({ queryKey: ['customer-credits', id] })
    } else {
      if (prevCredits !== undefined) queryClient.setQueryData(['customer-credits', id], prevCredits)
      toast.error('Failed to add store credit.')
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-32">
        <BrandSpinner size="lg" />
      </div>
    )
  }

  if (!customer) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-outline">
        <p>Customer not found</p>
        <Button variant="outline" className="mt-4" onClick={() => router.back()}>Go back</Button>
      </div>
    )
  }

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'overview',  label: 'Overview' },
    ...(!isRetailStore ? [{ id: 'repairs' as Tab, label: 'Repairs', count: customer.stats.repair_count }] : []),
    { id: 'sales',     label: 'Sales',    count: customer.stats.sale_count },
    { id: 'credits',   label: 'Credits & Points' },
    { id: 'invoices',  label: 'Invoices', count: customer.stats.repair_count + customer.stats.sale_count + customer.stats.invoice_count },
    ...(!isRetailStore ? [{ id: 'assets' as Tab, label: 'Devices', count: assets.length }] : []),
    ...(isTyreShop ? [{ id: 'vehicles' as Tab, label: 'Vehicles', count: customer.vehicles.length }] : []),
  ]

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="outline" size="icon" onClick={() => router.back()} className="h-9 w-9 shrink-0 rounded-full text-on-surface-variant hover:text-on-surface">
              <ArrowLeft className="h-4 w-4" strokeWidth={2.5} />
            </Button>
            <button
              type="button"
              onClick={openEditCustomer}
              title="Edit customer / photo"
              className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary ring-offset-2 transition hover:ring-2 hover:ring-primary/40"
            >
              {customer.custom_fields?.photo_url
                ? <img src={String(customer.custom_fields.photo_url)} alt="" className="h-full w-full object-cover" />
                : <User className="h-5 w-5" />}
            </button>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-on-surface">
                {customer.first_name} {customer.last_name ?? ''}
              </h1>
              <p className="mt-1 text-sm text-on-surface-variant">Customer since {new Date(customer.created_at).toLocaleDateString()}</p>
            </div>
            <Button variant="outline" size="sm" onClick={openEditCustomer} className="shrink-0">
              <Pencil className="h-4 w-4" />
              Edit
            </Button>
          </div>
          <div className="text-right">
            <p className="text-sm text-on-surface-variant">Total spend</p>
            <p className="text-2xl font-semibold tabular-nums tracking-tight text-on-surface">{formatCurrency(customer.stats.total_spend)}</p>
          </div>
        </div>

        {/* Tabs */}
        <UnderlineTabs
          items={TABS.map((t) => ({ value: t.id, label: t.label, count: t.count !== undefined && t.count > 0 ? t.count : undefined }))}
          value={tab}
          onChange={(v) => setTab(v)}
        />
      </div>

      {/* Overview */}
      {tab === 'overview' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardContent className="pt-4 space-y-3">
              <h3 className="text-base font-semibold text-on-surface">Contact</h3>
              {customer.phone && (
                <div className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <Phone className="h-4 w-4 text-outline" />
                  {customer.phone}
                </div>
              )}
              {customer.email && (
                <div className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <Mail className="h-4 w-4 text-outline" />
                  {customer.email}
                </div>
              )}
              {customer.address && (
                <div className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <MapPin className="h-4 w-4 text-outline" />
                  {customer.address}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-4">
              <h3 className="mb-3 text-base font-semibold text-on-surface">Activity</h3>
              <div className="grid grid-cols-2 gap-3">
                {!isRetailStore && <Stat label="Repairs" value={customer.stats.repair_count} icon={<Wrench className="h-4 w-4" />} />}
                <Stat label="Sales" value={customer.stats.sale_count} icon={<ShoppingBag className="h-4 w-4" />} />
                <Stat label="Invoices" value={customer.stats.invoice_count} icon={<FileText className="h-4 w-4" />} />
                <Stat label="Total Spend" value={formatCurrency(customer.stats.total_spend)} />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Repairs tab */}
      {tab === 'repairs' && (
        <div className="space-y-2">
          {customer.repairs.length === 0 ? (
            <EmptyState message="No repairs yet" />
          ) : (
            customer.repairs.map((r) => (
              <button
                key={r.id}
                onClick={() => router.push(`/repairs/${r.id}`)}
                className="flex w-full items-center gap-3 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 text-left transition-colors hover:bg-surface-container-low"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-mono text-sm font-semibold text-primary">{r.job_number}</p>
                  <p className="truncate text-xs text-on-surface-variant">
                    {[r.device_brand, r.device_model].filter(Boolean).join(' ') || '—'}
                  </p>
                </div>
                <Badge variant={REPAIR_STATUS_VARIANTS[r.status]} className="shrink-0 text-xs">
                  {r.status.replace('_', ' ')}
                </Badge>
                <div className="text-right shrink-0">
                  <p className="text-xs font-medium text-on-surface">
                    {r.actual_cost
                      ? formatCurrency(r.actual_cost)
                      : r.estimated_cost
                      ? `~${formatCurrency(Math.max(0, r.estimated_cost - (r.discount_amount ?? 0)))}`
                      : '—'}
                  </p>
                  <p className="text-xs text-on-surface-variant">{new Date(r.created_at).toLocaleDateString()}</p>
                </div>
              </button>
            ))
          )}
        </div>
      )}

      {/* Sales tab */}
      {tab === 'sales' && (
        <div className="space-y-2">
          {customer.sales.length === 0 ? (
            <EmptyState message="No sales yet" />
          ) : (
            customer.sales.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-2xl border border-outline-variant bg-surface-container-lowest p-4">
                <div>
                  <p className="text-sm font-medium text-on-surface">{formatCurrency(s.total)}</p>
                  <p className="text-xs text-on-surface-variant">{s.payment_method.replace('_', ' ')}</p>
                </div>
                <p className="text-xs text-on-surface-variant">{formatDateTime(s.created_at)}</p>
              </div>
            ))
          )}
        </div>
      )}

      {/* Invoices tab — unified view of every money document: repairs, POS
          sales, and manually-created custom invoices, each downloadable via
          the same PDF endpoint its own page already uses. */}
      {tab === 'invoices' && (
        <div className="space-y-2">
          {documents.length === 0 ? (
            <EmptyState message="No invoices, sales, or repairs yet" />
          ) : (
            documents.map((doc) => (
              <div key={`${doc.kind}-${doc.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${DOCUMENT_KIND_COLOR[doc.kind]}`}>
                    {DOCUMENT_KIND_LABEL[doc.kind]}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-semibold text-primary">{doc.number}</p>
                    <p className="text-xs text-on-surface-variant">{formatDateTime(doc.date)}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {doc.status && (
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${INVOICE_STATUS_COLOR[doc.status] ?? 'bg-surface-container text-on-surface-variant'}`}>
                      {doc.status.replace('_', ' ')}
                    </span>
                  )}
                  <p className="text-sm font-bold text-on-surface">{formatCurrency(doc.amount)}</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={downloadingReceiptId === doc.id}
                    onClick={() => downloadCustomerDocument(doc)}
                    className="disabled:cursor-wait"
                  >
                    {downloadingReceiptId === doc.id
                      ? <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                      : <Download className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Assets (Devices) tab */}
      {tab === 'assets' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => { setAssetForm(emptyAssetForm); setAssetModal({ open: true, editing: null }) }}>
              <Plus className="h-4 w-4" /> Add Device
            </Button>
          </div>
          {assets.length === 0 ? (
            <EmptyState message="No devices registered" />
          ) : (
            <div className="divide-y divide-outline-variant overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest">
              {assets.map((a) => (
                <div key={a.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-outline-variant">
                      <Cpu className="h-4 w-4 text-on-surface-variant" />
                    </div>
                    <div>
                      <p className="font-medium text-on-surface">{a.name}</p>
                      <p className="text-xs text-on-surface-variant">
                        {[a.brand, a.model].filter(Boolean).join(' ')}
                        {a.serial_number ? ` · S/N: ${a.serial_number}` : ''}
                        {a.imei ? ` · IMEI: ${a.imei}` : ''}
                      </p>
                      {(a.repairs?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => setTab('repairs')}
                          className="mt-0.5 text-xs font-medium text-primary hover:underline"
                        >
                          {a.repairs!.length} repair{a.repairs!.length !== 1 ? 's' : ''}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setAssetForm({ name: a.name, brand: a.brand ?? '', model: a.model ?? '', serial_number: a.serial_number ?? '', imei: a.imei ?? '', color: a.color ?? '' })
                        setAssetModal({ open: true, editing: a })
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteAsset(a.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-400" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Vehicles tab */}
      {tab === 'vehicles' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => { setVehicleForm(emptyVehicleForm); setVehicleModal({ open: true, editing: null }) }}>
              <Plus className="h-4 w-4" /> Add Vehicle
            </Button>
          </div>
          {customer.vehicles.length === 0 ? (
            <EmptyState message="No vehicles registered" />
          ) : (
            <div className="divide-y divide-outline-variant overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest">
              {customer.vehicles.map((v) => (
                <div key={v.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-outline-variant">
                      <Car className="h-4 w-4 text-on-surface-variant" />
                    </div>
                    <div>
                      <p className="font-mono font-medium text-on-surface">{v.registration_number}</p>
                      <p className="text-xs text-on-surface-variant">
                        {[v.make, v.model].filter(Boolean).join(' ') || 'No make/model'}
                        {v.tyre_size ? ` · ${v.tyre_size}` : ''}
                        {v.colour ? ` · ${v.colour}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setVehicleForm({
                          registration_number: v.registration_number,
                          make: v.make ?? '', model: v.model ?? '',
                          colour: v.colour ?? '', tyre_size: v.tyre_size ?? '', notes: v.notes ?? '',
                        })
                        setVehicleModal({ open: true, editing: v })
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteVehicle(v.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-400" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Credits & Points tab */}
      {tab === 'credits' && (
        <div className="space-y-6">

          {/* ── Top row: Store Credits + Loyalty Points ────────────────────── */}
          <div className="grid gap-4 sm:grid-cols-2">

            {/* Store Credits Card */}
            <div className="space-y-4 rounded-2xl border border-outline-variant bg-surface-container-lowest p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <CreditCard className="h-[18px] w-[18px]" />
                  </span>
                  <div>
                    <p className="text-sm text-on-surface-variant">Store Credits</p>
                    <p className="text-2xl font-semibold leading-tight tracking-tight tabular-nums text-on-surface">{formatCurrency(creditBalance)}</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => setAddCreditModal(true)} className="gap-1">
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {creditTxns.length === 0
                  ? <p className="py-2 text-center text-xs text-on-surface-variant">No transactions yet</p>
                  : creditTxns.map((t) => (
                    <div key={t.id} className="flex items-center justify-between rounded-xl bg-surface-container-low px-3 py-2 text-xs">
                      <span className={`font-semibold tabular-nums ${t.amount >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                        {t.amount >= 0 ? '+' : ''}{formatCurrency(t.amount)}
                      </span>
                      <span className="mx-2 max-w-[8rem] truncate text-on-surface-variant">{t.note ?? t.type}</span>
                      <span className="shrink-0 text-on-surface-variant">{new Date(t.created_at).toLocaleDateString()}</span>
                    </div>
                  ))
                }
              </div>
            </div>

            {/* Loyalty Points Card */}
            <div className="space-y-4 rounded-2xl border border-outline-variant bg-surface-container-lowest p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
                  <Star className="h-[18px] w-[18px]" />
                </span>
                <div>
                  <p className="text-sm text-on-surface-variant">Loyalty Points</p>
                  <p className="text-2xl font-semibold leading-tight tracking-tight tabular-nums text-on-surface">{loyaltyBalance.toLocaleString()} <span className="text-base font-medium text-on-surface-variant">pts</span></p>
                </div>
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {loyaltyTxns.length === 0
                  ? <p className="py-2 text-center text-xs text-on-surface-variant">No transactions yet</p>
                  : loyaltyTxns.map((t) => (
                    <div key={t.id} className="flex items-center justify-between rounded-xl bg-surface-container-low px-3 py-2 text-xs">
                      <span className={`font-semibold tabular-nums ${t.points >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                        {t.points >= 0 ? '+' : ''}{t.points} pts
                      </span>
                      <span className="text-on-surface-variant">{t.type}</span>
                      <span className="shrink-0 text-on-surface-variant">{new Date(t.created_at).toLocaleDateString()}</span>
                    </div>
                  ))
                }
              </div>
            </div>
          </div>

          {/* ── Customer Credit — full-width tabular ──────────────────────── */}
          <div className="overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest">
            {/* Section header */}
            <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
                  <Banknote className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm text-on-surface-variant">On-Account Sales</p>
                  <p className="text-base font-semibold leading-tight text-on-surface">Customer Credit</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm text-on-surface-variant">Total Outstanding</p>
                <p className={`text-2xl font-semibold leading-tight tracking-tight tabular-nums ${onAccountOutstanding > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                  {formatCurrency(onAccountOutstanding)}
                </p>
              </div>
            </div>

            {/* Filter toolbar */}
            <div className="space-y-2 border-y border-outline-variant bg-surface-container-low px-5 py-3">
              {/* Row 1: Search + date range */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Sale # search */}
                <div className="relative flex items-center">
                  <svg className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-on-surface-variant" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                  <input
                    type="text"
                    placeholder="Search sale #..."
                    value={creditSearch}
                    onChange={(e) => setCreditSearch(e.target.value)}
                    className="h-9 w-44 rounded-full border border-outline-variant bg-surface-container-lowest pl-8 pr-3 text-xs text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
                  />
                </div>

                {/* Date range */}
                <div className="flex h-9 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-3">
                  <span className="shrink-0 text-xs text-on-surface-variant">From</span>
                  <input
                    type="date"
                    value={statementFrom}
                    onChange={(e) => setStatementFrom(e.target.value)}
                    className="w-[118px] border-0 bg-transparent text-xs text-on-surface focus:outline-none"
                  />
                </div>
                <span className="text-xs font-medium text-on-surface-variant">→</span>
                <div className="flex h-9 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest px-3">
                  <span className="shrink-0 text-xs text-on-surface-variant">To</span>
                  <input
                    type="date"
                    value={statementTo}
                    onChange={(e) => setStatementTo(e.target.value)}
                    className="w-[118px] border-0 bg-transparent text-xs text-on-surface focus:outline-none"
                  />
                </div>

                {/* Clear filters */}
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => { setCreditSearch(''); setStatementFrom(''); setStatementTo('') }}
                    className="flex h-9 items-center gap-1 rounded-full border border-outline-variant bg-surface-container-lowest px-3 text-xs text-on-surface-variant transition-colors hover:border-red-400 hover:text-red-600"
                  >
                    <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
                    Clear
                  </button>
                )}

                {/* Spacer */}
                <div className="flex-1" />

                {/* Actions */}
                <Button size="sm" variant="outline" loading={downloadingStatement} onClick={downloadStatement} className="h-9 gap-1 text-xs font-medium">
                  <Download className="h-3.5 w-3.5" /> Statement
                </Button>
                <Link href="/credits" className="flex h-9 items-center text-xs font-medium text-primary hover:underline">
                  Manage →
                </Link>
              </div>

              {/* Active filter summary */}
              {hasActiveFilters && (
                <p className="text-xs text-on-surface-variant">
                  Showing {filteredCreditSales.length} of {creditPaymentSales.length} sales
                  {creditSearch ? ` · matching "${creditSearch}"` : ''}
                  {(statementFrom || statementTo) ? ` · ${statementFrom || '…'} → ${statementTo || '…'}` : ''}
                </p>
              )}
            </div>

            {/* Table */}
            {filteredCreditSales.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center text-on-surface-variant">
                <Receipt className="mb-3 h-10 w-10 opacity-30" />
                {creditPaymentSales.length === 0
                  ? <><p className="text-sm font-medium">No on-account sales</p><p className="mt-1 text-xs">Sales paid by &quot;On Account&quot; will appear here</p></>
                  : <><p className="text-sm font-medium">No results match your filters</p><p className="mt-1 text-xs">Try adjusting the date range or sale # search</p></>}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-primary">
                    <tr>
                      <th className="whitespace-nowrap px-5 py-3.5 text-left text-[13px] font-medium text-white">Sale #</th>
                      <th className="whitespace-nowrap px-4 py-3.5 text-left text-[13px] font-medium text-white">Sale Date</th>
                      <th className="whitespace-nowrap px-4 py-3.5 text-right text-[13px] font-medium text-white">Total</th>
                      <th className="whitespace-nowrap px-4 py-3.5 text-right text-[13px] font-medium text-white">Paid</th>
                      <th className="whitespace-nowrap px-4 py-3.5 text-right text-[13px] font-medium text-white">Outstanding</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-left text-[13px] font-medium text-white">Payments</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCreditSales.map((s) => {
                      const outstanding = Number(s.total) - Number(s.amount_paid ?? 0)
                      const isPaid = outstanding <= 0.01
                      return (
                        <tr key={s.id} className="group border-t border-outline-variant transition-colors first:border-t-0 hover:bg-surface-container-low">
                          {/* Sale # */}
                          <td className="px-5 py-4 align-top">
                            <span className="font-mono text-xs font-semibold text-primary">
                              #{s.sale_number ?? s.id.slice(-8).toUpperCase()}
                            </span>
                          </td>
                          {/* Date */}
                          <td className="px-4 py-4 align-top text-xs text-on-surface-variant">
                            {new Date(s.created_at).toLocaleDateString()}
                          </td>
                          {/* Total */}
                          <td className="px-4 py-4 text-right align-top text-xs font-semibold tabular-nums text-on-surface">
                            {formatCurrency(Number(s.total))}
                          </td>
                          {/* Paid */}
                          <td className="px-4 py-4 text-right align-top text-xs font-semibold tabular-nums text-emerald-600">
                            {formatCurrency(Number(s.amount_paid ?? 0))}
                          </td>
                          {/* Outstanding badge */}
                          <td className="px-4 py-4 text-right align-top">
                            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              isPaid
                                ? 'bg-emerald-500/10 text-emerald-600'
                                : 'bg-red-500/10 text-red-600'
                            }`}>
                              {isPaid ? '✓ Cleared' : formatCurrency(outstanding)}
                            </span>
                          </td>
                          {/* Payment sub-rows */}
                          <td className="px-5 py-4 align-top">
                            {s.payments.length === 0 ? (
                              <span className="text-xs italic text-on-surface-variant">No payments yet</span>
                            ) : (
                              <div className="space-y-1.5">
                                {s.payments.map((p) => (
                                  <div key={p.id} className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs text-on-surface-variant">
                                      {new Date(p.created_at).toLocaleDateString()}
                                    </span>
                                    <span className="rounded-full bg-surface-container px-2 py-0.5 text-xs font-medium capitalize text-on-surface-variant">
                                      {p.method}
                                    </span>
                                    <span className="text-xs font-semibold tabular-nums text-emerald-600">
                                      +{formatCurrency(Number(p.amount))}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={downloadingReceiptId === p.id}
                                      title="Download receipt for this payment"
                                      onClick={() => downloadPaymentReceipt(s.id, p.id, s.sale_number ?? s.id.slice(-8).toUpperCase())}
                                      className="ml-auto flex items-center gap-1 rounded-full border border-outline-variant bg-surface-container-lowest px-2.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:cursor-wait disabled:opacity-50"
                                    >
                                      {downloadingReceiptId === p.id
                                        ? <svg className="h-3 w-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                                        : <Download className="h-3 w-3" />}
                                      Receipt
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Asset modal */}
      <Modal
        open={assetModal.open}
        onClose={() => setAssetModal({ open: false, editing: null })}
        title={assetModal.editing ? 'Edit Device' : 'Add Device'}
        size="sm"
      >
        <div className="space-y-3">
          <Input label="Name / Nickname *" value={assetForm.name} onChange={(e) => setAssetForm((f) => ({ ...f, name: e.target.value }))} />
          <div className="grid grid-cols-2 gap-2">
            <Input label="Brand"  value={assetForm.brand}  onChange={(e) => setAssetForm((f) => ({ ...f, brand: e.target.value }))} />
            <Input label="Model"  value={assetForm.model}  onChange={(e) => setAssetForm((f) => ({ ...f, model: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input label="Serial No." value={assetForm.serial_number} onChange={(e) => setAssetForm((f) => ({ ...f, serial_number: e.target.value }))} />
            <Input label="IMEI"        value={assetForm.imei}          onChange={(e) => setAssetForm((f) => ({ ...f, imei: e.target.value }))} />
          </div>
          <Input label="Color" value={assetForm.color} onChange={(e) => setAssetForm((f) => ({ ...f, color: e.target.value }))} />
          <Button className="w-full" onClick={saveAsset} loading={savingAsset} disabled={!assetForm.name.trim()}>
            Save Device
          </Button>
        </div>
      </Modal>

      {/* Edit customer modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Customer">
        <div className="space-y-3">
          {/* Photo: round avatar, click to upload (phones offer the camera too) */}
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={uploadingPhoto}
              className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-full bg-primary/10 text-primary ring-1 ring-outline-variant"
              aria-label="Change photo"
            >
              {custForm.photo_url
                ? <img src={custForm.photo_url} alt="" className="h-full w-full object-cover" />
                : <User className="mx-auto h-8 w-8" />}
              <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100">
                {uploadingPhoto
                  ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  : <Camera className="h-5 w-5" />}
              </span>
            </button>
            <div className="space-y-1">
              <p className="text-sm font-medium text-on-surface">Photo</p>
              <div className="flex items-center gap-3 text-xs">
                <button type="button" onClick={() => photoInputRef.current?.click()} disabled={uploadingPhoto} className="font-medium text-primary hover:underline">
                  {uploadingPhoto ? 'Uploading…' : custForm.photo_url ? 'Change' : 'Upload photo'}
                </button>
                {custForm.photo_url && !uploadingPhoto && (
                  <button type="button" onClick={() => setCustForm((f) => ({ ...f, photo_url: '' }))} className="text-on-surface-variant hover:text-red-500">
                    Remove
                  </button>
                )}
              </div>
              <p className="text-[11px] text-outline">JPG, PNG or WebP, up to 10 MB</p>
            </div>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCustomerPhoto(f) }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input label="First name *" value={custForm.first_name} onChange={(e) => setCustForm((f) => ({ ...f, first_name: e.target.value }))} />
            <Input label="Last name" value={custForm.last_name} onChange={(e) => setCustForm((f) => ({ ...f, last_name: e.target.value }))} />
          </div>
          <Input label="Business name" value={custForm.business_name} onChange={(e) => setCustForm((f) => ({ ...f, business_name: e.target.value }))} />
          <div className="grid grid-cols-2 gap-2">
            <Input label="Phone" value={custForm.phone} onChange={(e) => setCustForm((f) => ({ ...f, phone: e.target.value }))} />
            <Input label="Email" type="email" value={custForm.email} onChange={(e) => setCustForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
          <Input label="Address" value={custForm.address} onChange={(e) => setCustForm((f) => ({ ...f, address: e.target.value }))} />
          <Button className="w-full" onClick={saveCustomer} loading={savingCustomer} disabled={!custForm.first_name.trim() || uploadingPhoto}>
            Save Customer
          </Button>
        </div>
      </Modal>

      {/* Vehicle modal */}
      <Modal
        open={vehicleModal.open}
        onClose={() => setVehicleModal({ open: false, editing: null })}
        title={vehicleModal.editing ? 'Edit Vehicle' : 'Add Vehicle'}
        size="sm"
      >
        <div className="space-y-3">
          <Input label="Registration Number *" placeholder="AB12 CDE" value={vehicleForm.registration_number} onChange={(e) => setVehicleForm((f) => ({ ...f, registration_number: e.target.value }))} />
          <Input
            label="Make & Model"
            value={[vehicleForm.make, vehicleForm.model].filter(Boolean).join(' ')}
            onChange={(e) => setVehicleForm((f) => ({ ...f, make: e.target.value, model: '' }))}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input label="Colour"    value={vehicleForm.colour}    onChange={(e) => setVehicleForm((f) => ({ ...f, colour: e.target.value }))} />
            <Input label="Tyre Size" placeholder="205/55R16" value={vehicleForm.tyre_size} onChange={(e) => setVehicleForm((f) => ({ ...f, tyre_size: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-on-surface-variant">Notes</label>
            <textarea rows={2} className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3.5 py-2 text-sm focus:border-primary focus:outline-none" value={vehicleForm.notes} onChange={(e) => setVehicleForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          <Button className="w-full" onClick={saveVehicle} loading={savingVehicle} disabled={!vehicleForm.registration_number.trim()}>
            Save Vehicle
          </Button>
        </div>
      </Modal>

      {/* Add credit modal */}
      <Modal
        open={addCreditModal}
        onClose={() => setAddCreditModal(false)}
        title="Add Store Credit"
        size="sm"
      >
        <div className="space-y-3">
          <Input
            label="Amount (£)"
            type="number"
            min="0.01"
            step="0.01"
            value={creditAmount}
            onChange={(e) => setCreditAmount(e.target.value)}
          />
          <div>
            <label className="mb-1 block text-sm font-medium text-on-surface-variant">Note (optional)</label>
            <input
              value={creditNote}
              onChange={(e) => setCreditNote(e.target.value)}
              className="h-10 w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3.5 text-sm focus:border-primary focus:outline-none"
              placeholder="e.g. Refund, Goodwill gesture..."
            />
          </div>
          <Button
            className="w-full"
            onClick={addCredit}
            disabled={!creditAmount || parseFloat(creditAmount) <= 0}
          >
            Add {creditAmount ? formatCurrency(parseFloat(creditAmount) || 0) : ''} Credit
          </Button>
        </div>
      </Modal>

      <ConfirmModal
        open={!!confirmDeleteAsset}
        onClose={() => setConfirmDeleteAsset(null)}
        onConfirm={handleConfirmDeleteAsset}
        title="Delete Device?"
        description="Are you sure you want to delete this device? This action cannot be undone."
        confirmLabel="Delete"
        loading={isDeletingAsset}
      />

      <ConfirmModal
        open={!!confirmDeleteVehicle}
        onClose={() => setConfirmDeleteVehicle(null)}
        onConfirm={handleConfirmDeleteVehicle}
        title="Delete Vehicle?"
        description="Are you sure you want to delete this vehicle? Past job history is kept, but it won't be selectable for new jobs."
        confirmLabel="Delete"
        loading={isDeletingVehicle}
      />
    </div>
  )
}

function Stat({ label, value, icon }: { label: string; value: string | number; icon?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      {icon && <span className="text-on-surface-variant">{icon}</span>}
      <div>
        <p className="text-xs text-on-surface-variant">{label}</p>
        <p className="text-sm font-semibold text-on-surface">{value}</p>
      </div>
    </div>
  )
}

function EmptyState({ message }: { message: string }) {
  return <KitEmptyState title={message} />
}
