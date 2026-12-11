'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Eye, Pencil, Trash2, FileDown, FileSpreadsheet, Printer, Columns, FileText, MoreHorizontal } from 'lucide-react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared/page-header'
import { Input } from '@/components/ui/input'
import { DataTable } from '@/components/shared/data-table'
import { InlineFormSheet } from '@/components/shared/inline-form-sheet'
import { CustomFieldRenderer, useCustomFieldDefs } from '@/components/shared/custom-field-renderer'
import { useAuthStore } from '@/store/auth.store'
import { formatDate } from '@/lib/utils'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@/lib/zod-resolver'
import { z } from 'zod'
import { PhoneInput } from '@/components/ui/phone-input'
import { VehiclePicker, NewVehicleFields, type VehicleValue } from '@/components/vehicles/vehicle-picker'
import validations from '@/components/layout/number-validations.json'
import type { ColumnDef, VisibilityState } from '@tanstack/react-table'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { showApiError } from '@/lib/limit-error'

interface CustomerRow {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  business_name: string | null
  created_at: string
  vehicles?: { registration_number: string }[]
}

const schema = z.object({
  first_name: z.string().min(1, 'First name is required'),
  last_name: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  address: z.string().optional(),
  business_name: z.string().optional(),
}).refine((data) => {
  if (!data.phone || !data.phone.startsWith('+')) return true
  const sortedValidations = [...validations].sort((a, b) => b.phone.length - a.phone.length)
  const rule = sortedValidations.find(v => data.phone!.startsWith('+' + v.phone.replace('-', '')))
  if (!rule) return true
  const dialCode = rule.phone.replace('-', '')
  const digitsOnly = data.phone.slice(dialCode.length + 1)
  const length = digitsOnly.length
  if (Array.isArray(rule.phoneLength)) return rule.phoneLength.includes(length)
  if (rule.phoneLength) return length === rule.phoneLength
  if (rule.min && length < rule.min) return false
  if (rule.max && length > rule.max) return false
  return true
}, {
  message: 'Invalid phone number length for the selected country',
  path: ['phone'],
})

type FormData = z.infer<typeof schema>

const EMPTY_VEHICLE: VehicleValue = { registration_number: '', make: '', model: '', colour: '', tyre_size: '', notes: '' }

const EXPORTABLE_COLUMNS = ['Sr#', 'Name', 'Email', 'Business Name', 'Contact No', 'Address']

function exportCSV(customers: CustomerRow[]) {
  const rows = [
    EXPORTABLE_COLUMNS.join(','),
    ...customers.map((c, i) =>
      [
        i + 1,
        `"${[c.first_name, c.last_name].filter(Boolean).join(' ')}"`,
        `"${c.email ?? 'N/A'}"`,
        `"${c.business_name ?? 'N/A'}"`,
        `"${c.phone ?? 'N/A'}"`,
        `"${c.address ?? 'N/A'}"`,
      ].join(',')
    ),
  ]
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'customers.csv'
  a.click()
}

function exportExcel(customers: CustomerRow[]) {
  const rows = [
    EXPORTABLE_COLUMNS,
    ...customers.map((c, i) => [
      i + 1,
      [c.first_name, c.last_name].filter(Boolean).join(' '),
      c.email ?? 'N/A',
      c.business_name ?? 'N/A',
      c.phone ?? 'N/A',
      c.address ?? 'N/A',
    ]),
  ]
  const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Customers"><Table>${rows.map((r) => `<Row>${r.map((v) => `<Cell><Data ss:Type="String">${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'customers.xls'
  a.click()
}

function exportPDF(customers: CustomerRow[]) {
  const html = `<html><head><title>Customers</title><style>body{font-family:sans-serif;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left}th{background:#0d7070;color:#fff}</style></head><body><h2>Customers</h2><table><thead><tr>${EXPORTABLE_COLUMNS.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${customers.map((c, i) => `<tr><td>${i + 1}</td><td>${[c.first_name, c.last_name].filter(Boolean).join(' ')}</td><td>${c.email ?? 'N/A'}</td><td>${c.business_name ?? 'N/A'}</td><td>${c.phone ?? 'N/A'}</td><td>${c.address ?? 'N/A'}</td></tr>`).join('')}</tbody></table></body></html>`
  const w = window.open('', '_blank')
  if (!w) return
  w.document.write(html)
  w.document.close()
  w.print()
}

