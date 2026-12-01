'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Search, Plus, Minus, Trash2, UserPlus, X, AlertTriangle,
  Gift, Phone, Mail, ExternalLink, CheckCircle2, DollarSign,
  Banknote, SplitSquareHorizontal, Check, ChevronUp, ChevronDown, ChevronRight, CreditCard, Loader2, ShoppingBag,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { useAuthStore } from '@/store/auth.store'
import { usePosStore } from '@/store/pos.store'
import { useModuleConfigStore } from '@/store/module-config.store'
import { AsyncEmployeeSelect } from '@/components/shared/async-employee-select'
import { SendDocumentActions } from '@/components/shared/send-document-actions'
import type { PaymentSplit } from '@/store/pos.store'
import { formatCurrency, formatDateTime, getCurrencySymbol } from '@/lib/utils'
import { pdf } from '@react-pdf/renderer'
import { SaleReceiptPdf } from '@/components/pdf/sale-receipt-pdf'
import { printReceipt as printThermalReceipt, type ReceiptPrintData } from '@/components/repairs/receipt-print'
import { DEFAULT_INVOICE_SETTINGS } from '@/types/invoice-settings'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import type { Customer, Product } from '@/types/database'
import { channelLabel, type ProductWithStock } from '../_types'
import { ScannerModal } from '@/components/scanner/scanner-modal'
import { useBarcodeLookup, type ProductWithStock as ScannedProduct } from '@/hooks/use-barcode-lookup'

interface Props {
  mobileView: 'browse' | 'cart'
}

function DiscountInput({ value, max, onChange, className }: { value: number; max: number; onChange: (v: number) => void; className?: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const externalValue = useRef(value)

  // Only push external value changes into the DOM when the input is not focused
  useEffect(() => {
    if (externalValue.current !== value) {
      externalValue.current = value
      if (inputRef.current && document.activeElement !== inputRef.current) {
        inputRef.current.value = value === 0 ? '' : String(value)
      }
    }
  }, [value])

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      defaultValue={value === 0 ? '' : String(value)}
      placeholder="0"
      onChange={e => {
        const raw = e.target.value
        if (raw === '' || /^\d*\.?\d{0,2}$/.test(raw)) {
          const num = parseFloat(raw)
          if (!isNaN(num)) onChange(Math.min(num, max))
          else if (raw === '') onChange(0)
        } else {
          // Reject invalid character — restore previous valid value in DOM
          e.target.value = e.target.value.slice(0, -1)
        }
      }}
      onBlur={e => {
        const num = Math.min(parseFloat(e.target.value) || 0, max)
        e.target.value = num === 0 ? '' : String(num)
        onChange(num)
        externalValue.current = num
      }}
      className={className}
    />
  )
}

