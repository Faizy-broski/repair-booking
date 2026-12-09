'use client'
import { useEffect, useRef, useState } from 'react'
import { Search, Package, ChevronLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCurrency } from '@/lib/utils'

// Adds one part / service / custom charge to an already-booked job via
// POST /api/repairs/:id/parts. The server deducts stock for physical parts
// (this line only) and, if "Add to customer's bill" is ticked, raises the job
// total by the line amount. The change is written to the job's history.

type ProductHit = {
  id: string
  name: string
  selling_price?: number | null
  on_hand?: number | null
  is_service?: boolean
  has_variants?: boolean
}
type VariantHit = { id: string; name: string; selling_price?: number | null; stock?: number | null }

type Picked = {
  product_id: string | null
  variant_id: string | null
  name: string
  stock: number | null
  is_service: boolean
}

interface Props {
  open: boolean
  onClose: () => void
  onAdded: () => void
  repairId: string
  branchId: string
}

export function AddPartModal({ open, onClose, onAdded, repairId, branchId }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ProductHit[]>([])
  const [searching, setSearching] = useState(false)
  const [variantsFor, setVariantsFor] = useState<ProductHit | null>(null)
  const [variants, setVariants] = useState<VariantHit[]>([])
  const [picked, setPicked] = useState<Picked | null>(null)
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState('0')
  const [discount, setDiscount] = useState('0')
  const [addToBill, setAddToBill] = useState(true)
  const [saving, setSaving] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!open) return
    setQuery(''); setResults([]); setVariantsFor(null); setVariants([]); setPicked(null)
    setQty('1'); setPrice('0'); setDiscount('0'); setAddToBill(true)
  }, [open])

  function search(q: string) {
    setQuery(q)
    setVariantsFor(null)
    if (timer.current) clearTimeout(timer.current)
    if (!q.trim()) { setResults([]); return }
    setSearching(true)
    timer.current = setTimeout(async () => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      try {
        const params = new URLSearchParams({ branch_id: branchId, search: q, limit: '8', skip_count: 'true' })
        const res = await fetch(`/api/products?${params}`, { signal: ctrl.signal })
        const json = await res.json()
        setResults(json.data ?? [])
      } catch (e) {
        if ((e as Error).name !== 'AbortError') toast.error('Search failed')
      } finally {
        if (abortRef.current === ctrl) setSearching(false)
      }
    }, 300)
  }

  function pickProduct(p: ProductHit) {
    if (p.has_variants) {
      setVariantsFor(p)
      setVariants([])
      fetch(`/api/products/${p.id}/variants?branch_id=${branchId}`)
        .then((r) => r.json())
        .then((j) => setVariants(j.data ?? []))
        .catch(() => toast.error('Could not load variants'))
      return
    }
    setPicked({ product_id: p.id, variant_id: null, name: p.name, stock: p.is_service ? null : (p.on_hand ?? 0), is_service: !!p.is_service })
    setPrice(String(p.selling_price ?? 0))
  }

  function pickVariant(p: ProductHit, v: VariantHit) {
    setPicked({ product_id: p.id, variant_id: v.id, name: `${p.name} – ${v.name}`, stock: v.stock ?? 0, is_service: false })
    setPrice(String(v.selling_price ?? p.selling_price ?? 0))
  }

  function pickCustom() {
    setPicked({ product_id: null, variant_id: null, name: query.trim(), stock: null, is_service: true })
    setPrice('0')
  }

  const qtyNum = Math.max(1, parseInt(qty, 10) || 1)
  const priceNum = Math.max(0, parseFloat(price) || 0)
  const discountNum = Math.min(priceNum * qtyNum, Math.max(0, parseFloat(discount) || 0))
  const lineTotal = priceNum * qtyNum - discountNum

  async function submit() {
    if (!picked) return
    if (!picked.name.trim()) { toast.error('Enter a name for the item.'); return }
    if (picked.stock !== null && !picked.is_service && qtyNum > picked.stock) {
      const ok = window.confirm(`Only ${picked.stock} in stock. Add ${qtyNum} anyway? Stock will go negative.`)
      if (!ok) return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/repairs/${repairId}/parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_id: picked.product_id,
          variant_id: picked.variant_id,
          name: picked.name.trim(),
          quantity: qtyNum,
          unit_price: priceNum,
          discount_type: 'fixed',
          discount_value: discountNum,
          add_to_bill: addToBill,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error?.message ?? json?.message ?? 'Failed to add part')
      toast.success(`Added ${picked.name}`)
      onAdded()
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add part / service" size="md">
      {!picked ? (
        <div className="space-y-3">
          {variantsFor ? (
            <>
              <button type="button" onClick={() => setVariantsFor(null)} className="flex items-center gap-1 text-xs text-primary hover:underline">
                <ChevronLeft className="h-3 w-3" /> Back to results
              </button>
              <p className="text-sm font-medium text-on-surface">{variantsFor.name}</p>
              <div className="max-h-72 divide-y divide-outline-variant overflow-y-auto rounded-xl border border-outline-variant">
                {variants.length === 0 && <p className="p-3 text-sm text-outline">Loading variants…</p>}
                {variants.map((v) => (
                  <button key={v.id} type="button" onClick={() => pickVariant(variantsFor, v)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-surface-container-low">
                    <span>{v.name}</span>
                    <span className="text-xs text-outline">{v.stock ?? 0} in stock · {formatCurrency(v.selling_price ?? 0)}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="Search parts, services or type a custom charge…"
                  className="h-10 w-full rounded-xl border border-outline-variant bg-surface-container-lowest pl-9 pr-3 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div className="max-h-72 divide-y divide-outline-variant overflow-y-auto rounded-xl border border-outline-variant empty:hidden">
                {searching && <p className="p-3 text-sm text-outline">Searching…</p>}
                {!searching && results.map((p) => (
                  <button key={p.id} type="button" onClick={() => pickProduct(p)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-container-low">
                    <span className="flex min-w-0 items-center gap-2">
                      <Package className="h-4 w-4 shrink-0 text-outline" />
                      <span className="truncate">{p.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-outline">
                      {p.has_variants ? 'Choose variant →' : p.is_service ? 'Service' : `${p.on_hand ?? 0} in stock`}
                      {!p.has_variants && ` · ${formatCurrency(p.selling_price ?? 0)}`}
                    </span>
                  </button>
                ))}
                {!searching && query.trim() && (
                  <button type="button" onClick={pickCustom} className="block w-full px-3 py-2 text-left text-sm text-primary hover:bg-surface-container-low">
                    + Add &ldquo;{query.trim()}&rdquo; as a custom charge (no stock)
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3 rounded-xl bg-surface-container-low p-3">
            <div className="min-w-0">
              {picked.product_id ? (
                <p className="truncate text-sm font-medium text-on-surface">{picked.name}</p>
              ) : (
                <input
                  value={picked.name}
                  onChange={(e) => setPicked({ ...picked, name: e.target.value })}
                  className="w-full rounded-md border border-outline-variant bg-surface px-2 py-1 text-sm"
                />
              )}
              <p className="text-xs text-outline">
                {picked.product_id === null ? 'Custom charge — no stock movement'
                  : picked.is_service ? 'Service — no stock movement'
                  : `${picked.stock ?? 0} in stock — ${qtyNum} will be taken out`}
              </p>
            </div>
            <button type="button" onClick={() => setPicked(null)} className="shrink-0 text-xs text-primary hover:underline">Change</button>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Input label="Qty" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
            <Input label="Unit price (£)" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
            <Input label="Discount (£)" type="number" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </div>

          <label className="flex items-start gap-2 rounded-xl border border-outline-variant p-3 text-sm">
            <input type="checkbox" checked={addToBill} onChange={(e) => setAddToBill(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-outline-variant" />
            <span>
              <span className="font-medium text-on-surface">Add to customer&apos;s bill</span>
              <span className="block text-xs text-outline">
                {addToBill
                  ? `Job total goes up by ${formatCurrency(lineTotal)} and the balance due changes.`
                  : 'Only stock and parts cost are recorded — what the customer pays stays the same.'}
              </span>
            </span>
          </label>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button onClick={submit} loading={saving}>Add {formatCurrency(lineTotal)}</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