export default function CustomersPage() {
  const { activeBranch, verticalTemplateSlug } = useAuthStore()
  const isTyreShop = verticalTemplateSlug === 'mobile-tyre-fitting'
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()

  const [search, setSearch] = useState('')
  const [pageSize, setPageSize] = useState(20)

  // URL-based page state
  const page = parseInt(searchParams.get('page') || '0', 10)

  const setPage = useCallback((newPage: number) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('page', String(newPage))
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }, [searchParams, pathname, router])

  // Create sheet
  const [sheetOpen, setSheetOpen] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const { defs: customerFieldDefs } = useCustomFieldDefs('customers')
  const [newVehicle, setNewVehicle] = useState<VehicleValue | null>(null)

  // Edit sheet
  const [editSheetOpen, setEditSheetOpen] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<CustomerRow | null>(null)
  // Second step when the customer has sales/repairs/invoices etc.
  const [historyDelete, setHistoryDelete] = useState<{ target: CustomerRow; impact: DeleteImpact } | null>(null)
  const [forceDeleting, setForceDeleting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  // Edit sheet — vehicles (tyre template only), mirrors the Add Customer
  // sheet's vehicle section so both forms behave consistently.
  const [editVehicles, setEditVehicles] = useState<VehicleValue[]>([])
  const [showAddEditVehicle, setShowAddEditVehicle] = useState(false)
  const [editVehicleDraft, setEditVehicleDraft] = useState<VehicleValue>(EMPTY_VEHICLE)
  const [savingEditVehicle, setSavingEditVehicle] = useState(false)

  // Column visibility
  const [colVisibility, setColVisibility] = useState<VisibilityState>({})
  const [colMenuOpen, setColMenuOpen] = useState(false)
  const colMenuRef = useRef<HTMLDivElement>(null)

  const createForm = useForm<FormData>({ resolver: zodResolver(schema) })
  const editForm = useForm<FormData>({ resolver: zodResolver(schema) })

  const { data: customerData, isLoading: loading } = useQuery({
    queryKey: ['customers', activeBranch?.id, page, pageSize, search],
    queryFn: async () => {
      const params = new URLSearchParams({
        branch_id: activeBranch!.id,
        page: String(page + 1),
        limit: String(pageSize),
      })
      if (search) params.set('search', search)
      const res = await fetch(`/api/customers?${params}`)
      const json = await res.json()
      return {
        rows: json.data ?? [],
        total: json.meta?.total ?? 0
      }
    },
    enabled: !!activeBranch,
    staleTime: 30_000,
  })

  const customers = customerData?.rows ?? []
  const total = customerData?.total ?? 0

  // Close column menu on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setColMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function onCreate(data: FormData) {
    if (!activeBranch) return
    setCreateError(null)
    const customersKey = ['customers', activeBranch.id, page, pageSize, search]
    const prev = queryClient.getQueryData(customersKey)
    const optimistic: CustomerRow = {
      id: `temp-${Date.now()}`,
      first_name: data.first_name,
      last_name: data.last_name ?? null,
      email: data.email || null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      business_name: data.business_name ?? null,
      created_at: new Date().toISOString(),
    }
    const vehicleToCreate = newVehicle
    createForm.reset()
    setNewVehicle(null)
    setSheetOpen(false)
    queryClient.setQueryData(customersKey, (old: any) => {
      if (!old?.rows) return old
      return { ...old, rows: [optimistic, ...old.rows], total: old.total + 1 }
    })
    const res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, branch_id: activeBranch.id, custom_fields: customFields }),
    })
    if (res.ok) {
      const json = await res.json()
      const createdId = json.data?.id
      if (createdId && vehicleToCreate?.registration_number.trim()) {
        const vehRes = await fetch('/api/vehicles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer_id: createdId,
            registration_number: vehicleToCreate.registration_number,
            make: vehicleToCreate.make || null,
            model: vehicleToCreate.model || null,
            colour: vehicleToCreate.colour || null,
            tyre_size: vehicleToCreate.tyre_size || null,
            notes: vehicleToCreate.notes || null,
          }),
        }).catch(() => null)
        if (!vehRes?.ok) toast.error('Customer saved, but the vehicle could not be added. Add it from the customer’s page.')
      }
      queryClient.invalidateQueries({ queryKey: ['customers', activeBranch?.id] })
    } else {
      if (prev) queryClient.setQueryData(customersKey, prev)
      const j = await res.json()
      showApiError(j?.error, router, 'max_customers', 'Failed to create customer.')
    }
  }

  function openEdit(customer: CustomerRow) {
    setEditingCustomer(customer)
    editForm.reset({
      first_name: customer.first_name,
      last_name: customer.last_name ?? '',
      email: customer.email ?? '',
      phone: customer.phone ?? '',
      address: customer.address ?? '',
      business_name: customer.business_name ?? '',
    })
    setEditError(null)
    setEditVehicles([])
    setShowAddEditVehicle(false)
    setEditVehicleDraft(EMPTY_VEHICLE)
    setEditSheetOpen(true)
    if (isTyreShop) {
      fetch(`/api/vehicles?customer_id=${customer.id}`)
        .then((r) => r.json())
        .then((j) => setEditVehicles(j.data ?? []))
        .catch(() => {})
    }
  }

  async function addEditVehicle() {
    if (!editingCustomer || !editVehicleDraft.registration_number.trim()) return
    setSavingEditVehicle(true)
    try {
      const res = await fetch('/api/vehicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: editingCustomer.id,
          registration_number: editVehicleDraft.registration_number,
          make: editVehicleDraft.make || null,
          model: editVehicleDraft.model || null,
          colour: editVehicleDraft.colour || null,
          tyre_size: editVehicleDraft.tyre_size || null,
          notes: editVehicleDraft.notes || null,
        }),
      })
      if (res.ok) {
        const json = await res.json()
        setEditVehicles((prev) => [...prev, json.data])
        setEditVehicleDraft(EMPTY_VEHICLE)
        setShowAddEditVehicle(false)
      } else {
        toast.error('Failed to add vehicle.')
      }
    } finally {
      setSavingEditVehicle(false)
    }
  }

  async function onEdit(data: FormData) {
    if (!editingCustomer) return
    setEditError(null)
    const customersKey = ['customers', activeBranch?.id, page, pageSize, search]
    const prev = queryClient.getQueryData(customersKey)
    const updated: CustomerRow = {
      ...editingCustomer,
      first_name: data.first_name,
      last_name: data.last_name ?? null,
      email: data.email || null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      business_name: data.business_name ?? null,
    }
    setEditSheetOpen(false)
    queryClient.setQueryData(customersKey, (old: any) => {
      if (!old?.rows) return old
      return { ...old, rows: old.rows.map((r: CustomerRow) => r.id === editingCustomer.id ? updated : r) }
    })
    const res = await fetch(`/api/customers/${editingCustomer.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, email: data.email || null }),
    })
    if (res.ok) {
      queryClient.invalidateQueries({ queryKey: ['customers', activeBranch?.id] })
    } else {
      if (prev) queryClient.setQueryData(customersKey, prev)
      setEditSheetOpen(true)
      const j = await res.json()
      setEditError(j?.error?.message ?? 'Failed to update customer.')
    }
  }

  function onDelete(customer: CustomerRow) {
    setConfirmDelete(customer)
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return
    const target = { ...confirmDelete }
    const name = [target.first_name, target.last_name].filter(Boolean).join(' ')
    const customersKey = ['customers', activeBranch?.id, page, pageSize, search]
    const prev = queryClient.getQueryData(customersKey)
    setConfirmDelete(null)
    queryClient.setQueryData(customersKey, (old: any) => {
      if (!old?.rows) return old
      return {
        ...old,
        rows: old.rows.filter((r: CustomerRow) => r.id !== target.id),
        total: Math.max(0, old.total - 1),
      }
    })
    setIsDeleting(true)
    const res = await fetch(`/api/customers/${target.id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(`Customer "${name}" deleted.`)
      queryClient.invalidateQueries({ queryKey: ['customers', activeBranch?.id] })
    } else {
      if (prev) queryClient.setQueryData(customersKey, prev)
      const j = await res.json().catch(() => ({}))
      if (res.status === 409 && j.data?.impact) setHistoryDelete({ target, impact: j.data.impact })
      else toast.error(j.error?.message ?? 'Failed to delete customer.')
    }
    setIsDeleting(false)
  }

  async function handleForceDelete() {
    if (!historyDelete) return
    const { target } = historyDelete
    const name = [target.first_name, target.last_name].filter(Boolean).join(' ')
    setForceDeleting(true)
    try {
      const res = await fetch(`/api/customers/${target.id}?force=true`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(j.error?.message ?? 'Failed to delete customer.'); return }
      toast.success(`Customer "${name}" deleted. Their sales and repairs stay in your reports.`)
      setHistoryDelete(null)
      queryClient.invalidateQueries({ queryKey: ['customers', activeBranch?.id] })
    } finally {
      setForceDeleting(false)
    }
  }

  const TOGGLEABLE_COLS = ['name', 'email', 'business', 'phone', ...(isTyreShop ? ['vehicle'] : []), 'address', 'created_at']
  const COL_LABELS: Record<string, string> = { name: 'Name', email: 'Email', business: 'Business Name', phone: 'Contact No', vehicle: 'Vehicle', address: 'Address', created_at: 'Added' }

  const columns: ColumnDef<CustomerRow>[] = [
    {
      id: 'sr',
      header: 'Sr No#',
      size: 70,
      cell: ({ row }) => (
        <button
          onClick={() => router.push(`/customers/${row.original.id}`)}
          className="cursor-pointer font-medium text-primary hover:underline transition-colors"
        >
          {page * 20 + row.index + 1}
        </button>
      ),
    },
    {
      id: 'name',
      header: 'Name',
      cell: ({ row }) => (
        <button
          onClick={() => router.push(`/customers/${row.original.id}`)}
          className="cursor-pointer font-medium text-on-surface hover:text-primary hover:underline transition-colors text-left"
        >
          {row.original.first_name} {row.original.last_name ?? ''}
        </button>
      ),
    },
    {
      accessorKey: 'email',
      header: 'Email',
      cell: ({ getValue }) => (getValue() as string) || 'N/A',
    },
    {
      id: 'business',
      header: 'Business Name',
      cell: ({ row }) => row.original.business_name
        ? <span className="text-on-surface">{row.original.business_name}</span>
        : <span className="text-outline">N/A</span>,
    },
    {
      accessorKey: 'phone',
      header: 'Contact No',
      cell: ({ getValue }) => (getValue() as string) || 'N/A',
    },
    ...(isTyreShop ? [{
      id: 'vehicle',
      header: 'Vehicle',
      cell: ({ row }: { row: { original: CustomerRow } }) => {
        const plates = (row.original.vehicles ?? []).map((v) => v.registration_number)
        if (plates.length === 0) return <span className="text-outline">N/A</span>
        return <span className="font-mono text-xs">{plates.join(', ')}</span>
      },
    } as ColumnDef<CustomerRow>] : []),
    {
      accessorKey: 'address',
      header: 'Address',
      cell: ({ getValue }) => {
        const v = getValue() as string | null
        return v ? <span className="max-w-[160px] truncate block" title={v}>{v}</span> : 'N/A'
      },
    },
    {
      accessorKey: 'created_at',
      header: 'Added',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      id: 'actions',
      header: 'Action',
      size: 60,
      cell: ({ row }) => (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors">
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={4}
              className="z-50 min-w-[140px] rounded-xl border border-outline-variant bg-surface-container-lowest py-1 shadow-lg"
            >
              <DropdownMenu.Item
                onSelect={() => router.push(`/customers/${row.original.id}`)}
                className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-on-surface-variant hover:bg-surface-container-low outline-none"
              >
                <Eye className="h-3.5 w-3.5 text-primary" /> Details
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => openEdit(row.original)}
                className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-on-surface-variant hover:bg-surface-container-low outline-none"
              >
                <Pencil className="h-3.5 w-3.5 text-amber-500" /> Edit
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 border-t border-outline-variant" />
              <DropdownMenu.Item
                onSelect={() => onDelete(row.original)}
                className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 outline-none"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ),
    },
  ]

  const visibleColumns = columns.filter((col) => {
    const key = (col as { accessorKey?: string }).accessorKey ?? col.id
    return key === undefined || colVisibility[key] !== false
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage Customers"
        description={`${total} customers`}
        actions={
          <Button onClick={() => setSheetOpen(true)}>
            <Plus className="h-4 w-4" /> Add Customer
          </Button>
        }
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => exportCSV(customers)}>
          <FileDown className="h-3.5 w-3.5" /> Export CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => exportExcel(customers)}>
          <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
        </Button>
        <Button variant="outline" size="sm" onClick={() => exportPDF(customers)}>
          <Printer className="h-3.5 w-3.5" /> Print
        </Button>
        <div className="relative" ref={colMenuRef}>
          <Button variant="outline" size="sm" onClick={() => setColMenuOpen((v) => !v)}>
            <Columns className="h-3.5 w-3.5" /> Column visibility
          </Button>
          {colMenuOpen && (
            <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded-xl border border-outline-variant bg-surface-container-lowest p-2 shadow-lg">
              {TOGGLEABLE_COLS.map((key) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-on-surface-variant hover:bg-surface-container-low">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded accent-primary"
                    checked={colVisibility[key] !== false}
                    onChange={(e) => setColVisibility((v) => ({ ...v, [key]: e.target.checked }))}
                  />
                  {COL_LABELS[key]}
                </label>
              ))}
            </div>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => exportPDF(customers)}>
          <FileText className="h-3.5 w-3.5" /> Export PDF
        </Button>

        <div className="ml-auto relative max-w-xs">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" />
          <input
            type="search"
            placeholder="Search customers..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0) }}
            className="h-10 w-full rounded-full border border-outline-variant bg-surface-container-lowest pl-10 pr-4 text-sm focus:border-primary focus:outline-none"
          />
        </div>
      </div>

      <DataTable
        data={customers}
        columns={visibleColumns}
        isLoading={loading}
        totalCount={total}
        pageIndex={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => { setPageSize(s); setPage(0) }}
        emptyMessage="No customers yet."
      />

      {/* Add Customer Sheet */}
      <InlineFormSheet open={sheetOpen} onClose={() => { setSheetOpen(false); setCreateError(null); setNewVehicle(null) }} title="Add Customer">
        <form onSubmit={createForm.handleSubmit(onCreate)} className="space-y-4">
          {createError && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600">{createError}</div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" required error={createForm.formState.errors.first_name?.message} {...createForm.register('first_name')} />
            <Input label="Last Name" {...createForm.register('last_name')} />
          </div>
          {!isTyreShop && <Input label="Business Name" {...createForm.register('business_name')} />}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" type="email" {...createForm.register('email')} />
          </div>
          <PhoneInput
            label="Phone"
            value={createForm.watch('phone') ?? ''}
            onChange={(val) => createForm.setValue('phone', val, { shouldValidate: true })}
            error={createForm.formState.errors.phone?.message}
          />
          <div>
            <label className="mb-1 block text-sm font-medium text-on-surface-variant">Address</label>
            <textarea rows={2} className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3.5 py-2 text-sm focus:border-primary focus:outline-none" {...createForm.register('address')} />
          </div>
          {isTyreShop && (
            <div className="border-t border-outline-variant pt-3">
              <p className="mb-2 text-sm font-medium text-on-surface-variant">Vehicle (optional)</p>
              <VehiclePicker customerId={null} value={newVehicle} onChange={setNewVehicle} />
            </div>
          )}
          {customerFieldDefs.length > 0 && (
            <div className="border-t border-outline-variant pt-3 mt-2">
              <p className="mb-2 text-sm font-medium text-on-surface-variant">Additional Info</p>
              <CustomFieldRenderer
                definitions={customerFieldDefs}
                values={customFields}
                onSave={async (v) => setCustomFields(v)}
                readOnly={false}
                showSave={false}
              />
            </div>
          )}
          <Button type="submit" className="w-full" loading={createForm.formState.isSubmitting}>Add Customer</Button>
        </form>
      </InlineFormSheet>

      {/* Edit Customer Sheet */}
      <InlineFormSheet open={editSheetOpen} onClose={() => { setEditSheetOpen(false); setEditError(null); setShowAddEditVehicle(false); setEditVehicleDraft(EMPTY_VEHICLE) }} title="Edit Customer">
        <form onSubmit={editForm.handleSubmit(onEdit)} className="space-y-4">
          {editError && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600">{editError}</div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" required error={editForm.formState.errors.first_name?.message} {...editForm.register('first_name')} />
            <Input label="Last Name" {...editForm.register('last_name')} />
          </div>
          {!isTyreShop && <Input label="Business Name" {...editForm.register('business_name')} />}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" type="email" {...editForm.register('email')} />
          </div>
          <PhoneInput
            label="Phone"
            value={editForm.watch('phone') ?? ''}
            onChange={(val) => editForm.setValue('phone', val, { shouldValidate: true })}
            error={editForm.formState.errors.phone?.message}
          />
          <div>
            <label className="mb-1 block text-sm font-medium text-on-surface-variant">Address</label>
            <textarea rows={2} className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3.5 py-2 text-sm focus:border-primary focus:outline-none" {...editForm.register('address')} />
          </div>
          {isTyreShop && (
            <div className="border-t border-outline-variant pt-3">
              <p className="mb-2 text-sm font-medium text-on-surface-variant">Vehicles</p>
              {editVehicles.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {editVehicles.map((v) => (
                    <span key={v.id} className="rounded-full border border-outline-variant bg-surface-container-low px-3 py-1 text-xs font-medium text-on-surface-variant">
                      {v.registration_number.toUpperCase()}
                      {(v.make || v.model) && <span className="ml-1 font-normal text-outline">{[v.make, v.model].filter(Boolean).join(' ')}</span>}
                    </span>
                  ))}
                </div>
              )}
              {showAddEditVehicle ? (
                <div className="rounded-xl border border-outline-variant bg-surface-container-low p-3 space-y-2">
                  <NewVehicleFields draft={editVehicleDraft} setDraft={setEditVehicleDraft} />
                  <div className="flex gap-2">
                    <Button type="button" size="sm" onClick={addEditVehicle} loading={savingEditVehicle} disabled={!editVehicleDraft.registration_number.trim()}>
                      Add Vehicle
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => { setShowAddEditVehicle(false); setEditVehicleDraft(EMPTY_VEHICLE) }}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAddEditVehicle(true)}
                  className="flex items-center gap-1 rounded-full border border-outline-variant px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
                >
                  <Plus className="h-3 w-3" /> Add vehicle
                </button>
              )}
            </div>
          )}
          <Button type="submit" className="w-full" loading={editForm.formState.isSubmitting}>Save Changes</Button>
        </form>
      </InlineFormSheet>
      <ConfirmModal
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Customer?"
        description={confirmDelete ? `Are you sure you want to delete "${[confirmDelete.first_name, confirmDelete.last_name].filter(Boolean).join(' ')}"? This action cannot be undone.` : ''}
        confirmLabel="Delete"
        loading={isDeleting}
      />

      <Modal
        open={!!historyDelete}
        onClose={() => !forceDeleting && setHistoryDelete(null)}
        title="This customer has history"
      >
        {historyDelete && (() => {
          const i = historyDelete.impact
          const name = [historyDelete.target.first_name, historyDelete.target.last_name].filter(Boolean).join(' ')
          const money = (n: number) => `£${n.toFixed(2)}`
          const warn = [
            i.unpaid_invoices > 0 && `${i.unpaid_invoices} unpaid invoice${i.unpaid_invoices > 1 ? 's' : ''}`,
            i.owed_on_account > 0 && `owes ${money(i.owed_on_account)} on account`,
            i.store_credit > 0 && `${money(i.store_credit)} store credit (will be lost)`,
            i.loyalty_points > 0 && `${i.loyalty_points} loyalty points (will be lost)`,
          ].filter(Boolean) as string[]
          const kept = [
            i.repairs > 0 && `${i.repairs} repair${i.repairs > 1 ? 's' : ''}`,
            i.sales > 0 && `${i.sales} sale${i.sales > 1 ? 's' : ''}`,
            i.invoices > 0 && `${i.invoices} invoice${i.invoices > 1 ? 's' : ''}`,
            i.appointments > 0 && `${i.appointments} appointment${i.appointments > 1 ? 's' : ''}`,
            i.special_orders > 0 && `${i.special_orders} special order${i.special_orders > 1 ? 's' : ''}`,
            i.gift_cards > 0 && `${i.gift_cards} gift card${i.gift_cards > 1 ? 's' : ''}`,
          ].filter(Boolean) as string[]
          return (
            <div className="space-y-4 text-sm">
              <p className="text-on-surface-variant">
                <span className="font-semibold text-on-surface">{name}</span> can&apos;t be deleted straight away because they have records in your shop.
              </p>
              {warn.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                  <p className="mb-1 font-semibold">Check before deleting:</p>
                  <ul className="list-disc space-y-0.5 pl-5">{warn.map((w) => <li key={w}>{w}</li>)}</ul>
                </div>
              )}
              {kept.length > 0 && (
                <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3">
                  <p className="mb-1 font-semibold text-on-surface">Kept in your reports (without a customer name):</p>
                  <p className="text-on-surface-variant">{kept.join(' · ')}</p>
                </div>
              )}
              <p className="text-on-surface-variant">
                Their contact details, devices, vehicles, credit and points history will be removed. This can&apos;t be undone.
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={() => setHistoryDelete(null)} disabled={forceDeleting}>Cancel</Button>
                <Button variant="destructive" onClick={handleForceDelete} loading={forceDeleting}>Delete anyway</Button>
              </div>
            </div>
          )
        })()}
      </Modal>
    </div>
  )
}

interface DeleteImpact {
  repairs: number; sales: number; invoices: number; unpaid_invoices: number; appointments: number
  gift_cards: number; special_orders: number; store_credit: number; loyalty_points: number; owed_on_account: number
}