export function CartPanel({ mobileView }: Props) {
  const router = useRouter()
  const { activeBranch, profile, verticalTemplateSlug, currency, businessName } = useAuthStore()
  const pos = usePosStore()
  const queryClient = useQueryClient()
  const { isModuleEnabled, getConfig } = useModuleConfigStore()
  const posConfig = getConfig('pos')
  const customChannels: string[] = posConfig?.custom_payment_channels ?? []
  const splitChannels = ['cash', 'card', ...customChannels]
  // "Served By" + per-sale commission entry is specific to the retail-store
  // vertical template, independent of any module's enabled/disabled state.
  const isRetailTemplate = verticalTemplateSlug === 'retail-store'
  // One-off customization for a single business: swap the "Credit" button
  // for a "Card" single-tender payment button.
  const showTopPaymentButtons = activeBranch?.business_id === '01b4583d-a23d-48b3-83ff-339203ff07de'

  // ── Customer state ─────────────────────────────────────────────────────────
  const [customerSearch, setCustomerSearch]         = useState('')
  const [customerResults, setCustomerResults]       = useState<Customer[]>([])
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false)
  const [customerSearching, setCustomerSearching]   = useState(false)
  const customerRef = useRef<HTMLDivElement>(null)
  const [newCustomerOpen, setNewCustomerOpen]       = useState(false)
  const [newCustomerSaving, setNewCustomerSaving]   = useState(false)
  const [newCustomerForm, setNewCustomerForm]       = useState({ first_name: '', last_name: '', email: '', phone: '' })
  const [newEmployeeOpen, setNewEmployeeOpen]       = useState(false)
  const [newEmployeeSaving, setNewEmployeeSaving]   = useState(false)
  const [newEmployeeForm, setNewEmployeeForm]       = useState({ first_name: '', last_name: '', email: '', phone: '' })
  const [outstandingBalance, setOutstandingBalance] = useState(0)
  const [outstandingOpen, setOutstandingOpen]       = useState(false)

  // ── Payment state ──────────────────────────────────────────────────────────
  const [paymentOpen, setPaymentOpen]       = useState(false)
  const [processing, setProcessing]         = useState(false)
  const [success, setSuccess]               = useState(false)
  // Set after a sale is saved when the customer has a phone/email — keeps the
  // success overlay open so staff can WhatsApp/email the receipt.
  const [saleShare, setSaleShare]           = useState<{ saleId: string; name: string; phone: string | null; email: string | null } | null>(null)
  // Cart lines where staff clicked "+ Add IMEI / S/N" (non-serialized products)
  const [imeiOpen, setImeiOpen]             = useState<Set<string>>(new Set())
  const [splits, setSplits]                 = useState<Record<string, string>>({ cash: '', card: '' })
  const [cashTendered, setCashTendered]     = useState('')
  const [discountType, setDiscountType]     = useState<'fixed' | 'percent'>('fixed')

  // ── Gift card state ────────────────────────────────────────────────────────
  const [gcCode, setGcCode]           = useState('')
  const [gcLooking, setGcLooking]     = useState(false)
  const [gcError, setGcError]         = useState('')
  const [gcModalOpen, setGcModalOpen] = useState(false)

  // ── Checkout panel collapsed/expanded (mobile) ────────────────────────────
  const [showFullTotals, setShowFullTotals] = useState(false)

  // ── Served by employee + per-sale commission (retail-store only) ───────────
  const [servedByEmployeeId, setServedByEmployeeId] = useState('')
  const [commissionAmount, setCommissionAmount] = useState('')
  const [commissionType, setCommissionType] = useState<'flat' | 'percentage'>('flat')

  // ── Customer note (shown on receipt) ───────────────────────────────────────
  const [customerNote, setCustomerNote] = useState('')
  const [noteExpanded, setNoteExpanded] = useState(false)

  const { data: invoiceSettings = null } = useQuery({
    queryKey: ['invoice-settings', activeBranch?.id],
    queryFn: async () => {
      const res = await fetch(`/api/settings/invoice?branch_id=${activeBranch!.id}`)
      const json = await res.json()
      return json.data ?? null
    },
    enabled: !!activeBranch,
    staleTime: 0,
  })

  // ── Computed totals ────────────────────────────────────────────────────────
  const subtotal        = pos.subtotal()
  // A sale-priced line's unitPrice is already the discounted price it was
  // charged at — unitPrice*quantity alone (and item.discount, a separate
  // manual per-line reduction) don't capture that discount at all, so both
  // grossSubtotal and itemDiscTotal must also account for the gap back up to
  // the item's regular selling price, or "Total Discount" silently shows 0
  // for sale items even though their receipt lines show a real DISC amount.
  const saleDiscTotal   = pos.cart.reduce((s, i) => {
    const orig = cartItemOriginalPrice(i)
    return s + (orig !== undefined && orig > i.unitPrice ? (orig - i.unitPrice) * i.quantity : 0)
  }, 0)
  const grossSubtotal   = pos.cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0) + saleDiscTotal
  const itemDiscTotal   = pos.cart.reduce((s, i) => s + i.discount * i.quantity, 0) + saleDiscTotal
  const discountAmt     = discountType === 'percent' ? subtotal * (pos.discount / 100) : pos.discount
  const totalDiscount   = itemDiscTotal + discountAmt
  const taxAmt          = (subtotal - discountAmt) * (pos.taxRate / 100)
  const total           = Math.max(0, subtotal - discountAmt + taxAmt)
  const totalDue        = Math.max(0, total - pos.giftCardAmount - pos.storeCreditAmount - pos.loyaltyPointsAmount)
  const splitTotal      = Object.values(splits).reduce((s, v) => s + (parseFloat(v) || 0), 0)
  const splitRemaining  = Math.max(0, totalDue - splitTotal)
  const splitValid      = pos.paymentMethod !== 'split' ||
    (Math.abs(splitTotal - totalDue) < 0.01 && Object.values(splits).some(v => parseFloat(v) > 0))

  // ── Customer search ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!customerSearch.trim()) { setCustomerResults([]); setCustomerDropdownOpen(false); return }
    const t = setTimeout(async () => {
      setCustomerSearching(true)
      const res = await fetch(`/api/customers?search=${encodeURIComponent(customerSearch)}&limit=8`)
      const j = await res.json()
      setCustomerResults(j.data ?? [])
      setCustomerDropdownOpen(true)
      setCustomerSearching(false)
    }, 300)
    return () => clearTimeout(t)
  }, [customerSearch])

  useEffect(() => {
    function h(e: MouseEvent) {
      if (customerRef.current && !customerRef.current.contains(e.target as Node))
        setCustomerDropdownOpen(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  async function attachCustomer(c: Customer) {
    pos.setCustomer(c)
    setCustomerSearch(''); setCustomerDropdownOpen(false); setCustomerResults([])
    const res = await fetch(`/api/invoices?customer_id=${c.id}&status=unpaid&limit=50`)
    if (res.ok) {
      const j = await res.json()
      const bal = (j.data ?? []).reduce((s: number, inv: any) => s + (inv.total - (inv.amount_paid ?? 0)), 0)
      if (bal > 0.01) { setOutstandingBalance(bal); setOutstandingOpen(true) }
      else setOutstandingBalance(0)
    }
  }

  async function saveNewCustomer() {
    if (!newCustomerForm.first_name.trim()) return
    setNewCustomerSaving(true)
    const res = await fetch('/api/customers', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newCustomerForm),
    })
    if (res.ok) {
      const j = await res.json()
      await attachCustomer(j.data)
      setNewCustomerOpen(false)
      setNewCustomerForm({ first_name: '', last_name: '', email: '', phone: '' })
    }
    setNewCustomerSaving(false)
  }

  async function saveNewEmployee() {
    if (!newEmployeeForm.first_name.trim() || !activeBranch) return
    setNewEmployeeSaving(true)
    const res = await fetch('/api/employees', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...newEmployeeForm, branch_id: activeBranch.id }),
    })
    if (res.ok) {
      const j = await res.json()
      setCreditEmployeeId(j.data.id)
      setCreditEmployeeName(`${j.data.first_name} ${j.data.last_name ?? ''}`.trim())
      setNewEmployeeOpen(false)
      setNewEmployeeForm({ first_name: '', last_name: '', email: '', phone: '' })
    }
    setNewEmployeeSaving(false)
  }

  // ── Gift card ──────────────────────────────────────────────────────────────
  async function lookupGiftCard() {
    if (!gcCode.trim() || !activeBranch) return
    setGcLooking(true); setGcError('')
    const params = new URLSearchParams({ code: gcCode, branch_id: activeBranch.id })
    if (pos.customer?.id) params.set('customer_id', pos.customer.id)
    const res = await fetch(`/api/gift-cards?${params}`)
    const j = await res.json()
    const card = j.data
    if (!card || card.balance <= 0) {
      setGcError('Gift card not found, has no balance, or not valid for this customer')
      setGcLooking(false); return
    }
    pos.setGiftCard(card.id, Math.min(card.balance, total))
    pos.setPaymentMethod('gift_card')
    setGcCode(''); setGcLooking(false)
  }

  // ── Receipt helpers ─────────────────────────────────────────────────────────

  // Opens the print popup window synchronously (must be called before any await
  // so the browser treats it as user-gesture initiated and doesn't block it).
  // Returns null for standard paper sizes — those use window.open() in the PDF path.
  function openPrintWindow(): Window | null {
    const paperSize = (invoiceSettings as any)?.paper_size ?? 'Receipt80'
    if (!['Receipt80', 'Receipt58', 'Custom'].includes(paperSize)) return null
    const mmWidth  = paperSize === 'Receipt58' ? 58 : ((invoiceSettings as any)?.custom_width ?? 80)
    const winWidth = Math.round(mmWidth * 96 / 25.4) + 4
    return window.open(
      'about:blank', '_blank',
      `width=${winWidth},height=900,toolbar=0,location=0,menubar=0,status=0,scrollbars=1`
    )
  }

  // For a sale-price cart line, the "unit price" stored is already the
  // discounted price — this recovers what the item normally sells for, so
  // both the on-screen cart and printed receipts can show the discount
  // (original price crossed out / DISC column) instead of just the charged
  // price with no context.
  function cartItemOriginalPrice(item: (typeof pos.cart)[number]): number | undefined {
    return (item.isDiscount ?? false)
      ? (item.variant as any)?.selling_price ?? (item.product as any)?.selling_price
      : undefined
  }

  // Prints the receipt for a completed sale.
  // receiptItems must be captured BEFORE pos.clearCart() is called.
  // preWin must be opened BEFORE any await (user-gesture context) then passed here.
  async function printReceipt(
    saleId: string,
    paymentMethod: string,
    receiptItems: { description: string; quantity: number; unit_price: number; discount?: number; original_unit_price?: number }[],
    preWin: Window | null,
    paymentSplits?: PaymentSplit[],
    paymentStatus?: string,
    amountPaid?: number,
    invoiceNumber?: string | null,
    notes?: string | null,
  ) {
    const displayInvoiceNumber = invoiceNumber ?? `#${saleId.slice(-8).toUpperCase()}`
    const customerName = pos.customer
      ? `${pos.customer.first_name} ${pos.customer.last_name ?? ''}`.trim()
      : 'Walk-In Customer'

    const paperSize = (invoiceSettings as any)?.paper_size ?? 'Receipt80'
    const isTherm   = ['Receipt80', 'Receipt58', 'Custom'].includes(paperSize)

    if (isTherm) {
      // ── Thermal / roll paper: use HTML popup path ─────────────────────────
      // This is far more reliable than the PDF blob path for thermal printers:
      //  • No @react-pdf/renderer rendering (which can fail silently)
      //  • preWin was opened before any await → never blocked by popup blocker
      //  • receipt-print.ts injects exact @page size after measuring content height
      //  • 8s afterprint delay covers slow EPSON USB drivers
      const data: ReceiptPrintData = {
        settings:      { ...DEFAULT_INVOICE_SETTINGS, ...(invoiceSettings ?? {}) },
        invoiceNumber: displayInvoiceNumber,
        status:        paymentStatus ?? 'paid',
        issuedAt:      new Date().toISOString(),
        businessName:  businessName ?? activeBranch?.name ?? 'Business',
        branchName:    activeBranch?.name ?? null,
        branchAddress: activeBranch?.address ?? null,
        branchPhone:   activeBranch?.phone ?? null,
        customerName,
        items:         receiptItems,
        // Gross subtotal / total discount (not the net subtotal/order-level
        // discount) so the summary reconciles with what each line's UNIT/DISC
        // columns show — total itself is unaffected, still the actual amount charged.
        subtotal:      grossSubtotal,
        discount:      totalDiscount,
        tax:           taxAmt,
        total,
        amountPaid:    amountPaid ?? total,
        // Same split-vs-single derivation SaleReceiptPdf uses for its "Payment"
        // field, so the thermal and PDF receipts always agree on this line.
        paymentMethods: paymentMethod === 'split' && paymentSplits?.length
          ? paymentSplits.map(s => ({ method: s.method, amount: s.amount }))
          : [{ method: paymentMethod, amount: amountPaid ?? total }],
        currency,
        customerNote: notes ?? null,
      }
      printThermalReceipt(data, preWin)
      return
    }

    // ── Standard paper (A4/A5/Letter): keep existing PDF blob path ────────────
    try {
      const pdfItems = receiptItems.map(i => {
        const disc = i.discount ?? 0
        return {
          name: i.description, quantity: i.quantity, unit_price: i.unit_price,
          discount: disc, total: (i.unit_price - disc) * i.quantity,
          original_unit_price: i.original_unit_price,
        }
      })
      const blob = await pdf(
        <SaleReceiptPdf
          saleId={saleId}
          invoiceNumber={invoiceNumber}
          date={formatDateTime(new Date().toISOString())}
          customerName={customerName}
          cashierName={profile?.full_name ?? '—'}
          paymentMethod={paymentMethod}
          paymentStatus={paymentStatus ?? 'paid'}
          amountPaid={amountPaid}
          items={pdfItems}
          subtotal={grossSubtotal} discount={totalDiscount} tax={taxAmt} total={total}
          paymentSplits={paymentSplits?.map(s => ({ method: s.method, amount: s.amount }))}
          businessName={businessName ?? activeBranch?.name}
          branchName={activeBranch?.name}
          branchAddress={activeBranch?.address ?? undefined}
          branchPhone={activeBranch?.phone ?? undefined}
          branchEmail={activeBranch?.email ?? undefined}
          logoUrl={(activeBranch as any)?.logo_url ?? undefined}
          currency={currency}
          taxRate={pos.taxRate > 0 ? pos.taxRate : undefined}
          settings={invoiceSettings ?? undefined}
          notes={notes}
        />
      ).toBlob()
      const url = URL.createObjectURL(blob)
      const win = window.open(url)
      if (win) win.addEventListener('load', () => setTimeout(() => win.print(), 500))
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch { /* receipt print is best-effort */ }
  }

  // Closes the success overlay (and the split-payment modal behind it).
  function dismissSale() {
    setSuccess(false)
    setSaleShare(null)
    setPaymentOpen(false)
  }

  // After a saved sale: if the customer has a phone/email, keep the success
  // overlay up so the receipt can be WhatsApped/emailed; otherwise auto-dismiss.
  function finishSale(saleId: string | undefined, customer: Customer | null, afterDismiss?: () => void) {
    const phone = customer?.phone ?? null
    const email = customer?.email ?? null
    if (saleId && (phone || email)) {
      setSaleShare({
        saleId,
        name: [customer?.first_name, customer?.last_name].filter(Boolean).join(' '),
        phone,
        email,
      })
      return
    }
    setTimeout(() => { setSuccess(false); afterDismiss?.() }, 2500)
  }

  // Shared body of the three "Payment Successful!" overlays.
  function renderSuccessCard(subtitle: string) {
    return (
      <div className="rounded-2xl bg-surface px-16 py-14 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
          <CheckCircle2 className="h-9 w-9 text-emerald-700" />
        </div>
        <p className="text-xl font-bold text-emerald-700">Payment Successful!</p>
        <p className="mt-1 text-sm text-on-surface-variant">{subtitle}</p>
        {saleShare && (
          <div className="mt-6 border-t border-outline-variant pt-5">
            <p className="mb-3 text-xs text-on-surface-variant">Send receipt to {saleShare.name || 'customer'}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <SendDocumentActions
                whatsappUrl={`/api/pos/sales/${saleShare.saleId}/whatsapp-link`}
                emailUrl={`/api/pos/sales/${saleShare.saleId}/send-email`}
                phone={saleShare.phone}
                email={saleShare.email}
              />
              <Button variant="outline" className="whitespace-nowrap shrink-0" onClick={dismissSale}>Done</Button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ── Process payment (full / split / gift card) ─────────────────────────────
  async function processPayment() {
    if (!activeBranch || !profile) return
    setProcessing(true)

    // Capture receipt items and open print window NOW, while still in the
    // user-gesture handler and before any await — prevents popup blocker.
    const receiptItems = pos.cart.map(item => ({
      description: (item.variant ? `${item.product.name} – ${item.variant.name}` : item.product.name) +
        (item.imei || item.faults ? `\n${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
      quantity: item.quantity,
      unit_price: item.unitPrice,
      discount: item.discount,
      original_unit_price: cartItemOriginalPrice(item),
    }))
    const preWin = openPrintWindow()

    const cartSnapshot = [...pos.cart]
    const paymentMethod = pos.paymentMethod
    const paymentSplits: PaymentSplit[] = paymentMethod === 'split'
      ? Object.entries(splits).filter(([, v]) => parseFloat(v) > 0)
          .map(([method, amount]) => ({ method: method as PaymentSplit['method'], amount: parseFloat(amount) }))
      : []

    const payload = {
      branch_id: activeBranch.id, cashier_id: profile.id,
      customer_id: pos.customer?.id ?? null,
      subtotal, discount: discountAmt, tax: taxAmt, total,
      payment_method: paymentMethod,
      payment_splits: paymentSplits.length > 0 ? paymentSplits : undefined,
      gift_card_id: pos.giftCardId, gift_card_amount: pos.giftCardAmount || undefined,
      served_by_employee_id: servedByEmployeeId || null,
      commission_amount: servedByEmployeeId && commissionAmount ? parseFloat(commissionAmount) : null,
      commission_type: servedByEmployeeId && commissionAmount ? commissionType : null,
      notes: customerNote.trim() || null,
      items: pos.cart.map(item => ({
        product_id: (item.product as any).repair_id ? null : item.product.id,
        repair_id: (item.product as any).repair_id ?? null,
        variant_id: item.variant?.id ?? null,
        name: (item.variant ? `${item.product.name} – ${item.variant.name}` : item.product.name) +
          (item.imei || item.faults ? ` - ${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
        quantity: item.quantity, unit_price: item.unitPrice,
        discount: item.discount, total: (item.unitPrice - item.discount) * item.quantity,
        is_service: item.product.is_service,
        is_discount: item.isDiscount ?? false,
      })),
    }

    // Optimistic update: clear cart and show success before server responds
    const saleCustomer = pos.customer
    setSuccess(true)
    pos.clearCart()
    setCashTendered('')

    const res = await fetch('/api/pos/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (res.ok) {
      const saleJson = await res.json()
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
      queryClient.invalidateQueries({ queryKey: ['sales'] })
      queryClient.invalidateQueries({ queryKey: ['sales-stats'] })
      // Refresh the product grid so stock/discount status (e.g. a discount
      // pool that just sold out) reflects immediately, not after a manual
      // page refresh.
      queryClient.invalidateQueries({ queryKey: ['pos-products'] })
      queryClient.invalidateQueries({ queryKey: ['pos-variants'] })
      await printReceipt(saleJson.data?.sale_id ?? 'unknown', paymentMethod, receiptItems, preWin, paymentSplits, undefined, undefined, saleJson.data?.invoice_number, customerNote.trim() || null)
      finishSale(saleJson.data?.sale_id, saleCustomer, () => setPaymentOpen(false))
    } else {
      // Rollback: restore cart and hide success screen
      preWin?.close()
      pos.restoreCart(cartSnapshot)
      setSuccess(false)
      const errJson = await res.json().catch(() => ({}))
      const msg = errJson?.error?.message ?? errJson?.message ?? 'Payment failed. Please try again.'
      toast.error(msg)
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
    }
    setProcessing(false)
  }

  // ── Cash / Card single-tender payment shortcut ────────────────────────────
  async function processCashPayment(method: 'cash' | 'card' = 'cash') {
    if (!activeBranch || !profile || pos.cart.length === 0) return
    setProcessing(true)

    const receiptItemsCash = pos.cart.map(item => ({
      description: (item.variant ? `${item.product.name} – ${item.variant.name}` : item.product.name) +
        (item.imei || item.faults ? `\n${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
      quantity: item.quantity,
      unit_price: item.unitPrice,
      discount: item.discount,
      original_unit_price: cartItemOriginalPrice(item),
    }))
    const preWinCash = openPrintWindow()

    const cartSnapshot = [...pos.cart]
    const itemsPayload = pos.cart.map(item => ({
      product_id: (item.product as any).repair_id ? null : item.product.id,
      repair_id: (item.product as any).repair_id ?? null,
      variant_id: item.variant?.id ?? null,
      name: (item.product.name) +
        (item.imei || item.faults ? ` - ${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
      quantity: item.quantity, unit_price: item.unitPrice,
      discount: item.discount, total: (item.unitPrice - item.discount) * item.quantity,
      is_service: item.product.is_service,
      is_discount: item.isDiscount ?? false,
    }))

    // Optimistic update: clear cart and show success before server responds
    const saleCustomer = pos.customer
    setSuccess(true)
    pos.clearCart()
    setCashTendered('')

    const res = await fetch('/api/pos/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch_id: activeBranch.id, cashier_id: profile.id,
        customer_id: pos.customer?.id ?? null,
        subtotal, discount: discountAmt, tax: taxAmt, total,
        payment_method: method,
        served_by_employee_id: servedByEmployeeId || null,
        commission_amount: servedByEmployeeId && commissionAmount ? parseFloat(commissionAmount) : null,
        commission_type: servedByEmployeeId && commissionAmount ? commissionType : null,
        notes: customerNote.trim() || null,
        items: itemsPayload,
      }),
    })

    if (res.ok) {
      const saleJson = await res.json()
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
      queryClient.invalidateQueries({ queryKey: ['sales'] })
      queryClient.invalidateQueries({ queryKey: ['sales-stats'] })
      // Refresh the product grid so stock/discount status (e.g. a discount
      // pool that just sold out) reflects immediately, not after a manual
      // page refresh.
      queryClient.invalidateQueries({ queryKey: ['pos-products'] })
      queryClient.invalidateQueries({ queryKey: ['pos-variants'] })
      await printReceipt(saleJson.data?.sale_id ?? 'unknown', method, receiptItemsCash, preWinCash, undefined, undefined, undefined, saleJson.data?.invoice_number, customerNote.trim() || null)
      finishSale(saleJson.data?.sale_id, saleCustomer)
    } else {
      // Rollback: restore cart and hide success screen
      preWinCash?.close()
      pos.restoreCart(cartSnapshot)
      setSuccess(false)
      const errJson = await res.json().catch(() => ({}))
      const msg = errJson?.error?.message ?? errJson?.message ?? 'Payment failed. Please try again.'
      toast.error(msg)
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
    }
    setProcessing(false)
  }

  // ── Credit (on-account) payment state ─────────────────────────────────────
  const [creditOpen, setCreditOpen] = useState(false)
  const [creditDepositAmount, setCreditDepositAmount] = useState('')
  const [creditDepositMethod, setCreditDepositMethod] = useState<'cash' | 'card'>('cash')
  const [creditIsEmployee, setCreditIsEmployee] = useState(false)
  const [creditEmployeeId, setCreditEmployeeId] = useState('')
  const [creditEmployeeName, setCreditEmployeeName] = useState('')
  const [creditCustomerSearch, setCreditCustomerSearch] = useState('')
  const [creditCustomerResults, setCreditCustomerResults] = useState<Customer[]>([])
  const [creditCustomerSearching, setCreditCustomerSearching] = useState(false)

  useEffect(() => {
    if (!creditCustomerSearch.trim()) { setCreditCustomerResults([]); return }
    const t = setTimeout(async () => {
      setCreditCustomerSearching(true)
      try {
        const res = await fetch(`/api/customers?search=${encodeURIComponent(creditCustomerSearch)}&limit=6`)
        const json = await res.json()
        setCreditCustomerResults((json.data ?? []) as Customer[])
      } finally { setCreditCustomerSearching(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [creditCustomerSearch])

  async function processCreditPayment() {
    if (!activeBranch || !profile || pos.cart.length === 0) return
    if (!creditIsEmployee && !pos.customer) return
    if (creditIsEmployee && !creditEmployeeId) { toast.error('Select an employee'); return }
    const deposit = Math.max(0, parseFloat(creditDepositAmount) || 0)
    setProcessing(true)

    const receiptItemsCredit = pos.cart.map(item => ({
      description: (item.variant ? `${item.product.name} – ${item.variant.name}` : item.product.name) +
        (item.imei || item.faults ? `\n${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
      quantity: item.quantity,
      unit_price: item.unitPrice,
      discount: item.discount,
      original_unit_price: cartItemOriginalPrice(item),
    }))
    const preWinCredit = openPrintWindow()

    const cartSnapshot = [...pos.cart]
    const itemsPayload = pos.cart.map(item => ({
      product_id: (item.product as any).repair_id ? null : item.product.id,
      repair_id: (item.product as any).repair_id ?? null,
      variant_id: item.variant?.id ?? null,
      name: (item.variant ? `${item.product.name} – ${item.variant.name}` : item.product.name) +
        (item.imei || item.faults ? ` - ${[item.imei ? `IMEI: ${item.imei}` : null, item.faults ? `Faults: ${item.faults}` : null].filter(Boolean).join(' | ')}` : ''),
      quantity: item.quantity, unit_price: item.unitPrice,
      discount: item.discount, total: (item.unitPrice - item.discount) * item.quantity,
      is_service: item.product.is_service,
      is_discount: item.isDiscount ?? false,
    }))

    setCreditOpen(false)
    const saleCustomer = pos.customer
    setSuccess(true)
    pos.clearCart()
    setCreditDepositAmount('')

    const res = await fetch('/api/pos/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch_id: activeBranch.id, cashier_id: profile.id,
        customer_id: creditIsEmployee ? null : pos.customer?.id,
        employee_id: creditIsEmployee ? creditEmployeeId || null : null,
        subtotal, discount: discountAmt, tax: taxAmt, total,
        payment_method: 'on_account',
        amount_paid: deposit,
        payment_splits: deposit > 0 ? [{ method: creditDepositMethod, amount: deposit }] : [],
        served_by_employee_id: servedByEmployeeId || null,
        commission_amount: servedByEmployeeId && commissionAmount ? parseFloat(commissionAmount) : null,
        commission_type: servedByEmployeeId && commissionAmount ? commissionType : null,
        notes: customerNote.trim() || null,
        items: itemsPayload,
      }),
    })

    if (res.ok) {
      const saleJson = await res.json()
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
      queryClient.invalidateQueries({ queryKey: ['sales'] })
      queryClient.invalidateQueries({ queryKey: ['sales-stats'] })
      // Refresh the product grid so stock/discount status (e.g. a discount
      // pool that just sold out) reflects immediately, not after a manual
      // page refresh.
      queryClient.invalidateQueries({ queryKey: ['pos-products'] })
      queryClient.invalidateQueries({ queryKey: ['pos-variants'] })
      queryClient.invalidateQueries({ queryKey: ['credits'] })
      const creditStatus  = deposit <= 0 ? 'on_account' : deposit >= total ? 'paid' : 'partial'
      const depositSplits = deposit > 0 ? [{ method: creditDepositMethod as PaymentSplit['method'], amount: deposit }] : undefined
      await printReceipt(saleJson.data?.sale_id ?? 'unknown', 'on_account', receiptItemsCredit, preWinCredit, depositSplits, creditStatus, deposit, saleJson.data?.invoice_number, customerNote.trim() || null)
      finishSale(saleJson.data?.sale_id, saleCustomer)
    } else {
      preWinCredit?.close()
      pos.restoreCart(cartSnapshot)
      setSuccess(false)
      setCreditOpen(true)
      const errJson = await res.json().catch(() => ({}))
      toast.error(errJson?.error?.message ?? 'Payment failed. Please try again.')
      setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat')
      setCustomerNote(''); setNoteExpanded(false)
    }
    setProcessing(false)
  }

  // ── Scanner modal state ────────────────────────────────────────────────────
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerDefaultState, setScannerDefaultState] = useState<'scanning' | 'not_found' | 'found'>('scanning')
  const [scannerDefaultBarcode, setScannerDefaultBarcode] = useState<string | undefined>()
  const [scannerDefaultProduct, setScannerDefaultProduct] = useState<ScannedProduct | null>(null)

  const { lookup } = useBarcodeLookup(activeBranch?.id ?? null)

  // ── Barcode scan ───────────────────────────────────────────────────────────
  async function handleBarcodeScan(val: string) {
    if (!val) return
    const res = await lookup(val)
    if (res.status === 'found' && res.product) {
      if (res.matchedVariant) {
        const maxStock = res.product.is_service ? null : (res.matchedVariant.stock ?? 0)
        pos.addToCart(res.product as any, res.matchedVariant as any, maxStock)
        return
      }
      setScannerDefaultState('found')
      setScannerDefaultBarcode(val)
      setScannerDefaultProduct(res.product)
      setScannerOpen(true)
    } else if (res.status === 'not_found') {
      setScannerDefaultState('not_found')
      setScannerDefaultBarcode(val)
      setScannerDefaultProduct(null)
      setScannerOpen(true)
    }
  }

  return (
    <div className={`flex-col overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest lg:flex lg:w-[35%] lg:min-w-[300px] lg:max-w-[460px] lg:shrink-0 ${mobileView === 'cart' ? 'flex w-full' : 'hidden'}`}>

      {/* Re-open ticket shortcut */}
      <div className="flex items-center gap-3 border-b border-outline-variant px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ShoppingBag className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-tight text-on-surface">Current Sale</p>
          <p className="text-xs text-on-surface-variant">New transaction</p>
        </div>
        <button
          onClick={() => router.push('/repairs')}
          className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs font-medium text-primary hover:text-primary-dim"
        >
          Re-open in POS <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Customer section */}
      <div className="border-b border-outline-variant px-3 py-2" ref={customerRef}>
        {pos.customer ? (
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-on-primary">
                  {pos.customer.first_name?.[0]?.toUpperCase()}{pos.customer.last_name?.[0]?.toUpperCase() ?? ''}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-on-surface text-sm">{pos.customer.first_name} {pos.customer.last_name ?? ''}</p>
                  {outstandingBalance > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600">
                      <AlertTriangle className="h-3 w-3" /> Outstanding {formatCurrency(outstandingBalance)}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5 ml-1">
                <button onClick={() => router.push(`/customers/${pos.customer!.id}`)} className="rounded-xl p-1 text-outline hover:text-primary">
                  <ExternalLink className="h-3 w-3" />
                </button>
                <button onClick={() => pos.setCustomer(null)} className="rounded-xl p-1 text-outline hover:text-red-500">
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-on-surface-variant">
              {pos.customer.phone && <span className="flex items-center gap-1"><Phone className="h-3 w-3" />{pos.customer.phone}</span>}
              {pos.customer.email && <span className="flex items-center gap-1 min-w-0"><Mail className="h-3 w-3" /><span className="truncate">{pos.customer.email}</span></span>}
              <button onClick={() => router.push(`/invoices?customer_id=${pos.customer!.id}`)} className="flex items-center gap-0.5 text-primary hover:underline">
                History <ExternalLink className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="relative">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-outline" />
                <input
                  type="text" placeholder="Search customer by name, phone, email..."
                  value={customerSearch} onChange={e => setCustomerSearch(e.target.value)}
                  onFocus={() => customerResults.length > 0 && setCustomerDropdownOpen(true)}
                  className="h-10 w-full rounded-xl border border-outline-variant bg-surface-container-low pl-8 pr-2 text-sm focus:border-primary focus:bg-surface focus:outline-none"
                />
              </div>
              <button
                onClick={() => { setNewCustomerForm(f => ({ ...f, first_name: customerSearch })); setNewCustomerOpen(true) }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary hover:bg-primary/90"
                title="Add new customer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            {customerDropdownOpen && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl border border-outline-variant bg-surface shadow-xl">
                {customerSearching ? (
                  <div className="px-3 py-2 text-xs text-outline">Searching...</div>
                ) : customerResults.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-outline">No results</div>
                ) : customerResults.map(c => (
                  <button key={c.id} onMouseDown={() => attachCustomer(c)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-container-low">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                      {c.first_name?.[0]?.toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-on-surface">{c.first_name} {c.last_name ?? ''}</p>
                      {c.phone && <p className="text-sm text-on-surface-variant">{c.phone}</p>}
                    </div>
                  </button>
                ))}
                <button
                  onMouseDown={() => { setCustomerDropdownOpen(false); setNewCustomerOpen(true) }}
                  className="flex w-full items-center gap-2 border-t border-outline-variant px-3 py-2 text-xs font-medium text-primary hover:bg-primary/10"
                >
                  <UserPlus className="h-3.5 w-3.5" /> Add new customer
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Barcode scan */}
      <div className="border-b border-outline-variant px-4 py-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-outline" />
          <input
            type="text" placeholder="Enter item name, SKU or scan barcode"
            className="h-10 w-full rounded-xl border border-outline-variant bg-surface-container-low pl-9 pr-2 text-base focus:border-primary focus:bg-surface focus:outline-none"
            onKeyDown={async e => {
              if (e.key === 'Enter') {
                const val = (e.target as HTMLInputElement).value.trim()
                await handleBarcodeScan(val)
                ;(e.target as HTMLInputElement).value = ''
              }
            }}
          />
        </div>
      </div>

      {/* Cart table */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pos.cart.length === 0 ? (
          <div className="flex h-full items-center justify-center text-base text-outline">No items added yet</div>
        ) : (
          <table className="w-full table-fixed text-base">
            <thead className="sticky top-0 z-10 bg-surface-container-low border-b border-outline-variant">
              <tr>
                <th className="w-[88px] px-2 py-3 text-left text-xs font-semibold uppercase tracking-wide text-on-surface-variant">QTY</th>
                <th className="px-2 py-3 text-left text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Item</th>
                <th className="w-[72px] px-2 py-3 text-right text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Unit</th>
                <th className="w-[78px] px-2 py-3 text-right text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Disc</th>
                <th className="w-[80px] px-2 py-3 text-right text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Total</th>
                <th className="w-[32px]"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {pos.cart.map(item => {
                const lineTotal = (item.unitPrice - item.discount) * item.quantity
                const isDiscount = item.isDiscount ?? false
                const originalPrice = cartItemOriginalPrice(item)
                const hasSaleDiscount = isDiscount && originalPrice !== undefined && originalPrice > item.unitPrice
                return (
                  <tr key={`${item.product.id}-${item.variant?.id}-${isDiscount}`} className="bg-surface hover:bg-surface-container-low">
                    <td className="px-2 py-2.5 align-middle">
                      <div className="flex items-center justify-center gap-1.5">
                        <button onClick={() => pos.updateQuantity(item.product.id, item.variant?.id ?? null, item.quantity - 1, isDiscount)} className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-100 hover:bg-red-200 text-red-600 transition-colors">
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-5 sm:w-7 text-center text-sm font-bold text-on-surface">{item.quantity}</span>
                        <button
                          disabled={item.quantity >= (item.maxStock ?? Infinity)}
                          onClick={() => pos.updateQuantity(item.product.id, item.variant?.id ?? null, item.quantity + 1, isDiscount)}
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-100 hover:bg-green-200 text-emerald-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-green-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 align-middle overflow-hidden">
                      <p className="truncate text-sm font-semibold text-on-surface">
                        {item.product.name}
                        {item.variant && <span className="font-normal text-primary"> · {item.variant.name}</span>}
                        {isDiscount && (
                          <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-on-primary align-middle">SALE</span>
                        )}
                      </p>
                      {(item.variant?.sku ?? item.product.sku) && (
                        <p className="text-outline text-xs truncate mb-1">#{item.variant?.sku ?? item.product.sku}</p>
                      )}
                      {(() => {
                        const lineKey = `${item.product.id}-${item.variant?.id}-${isDiscount}`
                        const showImei = item.product.is_serialized || item.imei !== undefined || imeiOpen.has(lineKey)
                        if (item.product.is_service) return null
                        if (!showImei) {
                          return (
                            <button
                              type="button"
                              onClick={() => setImeiOpen(prev => new Set(prev).add(lineKey))}
                              className="mt-0.5 text-[11px] font-medium text-primary hover:underline"
                            >
                              + Add IMEI / S/N
                            </button>
                          )
                        }
                        return (
                          <div className="mt-1 flex flex-col gap-1 pr-1">
                            <input
                              type="text"
                              placeholder="IMEI / S/N (optional)"
                              value={item.imei || ''}
                              autoFocus={imeiOpen.has(lineKey) && !item.imei}
                              onChange={e => pos.setItemImei(item.product.id, item.variant?.id ?? null, e.target.value, isDiscount)}
                              className="w-full text-[11px] rounded-xl border border-outline-variant px-1.5 py-0.5 focus:border-primary focus:outline-none placeholder:text-outline-variant"
                            />
                            {item.product.is_serialized && (
                              <input
                                type="text"
                                placeholder="Faults (optional)"
                                value={item.faults || ''}
                                onChange={e => pos.setItemFaults(item.product.id, item.variant?.id ?? null, e.target.value, isDiscount)}
                                className="w-full text-[11px] rounded-xl border border-outline-variant px-1.5 py-0.5 focus:border-primary focus:outline-none placeholder:text-outline-variant"
                              />
                            )}
                          </div>
                        )
                      })()}
                    </td>
                    {/* Unit price cell — shows original crossed out + sale price for discount items */}
                    <td className="px-2 py-2.5 align-middle text-right">
                      {hasSaleDiscount ? (
                        <div>
                          <p className="text-[10px] text-outline line-through">{formatCurrency(originalPrice!)}</p>
                          <p className="text-xs font-bold text-primary">{formatCurrency(item.unitPrice)}</p>
                        </div>
                      ) : (
                        <p className="text-xs text-on-surface-variant">{formatCurrency(item.unitPrice)}</p>
                      )}
                    </td>
                    <td className="px-2 py-2.5 align-middle">
                      <DiscountInput
                        value={item.discount}
                        max={item.unitPrice}
                        onChange={v => pos.setItemDiscount(item.product.id, item.variant?.id ?? null, v, isDiscount)}
                        className="h-8 sm:h-9 w-full rounded-xl border border-outline-variant px-1.5 text-right text-sm font-medium text-emerald-700 focus:border-primary focus:outline-none focus:border-primary"
                      />
                    </td>
                    <td className="px-2 py-2.5 align-middle text-right font-bold text-on-surface text-sm tabular-nums">{formatCurrency(lineTotal)}</td>
                    <td className="px-2 py-2.5 align-middle">
                      <button onClick={() => pos.removeFromCart(item.product.id, item.variant?.id ?? null, isDiscount)} className="flex h-10 w-10 items-center justify-center rounded-xl text-red-400 hover:bg-red-500/10 hover:text-red-600 transition-colors">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Checkout panel — collapsible on mobile */}
      <div className="shrink-0 border-t-2 border-outline-variant bg-surface-container-low overflow-y-auto max-h-[55vh] lg:max-h-[50vh]">

        {/* Expanded details (Discount, Gift Card, Sub Total breakdown) */}
        {showFullTotals && (
          <div className="px-4 pt-3 pb-2 space-y-2">
            <div className="flex justify-between text-sm text-on-surface-variant"><span>Total Items</span><span className="font-semibold text-on-surface-variant">{pos.itemCount()}</span></div>
            <div className="flex justify-between text-sm text-on-surface-variant"><span>Sub Total</span><span className="font-medium text-on-surface">{formatCurrency(grossSubtotal)}</span></div>

            {/* Order-level discount input — always shown */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-on-surface-variant">Discount</span>
                <div className="flex overflow-hidden rounded-xl border border-outline-variant">
                  <button onClick={() => setDiscountType('fixed')}   className={`px-2 py-0.5 text-sm font-medium ${discountType === 'fixed'   ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface-variant hover:bg-surface-container-low'}`}>£</button>
                  <button onClick={() => setDiscountType('percent')} className={`px-2 py-0.5 text-sm font-medium ${discountType === 'percent' ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface-variant hover:bg-surface-container-low'}`}>%</button>
                </div>
              </div>
              <input
                type="number" min="0" step="0.01" placeholder="0"
                value={pos.discount || ''}
                onChange={e => pos.setDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
                className="h-8 w-24 rounded-xl border border-outline-variant px-2 text-right text-sm text-emerald-700 focus:border-primary focus:outline-none"
              />
            </div>

            {/* Collective discount summary — always visible, 0 if none */}
            <div className={`flex justify-between text-sm font-medium rounded-xl px-2 py-1 ${totalDiscount > 0 ? 'bg-emerald-500/5 text-emerald-700' : 'text-outline'}`}>
              <span>Total Discount</span>
              <span>{totalDiscount > 0 ? '-' : ''}{formatCurrency(totalDiscount)}</span>
            </div>

            {/* Gift card */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-1.5">
                <Gift className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium text-on-surface-variant whitespace-nowrap">Gift Card</span>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 justify-end">
                <input
                  type="text" placeholder="Enter code"
                  value={gcCode}
                  onChange={e => { setGcCode(e.target.value); setGcError('') }}
                  className="h-8 min-w-0 flex-1 max-w-[120px] rounded-xl border border-outline-variant px-2 text-right text-sm text-primary focus:border-primary focus:outline-none"
                />
                <button
                  onClick={() => pos.cart.length > 0 && setGcModalOpen(true)}
                  disabled={!gcCode.trim() || pos.cart.length === 0}
                  className="h-8 shrink-0 rounded-xl bg-primary px-3 text-sm font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Apply
                </button>
              </div>
            </div>
            {gcError && <p className="text-xs text-red-500">{gcError}</p>}
            {pos.taxRate > 0 && (
              <div className="flex justify-between text-sm text-on-surface-variant"><span>Tax ({pos.taxRate}%)</span><span>{formatCurrency(taxAmt)}</span></div>
            )}
          </div>
        )}

        {/* Always-visible total bar + toggle */}
        <button
          onClick={() => setShowFullTotals(v => !v)}
          className="flex w-full items-center justify-between px-4 py-2.5 hover:bg-surface-container transition-colors"
        >
          <span className="text-base font-bold text-on-surface">Total</span>
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold text-on-surface">{formatCurrency(total)}</span>
            {showFullTotals
              ? <ChevronDown className="h-4 w-4 text-on-surface-variant" />
              : <ChevronUp className="h-4 w-4 text-on-surface-variant" />
            }
          </div>
        </button>

        {/* Served By employee selector + per-sale commission (retail-store only) */}
        {activeBranch && isRetailTemplate && isModuleEnabled('employees') && (
          <div className="border-t border-outline-variant bg-surface px-4 py-2 space-y-2">
            <AsyncEmployeeSelect
              branchId={activeBranch.id}
              value={servedByEmployeeId}
              onChange={setServedByEmployeeId}
              label="Served By"
              placeholder="Select employee (optional)..."
              openUpward
            />
            {servedByEmployeeId && (
              <div>
                <label className="block text-sm font-medium text-on-surface-variant mb-1">Commission for this sale</label>
                <div className="flex gap-2">
                  <div className="flex rounded-xl border border-outline-variant p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCommissionType('flat')}
                      className={`rounded-xl px-2.5 py-1.5 text-sm font-medium transition-colors ${commissionType === 'flat' ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface-variant'}`}
                    >
                      {getCurrencySymbol(currency)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommissionType('percentage')}
                      className={`rounded-xl px-2.5 py-1.5 text-sm font-medium transition-colors ${commissionType === 'percentage' ? 'bg-primary text-on-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface-variant'}`}
                    >
                      %
                    </button>
                  </div>
                  <input
                    type="number" min="0" step="0.01"
                    placeholder={commissionType === 'percentage' ? 'e.g. 5' : '0.00'}
                    value={commissionAmount}
                    onChange={e => setCommissionAmount(e.target.value)}
                    className="h-9 flex-1 rounded-xl border border-outline-variant px-3 text-sm focus:border-primary focus:outline-none"
                  />
                  {commissionType === 'percentage' && commissionAmount && (
                    <span className="shrink-0 text-xs text-on-surface-variant whitespace-nowrap">
                      = {formatCurrency((parseFloat(commissionAmount) || 0) / 100 * total)}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Customer note (shown on receipt, collapsed by default) */}
        <div className="border-t border-outline-variant bg-surface px-4 py-2 space-y-2">
          {noteExpanded || customerNote ? (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-sm font-medium text-on-surface-variant">
                  Customer Note <span className="font-normal text-xs text-outline-variant">(shown on receipt)</span>
                </label>
                {!customerNote && (
                  <button type="button" onClick={() => setNoteExpanded(false)} className="text-xs text-outline-variant hover:text-on-surface-variant">
                    Cancel
                  </button>
                )}
              </div>
              <textarea
                autoFocus={noteExpanded && !customerNote}
                rows={2}
                value={customerNote}
                onChange={e => setCustomerNote(e.target.value)}
                placeholder="Visible to customer…"
                className="w-full resize-none rounded-xl border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface placeholder:text-outline transition focus:border-primary focus:outline-none"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setNoteExpanded(true)}
              className="flex items-center gap-1 text-sm font-medium text-primary hover:text-primary transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Add customer note
            </button>
          )}
        </div>
      </div>

      {/* Payment buttons — this business gets its own row at the top instead (see above) */}
      <div className="shrink-0 border-t border-outline-variant bg-surface px-3 py-2.5">
        <div className="flex gap-1.5">
          <button
            onClick={() => { pos.setPaymentMethod('split'); setSplits(Object.fromEntries(splitChannels.map(c => [c, '']))); pos.cart.length > 0 && setPaymentOpen(true) }}
            disabled={pos.cart.length === 0}
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-outline-variant bg-surface-container-lowest py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <SplitSquareHorizontal className="h-4 w-4 shrink-0" /> Multiple Pay
          </button>
          <button
            onClick={() => processCashPayment('cash')}
            disabled={pos.cart.length === 0 || processing}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary py-2.5 text-sm font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Banknote className="h-4 w-4 shrink-0" /> Cash
          </button>
          {showTopPaymentButtons ? (
            <button
              onClick={() => processCashPayment('card')}
              disabled={pos.cart.length === 0 || processing}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <CreditCard className="h-4 w-4 shrink-0" /> Card
            </button>
          ) : (
            <button
              onClick={() => { if (pos.cart.length > 0 && !processing) setCreditOpen(true) }}
              disabled={pos.cart.length === 0 || processing}
              title="Sell on credit — customer or employee"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest py-2.5 text-sm font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <CreditCard className="h-4 w-4 shrink-0" /> Credit
            </button>
          )}
          <button
            onClick={() => { pos.clearCart(); setServedByEmployeeId(''); setCommissionAmount(''); setCommissionType('flat') }}
            disabled={pos.cart.length === 0}
            className="flex items-center justify-center rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-500/15 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {!showTopPaymentButtons && !pos.customer && pos.cart.length > 0 && (
          <p className="mt-1 text-center text-xs text-outline">Select a customer to enable Credit payment</p>
        )}
      </div>

      {/* ── MODALS ── */}

      {/* Credit (On-Account) Payment Modal */}
      <Modal open={creditOpen} onClose={() => { if (!processing) { setCreditOpen(false); setCreditIsEmployee(false); setCreditEmployeeId(''); setCreditEmployeeName(''); setCreditCustomerSearch(''); setCreditCustomerResults([]) } }} title="Credit Payment" size="sm">
        <div className="space-y-4">
          {/* Customer vs Employee toggle */}
          <div className="flex rounded-xl border border-outline-variant overflow-hidden text-sm font-medium">
            <button
              onClick={() => { setCreditIsEmployee(false); setCreditEmployeeId(''); setCreditEmployeeName('') }}
              className={`flex-1 py-2 transition-colors ${!creditIsEmployee ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}`}
            >
              Customer Credit
            </button>
            <button
              onClick={() => setCreditIsEmployee(true)}
              className={`flex-1 py-2 transition-colors ${creditIsEmployee ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}`}
            >
              Employee Purchase
            </button>
          </div>

          {/* Who is buying */}
          {creditIsEmployee ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Employee</label>
              <div className="flex items-end gap-1.5">
                <div className="flex-1">
                  <AsyncEmployeeSelect
                    value={creditEmployeeId}
                    onChange={id => setCreditEmployeeId(id)}
                    onEmployeeChange={emp => setCreditEmployeeName(emp ? `${emp.first_name} ${emp.last_name ?? ''}`.trim() : '')}
                    branchId={activeBranch?.id ?? ''}
                    placeholder="Search employee…"
                    label=""
                  />
                </div>
                <button
                  type="button"
                  title="Add new employee"
                  onClick={() => setNewEmployeeOpen(true)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/5 text-primary hover:bg-primary/10 transition-colors"
                >
                  <UserPlus className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : pos.customer ? (
            <div className="flex items-center justify-between rounded-xl bg-primary/5 px-4 py-3 text-sm">
              <div>
                <p className="font-semibold text-primary">{pos.customer.first_name} {pos.customer.last_name ?? ''}</p>
                <p className="mt-0.5 text-primary">Sale Total: <span className="font-bold">{formatCurrency(total)}</span></p>
              </div>
              <button onClick={() => { pos.setCustomer(null); setCreditCustomerSearch(''); setCreditCustomerResults([]) }}
                className="text-xs text-primary hover:text-primary/80 underline">Change</button>
            </div>
          ) : (
            <div className="relative">
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Customer</label>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-outline" />
                  <input
                    type="text"
                    placeholder="Search customer by name…"
                    className="w-full rounded-xl border py-2 pl-8 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-400"
                    value={creditCustomerSearch}
                    onChange={e => setCreditCustomerSearch(e.target.value)}
                    autoFocus
                  />
                  {creditCustomerSearching && (
                    <Loader2 className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-outline" />
                  )}
                </div>
                <button
                  type="button"
                  title="Add new customer"
                  onClick={() => setNewCustomerOpen(true)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/5 text-primary hover:bg-primary/10 transition-colors"
                >
                  <UserPlus className="h-4 w-4" />
                </button>
              </div>
              {creditCustomerResults.length > 0 && (
                <div className="absolute z-10 mt-1 w-full rounded-xl border border-outline-variant bg-surface shadow-lg">
                  {creditCustomerResults.map(c => (
                    <button key={c.id}
                      onClick={() => { pos.setCustomer(c); setCreditCustomerSearch(''); setCreditCustomerResults([]) }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-primary/5">
                      <span className="font-medium">{c.first_name} {c.last_name ?? ''}</span>
                      {c.email && <span className="text-xs text-outline">{c.email}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Summary strip */}
          {creditIsEmployee && creditEmployeeId && (
            <div className="rounded-xl bg-primary/5 px-4 py-3 text-sm">
              <p className="font-semibold text-primary">{creditEmployeeName}</p>
              <p className="mt-0.5 text-primary">Sale Total: <span className="font-bold">{formatCurrency(total)}</span></p>
            </div>
          )}

          {/* Deposit input */}
          <div>
            <label className="mb-1 block text-xs font-medium text-on-surface-variant">
              Deposit paid now <span className="font-normal text-outline">(enter 0 for full credit)</span>
            </label>
            <input
              type="number" min={0} max={total} step={0.01}
              className="w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-400"
              placeholder="0.00"
              value={creditDepositAmount}
              onChange={e => setCreditDepositAmount(e.target.value)}
            />
          </div>

          {parseFloat(creditDepositAmount) > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-on-surface-variant">Deposit paid via</label>
              <div className="flex gap-2">
                {(['cash', 'card'] as const).map(m => (
                  <button key={m} onClick={() => setCreditDepositMethod(m)}
                    className={`flex-1 rounded-xl border py-2 text-sm font-medium capitalize transition-colors ${creditDepositMethod === m ? 'border-primary bg-primary/5 text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-low'}`}>
                    {m}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl bg-amber-500/5 px-4 py-2.5 text-sm">
            <span className="font-medium text-amber-800">{creditIsEmployee ? 'Employee' : 'Customer'} will owe</span>
            <span className="font-bold text-amber-700">{formatCurrency(Math.max(0, total - (parseFloat(creditDepositAmount) || 0)))}</span>
          </div>

          <p className="text-xs text-outline">
            {creditIsEmployee
              ? 'Amount tracked under employee profile and deductible from payroll.'
              : 'Payment can be recorded later from the Customer Credit page.'}
          </p>

          <div className="flex justify-end gap-3">
            <button onClick={() => { setCreditOpen(false); setCreditIsEmployee(false); setCreditEmployeeId(''); setCreditEmployeeName(''); setCreditCustomerSearch(''); setCreditCustomerResults([]) }} disabled={processing}
              className="rounded-xl border px-4 py-2 text-sm font-medium text-on-surface-variant hover:bg-surface-container-low disabled:opacity-40">
              Cancel
            </button>
            <button onClick={processCreditPayment} disabled={processing || (creditIsEmployee ? !creditEmployeeId : !pos.customer)}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-on-primary disabled:opacity-40 ${creditIsEmployee ? 'bg-primary hover:bg-primary/90' : 'bg-primary hover:bg-primary/90'}`}>
              <CreditCard className="h-4 w-4" />
              {processing ? 'Processing…' : 'Confirm Credit Sale'}
            </button>
          </div>
        </div>
      </Modal>

      {/* New Customer Modal */}
      <Modal open={newCustomerOpen} onClose={() => setNewCustomerOpen(false)} title="Create New Customer" size="sm">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" required value={newCustomerForm.first_name} onChange={e => setNewCustomerForm(f => ({ ...f, first_name: e.target.value }))} />
            <Input label="Last Name" value={newCustomerForm.last_name} onChange={e => setNewCustomerForm(f => ({ ...f, last_name: e.target.value }))} />
          </div>
          <Input label="Mobile" type="tel" value={newCustomerForm.phone} onChange={e => setNewCustomerForm(f => ({ ...f, phone: e.target.value }))} />
          <Input label="Email Address" type="email" value={newCustomerForm.email} onChange={e => setNewCustomerForm(f => ({ ...f, email: e.target.value }))} />
          <div className="flex gap-2 pt-1">
            <Button variant="outline" className="flex-1" onClick={() => setNewCustomerOpen(false)}>Cancel</Button>
            <Button className="flex-1 bg-primary hover:bg-primary/90" loading={newCustomerSaving} disabled={!newCustomerForm.first_name.trim()} onClick={saveNewCustomer}>Save</Button>
          </div>
        </div>
      </Modal>

      {/* New Employee Modal */}
      <Modal open={newEmployeeOpen} onClose={() => setNewEmployeeOpen(false)} title="Create New Employee" size="sm">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" required value={newEmployeeForm.first_name} onChange={e => setNewEmployeeForm(f => ({ ...f, first_name: e.target.value }))} />
            <Input label="Last Name" value={newEmployeeForm.last_name} onChange={e => setNewEmployeeForm(f => ({ ...f, last_name: e.target.value }))} />
          </div>
          <Input label="Mobile" type="tel" value={newEmployeeForm.phone} onChange={e => setNewEmployeeForm(f => ({ ...f, phone: e.target.value }))} />
          <Input label="Email Address" type="email" value={newEmployeeForm.email} onChange={e => setNewEmployeeForm(f => ({ ...f, email: e.target.value }))} />
          <div className="flex gap-2 pt-1">
            <Button variant="outline" className="flex-1" onClick={() => setNewEmployeeOpen(false)}>Cancel</Button>
            <Button className="flex-1 bg-primary hover:bg-primary/90" loading={newEmployeeSaving} disabled={!newEmployeeForm.first_name.trim()} onClick={saveNewEmployee}>Save</Button>
          </div>
        </div>
      </Modal>

      {/* Outstanding Balance */}
      <Modal open={outstandingOpen} onClose={() => setOutstandingOpen(false)} title="" size="sm">
        <div className="py-2">
          <div className="flex items-center justify-between rounded-xl bg-surface-container-low px-4 py-3">
            <div className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-on-surface-variant" />
              <button
                onClick={() => { setOutstandingOpen(false); router.push(`/invoices?customer_id=${pos.customer?.id}&status=unpaid`) }}
                className="font-semibold text-primary underline"
              >
                Outstanding Balance
              </button>
              <ExternalLink className="h-3.5 w-3.5 text-primary" />
            </div>
            <span className="rounded-xl bg-red-500 px-3 py-1.5 text-sm font-bold text-white">
              {formatCurrency(outstandingBalance)}
            </span>
          </div>
          <p className="mt-3 text-xs text-on-surface-variant">
            Unsettled dues from previous transactions. Click &apos;Outstanding Balance&apos; to check due invoices.
          </p>
        </div>
      </Modal>

      {/* Split Payment Modal */}
      {paymentOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          {success ? (
            renderSuccessCard('Receipt has been processed.')
          ) : (
            <div className="flex w-[600px] max-h-[90vh] overflow-hidden rounded-2xl bg-surface shadow-2xl">
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-on-surface">Split Payment</h3>
                  <button onClick={() => setPaymentOpen(false)} className="text-outline hover:text-on-surface-variant"><X className="h-4 w-4" /></button>
                </div>
                <div className="flex flex-1 flex-col gap-3">
                  <p className="text-xs font-semibold text-on-surface-variant uppercase tracking-wide">Split Amounts</p>
                  {splitChannels.map(m => (
                    <div key={m} className="flex items-center gap-3">
                      <span className="w-20 shrink-0 text-sm text-on-surface-variant font-medium">{channelLabel(m)}</span>
                      <input
                        type="number" min="0" step="0.01" placeholder="0.00"
                        value={splits[m] ?? ''} onChange={e => setSplits(s => ({ ...s, [m]: e.target.value }))}
                        className="h-9 flex-1 rounded-xl border border-outline-variant px-3 text-sm focus:border-primary focus:outline-none"
                      />
                    </div>
                  ))}
                  <div className={`flex justify-between rounded-xl px-3 py-2 text-sm font-medium ${splitRemaining > 0.005 ? 'bg-red-50 text-red-600' : 'bg-emerald-500/5 text-emerald-700'}`}>
                    <span>Remaining</span><span>{formatCurrency(splitRemaining)}</span>
                  </div>
                </div>
              </div>
              <div className="flex w-64 shrink-0 flex-col border-l border-outline-variant p-5">
                <div className="flex-1 space-y-2 text-sm">
                  <div className="flex justify-between text-on-surface-variant"><span>Total Items</span><span>{pos.itemCount()}</span></div>
                  <div className="flex justify-between text-on-surface-variant"><span>Sub Total</span><span>{formatCurrency(grossSubtotal)}</span></div>
                  {totalDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700"><span>Discount</span><span>-{formatCurrency(totalDiscount)}</span></div>
                  )}
                  <div className="flex justify-between text-on-surface-variant"><span>Tax</span><span>{formatCurrency(taxAmt)}</span></div>
                  <div className="flex justify-between border-t border-outline-variant pt-2 text-base font-bold text-on-surface">
                    <span>TOTAL</span><span>{formatCurrency(totalDue)}</span>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <Button className="w-full bg-primary hover:bg-primary/90" loading={processing} disabled={!splitValid} onClick={processPayment}>Confirm</Button>
                  <button
                    onClick={() => setSplits(Object.fromEntries(splitChannels.map((c, i) => [c, i === 1 ? totalDue.toFixed(2) : ''])))}

                    className="w-full rounded-xl border-2 border-primary bg-primary/10 py-2 text-sm font-semibold text-primary hover:bg-primary/20 transition-colors"
                  >
                    Full Payment
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Cash Payment Success Overlay */}
      {success && !paymentOpen && !gcModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          {renderSuccessCard('Receipt has been sent to print.')}
        </div>
      )}

      {/* Scanner Modal — triggered when barcode input is focused during HID scan */}
      <ScannerModal
        open={scannerOpen}
        onClose={() => { setScannerOpen(false); setScannerDefaultState('scanning'); setScannerDefaultBarcode(undefined); setScannerDefaultProduct(null) }}
        mode="pos"
        branchId={activeBranch?.id ?? null}
        defaultState={scannerDefaultState}
        defaultBarcode={scannerDefaultBarcode}
        defaultProduct={scannerDefaultProduct}
        onProductCreated={() => { queryClient.invalidateQueries({ queryKey: ['pos-products'] }) }}
        onAddToCart={(scanned: ScannedProduct) => {
          const product = scanned as unknown as ProductWithStock
          pos.addToCart(product as unknown as Product, null, product.is_service ? null : (product.on_hand ?? 0))
          toast.success(`${product.name} added to cart`)
          setScannerOpen(false)
        }}
      />

      {/* Gift Card Modal */}
      {gcModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          {success ? (
            renderSuccessCard('Receipt has been processed.')
          ) : (
            <div className="w-[420px] rounded-2xl bg-surface shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-outline-variant px-5 py-4">
                <div className="flex items-center gap-2">
                  <Gift className="h-5 w-5 text-primary" />
                  <h3 className="font-bold text-on-surface">Gift Card Payment</h3>
                </div>
                <button onClick={() => { setGcModalOpen(false); pos.clearGiftCard() }} className="text-outline hover:text-on-surface-variant"><X className="h-4 w-4" /></button>
              </div>
              <div className="p-5 space-y-4">
                <div className="rounded-xl bg-surface-container-low px-4 py-3 flex justify-between text-sm font-medium text-on-surface-variant">
                  <span>Total Due</span>
                  <span className="font-bold text-on-surface">{formatCurrency(totalDue)}</span>
                </div>
                {!pos.giftCardId ? (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-on-surface-variant uppercase tracking-wide">Gift Card Code</label>
                    <div className="flex gap-2">
                      <input
                        type="text" placeholder="Enter gift card code"
                        value={gcCode}
                        onChange={e => { setGcCode(e.target.value); setGcError('') }}
                        onKeyDown={e => e.key === 'Enter' && lookupGiftCard()}
                        className="h-10 flex-1 rounded-xl border border-outline-variant px-3 text-sm focus:border-primary focus:outline-none"
                        autoFocus
                      />
                      <button
                        onClick={lookupGiftCard}
                        disabled={!gcCode.trim() || gcLooking}
                        className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-40 transition-colors"
                      >
                        {gcLooking ? 'Checking…' : 'Apply'}
                      </button>
                    </div>
                    {gcError && <p className="text-xs text-red-600">{gcError}</p>}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="rounded-xl bg-primary/5 border border-primary/20 px-4 py-3 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-semibold text-primary uppercase tracking-wide">Gift Card Applied</p>
                        <p className="text-lg font-bold text-primary">-{formatCurrency(pos.giftCardAmount)}</p>
                      </div>
                      <button onClick={() => { pos.clearGiftCard(); setGcCode(''); setGcError('') }} className="text-primary hover:text-primary/80">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    {totalDue - pos.giftCardAmount > 0.005 && (
                      <div className="rounded-xl bg-amber-500/5 border border-amber-200 px-4 py-2 flex justify-between text-sm">
                        <span className="text-amber-700 font-medium">Remaining to Pay</span>
                        <span className="font-bold text-amber-800">{formatCurrency(totalDue - pos.giftCardAmount)}</span>
                      </div>
                    )}
                  </div>
                )}
                <button
                  onClick={async () => { await processPayment(); setGcModalOpen(false) }}
                  disabled={!pos.giftCardId || processing}
                  className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-on-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {processing ? 'Processing…' : 'Confirm Gift Card Payment'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
