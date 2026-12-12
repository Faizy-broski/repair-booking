import { Document, Page, Text, View, Image, StyleSheet, Font } from '@react-pdf/renderer'
import type { InvoiceSettings, SocialLinks } from '@/types/invoice-settings'
import { formatCurrency } from '@/lib/utils'

// ── Helpers ────────────────────────────────────────────────────────────────────

function fmt(n: number, currency?: string) {
  return formatCurrency(n, currency)
}

// "cash" -> "Cash", "store_credit" -> "Store Credit"
function paymentMethodLabel(method: string): string {
  return method.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

function paymentMethodText(methods: Array<{ method: string; amount: number }> | undefined, fmtFn: (n: number) => string): string {
  if (!methods || methods.length === 0) return ''
  if (methods.length === 1) return paymentMethodLabel(methods[0].method)
  return methods.map((m) => `${paymentMethodLabel(m.method)} ${fmtFn(m.amount)}`).join(' + ')
}

// Only the labour/repair-fee line is hidden when show_final_amount_only is on —
// parts keep showing their description and price. The line is identified by the
// literal description getRepairInvoiceData() gives it ("Repair Fee").
function visibleItems<T extends { description: string }>(items: T[], settings: InvoiceSettings): T[] {
  if (!settings.show_final_amount_only) return items
  return items.filter((i) => i.description !== 'Repair Fee')
}

function hexToRgba(hex: string | undefined | null, alpha: number): string {
  if (!hex || hex.length < 4) return `rgba(0,0,0,${alpha})`
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

const SOCIAL_LABELS: Record<keyof SocialLinks, string> = {
  website: 'Web', facebook: 'FB', instagram: 'IG',
  twitter: 'TW', whatsapp: 'WA', landline: 'Tel', tiktok: 'TT',
}

// ── Paper size map ─────────────────────────────────────────────────────────────

const PAPER_SIZES: Record<string, string | [number, number]> = {
  A4: 'A4',
  A5: 'A5',
  Letter: 'LETTER',
  // Heights are computed dynamically for thermal receipts — see calcReceiptPageHeight()
  Receipt80: [227, 841],
  Receipt58: [165, 841],
  // Custom: resolved at render time from settings.custom_width / custom_height
  Custom: [595, 842], // fallback to A4 points if dimensions not set
}

// Calculates the minimum page height (in points) needed for a thermal receipt
// so the printer doesn't advance blank paper. Values are calibrated to the
// font sizes and margins defined in ReceiptPdf's StyleSheet below.
function calcReceiptPageHeight(opts: {
  showLogo: boolean
  showBusinessName: boolean
  showBranchName: boolean
  showAddress: boolean
  showPhone: boolean
  items: { description: string }[]
  hasDiscount: boolean
  showTax: boolean
  hasPaid: boolean
  hasPaymentMethod: boolean
  hasBalanceDue: boolean
  hasThankYou: boolean
  footerLines: string[]
  socialLinkCount: number
  policyText: string | null | undefined
  pageWidth: number
  showFinalAmountOnly?: boolean
  deviceName?: string
  deviceImei?: string
  faults?: string
  customerNote?: string | null
}): number {
  let h = 20 // page padding top (10) + bottom (10)

  // Header
  if (opts.showLogo)         h += 66  // image 48h + marginBottom 6 + render slack
  if (opts.showBusinessName) h += 18  // fontSize 12 bold + line spacing
  if (opts.showBranchName)   h += 13  // fontSize 8 + marginBottom 1
  if (opts.showAddress)      h += 12  // detail text
  if (opts.showPhone)        h += 12  // detail text

  h += 14 // first divider (marginVertical 6 × 2 + 2 border)
  h += 16 // invoice number (fontSize 9 bold + marginBottom 2)
  h += 13 // date row
  h += 13 // customer row
  h += 13 // status row

  // Device details (name / IMEI / faults) + customer note block, repair invoices only
  const footerCharsPerLineForDevice = opts.pageWidth < 200 ? 22 : 30
  if (opts.deviceName)  h += 13
  if (opts.deviceImei)  h += 13
  if (opts.faults)      h += Math.max(1, Math.ceil((opts.faults.length) / footerCharsPerLineForDevice)) * 11 + 2
  if (opts.customerNote) h += Math.max(1, Math.ceil(opts.customerNote.length / footerCharsPerLineForDevice)) * 11 + 4

  h += 14 // second divider
  let itemsHeight = 0
  for (const item of opts.items) {
    const descLen = item.description ? item.description.length : 0
    // roughly 24 characters per line on a 58mm/80mm receipt before wrapping
    const extraLines = Math.max(0, Math.ceil(descLen / 24) - 1)
    itemsHeight += 30 + (extraLines * 10)
  }
  h += itemsHeight
  h += 14 // third divider

  if (!opts.showFinalAmountOnly) {
    h += 14 // subtotal row
    if (opts.hasDiscount) h += 12
    if (opts.showTax)     h += 12
  }

  h += 14 // fourth divider
  h += 24 // grand total (fontSize 11 bold, marginTop 3)
  if (opts.hasPaid)           h += 12 // paid row
  if (opts.hasPaymentMethod)  h += 12 // payment method row
  if (opts.hasBalanceDue)     h += 30 // balance-due colored row (padding 6, borderRadius 3, marginTop 4)

  h += 14 // fifth divider (before footer)
  if (opts.hasThankYou) h += 20
  // Conservative chars-per-line so long footer/policy text never under-counts
  // its wrapped lines — a slightly taller page just feeds a little extra paper,
  // but an under-sized page pushes the footer onto a second page that thermal
  // drivers clip or print blank.
  const footerCharsPerLine = opts.pageWidth < 200 ? 22 : 30
  for (const line of opts.footerLines) {
    const wrappedLines = Math.max(1, Math.ceil(line.length / footerCharsPerLine))
    h += wrappedLines * 12 + 3
  }
  h += opts.socialLinkCount * 10
  if (opts.policyText) {
    const policyWrappedLines = Math.max(2, Math.ceil(opts.policyText.length / footerCharsPerLine))
    h += 15 + policyWrappedLines * 11 // border-top + padding + fontSize 7 text
  }

  // 5% proportional slack + fixed tail so the footer always fits on one page
  h = Math.ceil(h * 1.05) + 40
  return Math.max(h, 150)
}

// ── Font ───────────────────────────────────────────────────────────────────────
// react-pdf ships Helvetica/Times-Roman/Courier by default.
// Bold variants: Helvetica-Bold, Times-Bold, Courier-Bold.

function boldFont(family: string): string {
  if (family === 'Times-Roman') return 'Times-Bold'
  if (family === 'Courier') return 'Courier-Bold'
  return 'Helvetica-Bold'
}

// ── Types ──────────────────────────────────────────────────────────────────────

export interface InvoiceLineItem {
  description: string
  quantity: number
  unit_price: number
  tax_rate?: number
  discount?: number
}

export interface InvoicePdfProps {
  settings: InvoiceSettings
  invoiceNumber: string
  status: string
  issuedAt: string
  dueAt?: string | null
  businessName: string
  branchName?: string | null
  branchAddress?: string | null
  branchPhone?: string | null
  branchEmail?: string | null
  customerName: string
  // When set, the invoice is billed to the business; the person shows as "Attn".
  customerBusinessName?: string | null
  customerEmail?: string | null
  customerPhone?: string | null
  customerAddress?: string | null
  // Repair-only device details — undefined/omitted for regular sales invoices.
  deviceName?: string
  deviceImei?: string
  faults?: string
  items: InvoiceLineItem[]
  subtotal: number
  discount?: number
  tax: number
  total: number
  amountPaid?: number
  paymentMethods?: Array<{ method: string; amount: number }>
  notes?: string | null
  customerNote?: string | null
  currency?: string
}

// ── Component ─────────────────────────────────────────────────────────────────

export function InvoicePdf(props: InvoicePdfProps) {
  const {
    settings, invoiceNumber, status, issuedAt, dueAt,
    businessName, branchName, branchAddress, branchPhone, branchEmail,
    customerName, customerBusinessName, customerEmail, customerPhone, customerAddress,
    deviceName, deviceImei, faults,
    items, subtotal, discount = 0, tax, total, amountPaid = 0, paymentMethods,
    notes, customerNote, currency = 'GBP',
  } = props

  const isReceipt = settings.paper_size === 'Receipt80' || settings.paper_size === 'Receipt58'
  const balanceDue = Math.max(0, total - amountPaid)
  const isUnpaid = (status === 'unpaid' || status === 'issued' || status === 'partial') && balanceDue > 0
  const family = settings.font_family ?? 'Helvetica'
  const bold = boldFont(family)
  const pc = settings.primary_color ?? '#0f766e'
  const sc = settings.secondary_color ?? '#f0fdfa'
  const tc = settings.text_color ?? '#111827'

  // Social links array (non-empty values only)
  const socialEntries = Object.entries(settings.social_links ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => {
      const display = String(v).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
      return [k, display]
    }) as [keyof SocialLinks, string][]

  const paperSizeKey = settings.paper_size in PAPER_SIZES ? settings.paper_size : 'A4'

  if (isReceipt) {
    return <ReceiptPdf {...props} family={family} bold={bold} fmt={(n) => fmt(n, currency)} socialEntries={socialEntries} />
  }

  // ── Full-page invoice ────────────────────────────────────────────────────────

  const s = StyleSheet.create({
    page: {
      fontFamily: family,
      backgroundColor: '#ffffff',
      paddingBottom: 60,
    },

    // ── Header band ──
    header: {
      backgroundColor: pc,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      paddingHorizontal: 40,
      paddingVertical: 28,
    },
    headerLeft: { flex: 1, marginRight: 24 },
    headerRight: { alignItems: 'flex-end' },

    logo: { width: 64, height: 64, objectFit: 'contain', marginBottom: 8, borderRadius: 6 },

    businessName: { fontSize: 15, fontFamily: bold, color: '#ffffff', marginBottom: 2 },
    branchName: { fontSize: 9, color: hexToRgba('#ffffff', 0.7), marginBottom: 1 },
    headerDetail: { fontSize: 8.5, color: hexToRgba('#ffffff', 0.75), marginBottom: 1 },

    invoiceTitle: { fontSize: 30, fontFamily: bold, color: '#ffffff', letterSpacing: 2, textAlign: 'right' },
    invoiceNumber: { fontSize: 11, color: hexToRgba('#ffffff', 0.85), textAlign: 'right', marginTop: 3 },
    statusBadge: {
      marginTop: 8,
      backgroundColor: hexToRgba('#ffffff', 0.18),
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 20,
    },
    statusText: { fontSize: 8, fontFamily: bold, color: '#ffffff', textAlign: 'center' },

    // ── Meta row ──
    metaRow: {
      flexDirection: 'row',
      backgroundColor: sc,
      paddingHorizontal: 40,
      paddingVertical: 18,
      borderBottom: `1 solid ${hexToRgba(pc, 0.15)}`,
    },
    metaBlock: { flex: 1, marginRight: 16 },
    metaLabel: { fontSize: 7.5, fontFamily: bold, color: pc, marginBottom: 5 },
    metaName: { fontSize: 11, fontFamily: bold, color: tc, marginBottom: 2 },
    metaDetail: { fontSize: 8.5, color: '#6b7280', marginBottom: 1.5 },
    metaDateRow: { flexDirection: 'row', marginBottom: 3 },
    metaDateLabel: { fontSize: 8.5, color: '#6b7280', width: 76 },
    metaDateValue: { fontSize: 8.5, fontFamily: bold, color: tc },

    // ── Table ──
    table: { marginHorizontal: 40, marginTop: 20 },
    tableHeader: {
      flexDirection: 'row',
      backgroundColor: pc,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 5,
      marginBottom: 1,
    },
    thText: { fontSize: 7.5, fontFamily: bold, color: '#ffffff' },
    tableRow: {
      flexDirection: 'row',
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderBottom: '1 solid #f3f4f6',
    },
    tableRowAlt: { backgroundColor: '#fafafa' },
    tdText: { fontSize: 9, color: tc },
    tdSub: { fontSize: 7.5, color: '#9ca3af', marginTop: 1 },

    colNum:   { width: 24 },
    colDesc:  { flex: 1, paddingRight: 8 },
    colQty:   { width: 44, textAlign: 'center' },
    colUnit:  { width: 70, textAlign: 'right' },
    colTotal: { width: 72, textAlign: 'right' },

    // ── Totals ──
    totalsSection: { marginRight: 40, marginTop: 6, alignItems: 'flex-end' },
    totalRow: { flexDirection: 'row', marginBottom: 3.5, width: 220 },
    totalLabel: { flex: 1, fontSize: 9, color: '#6b7280' },
    totalValue: { fontSize: 9, color: tc, textAlign: 'right' },
    divider: { width: 220, borderTop: `1 solid #e5e7eb`, marginVertical: 5 },

    grandTotalRow: { flexDirection: 'row', width: 220, marginBottom: 3.5 },
    grandTotalLabel: { flex: 1, fontSize: 12, fontFamily: bold, color: tc },
    grandTotalValue: { fontSize: 12, fontFamily: bold, color: pc, textAlign: 'right' },

    balanceBadge: {
      width: 220,
      backgroundColor: pc,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 9,
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 5,
    },
    balanceBadgeLabel: { flex: 1, fontSize: 10, fontFamily: bold, color: '#ffffff' },
    balanceBadgeValue: { fontSize: 14, fontFamily: bold, color: '#ffffff' },

    paidBadge: { width: 220, backgroundColor: '#10b981', borderRadius: 6, paddingHorizontal: 14, paddingVertical: 9, marginTop: 5 },
    paidBadgeText: { fontSize: 11, fontFamily: bold, color: '#ffffff', textAlign: 'center' },

    // ── Device details (repair invoices only) ──
    deviceSection: { flexDirection: 'row', backgroundColor: sc, marginHorizontal: 40, marginTop: 14, borderRadius: 6, paddingHorizontal: 16, paddingVertical: 10 },
    deviceBlock: { flex: 1, marginRight: 16 },
    deviceLabel: { fontSize: 7.5, fontFamily: bold, color: pc, marginBottom: 3 },
    deviceValue: { fontSize: 9, color: tc },

    // ── Notes ──
    notesSection: { marginHorizontal: 40, marginTop: 18 },
    notesLabel: { fontSize: 8, fontFamily: bold, color: pc, marginBottom: 4 },
    notesText: { fontSize: 8.5, color: '#4b5563', lineHeight: 1.5 },

    // ── Watermark ──
    watermark: {
      position: 'absolute',
      top: 260,
      left: 0,
      right: 0,
      textAlign: 'center',
      fontSize: 68,
      fontFamily: bold,
      color: hexToRgba('#ef4444', 0.1),
    },

    // ── Footer ──
    footer: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: '#f9fafb',
      borderTop: '1 solid #e5e7eb',
      paddingHorizontal: 40,
      paddingVertical: 14,
    },
    thankYou: { fontSize: 9, fontFamily: bold, color: pc, textAlign: 'center', marginBottom: 5 },
    footerLine: { fontSize: 8, color: '#6b7280', textAlign: 'center', marginBottom: 1.5 },
    socialRow: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 5, marginBottom: 2 },
    socialItem: { fontSize: 7.5, color: '#9ca3af', marginHorizontal: 5 },
    socialSep: { fontSize: 7.5, color: '#d1d5db' },
    policy: { fontSize: 6.5, color: '#9ca3af', textAlign: 'center', marginTop: 7, paddingTop: 7, borderTop: '1 solid #e5e7eb', lineHeight: 1.4 },
  })

  // 1 mm = 2.835 pt; for Custom size the dimensions already encode orientation
  const pageSize = paperSizeKey === 'Custom' && settings.custom_width && settings.custom_height
    ? [settings.custom_width * 2.835, settings.custom_height * 2.835] as [number, number]
    : PAPER_SIZES[paperSizeKey] as any
  const orient = paperSizeKey !== 'Custom' && settings.orientation === 'landscape' ? 'landscape' : 'portrait'

  return (
    <Document>
      <Page size={pageSize} orientation={orient} style={s.page}>

        {/* Unpaid watermark */}
        {settings.show_unpaid_watermark && isUnpaid && (
          <Text style={s.watermark}>{status.toUpperCase()}</Text>
        )}

        {/* ── Header ── */}
        <View style={s.header}>
          <View style={s.headerLeft}>
            {settings.show_logo && settings.logo_url && (
              <Image src={settings.logo_url} style={s.logo} />
            )}
            {settings.show_business_name && (
              <Text style={s.businessName}>{businessName}</Text>
            )}
            {settings.show_branch_name && branchName && (
              <Text style={s.branchName}>{branchName}</Text>
            )}
            {settings.show_address && branchAddress && (
              <Text style={s.headerDetail}>{branchAddress}</Text>
            )}
            {settings.show_phone && branchPhone && (
              <Text style={s.headerDetail}>{branchPhone}</Text>
            )}
            {settings.show_email && branchEmail && (
              <Text style={s.headerDetail}>{branchEmail}</Text>
            )}
          </View>
          <View style={s.headerRight}>
            <Text style={s.invoiceTitle}>INVOICE</Text>
            <Text style={s.invoiceNumber}>{invoiceNumber}</Text>
            <View style={s.statusBadge}>
              <Text style={s.statusText}>{status.toUpperCase()}</Text>
            </View>
          </View>
        </View>

        {/* ── Bill To / Invoice Details ── */}
        <View style={s.metaRow}>
          <View style={s.metaBlock}>
            <Text style={s.metaLabel}>BILL TO</Text>
            <Text style={s.metaName}>{customerBusinessName || customerName}</Text>
            {customerBusinessName && customerName && customerName !== '—' && (
              <Text style={s.metaDetail}>Attn: {customerName}</Text>
            )}
            {customerEmail && <Text style={s.metaDetail}>{customerEmail}</Text>}
            {customerPhone && <Text style={s.metaDetail}>{customerPhone}</Text>}
            {customerAddress && <Text style={s.metaDetail}>{customerAddress}</Text>}
          </View>
          <View style={s.metaBlock}>
            <Text style={s.metaLabel}>INVOICE DETAILS</Text>
            <View style={s.metaDateRow}>
              <Text style={s.metaDateLabel}>Issue Date</Text>
              <Text style={s.metaDateValue}>{new Date(issuedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>
            </View>
            {dueAt && (
              <View style={s.metaDateRow}>
                <Text style={s.metaDateLabel}>Due Date</Text>
                <Text style={s.metaDateValue}>{new Date(dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>
              </View>
            )}
            <View style={s.metaDateRow}>
              <Text style={s.metaDateLabel}>Status</Text>
              <Text style={[s.metaDateValue, { color: pc }]}>{status.charAt(0).toUpperCase() + status.slice(1)}</Text>
            </View>
            {amountPaid > 0 && (
              <View style={s.metaDateRow}>
                <Text style={s.metaDateLabel}>Amount Paid</Text>
                <Text style={s.metaDateValue}>{fmt(amountPaid, currency)}</Text>
              </View>
            )}
          </View>
        </View>

        {/* ── Device details (repair invoices only) ── */}
        {(deviceName || deviceImei || faults) && (
          <View style={s.deviceSection}>
            <View style={s.deviceBlock}>
              <Text style={s.deviceLabel}>DEVICE</Text>
              <Text style={s.deviceValue}>{deviceName || '—'}</Text>
            </View>
            <View style={s.deviceBlock}>
              <Text style={s.deviceLabel}>IMEI NUMBER</Text>
              <Text style={s.deviceValue}>{deviceImei || 'N/A'}</Text>
            </View>
            <View style={[s.deviceBlock, { marginRight: 0 }]}>
              <Text style={s.deviceLabel}>FAULTS</Text>
              <Text style={s.deviceValue}>{faults || 'N/A'}</Text>
            </View>
          </View>
        )}

        {/* ── Line items table ── */}
        <View style={s.table}>
          <View style={s.tableHeader}>
            <Text style={[s.thText, s.colNum]}>#</Text>
            <Text style={[s.thText, s.colDesc]}>Description</Text>
            <Text style={[s.thText, s.colQty, { textAlign: 'center' }]}>Qty</Text>
            <Text style={[s.thText, s.colUnit, { textAlign: 'right' }]}>Unit Price</Text>
            <Text style={[s.thText, s.colTotal, { textAlign: 'right' }]}>Amount</Text>
          </View>
          {visibleItems(items, settings).map((item, i) => {
            const gross = item.quantity * item.unit_price
            const itemDiscount = item.discount ?? 0
            const net = gross - itemDiscount
            return (
              <View key={i} style={[s.tableRow, i % 2 !== 0 ? s.tableRowAlt : {}]}>
                <Text style={[s.tdText, s.colNum, { color: '#9ca3af' }]}>{i + 1}</Text>
                <View style={s.colDesc}>
                  <Text style={s.tdText}>{item.description}</Text>
                </View>
                <Text style={[s.tdText, s.colQty, { textAlign: 'center' }]}>{item.quantity}</Text>
                <Text style={[s.tdText, s.colUnit, { textAlign: 'right' }]}>{fmt(item.unit_price, currency)}</Text>
                <View style={[s.colTotal, { alignItems: 'flex-end' }]}>
                  {itemDiscount > 0 && (
                    <Text style={[s.tdText, { color: '#9ca3af', textDecoration: 'line-through', fontSize: 8 }]}>{fmt(gross, currency)}</Text>
                  )}
                  <Text style={[s.tdText, { textAlign: 'right', fontFamily: bold }]}>{fmt(net, currency)}</Text>
                </View>
              </View>
            )
          })}
        </View>

        {/* ── Totals ── */}
        <View style={s.totalsSection}>
          {!settings.show_final_amount_only && (
            <>
              <View style={s.totalRow}>
                <Text style={s.totalLabel}>Subtotal</Text>
                <Text style={s.totalValue}>{fmt(subtotal, currency)}</Text>
              </View>
              {discount > 0 && (
                <View style={s.totalRow}>
                  <Text style={s.totalLabel}>Discount</Text>
                  <Text style={[s.totalValue, { color: '#10b981' }]}>-{fmt(discount, currency)}</Text>
                </View>
              )}
              {settings.show_tax_breakdown && tax > 0 && (
                <View style={s.totalRow}>
                  <Text style={s.totalLabel}>Tax</Text>
                  <Text style={s.totalValue}>{fmt(tax, currency)}</Text>
                </View>
              )}
            </>
          )}
          <View style={s.divider} />
          <View style={s.grandTotalRow}>
            <Text style={s.grandTotalLabel}>Total</Text>
            <Text style={s.grandTotalValue}>{fmt(total, currency)}</Text>
          </View>
          {amountPaid > 0 && (
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Paid</Text>
              <Text style={[s.totalValue, { color: '#10b981' }]}>{fmt(amountPaid, currency)}</Text>
            </View>
          )}
          {!!paymentMethods?.length && (
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Payment Method</Text>
              <Text style={s.totalValue}>{paymentMethodText(paymentMethods, (n) => fmt(n, currency))}</Text>
            </View>
          )}
          {balanceDue > 0 ? (
            <View style={s.balanceBadge}>
              <Text style={s.balanceBadgeLabel}>Balance Due</Text>
              <Text style={s.balanceBadgeValue}>{fmt(balanceDue, currency)}</Text>
            </View>
          ) : (
            <View style={s.paidBadge}>
              <Text style={s.paidBadgeText}>PAID IN FULL</Text>
            </View>
          )}
        </View>

        {/* ── Notes ── */}
        {(customerNote || notes) && (
          <View style={s.notesSection}>
            <Text style={s.notesLabel}>NOTES</Text>
            <Text style={s.notesText}>{customerNote || notes}</Text>
          </View>
        )}

        {/* ── Footer ── */}
        <View style={s.footer} fixed>
          {settings.thank_you_message && (
            <Text style={s.thankYou}>{settings.thank_you_message}</Text>
          )}
          {settings.footer_address && <Text style={s.footerLine}>{settings.footer_address}</Text>}
          {settings.footer_line_1 && (settings.footer_line_1_scope ?? 'both') !== 'pos' && <Text style={s.footerLine}>{settings.footer_line_1}</Text>}
          {settings.footer_line_2 && (settings.footer_line_2_scope ?? 'both') !== 'pos' && <Text style={s.footerLine}>{settings.footer_line_2}</Text>}
          {settings.footer_line_3 && (settings.footer_line_3_scope ?? 'both') !== 'pos' && <Text style={s.footerLine}>{settings.footer_line_3}</Text>}
          {socialEntries.length > 0 && (
            <View style={s.socialRow}>
              {socialEntries.map(([key, val], i) => (
                <View key={key} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  {i > 0 && <Text style={s.socialSep}> · </Text>}
                  <Text style={s.socialItem}>{SOCIAL_LABELS[key]}: {val}</Text>
                </View>
              ))}
            </View>
          )}
          {settings.policy_text_repair && (
            <Text style={s.policy}>{settings.policy_text_repair}</Text>
          )}
        </View>

      </Page>
    </Document>
  )
}

// ── Receipt layout (narrow thermal) ──────────────────────────────────────────

function ReceiptPdf({
  settings, invoiceNumber, status, issuedAt,
  businessName, branchName, branchAddress, branchPhone,
  customerName, customerBusinessName, deviceName, deviceImei, faults, customerNote,
  items, subtotal, discount = 0, tax, total, amountPaid = 0, paymentMethods,
  family, bold, fmt, socialEntries,
}: InvoicePdfProps & {
  family: string; bold: string
  fmt: (n: number) => string
  socialEntries: [keyof SocialLinks, string][]
}) {
  const pc = settings.primary_color ?? '#0f766e'
  const tc = settings.text_color ?? '#111827'
  const balanceDue = Math.max(0, total - amountPaid)
  const pageWidth = settings.paper_size === 'Receipt58' ? 165 : 227
  // Fixed amount column width so long descriptions wrap without pushing the price off-line
  const amtWidth = settings.paper_size === 'Receipt58' ? 44 : 52

  // Deduplicate footer lines — don't repeat the thank-you message if it was accidentally
  // copied into footer_line_1/2/3 as well. This renderer is repair/invoice-only,
  // so a line is dropped if its scope is restricted to POS.
  const uniqueFooterLines = [
    { line: settings.footer_line_1, scope: settings.footer_line_1_scope },
    { line: settings.footer_line_2, scope: settings.footer_line_2_scope },
    { line: settings.footer_line_3, scope: settings.footer_line_3_scope },
  ]
    .filter(({ line, scope }) => !!line && line !== settings.thank_you_message && (scope ?? 'both') !== 'pos')
    .map(({ line }) => line as string)

  // Compute the exact page height so the thermal printer doesn't advance blank paper
  const dynamicPageHeight = calcReceiptPageHeight({
    showLogo:         !!(settings.show_logo && settings.logo_url),
    showBusinessName: settings.show_business_name !== false,
    showBranchName:   !!(settings.show_branch_name && branchName),
    showAddress:      !!(settings.show_address && branchAddress),
    showPhone:        !!(settings.show_phone && branchPhone),
    items:            visibleItems(items, settings),
    hasDiscount:      discount > 0,
    showTax:          !!(settings.show_tax_breakdown && tax > 0),
    hasPaid:          amountPaid > 0,
    hasPaymentMethod: !!paymentMethods?.length,
    hasBalanceDue:    balanceDue > 0,
    hasThankYou:      !!settings.thank_you_message,
    footerLines:      uniqueFooterLines,
    socialLinkCount:  socialEntries.length,
    policyText:       settings.policy_text_repair,
    pageWidth,
    showFinalAmountOnly: settings.show_final_amount_only,
    deviceName,
    deviceImei,
    faults,
    customerNote,
  })

  const s = StyleSheet.create({
    page: { fontFamily: family, backgroundColor: '#ffffff', padding: 10 },
    center: { textAlign: 'center' },
    businessName: { fontSize: 12, fontFamily: bold, color: '#000000', textAlign: 'center', marginBottom: 1 },
    branchName: { fontSize: 8, color: '#6b7280', textAlign: 'center', marginBottom: 1 },
    detail: { fontSize: 7.5, color: '#6b7280', textAlign: 'center', marginBottom: 1 },
    divider: { borderTop: '1 dashed #9ca3af', marginVertical: 6 },
    invoiceNo: { fontSize: 9, fontFamily: bold, textAlign: 'center', color: '#000000', marginBottom: 2 },
    dateRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
    dateLabel: { fontSize: 7.5, color: '#6b7280', flex: 1 },
    dateValue: { fontSize: 7.5, color: '#000000', fontFamily: bold },
    // Item rows: desc wraps in flex column; amount stays right-aligned at fixed width
    itemRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 4 },
    itemDesc: { fontSize: 8, color: '#000000' },
    itemAmt: { fontSize: 8, color: '#000000', textAlign: 'right', width: amtWidth, flexShrink: 0 },
    itemQty: { fontSize: 7, color: '#6b7280', marginTop: 1 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 1.5 },
    totalLabel: { fontSize: 8, color: '#6b7280' },
    totalValue: { fontSize: 8, color: '#000000' },
    grandRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 3 },
    grandLabel: { fontSize: 11, fontFamily: bold, color: '#000000' },
    grandValue: { fontSize: 11, fontFamily: bold, color: pc },
    balanceRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: pc, padding: 6, borderRadius: 3, marginTop: 4 },
    balanceLabel: { fontSize: 9, fontFamily: bold, color: '#ffffff' },
    balanceValue: { fontSize: 9, fontFamily: bold, color: '#ffffff' },
    thankYou: { fontSize: 8, fontFamily: bold, color: '#000000', textAlign: 'center', marginTop: 6 },
    footerText: { fontSize: 8, color: '#000000', textAlign: 'center', marginTop: 1.5 },
    policy: { fontSize: 7, color: '#000000', textAlign: 'center', marginTop: 5, borderTop: '0.5 solid #e5e7eb', paddingTop: 4 },
    deviceRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
    deviceLabel: { fontSize: 7.5, color: '#6b7280', flex: 1 },
    deviceValue: { fontSize: 7.5, color: '#000000', fontFamily: bold, textAlign: 'right', flexShrink: 0, maxWidth: '65%' },
    noteBlock: { marginBottom: 2 },
    noteLabel: { fontSize: 7.5, color: '#6b7280' },
    noteValue: { fontSize: 7.5, color: '#000000', fontFamily: bold },
  })

  return (
    <Document>
      <Page size={[pageWidth, dynamicPageHeight]} style={s.page}>
        {settings.show_logo && settings.logo_url && (
          <Image src={settings.logo_url} style={{ width: 48, height: 48, objectFit: 'contain', alignSelf: 'center', marginBottom: 6 }} />
        )}
        {settings.show_business_name && <Text style={s.businessName}>{businessName}</Text>}
        {settings.show_branch_name && branchName && <Text style={s.branchName}>{branchName}</Text>}
        {settings.show_address && branchAddress && <Text style={s.detail}>{branchAddress}</Text>}
        {settings.show_phone && branchPhone && <Text style={s.detail}>{branchPhone}</Text>}

        <View style={s.divider} />
        <Text style={s.invoiceNo}>{invoiceNumber}</Text>
        <View style={s.dateRow}>
          <Text style={s.dateLabel}>Date</Text>
          <Text style={s.dateValue}>{new Date(issuedAt).toLocaleDateString('en-GB')}</Text>
        </View>
        <View style={s.dateRow}>
          <Text style={s.dateLabel}>Customer</Text>
          <Text style={s.dateValue}>{customerBusinessName ? `${customerBusinessName} (${customerName})` : customerName}</Text>
        </View>
        <View style={s.dateRow}>
          <Text style={s.dateLabel}>Status</Text>
          <Text style={[s.dateValue, { color: '#000000', fontFamily: bold }]}>{status}</Text>
        </View>

        {(deviceName || deviceImei || faults) && (
          <>
            <View style={s.divider} />
            {deviceName && (
              <View style={s.deviceRow}>
                <Text style={s.deviceLabel}>Device</Text>
                <Text style={s.deviceValue}>{deviceName}</Text>
              </View>
            )}
            {deviceImei && (
              <View style={s.deviceRow}>
                <Text style={s.deviceLabel}>IMEI Number</Text>
                <Text style={s.deviceValue}>{deviceImei}</Text>
              </View>
            )}
            {faults && (
              <View style={s.deviceRow}>
                <Text style={s.deviceLabel}>Faults</Text>
                <Text style={s.deviceValue}>{faults}</Text>
              </View>
            )}
          </>
        )}
        {customerNote && (
          <View style={s.noteBlock}>
            <Text style={s.noteLabel}>Customer Note</Text>
            <Text style={s.noteValue}>{customerNote}</Text>
          </View>
        )}

        <View style={s.divider} />
        {visibleItems(items, settings).map((item, i) => {
          const gross = item.quantity * item.unit_price
          const itemDiscount = item.discount ?? 0
          const net = gross - itemDiscount
          return (
            <View key={i} style={s.itemRow}>
              <View style={{ flex: 1, paddingRight: 4 }}>
                <Text style={s.itemDesc}>{item.description}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                {itemDiscount > 0 && (
                  <Text style={[s.itemAmt, { color: '#9ca3af', textDecoration: 'line-through', fontSize: 8 }]}>{fmt(gross)}</Text>
                )}
                <Text style={s.itemAmt}>{fmt(net)}</Text>
              </View>
            </View>
          )
        })}

        <View style={s.divider} />
        {!settings.show_final_amount_only && (
          <>
            <View style={s.totalRow}><Text style={s.totalLabel}>Subtotal</Text><Text style={s.totalValue}>{fmt(subtotal)}</Text></View>
            {discount > 0 && <View style={s.totalRow}><Text style={s.totalLabel}>Discount</Text><Text style={[s.totalValue, { color: '#10b981' }]}>-{fmt(discount)}</Text></View>}
            {settings.show_tax_breakdown && tax > 0 && <View style={s.totalRow}><Text style={s.totalLabel}>Tax</Text><Text style={s.totalValue}>{fmt(tax)}</Text></View>}
          </>
        )}
        <View style={s.divider} />
        <View style={s.grandRow}><Text style={s.grandLabel}>Total</Text><Text style={s.grandValue}>{fmt(total)}</Text></View>
        {amountPaid > 0 && <View style={s.totalRow}><Text style={s.totalLabel}>Paid</Text><Text style={[s.totalValue, { color: '#10b981' }]}>{fmt(amountPaid)}</Text></View>}
        {!!paymentMethods?.length && <View style={s.totalRow}><Text style={s.totalLabel}>Payment Method</Text><Text style={s.totalValue}>{paymentMethodText(paymentMethods, fmt)}</Text></View>}
        {balanceDue > 0 && (
          <View style={s.balanceRow}>
            <Text style={s.balanceLabel}>Balance Due</Text>
            <Text style={s.balanceValue}>{fmt(balanceDue)}</Text>
          </View>
        )}

        <View style={s.divider} />
        {settings.thank_you_message && (
          <Text style={s.thankYou}>{settings.thank_you_message}</Text>
        )}
        {settings.footer_address && <Text style={s.footerText}>{settings.footer_address}</Text>}
        {uniqueFooterLines.map((line, i) => (
          <Text key={i} style={s.footerText}>{line}</Text>
        ))}
        {socialEntries.map(([key, val], i) => (
          <Text key={key} style={s.footerText}>{SOCIAL_LABELS[key]}: {val}</Text>
        ))}
        {settings.policy_text_repair && (
          <Text style={s.policy}>{settings.policy_text_repair}</Text>
        )}
      </Page>
    </Document>
  )
}
