'use client'
import { useState, useEffect, useRef } from 'react'
import { confirmToast } from '@/lib/confirm-toast'
import { toast } from 'sonner'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useAuthStore } from '@/store/auth.store'
import { Eye, Pencil, Trash2, Search, FileDown, FileSpreadsheet, Printer, FileText, Columns, MoreHorizontal } from 'lucide-react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { DataTable } from '@/components/shared/data-table'
import { InlineFormSheet } from '@/components/shared/inline-form-sheet'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared/page-header'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@/lib/zod-resolver'
import { z } from 'zod'
import type { ColumnDef, VisibilityState } from '@tanstack/react-table'

interface CustomerRow {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  business_name: string | null
  created_at: string
}

const schema = z.object({
  first_name: z.string().min(1, 'First name is required'),
  last_name: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  address: z.string().optional(),
  business_name: z.string().optional(),
})
type FormData = z.infer<typeof schema>

const COLS = ['Sr No#', 'Name', 'Email', 'Business Name', 'Contact No', 'Address']

function exportCSV(rows: CustomerRow[]) {
  const data = [COLS.join(','), ...rows.map((c, i) => [i + 1, `"${[c.first_name, c.last_name].filter(Boolean).join(' ')}"`, `"${c.email ?? 'N/A'}"`, `"${c.business_name ?? 'N/A'}"`, `"${c.phone ?? 'N/A'}"`, `"${c.address ?? 'N/A'}"`].join(','))]
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data.join('\n')], { type: 'text/csv' }))
  a.download = 'repair-customers.csv'; a.click()
}
function exportExcel(rows: CustomerRow[]) {
  const data = [COLS, ...rows.map((c, i) => [i + 1, [c.first_name, c.last_name].filter(Boolean).join(' '), c.email ?? 'N/A', c.business_name ?? 'N/A', c.phone ?? 'N/A', c.address ?? 'N/A'])]
  const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Repair Customers"><Table>${data.map((r) => `<Row>${r.map((v) => `<Cell><Data ss:Type="String">${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' })); a.download = 'repair-customers.xls'; a.click()
}
function exportPDF(rows: CustomerRow[]) {
  const html = `<html><head><title>Repair Customers</title><style>body{font-family:sans-serif;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 8px}th{background:#0d7070;color:#fff}</style></head><body><h2>Repair Customers</h2><table><thead><tr>${COLS.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((c, i) => `<tr><td>${i + 1}</td><td>${[c.first_name, c.last_name].filter(Boolean).join(' ')}</td><td>${c.email ?? 'N/A'}</td><td>${c.business_name ?? 'N/A'}</td><td>${c.phone ?? 'N/A'}</td><td>${c.address ?? 'N/A'}</td></tr>`).join('')}</tbody></table></body></html>`
  const w = window.open('', '_blank'); if (!w) return; w.document.write(html); w.document.close(); w.print()
}

export default function RepairCustomersPage() {
  const { activeBranch } = useAuthStore()
  const router = useRouter()
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [search, setSearch] = useState('')
  const queryClient = useQueryClient()

  const [editSheetOpen, setEditSheetOpen] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null)
  const [editError, setEditError] = useState<string | null>(null)

  const [colVisibility, setColVisibility] = useState<VisibilityState>({})
  const [colMenuOpen, setColMenuOpen] = useState(false)
  const colMenuRef = useRef<HTMLDivElement>(null)

  const editForm = useForm<FormData>({ resolver: zodResolver(schema) })

  const { data: customerResponse, isLoading: loading } = useQuery({
    queryKey: ['repair-customers', activeBranch?.id, page, pageSize, search],
    queryFn: async () => {
      const params = new URLSearchParams({ branch_id: activeBranch!.id, page: String(page + 1), limit: String(pageSize) })
      if (search) params.set('search', search)
      const res = await fetch(`/api/customers?${params}`)
      return res.json()
    },
    enabled: !!activeBranch,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  })

  const customers: CustomerRow[] = customerResponse?.data ?? []
  const total = customerResponse?.meta?.total ?? 0

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) setColMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  function openEdit(c: CustomerRow) {
    setEditingCustomer(c)
    editForm.reset({ first_name: c.first_name, last_name: c.last_name ?? '', email: c.email ?? '', phone: c.phone ?? '', address: c.address ?? '', business_name: c.business_name ?? '' })
    setEditError(null)
    setEditSheetOpen(true)
  }

  async function onEdit(data: FormData) {
    if (!editingCustomer) return
    setEditError(null)
    const res = await fetch(`/api/customers/${editingCustomer.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, email: data.email || null }) })
    if (res.ok) { setEditSheetOpen(false); queryClient.invalidateQueries({ queryKey: ['repair-customers', activeBranch?.id] }) }
    else { const j = await res.json(); setEditError(j?.error?.message ?? 'Failed to update.') }
  }

  async function onDelete(c: CustomerRow) {
    if (!await confirmToast(`Delete "${[c.first_name, c.last_name].filter(Boolean).join(' ')}"? This cannot be undone.`, 'Delete')) return
    let res = await fetch(`/api/customers/${c.id}`, { method: 'DELETE' })
    if (res.status === 409) {
      // Has sales/repairs/invoices: say what stays and what is lost, then confirm.
      const i = (await res.json().catch(() => ({})))?.data?.impact ?? {}
      const lost = [
        i.unpaid_invoices > 0 && `${i.unpaid_invoices} unpaid invoice(s)`,
        i.owed_on_account > 0 && `owes £${Number(i.owed_on_account).toFixed(2)} on account`,
        i.store_credit > 0 && `£${Number(i.store_credit).toFixed(2)} store credit will be lost`,
        i.loyalty_points > 0 && `${i.loyalty_points} loyalty points will be lost`,
      ].filter(Boolean).join(', ')
      const msg = `This customer has ${i.repairs ?? 0} repair(s), ${i.sales ?? 0} sale(s) and ${i.invoices ?? 0} invoice(s). `
        + `These stay in your reports without a customer name.${lost ? ` Note: ${lost}.` : ''} Delete anyway?`
      if (!await confirmToast(msg, 'Delete anyway')) return
      res = await fetch(`/api/customers/${c.id}?force=true`, { method: 'DELETE' })
    }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      toast.error(j?.error?.message ?? 'Failed to delete customer.')
      return
    }
    toast.success('Customer deleted.')
    queryClient.invalidateQueries({ queryKey: ['repair-customers', activeBranch?.id] })
  }

  const TOGGLEABLE = ['email', 'business', 'phone', 'address']
  const COL_LABELS: Record<string, string> = { email: 'Email', business: 'Business Name', phone: 'Contact No', address: 'Address' }

  const columns: ColumnDef<CustomerRow>[] = [
    {
      id: 'sr', header: 'Sr No#', size: 70,
      cell: ({ row }) => (
        <Link href={`/repairs/customers/${row.original.id}`} className="cursor-pointer font-medium text-primary hover:underline hover:text-primary transition-colors">
          {page * 25 + row.index + 1}
        </Link>
      ),
    },
    {
      id: 'name', header: 'Name',
      cell: ({ row }) => (
        <Link href={`/repairs/customers/${row.original.id}`} className="cursor-pointer font-medium text-on-surface hover:text-primary hover:underline transition-colors">
          {row.original.first_name} {row.original.last_name ?? ''}
        </Link>
      ),
    },
    {
      accessorKey: 'email', header: 'Email',
      cell: ({ getValue }) => <span className="text-sm text-on-surface-variant">{(getValue() as string) || 'N/A'}</span>,
    },
    {
      id: 'business', header: 'Business Name',
      cell: ({ row }) => <span className="text-sm text-on-surface-variant">{row.original.business_name || 'N/A'}</span>,
    },
    {
      accessorKey: 'phone', header: 'Contact No',
      cell: ({ getValue }) => <span className="text-sm text-on-surface-variant font-medium">{(getValue() as string) || 'N/A'}</span>,
    },
    {
      accessorKey: 'address', header: 'Address',
      cell: ({ getValue }) => { const v = getValue() as string | null; return <span className="text-sm text-on-surface-variant max-w-[160px] truncate block" title={v ?? ''}>{v || 'N/A'}</span> },
    },
    {
      id: 'actions', header: 'Action', size: 60,
      cell: ({ row }) => (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-on-surface hover:bg-surface-container hover:text-black transition-colors focus:outline-none">
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-[140px] rounded-lg border border-outline-variant bg-surface py-1 shadow-lg">
              <DropdownMenu.Item onSelect={() => router.push(`/repairs/customers/${row.original.id}`)} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-on-surface-variant hover:bg-surface-container-low outline-none">
                <Eye className="h-3.5 w-3.5 text-primary" /> Details
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => openEdit(row.original)} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-on-surface-variant hover:bg-surface-container-low outline-none">
                <Pencil className="h-3.5 w-3.5 text-amber-500" /> Edit
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 border-t border-outline-variant" />
              <DropdownMenu.Item onSelect={() => onDelete(row.original)} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-red-600 hover:bg-red-500/5 outline-none">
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
    <div className="space-y-4">
      <PageHeader title="Repairs Customers" description="Manage Repairs Customers" />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => exportCSV(customers)}>
          <FileDown className="h-3.5 w-3.5" /> Export CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => exportExcel(customers)}>
          <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
        </Button>
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5" /> Print
        </Button>
        <div className="relative" ref={colMenuRef}>
          <Button variant="outline" size="sm" onClick={() => setColMenuOpen((v) => !v)}>
            <Columns className="h-3.5 w-3.5" /> Column visibility
          </Button>
          {colMenuOpen && (
            <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded-lg border border-outline-variant bg-surface p-2 shadow-lg">
              {TOGGLEABLE.map((key) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-on-surface-variant hover:bg-surface-container-low">
                  <input type="checkbox" className="h-3.5 w-3.5 rounded" checked={colVisibility[key] !== false} onChange={(e) => setColVisibility((v) => ({ ...v, [key]: e.target.checked }))} />
                  {COL_LABELS[key]}
                </label>
              ))}
            </div>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => exportPDF(customers)}>
          <FileText className="h-3.5 w-3.5" /> Export PDF
        </Button>

        <div className="relative ml-auto max-w-xs">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" />
          <input type="search" placeholder="Search customers..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-full border border-outline-variant bg-surface-container-lowest pl-10 pr-4 text-sm focus:border-primary focus:outline-none" />
        </div>
      </div>

      <DataTable data={customers} columns={visibleColumns} isLoading={loading} totalCount={total} pageIndex={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(0) }} emptyMessage="No customers with repairs found." />

      {/* Edit Sheet */}
      <InlineFormSheet open={editSheetOpen} onClose={() => { setEditSheetOpen(false); setEditError(null) }} title="Edit Customer">
        <form onSubmit={editForm.handleSubmit(onEdit)} className="space-y-4">
          {editError && <div className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600">{editError}</div>}
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" required error={editForm.formState.errors.first_name?.message} {...editForm.register('first_name')} />
            <Input label="Last Name" {...editForm.register('last_name')} />
          </div>
          <Input label="Business Name" {...editForm.register('business_name')} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" type="email" {...editForm.register('email')} />
            <Input label="Phone" type="tel" {...editForm.register('phone')} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-on-surface-variant">Address</label>
            <textarea rows={2} className="w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm focus:border-primary focus:outline-none" {...editForm.register('address')} />
          </div>
          <Button type="submit" className="w-full" loading={editForm.formState.isSubmitting}>Save Changes</Button>
        </form>
      </InlineFormSheet>
    </div>
  )
}
