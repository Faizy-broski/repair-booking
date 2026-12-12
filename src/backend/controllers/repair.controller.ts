import { NextRequest, NextResponse } from 'next/server'
import { type RequestContext } from '@/backend/middleware'
import { RepairService } from '@/backend/services/repair.service'
import { StoreCreditService } from '@/backend/services/store-credit.service'
import { LoyaltyService } from '@/backend/services/loyalty.service'
import { CommissionService } from '@/backend/services/payroll.service'
import { NotificationEngine } from '@/backend/services/notification-engine.service'
import { adminSupabase } from '@/backend/config/supabase'
import { ok, created, notFound, serverError, badRequest } from '@/backend/utils/api-response'
import { validateBody } from '@/backend/utils/validate'
import { getPagination } from '@/backend/utils/pagination'
import { PdfCacheService } from '@/backend/services/pdf-cache.service'
import { shortenUrl, sendInvoiceCreatedEmail, WHATSAPP_PDF_TTL_SECONDS } from '@/backend/services/document-share.service'
import { buildWhatsAppInvoiceLink } from '@/lib/whatsapp-link'
import { MemoryCache } from '@/backend/utils/memory-cache'
import { createHash } from 'node:crypto'
import { z } from 'zod'


// ── Shared repair PDF generators ────────────────────────────────────────────
// Server-rendered with a fixed page size so the print output is deterministic —
// no client-side height measurement, no popup timing races. Same pattern as
// buildReceiptBuffer in pos.controller.ts.

function pdfResponse(buffer: Buffer | Uint8Array, filename: string) {
  return new NextResponse(buffer as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      // Content depends on invoice design settings which can change at any time
      'Cache-Control': 'no-store',
    },
  })
}

// Aggregates the repair_payments ledger (one row per payment event) into one
// total per tender type, so receipts can show "Cash £10.00 + Card £10.00"
// instead of just a lump deposit figure.
function aggregatePaymentMethods(payments: unknown): Array<{ method: string; amount: number }> {
  if (!Array.isArray(payments) || payments.length === 0) return []
  const totals = new Map<string, number>()
  for (const p of payments as Array<{ method?: string; amount?: number }>) {
    if (!p?.method) continue
    totals.set(p.method, (totals.get(p.method) ?? 0) + Number(p.amount ?? 0))
  }
  return [...totals.entries()].map(([method, amount]) => ({ method, amount }))
}

// Assembles the plain-data shape shared by the server-rendered PDF (standard
// paper sizes: A4/A5/Letter) and the thermal HTML print path (Receipt80/58/
// Custom — see getInvoiceData/RepairReceiptHtml). Keeping one data-builder
// means both paths always agree on totals/items/branch info.
async function getRepairInvoiceData(repairId: string, branchId: string | null, businessId: string) {
  const [repair, { InvoiceSettingsService }, { DEFAULT_INVOICE_SETTINGS }] = await Promise.all([
    RepairService.getForInvoice(repairId, branchId ?? undefined),
    import('@/backend/services/invoice-settings.service'),
    import('@/types/invoice-settings'),
  ])

  if (!repair) return null
  const r = repair as any

  const [settings, branchRow, businessRow] = await Promise.all([
    InvoiceSettingsService.get(businessId, r.branch_id ?? null),
    adminSupabase.from('branches').select('name, address, phone, email, logo_url').eq('id', r.branch_id).single().then((res) => res.data),
    adminSupabase.from('businesses').select('name, currency').eq('id', businessId).single().then((res) => res.data),
  ])

  const cf = (r.custom_fields as Record<string, unknown>) ?? {}
  const faultsArr: string[] = cf.faults
    ? (Array.isArray(cf.faults) ? cf.faults : [String(cf.faults)])
    : r.issue
    ? [r.issue]
    : []

  const deviceName = [r.device_brand, r.device_model].filter(Boolean).join(' ') || r.device_type || 'Device'

  const repairItems: any[] = Array.isArray(r.repair_items) ? r.repair_items : []
  const sumOfPartsGross = repairItems.reduce((s: number, it: any) => s + (it.quantity ?? 1) * Number(it.unit_price ?? 0), 0)
  const partsDiscount = repairItems.reduce((s: number, it: any) => s + Number(it.discount_amount ?? 0), 0)
  const repairDiscount = Number(r.discount_amount ?? 0)
  const netPartsTotal = sumOfPartsGross - partsDiscount
  // estimated_cost is the gross total (job fee + net parts), never reduced by the
  // overall job discount — so labor fee is recovered by subtracting parts alone.
  const laborFee = Math.max(0, Number(r.estimated_cost ?? 0) - netPartsTotal)

  const items: any[] = []
  if (laborFee > 0 || repairItems.length === 0) {
    items.push({
      description: `Repair Fee`,
      quantity:    1,
      unit_price:  laborFee,
    })
  }

  items.push(...repairItems.map((item) => {
    const discount = Number(item.discount_amount ?? 0)
    return {
      description: item.quantity > 1 ? `${item.quantity}x ${item.name}` : item.name,
      quantity:    item.quantity ?? 1,
      unit_price:  Number(item.unit_price ?? 0),
      discount:    discount > 0 ? discount : undefined,
    }
  }))

  const invoiceSubtotal = laborFee + sumOfPartsGross
  const invoiceDiscount = partsDiscount + repairDiscount
  const invoiceTotal = Math.max(0, invoiceSubtotal - invoiceDiscount)

  const customer     = r.customers
  const customerName = customer
    ? `${customer.first_name} ${customer.last_name ?? ''}`.trim()
    : 'Walk-In'

  const mergedSettings = {
    ...DEFAULT_INVOICE_SETTINGS,
    ...settings,
    logo_url:  settings.logo_url  ?? branchRow?.logo_url ?? null,
    show_logo: settings.show_logo !== false && !!(settings.logo_url ?? branchRow?.logo_url),
  }

  return {
    settings:        mergedSettings,
    invoiceNumber:   r.job_number as string,
    status:          r.status as string,
    issuedAt:        r.created_at as string,
    dueAt:           (cf.due_date as string) ?? null,
    businessName:    businessRow?.name ?? branchRow?.name ?? 'Business',
    branchName:      branchRow?.name ?? null,
    branchAddress:   branchRow?.address ?? null,
    branchPhone:     branchRow?.phone ?? null,
    branchEmail:     branchRow?.email ?? null,
    customerName,
    deviceName,
    deviceImei:      r.serial_number || 'N/A',
    faults:          faultsArr.length > 0 ? faultsArr.join(', ') : 'N/A',
    customerBusinessName: customer?.business_name?.trim() || null,
    customerEmail:   customer?.email ?? null,
    customerPhone:   customer?.phone ?? null,
    customerAddress: customer?.address ?? null,
    items,
    subtotal:        invoiceSubtotal,
    discount:        invoiceDiscount,
    tax:             0,
    total:           invoiceTotal,
    amountPaid:      Number(r.deposit_paid ?? 0),
    paymentMethods:  aggregatePaymentMethods(r.repair_payments),
    // Customer/staff notes live in custom_fields (repairs has no notes column) —
    // see repairs/page.tsx's jobData.customer_note/staff_note submit payload.
    notes:           (cf.customer_note as string | null) ?? null,
    customerNote:    (cf.customer_note as string | null) ?? null,
    currency:        businessRow?.currency ?? 'GBP',
    jobNumber:       r.job_number as string,
  }
}

type RepairInvoiceData = NonNullable<Awaited<ReturnType<typeof getRepairInvoiceData>>>

// Thermal sizes print as client-side HTML, not a server PDF — keep in sync with
// THERMAL_SIZES in src/components/repairs/invoice-modal.tsx.
const THERMAL_PAPER_SIZES = ['Receipt80', 'Receipt58', 'Custom']

// ── Invoice render caches (per server instance; a miss is always safe) ─────
// Logo: @react-pdf would otherwise download + decode the remote logo on every
// render. Cached as a data URI; on failure we render without the logo rather
// than block or fail the invoice.
const logoCache = new MemoryCache<string | null>(50, 30 * 60 * 1000)
// Rendered PDFs, keyed by a hash of the exact invoice data — any change to
// totals, items, payments or design settings changes the key, so a stale
// invoice can never be served.
const invoicePdfCache = new MemoryCache<Buffer>(30, 30 * 60 * 1000)

async function resolveLogoDataUri(url: string): Promise<string | null> {
  if (url.startsWith('data:')) return url
  const cached = logoCache.get(url)
  if (cached !== undefined) return cached
  let dataUri: string | null = null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) })
    if (res.ok) {
      const type = res.headers.get('content-type') ?? 'image/png'
      const bytes = Buffer.from(await res.arrayBuffer())
      dataUri = `data:${type};base64,${bytes.toString('base64')}`
    }
  } catch {
    dataUri = null
  }
  logoCache.set(url, dataUri)
  return dataUri
}

/** Renders invoice data to a PDF, reusing a cached render when the data is identical. */
async function renderRepairInvoicePdf(data: RepairInvoiceData, timing?: string[]) {
  const t0 = Date.now()
  const key = createHash('sha1').update(JSON.stringify(data)).digest('hex')
  const hit = invoicePdfCache.get(key)
  if (hit) {
    timing?.push('cache;desc=hit')
    return hit
  }

  const [renderToBuffer, { InvoicePdf }, React, logo] = await Promise.all([
    import('@react-pdf/renderer').then((m) => m.renderToBuffer),
    import('@/components/pdf/invoice-pdf'),
    import('react').then((m) => m.default),
    data.settings.show_logo && data.settings.logo_url ? resolveLogoDataUri(data.settings.logo_url) : Promise.resolve(null),
  ])
  const t1 = Date.now()

  const renderData = data.settings.show_logo && data.settings.logo_url
    ? { ...data, settings: { ...data.settings, logo_url: logo, show_logo: !!logo } }
    : data
  const doc = React.createElement(InvoicePdf, renderData as any)
  const buffer = Buffer.from(await renderToBuffer(doc as any))
  invoicePdfCache.set(key, buffer)

  timing?.push('cache;desc=miss', `prep;dur=${t1 - t0}`, `render;dur=${Date.now() - t1}`)
  return buffer
}


// Pricing figures for notification emails. estimated_cost is the fixed gross total
// (job fee + net parts) — never mutated by the overall job discount — so it's used
// as total_cost directly, and discount_amount/repair_items discounts are subtracted
// once here to get balance_due. Keeps these emails in agreement with the PDF invoice.
// Values come back pre-formatted with the business's currency symbol so templates
// can drop them straight in as {{total_cost}}, {{deposit_paid}}, {{balance_due}}, etc.
function getRepairPricingVariables(r: any, currency: string): Record<string, string> {
  const repairItems: any[] = Array.isArray(r.repair_items) ? r.repair_items : []
  const partsDiscount = repairItems.reduce((s: number, it: any) => s + Number(it.discount_amount ?? 0), 0)
  const repairDiscount = Number(r.discount_amount ?? 0)
  const total = Number(r.estimated_cost ?? 0)
  const discount = partsDiscount + repairDiscount
  const depositPaid = Number(r.deposit_paid ?? 0)
  const balanceDue = Math.max(0, total - discount - depositPaid)

  const fmt = (n: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(n)

  return {
    total_cost:   fmt(total),
    discount:     discount > 0 ? fmt(discount) : '',
    deposit_paid: fmt(depositPaid),
    balance_due:  fmt(balanceDue),
  }
}

// Same split as above: plain data for the thermal HTML path, PDF for A4/A5/Letter.
// Extended to include full repair details so the HTML slip matches the Laravel blade output.
async function getRepairSlipData(repairId: string, branchId: string | null, businessId: string) {
  const [repair, { code128DataUrl }, { InvoiceSettingsService }] = await Promise.all([
    RepairService.getById(repairId, branchId ?? undefined),
    import('@/backend/utils/barcode'),
    import('@/backend/services/invoice-settings.service'),
  ])

  if (!repair) return null
  const r = repair as any
  const jobNumber = r.job_number as string
  const settings = await InvoiceSettingsService.get(businessId, r.branch_id ?? null)

  // Fetch branch info for header (name, address, phone)
  const [{ data: branchRow }, { data: businessRow }] = await Promise.all([
    adminSupabase.from('branches').select('name, address, phone').eq('id', r.branch_id).single(),
    adminSupabase.from('businesses').select('name').eq('id', businessId).single(),
  ])

  const customer = r.customers
  const customerName = customer
    ? `${customer.first_name} ${customer.last_name ?? ''}`.trim()
    : 'Walk-In'

  // Faults come from the issue field or custom_fields
  const cf = (r.custom_fields as Record<string, unknown>) ?? {}
  const faults: string[] = cf.faults
    ? (Array.isArray(cf.faults) ? cf.faults : [String(cf.faults)])
    : r.issue
    ? [r.issue]
    : []

  const deviceLabel = [r.device_brand, r.device_model].filter(Boolean).join(' ') || r.device_type || 'Device'

  // estimated_cost is the gross total (job fee + net parts), already inclusive of parts.
  const repairItems: any[] = Array.isArray(r.repair_items) ? r.repair_items : []
  const totalRepairCharges = Number(r.estimated_cost ?? 0)
  const partsDiscount = repairItems.reduce((s: number, it: any) => s + Number(it.discount_amount ?? 0), 0)
  const discount = partsDiscount + Number(r.discount_amount ?? 0)
  const deposit = Number(r.deposit_paid ?? 0)
  const remaining = Math.max(0, totalRepairCharges - discount - deposit)

  return {
    jobNumber,
    barcodeDataUrl: await code128DataUrl(jobNumber),
    paperSize: settings.paper_size as string,
    customWidth: settings.custom_width ?? null,
    // Full repair details for the HTML slip
    businessName:   businessRow?.name ?? branchRow?.name ?? 'Business',
    branchAddress:  branchRow?.address ?? null,
    branchPhone:    branchRow?.phone ?? null,
    customerName,
    deviceLabel,
    deviceImei:     r.serial_number || null,
    faults,
    // due_date lives in custom_fields — the repairs table has no due_date column.
    dueDate:        (cf.due_date as string) ?? null,
    createdAt:      r.created_at as string,
    totalRepairCharges,
    deposit,
    remaining,
    paymentMethods: aggregatePaymentMethods(r.repair_payments),
    customerNote:   (cf.customer_note as string | null) ?? null,
  }
}

async function buildRepairSlipBuffer(repairId: string, branchId: string | null, businessId: string) {
  const [data, renderToBuffer, { RepairSlipPdf }, React] = await Promise.all([
    getRepairSlipData(repairId, branchId, businessId),
    import('@react-pdf/renderer').then((m) => m.renderToBuffer),
    import('@/components/pdf/repair-slip-pdf'),
    import('react').then((m) => m.default),
  ])

  if (!data) return null
  const doc = React.createElement(RepairSlipPdf, data)
  return { buffer: await renderToBuffer(doc as any), jobNumber: data.jobNumber }
}

const createSchema = z.object({
  branch_id: z.string().uuid(),
  customer_id: z.string().uuid().optional().nullable(),
  assigned_to: z.string().uuid().optional().nullable(),
  status: z.string().optional(),
  device_type: z.string().optional().nullable(),
  device_brand: z.string().optional().nullable(),
  device_model: z.string().optional().nullable(),
  serial_number: z.string().optional().nullable(),
  // Mobile tyre-fitting vertical — nullable/unused for the device-repair vertical.
  vehicle_id: z.string().uuid().optional().nullable(),
  tyre_size: z.string().optional().nullable(),
  tyre_quantity: z.number().int().min(0).optional().nullable(),
  tyre_quality: z.string().optional().nullable(),
  location_notes: z.string().optional().nullable(),
  scheduled_start: z.string().datetime({ offset: true }).optional().nullable(),
  scheduled_end: z.string().datetime({ offset: true }).optional().nullable(),
  issue: z.string().min(1),
  diagnosis: z.string().optional().nullable(),
  estimated_cost: z.number().min(0).optional().nullable(),
  deposit_paid: z.number().min(0).default(0),
  notify_customer: z.boolean().default(true),
  is_rush: z.boolean().default(false),
  lock_type: z.string().optional().nullable(),
  passcode: z.string().optional().nullable(),
  custom_fields: z.record(z.string(), z.unknown()).default({}),
  asset_id: z.string().uuid().optional().nullable(),
  store_credit_applied: z.number().min(0).optional(),
  loyalty_points_applied: z.number().int().min(0).optional(),
  discount_type: z.enum(['fixed', 'percent']).default('fixed'),
  discount_value: z.number().min(0).default(0),
  discount_amount: z.number().min(0).default(0),
  // Third-party lab fee — paid to an outside lab, not billed to the
  // customer. Set on edit once a job is known to need outsourcing;
  // deducted from repairs revenue/profit in reporting, never from what the
  // customer owes (estimated_cost/deposit_paid are untouched by this).
  lab_fee: z.number().min(0).optional().default(0),
  payment_splits: z.array(z.object({
    method: z.enum(['cash', 'card', 'store_credit', 'loyalty_points']),
    amount: z.number().positive(),
  })).optional().default([]),
  parts: z.array(z.object({
    product_id: z.string().uuid().optional().nullable(),
    variant_id: z.string().uuid().optional().nullable(),
    name: z.string(),
    quantity: z.number().int().min(1).default(1),
    unit_cost: z.number().min(0).default(0),
    unit_price: z.number().min(0).default(0),
    discount_type: z.enum(['fixed', 'percent']).default('fixed'),
    discount_value: z.number().min(0).default(0),
    discount_amount: z.number().min(0).default(0),
    // A job-level extra (e.g. Wheel Balancing/Valve Replacement/Tyre Disposal
    // presets, or a custom one-off charge) — never resolved into a catalog
    // Product/inventory row, unlike a regular quick-added part (see below).
    // Default false preserves today's behaviour for every existing caller.
    is_extra: z.boolean().optional().default(false),
  })).optional().default([]),
})

const updateSchema = createSchema.partial().omit({ branch_id: true })

// One line added to an already-booked job. product_id set = catalog part or
// service (stock handled for physical parts); omitted = a custom charge line.
const addPartSchema = z.object({
  product_id: z.string().uuid().optional().nullable(),
  variant_id: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1),
  quantity: z.number().int().min(1).default(1),
  unit_price: z.number().min(0).default(0),
  discount_type: z.enum(['fixed', 'percent']).default('fixed'),
  discount_value: z.number().min(0).default(0),
  warranty_days: z.number().int().min(0).default(0),
  add_to_bill: z.boolean().default(true),
  // Cost for a line without stock (hand-typed part, service). Stocked parts
  // ignore it and keep their FIFO cost. Needs migration 217.
  unit_cost: z.number().min(0).optional().nullable(),
})

// Price/discount change on a line already on the job. No stock moves.
// unit_cost is only accepted for lines without stock (hand-typed / service).
const updatePartSchema = z.object({
  unit_price: z.number().min(0),
  discount_type: z.enum(['fixed', 'percent']).default('fixed'),
  discount_value: z.number().min(0).default(0),
  unit_cost: z.number().min(0).optional().nullable(),
})

const isRefundedStatus = (s: unknown) => String(s ?? '').toLowerCase().trim() === 'refunded'
const usedCreditOrPoints = (splits: unknown) =>
  Array.isArray(splits) && splits.some((x: any) => x?.method === 'store_credit' || x?.method === 'loyalty_points')

const conflictSchema = z.object({
  assigned_to: z.string().uuid(),
  scheduled_start: z.string().datetime({ offset: true }),
  scheduled_end: z.string().datetime({ offset: true }),
  exclude_id: z.string().uuid().optional(),
})

const statusSchema = z.object({
  status: z.string().min(1),
  note: z.string().optional().default(''),
  send_email: z.boolean().default(false),
})

// Debits store credit / loyalty points for a repair payment (deposit or a later
// top-up). Failures are logged and reported back as a warning rather than
// failing the whole request — the repair itself (and its deposit_paid figure)
// has already been saved by this point.
async function applyRepairCreditLoyalty(
  businessId: string,
  customerId: string,
  repair: { id: string; job_number?: string | null },
  amounts: { storeCreditApplied?: number; loyaltyPointsApplied?: number }
): Promise<string | null> {
  const warnings: string[] = []

  if (amounts.storeCreditApplied && amounts.storeCreditApplied > 0) {
    try {
      await StoreCreditService.debit(businessId, customerId, amounts.storeCreditApplied, {
        note: `Repair #${repair.job_number ?? repair.id.slice(-8)} payment`,
        referenceId: repair.id,
        referenceType: 'repair',
      })
    } catch (err: any) {
      warnings.push(`Store credit not applied: ${err?.message ?? 'unknown error'}`)
    }
  }

  if (amounts.loyaltyPointsApplied && amounts.loyaltyPointsApplied > 0) {
    try {
      await LoyaltyService.redeemPoints(businessId, customerId, amounts.loyaltyPointsApplied, {
        referenceId: repair.id,
        referenceType: 'repair',
      })
    } catch (err: any) {
      warnings.push(`Loyalty points not applied: ${err?.message ?? 'unknown error'}`)
    }
  }

  return warnings.length > 0 ? warnings.join('; ') : null
}

type PaymentSplit = { method: 'cash' | 'card' | 'store_credit' | 'loyalty_points'; amount: number }

// Split amounts must add up to the amount actually due for this payment event
// (the full deposit on create; just the top-up delta on update) — arithmetic
// integrity, not a completion gate.
function validatePaymentSplits(splits: PaymentSplit[], due: number): string | null {
  if (splits.length === 0) return null
  const sum = splits.reduce((s, x) => s + x.amount, 0)
  if (Math.abs(sum - due) > 0.01) {
    return `Payment split amounts (£${sum.toFixed(2)}) must add up to the amount due (£${due.toFixed(2)}).`
  }
  return null
}

// Appends this payment event's splits to the cumulative repairs.payment_splits
// snapshot and records one repair_payments ledger row per split — mirrors
// record_credit_payment()'s two-tier write for POS on-account payments.
async function persistRepairPaymentSplits(
  businessId: string,
  repairId: string,
  customerId: string | null,
  createdBy: string | null,
  existingSplits: unknown,
  newSplits: PaymentSplit[]
) {
  if (newSplits.length === 0) return
  const prior = Array.isArray(existingSplits) ? existingSplits : []
  await adminSupabase
    .from('repairs')
    .update({ payment_splits: [...prior, ...newSplits] })
    .eq('id', repairId)
  await adminSupabase.from('repair_payments').insert(
    newSplits.map((s) => ({
      business_id: businessId,
      repair_id: repairId,
      customer_id: customerId,
      amount: s.amount,
      method: s.method,
      created_by: createdBy,
    }))
  )
}

// Everything a status change must do: the update_repair_status RPC (history
// row, collected_at, warranty start), refund restock + reversals, commission,
// and the customer notification. Shared by PATCH /:id/status and the generic
// PATCH /:id, so a status changed from the edit form is never a bare column
// write that the register, ledger and history would miss.
async function applyStatusChange(
  ctx: RequestContext,
  id: string,
  data: { status: string; note: string; send_email: boolean }
) {
    await RepairService.updateStatus(id, data.status, data.note, ctx.auth.userId)

    // When marked as refunded, record the deposit_paid as the refund_amount
    // and restore any store credit / loyalty points that were used to pay for it.
    // Custom status names keep the business's own casing (e.g. "REFUNDED"),
    // so match case-insensitively like repair-financials.service does.
    if (data.status.toLowerCase().trim() === 'refunded') {
      // Put the job's parts back into stock. Idempotent (returns only what's
      // still out per stock_movements), so it runs on every refund save.
      const { error: restoreError } = await adminSupabase.rpc('restore_repair_parts_on_refund' as any, {
        p_repair_id: id,
      })
      if (restoreError) console.error('[RepairController.updateStatus] restore_repair_parts_on_refund failed:', restoreError)

      const branchId = ctx.auth.branchId ?? null
      const repair = await RepairService.getById(id, branchId)
      // Skip if already refunded — re-saving the status must not reverse
      // store credit / loyalty a second time.
      if (repair && !((repair as any).refund_amount > 0)) {
        const depositPaid = (repair as any).deposit_paid ?? 0
        await RepairService.update(id, undefined, { refund_amount: depositPaid } as any, ctx.auth.userId)

        const customerId = (repair as any).customer_id
        if (customerId) {
          const note = `Refund reversal for repair #${(repair as any).job_number ?? id.slice(-8)}`

          const { data: creditDebits } = await adminSupabase
            .from('store_credit_transactions')
            .select('amount')
            .eq('business_id', ctx.businessId)
            .eq('customer_id', customerId)
            .eq('reference_type', 'repair')
            .eq('reference_id', id)
            .eq('type', 'debit')
          for (const txn of creditDebits ?? []) {
            await StoreCreditService.credit(ctx.businessId, customerId, -(txn as any).amount, {
              note, referenceId: id, referenceType: 'repair_refund',
            }).catch(() => {})
          }

          const { data: loyaltyRedemptions } = await adminSupabase
            .from('loyalty_transactions')
            .select('points')
            .eq('business_id', ctx.businessId)
            .eq('customer_id', customerId)
            .eq('reference_type', 'repair')
            .eq('reference_id', id)
            .eq('type', 'redeemed')
          for (const txn of loyaltyRedemptions ?? []) {
            await LoyaltyService.addPoints(ctx.businessId, customerId, -(txn as any).points, 'adjusted', id).catch(() => {})
          }
        }
      }
    }

    // Fire-and-forget commission recording on completion
    if (data.status === 'completed') {
      const branchId = ctx.auth.branchId ?? null
      RepairService.getById(id, branchId).then((repair) => {
        if (repair?.assigned_to) {
          const total = Number((repair as Record<string, unknown>).estimated_cost ?? 0)
          CommissionService.recordForRepair(ctx.businessId, repair.assigned_to, id, total).catch(() => {})
        }
      }).catch(() => {})
    }

    // Non-blocking notification via NotificationEngine — always fires on every status change.
    // The NotificationEngine checks whether an active template exists for this event;
    // if none is configured the call is a no-op.  send_email flag is no longer the gate.
    const branchId = ctx.auth.branchId ?? null
    Promise.all([
      RepairService.getById(id, branchId),
      adminSupabase.from('businesses').select('name, phone, email, currency').eq('id', ctx.businessId).single()
    ]).then(([repair, { data: business }]) => {
      if (repair?.customers) {
        const customerName = `${repair.customers.first_name} ${repair.customers.last_name ?? ''}`.trim()
        const deviceInfo = [repair.device_brand, repair.device_model].filter(Boolean).join(' ') || 'Device'
        const businessName = business?.name ?? 'RepairBooking'
        const pricing = getRepairPricingVariables(repair, (business as any)?.currency ?? 'GBP')

        const STATUS_LABELS: Record<string, string> = {
          received: 'Received', in_progress: 'In Progress', waiting_parts: 'Waiting for Parts',
          repaired: 'Repaired & Ready', unrepairable: 'Unfortunately Unrepairable', collected: 'Collected',
        }
        const triggerEvent = data.status === 'repaired' ? 'repair_ready' : 'ticket_status_changed'

        NotificationEngine.fire(triggerEvent as any, {
          businessId: ctx.businessId,
          branchId,
          relatedId: id,
          relatedType: 'repair',
          variables: {
            customer_name:  customerName,
            ticket_number:  repair.job_number,
            device_type:    repair.device_type ?? '',
            device_brand:   repair.device_brand ?? '',
            device_model:   deviceInfo,
            issue:          repair.issue ?? '',
            status:         STATUS_LABELS[data.status] ?? data.status,
            note:           data.note || '',
            store_name:     businessName,
            store_phone:    business?.phone ?? '',
            store_email:    business?.email ?? '',
            ...pricing,
          },
          recipient: {
            email: repair.customers.email ?? null,
            phone: repair.customers.phone ?? null,
          },
        }).catch(console.error)

        // Mark email sent in status history
        if (data.send_email) {
          adminSupabase
            .from('repair_status_history')
            .update({ email_sent: true })
            .eq('repair_id', id)
            .eq('new_status', data.status)
            .order('created_at', { ascending: false })
            .limit(1)
            .then()
        }
      }
    }).catch(console.error)
}

export const RepairController = {
  async list(request: NextRequest, ctx: RequestContext) {
    const { searchParams } = request.nextUrl
    const branchId = searchParams.get('branch_id') ?? ctx.auth.branchId ?? undefined
    const { page, limit } = getPagination(searchParams)
    try {
      const { data, count } = await RepairService.list(branchId, {
        page,
        limit,
        status: searchParams.get('status') ?? undefined,
        search: searchParams.get('search') ?? undefined,
        businessId: ctx.businessId,
        customerId: searchParams.get('customer_id') ?? undefined,
      })
      return ok(data, { page, limit, total: count ?? 0 })
    } catch (err) {
      return serverError('Failed to fetch repairs', err)
    }
  },

  async getById(request: NextRequest, ctx: RequestContext, id: string) {
    const branchId = ctx.auth.branchId ?? undefined
    try {
      const repair = await RepairService.getById(id, branchId)
      if (!repair) return notFound('Repair not found')
      const edit_log = await RepairService.getEditLog(id)
      return ok({ ...repair, edit_log })
    } catch (err) {
      return serverError('Failed to fetch repair', err)
    }
  },

  // Advisory-only: never blocks booking, just tells the UI whether the fitter
  // is already scheduled elsewhere at this time so it can show a warning that
  // staff can dismiss and assign anyway.
  async checkConflict(request: NextRequest, ctx: RequestContext) {
    const { data, error } = await validateBody(request, conflictSchema)
    if (error) return error
    try {
      const conflict = await RepairService.checkFitterConflict(
        data.assigned_to, data.scheduled_start, data.scheduled_end, data.exclude_id
      )
      return ok({ conflict })
    } catch (err) {
      return serverError('Failed to check fitter availability', err)
    }
  },

  async create(request: NextRequest, ctx: RequestContext) {
    const { data, error } = await validateBody(request, createSchema)
    if (error) return error
    if ((data.deposit_paid ?? 0) > 0.005 && (data.payment_splits ?? []).length === 0) {
      return badRequest(`Choose how the customer paid the £${Number(data.deposit_paid).toFixed(2)} (Cash, Card…) so it shows in the till and reports.`)
    }
    const splitError = validatePaymentSplits(data.payment_splits, data.deposit_paid ?? 0)
    if (splitError) return badRequest(splitError)
    try {
      const { parts, store_credit_applied, loyalty_points_applied, payment_splits, ...repairPayload } = data
      const repair = await RepairService.create({ ...repairPayload, created_by: ctx.auth.userId })

      if (repair && payment_splits.length > 0) {
        await persistRepairPaymentSplits(ctx.businessId, repair.id, data.customer_id ?? null, ctx.auth.userId, [], payment_splits)
      }

      // Save repair items (parts) if any
      if (parts && parts.length > 0 && repair) {
        const knownParts   = parts.filter(p => p.product_id)
        // Extras (Wheel Balancing/Valve Replacement/Tyre Disposal presets, or
        // a custom one-off charge) never touch the product catalog — they're
        // just a named/priced line item on this job, same as a labour charge.
        // Only genuine quick-added parts go through catalog resolution below.
        const extraLineItems = parts.filter(p => !p.product_id && p.is_extra)
        const quickAddParts = parts.filter(p => !p.product_id && !p.is_extra)

        // Resolve quick-add parts: single batch lookup instead of N sequential queries
        const resolvedQuickAdd: typeof parts = []
        if (quickAddParts.length > 0) {
          const names = quickAddParts.map(p => p.name.trim())

          // 1 query: fetch all existing parts matching any of the names (case-insensitive)
          const { data: existingProducts } = await adminSupabase
            .from('products')
            .select('id, name')
            .eq('business_id', ctx.businessId)
            .eq('item_type', 'part')
            .or(names.map(n => `name.ilike.${n.replace(/[,()]/g, '')}`).join(','))

          const existingMap = new Map(
            (existingProducts ?? []).map(p => [p.name.toLowerCase(), p.id])
          )

          const toCreate = quickAddParts.filter(p => !existingMap.has(p.name.trim().toLowerCase()))

          // 1 query: batch insert all new products
          let newProductMap = new Map<string, string>()
          if (toCreate.length > 0) {
            const { data: created } = await adminSupabase
              .from('products')
              .insert(toCreate.map(p => ({
                business_id:   ctx.businessId,
                name:          p.name.trim(),
                item_type:     'part',
                is_service:    false,
                cost_price:    p.unit_cost ?? 0,
                selling_price: p.unit_price ?? 0,
              })))
              .select('id, name')

            newProductMap = new Map((created ?? []).map(p => [p.name.toLowerCase(), p.id]))

            // 1 query: batch seed inventory rows for all new products
            const inventoryRows = (created ?? []).map(p => ({
              branch_id:       data.branch_id,
              product_id:      p.id,
              variant_id:      null,
              quantity:        0,
              low_stock_alert: 5,
            }))
            if (inventoryRows.length > 0) {
              await adminSupabase.from('inventory').insert(inventoryRows)
            }
          }

          // Build resolved list
          for (const p of quickAddParts) {
            const key = p.name.trim().toLowerCase()
            const productId = existingMap.get(key) ?? newProductMap.get(key) ?? null
            resolvedQuickAdd.push({ ...p, product_id: productId })
          }

          // 1 query: batch upsert branch_products visibility for all resolved parts
          const branchProductRows = resolvedQuickAdd
            .filter(p => p.product_id)
            .map(p => ({ branch_id: data.branch_id, product_id: p.product_id!, is_enabled: true }))
          if (branchProductRows.length > 0) {
            await adminSupabase
              .from('branch_products')
              .upsert(branchProductRows, { onConflict: 'branch_id,product_id' })
          }
        }

        const allResolved = [...knownParts, ...resolvedQuickAdd, ...extraLineItems]
        const items = allResolved.map(p => ({
          repair_id:      repair.id,
          product_id:     p.product_id,
          variant_id:     p.variant_id ?? null,
          name:           p.name,
          quantity:       p.quantity,
          unit_cost:      p.unit_cost,
          unit_price:     p.unit_price,
          discount_type:  p.discount_type ?? 'fixed',
          discount_value: p.discount_value ?? 0,
          discount_amount: p.discount_amount ?? 0,
        }))
        await adminSupabase.from('repair_items').insert(items)

        // Deduct inventory for physical parts immediately on creation
        const { error: deductError } = await adminSupabase.rpc('deduct_repair_parts', {
          p_repair_id: repair.id,
          p_branch_id: data.branch_id,
        })
        if (deductError) console.error('[RepairController.create] deduct_repair_parts failed:', deductError)
      }

      // Fire ticket_created notification in background
      if (data.notify_customer && data.customer_id && repair) {
        Promise.all([
          RepairService.getById(repair.id, data.branch_id),
          adminSupabase.from('businesses').select('name, phone, email, currency').eq('id', ctx.businessId).single()
        ]).then(([repairDetail, { data: business }]) => {
          if (repairDetail?.customers) {
            const customerName = `${repairDetail.customers.first_name} ${repairDetail.customers.last_name ?? ''}`.trim()
            const deviceInfo = [repairDetail.device_brand, repairDetail.device_model].filter(Boolean).join(' ') || 'Device'
            const pricing = getRepairPricingVariables(repairDetail, (business as any)?.currency ?? 'GBP')

            const ticketCreatedVariables = {
              customer_name: customerName,
              ticket_number: repair.job_number,
              device_type:   repairDetail.device_type ?? '',
              device_brand:  repairDetail.device_brand ?? '',
              device_model:  deviceInfo,
              issue:         repairDetail.issue ?? '',
              store_name:    business?.name ?? 'RepairBooking',
              store_phone:   business?.phone ?? '',
              store_email:   business?.email ?? '',
              ...pricing,
            }

            NotificationEngine.fire('ticket_created', {
              businessId: ctx.businessId,
              branchId: data.branch_id,
              relatedId: repair.id,
              relatedType: 'repair',
              variables: ticketCreatedVariables,
              recipient: {
                email: repairDetail.customers.email ?? null,
                phone: repairDetail.customers.phone ?? null,
              },
            }).catch(console.error)
          }
        }).catch(console.error)
      }

      const credit_apply_warning = repair && data.customer_id
        ? await applyRepairCreditLoyalty(ctx.businessId, data.customer_id, repair, {
            storeCreditApplied: store_credit_applied,
            loyaltyPointsApplied: loyalty_points_applied,
          })
        : null

      return created({ ...repair, credit_apply_warning })
    } catch (err) {
      return serverError('Failed to create repair', err)
    }
  },

  async update(request: NextRequest, ctx: RequestContext, id: string) {
    // Zod 4 applies .default() even under .partial(), so a PATCH of one field
    // would also reset deposit_paid, custom_fields, lab_fee, discounts etc.
    // Keep only the fields this request actually sent.
    const sentKeys = new Set(Object.keys(await request.clone().json().catch(() => ({}))))
    const { data: parsed, error } = await validateBody(request, updateSchema)
    if (error) return error
    const data = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => sentKeys.has(key))
    ) as typeof parsed
    const branchId = ctx.auth.branchId ?? undefined
    try {
      const { data: existing } = await adminSupabase
        .from('repairs')
        .select('deposit_paid, payment_splits, status, customer_id')
        .eq('id', id)
        .single()

      const priorDeposit = (existing as any)?.deposit_paid ?? 0
      // Money already taken is in repair_payments (register, ledger, reports).
      // Lowering deposit_paid would leave those rows orphaned, so giving money
      // back must go through Refund, never an edit.
      if (data.deposit_paid !== undefined && data.deposit_paid < priorDeposit - 0.005) {
        return badRequest(`£${Number(priorDeposit).toFixed(2)} has already been paid on this job. To give money back, mark the job as Refunded instead of lowering the amount paid.`)
      }
      const paymentDue = (data.deposit_paid ?? priorDeposit) - priorDeposit
      // Every penny taken needs a payment row (register, ledger, reports read
      // repair_payments, not deposit_paid).
      if (paymentDue > 0.005 && (data.payment_splits ?? []).length === 0) {
        return badRequest(`Choose how the customer paid the extra £${paymentDue.toFixed(2)} (Cash, Card…) so it shows in the till and reports.`)
      }
      if (paymentDue > 0.005 && isRefundedStatus((existing as any)?.status)) {
        return badRequest('This job was refunded. Take new payments on a new job.')
      }
      // Store credit / points were taken from the current customer; a later
      // refund gives them back to whoever the job belongs to then.
      if (data.customer_id !== undefined && data.customer_id !== (existing as any)?.customer_id
          && usedCreditOrPoints((existing as any)?.payment_splits)) {
        return badRequest("This job was paid with store credit or loyalty points, so its customer can't be changed.")
      }
      const splitError = validatePaymentSplits(data.payment_splits ?? [], paymentDue)
      if (splitError) return badRequest(splitError)

      const {
        parts, store_credit_applied, loyalty_points_applied, payment_splits = [],
        status: newStatus, ...repairPayload
      } = data
      const repair = await RepairService.update(id, branchId, repairPayload, ctx.auth.userId)

      // A status change runs the full status flow (history, collected_at,
      // refund restock, commission, notification) — never a bare write.
      if (repair && newStatus && newStatus !== (existing as any)?.status) {
        await applyStatusChange(ctx, id, { status: newStatus, note: 'Changed from Edit Job', send_email: false })
      }

      if (repair && payment_splits.length > 0) {
        await persistRepairPaymentSplits(
          ctx.businessId, id, (repair as any).customer_id ?? null, ctx.auth.userId,
          (existing as any)?.payment_splits, payment_splits
        )
      }

      const customerId = repair && (repair as any).customer_id
      const credit_apply_warning = repair && customerId
        ? await applyRepairCreditLoyalty(ctx.businessId, customerId, repair, {
            storeCreditApplied: store_credit_applied,
            loyaltyPointsApplied: loyalty_points_applied,
          })
        : null

      return ok({ ...repair, ...(newStatus ? { status: newStatus } : {}), credit_apply_warning })
    } catch (err) {
      return serverError('Failed to update repair', err)
    }
  },

  async updateStatus(request: NextRequest, ctx: RequestContext, id: string) {
    const { data, error } = await validateBody(request, statusSchema)
    if (error) return error
    try {
      await applyStatusChange(ctx, id, data)

      return ok({ updated: true })
    } catch (err) {
      return serverError('Failed to update repair status', err)
    }
  },

  async getStatusHistory(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const history = await RepairService.getStatusHistory(id)
      return ok(history)
    } catch (err) {
      return serverError('Failed to fetch status history', err)
    }
  },

  // ?fallback=json (used by the invoice modal): build the data ONCE and either
  // return it as JSON (thermal paper → client-side HTML receipt) or render the
  // PDF from that same data — one round trip instead of invoice-data + pdf.
  // Without the param this always returns a PDF, as before.
  async generateInvoicePdf(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const timing: string[] = []
      const t0 = Date.now()
      const data = await getRepairInvoiceData(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!data) return notFound('Repair not found')
      timing.push(`data;dur=${Date.now() - t0}`)

      const wantsJsonFallback = request.nextUrl.searchParams.get('fallback') === 'json'
      if (wantsJsonFallback && THERMAL_PAPER_SIZES.includes(String(data.settings.paper_size))) {
        const res = ok(data)
        res.headers.set('Server-Timing', timing.join(', '))
        return res
      }

      const buffer = await renderRepairInvoicePdf(data, timing)
      const res = pdfResponse(buffer, `invoice-${data.jobNumber}.pdf`)
      res.headers.set('Server-Timing', timing.join(', '))
      return res
    } catch (err) {
      return serverError('Failed to generate invoice PDF', err)
    }
  },

  async generateSlipPdf(_request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const result = await buildRepairSlipBuffer(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!result) return notFound('Repair not found')
      return pdfResponse(result.buffer, `slip-${result.jobNumber}.pdf`)
    } catch (err) {
      return serverError('Failed to generate slip PDF', err)
    }
  },

  async getWhatsAppLink(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      // ?copy=1 → just the shareable PDF link (for "Copy link"), no phone needed
      const copyOnly = request.nextUrl.searchParams.has('copy')
      const data = await getRepairInvoiceData(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!data) return notFound('Repair not found')
      if (!copyOnly && !data.customerPhone) return badRequest('This customer has no phone number on file.')

      const cachePath = PdfCacheService.cachePath('invoices', id)
      const filename = `invoice-${data.jobNumber}.pdf`
      let pdfUrl = await PdfCacheService.getSignedUrl(cachePath, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) {
        const buffer = await renderRepairInvoicePdf(data)
        pdfUrl = await PdfCacheService.store(cachePath, buffer, filename, WHATSAPP_PDF_TTL_SECONDS)
      }
      if (!pdfUrl) return serverError('Failed to prepare invoice PDF for sending')

      const shortUrl = await shortenUrl(pdfUrl, ctx.businessId, WHATSAPP_PDF_TTL_SECONDS)
      if (copyOnly) return ok({ link: shortUrl })
      const link = buildWhatsAppInvoiceLink({
        phone: data.customerPhone!,
        invoiceNumber: data.jobNumber,
        total: data.total,
        currency: data.currency,
        pdfUrl: shortUrl,
        businessName: data.businessName,
      })
      return ok({ url: link })
    } catch (err) {
      return serverError('Failed to build WhatsApp link', err)
    }
  },

  // Emails the invoice to the customer — mirrors getWhatsAppLink's PDF-cache
  // reuse (same cache path, so a WhatsApp send and an email send for the same
  // invoice share one cached PDF/signed URL), but actually dispatches the
  // email server-side via the notification engine instead of handing the
  // staff member a pre-filled link to send themselves.
  async sendInvoiceEmail(_request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const data = await getRepairInvoiceData(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!data) return notFound('Repair not found')
      if (!data.customerEmail) return badRequest('This customer has no email address on file.')

      const cachePath = PdfCacheService.cachePath('invoices', id)
      const filename = `invoice-${data.jobNumber}.pdf`

      // Always render the buffer (not just on a cache miss) — it's needed to
      // attach the actual PDF to the email, not just link to it.
      const buffer = await renderRepairInvoicePdf(data)

      let pdfUrl = await PdfCacheService.getSignedUrl(cachePath, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) pdfUrl = await PdfCacheService.store(cachePath, buffer, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) return serverError('Failed to prepare invoice PDF for sending')

      const shortUrl = await shortenUrl(pdfUrl, ctx.businessId, WHATSAPP_PDF_TTL_SECONDS)
      const emailError = await sendInvoiceCreatedEmail({
        businessId: ctx.businessId,
        branchId: ctx.auth.branchId ?? null,
        relatedId: id,
        relatedType: 'repair',
        customerName: data.customerName,
        customerEmail: data.customerEmail,
        invoiceNumber: data.jobNumber,
        total: data.total,
        amountPaid: data.amountPaid,
        currency: data.currency,
        storeName: data.businessName,
        dueAt: data.dueAt,
        invoiceLink: shortUrl,
        attachment: { filename, content: buffer },
      })
      if (emailError) return badRequest(emailError)

      return ok({ sent: true })
    } catch (err) {
      return serverError('Failed to send invoice email', err)
    }
  },

  // ── Plain-data endpoints for thermal (Receipt80/58/Custom) printing ──────────
  // The client prints these via an HTML popup + dynamic @page sizing instead of
  // a PDF — @react-pdf output isn't reliably honoured by the browser's native
  // PDF print dialog on thermal printers (paper size defaults to Letter/A4 and
  // shrinks the whole page). Same data as the PDF path, see getRepairInvoiceData.

  async getInvoiceData(_request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const data = await getRepairInvoiceData(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!data) return notFound('Repair not found')
      return ok(data)
    } catch (err) {
      return serverError('Failed to fetch invoice data', err)
    }
  },

  async getSlipData(_request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const data = await getRepairSlipData(id, ctx.auth.branchId ?? null, ctx.businessId)
      if (!data) return notFound('Repair not found')
      return ok(data)
    } catch (err) {
      return serverError('Failed to fetch slip data', err)
    }
  },

  // Add one part/service line to a job that's already booked. Stock for a
  // physical part is deducted (FIFO cost frozen) for this line only; the
  // customer's total goes up only when add_to_bill is ticked. History is
  // written by the repair_items trigger (migration 215).
  async addPart(request: NextRequest, ctx: RequestContext, id: string) {
    const { data, error } = await validateBody(request, addPartSchema)
    if (error) return error
    try {
      const repair = await RepairService.getById(id, ctx.auth.branchId ?? undefined).catch(() => null)
      if (!repair) return notFound('Repair not found')
      if (isRefundedStatus((repair as any).status)) {
        return badRequest("This job was refunded and its stock already returned, so parts can't be changed.")
      }

      const gross = data.unit_price * data.quantity
      const discountAmount = data.discount_type === 'percent'
        ? Math.min(gross, (gross * data.discount_value) / 100)
        : Math.min(gross, data.discount_value)

      const args: Record<string, unknown> = {
        p_repair_id: id,
        p_business_id: ctx.businessId,
        p_user_id: ctx.auth.userId,
        p_product_id: data.product_id ?? null,
        p_variant_id: data.variant_id ?? null,
        p_name: data.name,
        p_quantity: data.quantity,
        p_unit_price: data.unit_price,
        p_discount_type: data.discount_type,
        p_discount_value: data.discount_value,
        p_discount_amount: Math.round(discountAmount * 100) / 100,
        p_warranty_days: data.warranty_days,
        p_add_to_bill: data.add_to_bill,
      }
      const sendsCost = (data.unit_cost ?? 0) > 0
      let { data: itemId, error: rpcError } = await adminSupabase.rpc(
        'add_repair_part' as any, (sendsCost ? { ...args, p_unit_cost: data.unit_cost } : args) as any
      )
      if (rpcError && sendsCost && /add_repair_part/.test(rpcError.message ?? '')) {
        // Migration 217 not applied yet: save the line, then set its cost.
        ;({ data: itemId, error: rpcError } = await adminSupabase.rpc('add_repair_part' as any, args as any))
        if (!rpcError && itemId && !data.product_id) {
          await adminSupabase.from('repair_items').update({ unit_cost: data.unit_cost } as any).eq('id', itemId as any)
        }
      }
      if (rpcError) {
        if (/add_repair_part/.test(rpcError.message ?? '')) {
          return badRequest('Adding parts to a booked job needs database update 215 to be applied first.')
        }
        return badRequest(rpcError.message ?? 'Failed to add part')
      }
      return created({ id: itemId })
    } catch (err) {
      return serverError('Failed to add part', err)
    }
  },

  // Remove one line: its stock goes back (cost layer restored) and, when
  // remove_from_bill is set, its line total comes off the job's price.
  async removePart(request: NextRequest, ctx: RequestContext, id: string, itemId: string) {
    const removeFromBill = request.nextUrl.searchParams.get('remove_from_bill') !== 'false'
    try {
      const repair = await RepairService.getById(id, ctx.auth.branchId ?? undefined).catch(() => null)
      if (!repair) return notFound('Repair not found')
      const belongs = ((repair as any).repair_items ?? []).some((it: { id: string }) => it.id === itemId)
      if (!belongs) return notFound('Part not found on this job')
      if (isRefundedStatus((repair as any).status)) {
        return badRequest("This job was refunded and its stock already returned, so parts can't be changed.")
      }

      const { error: rpcError } = await adminSupabase.rpc('remove_repair_part' as any, {
        p_item_id: itemId,
        p_business_id: ctx.businessId,
        p_user_id: ctx.auth.userId,
        p_remove_from_bill: removeFromBill,
      } as any)
      if (rpcError) {
        if (/remove_repair_part/.test(rpcError.message ?? '')) {
          return badRequest('Removing parts needs database update 215 to be applied first.')
        }
        return badRequest(rpcError.message ?? 'Failed to remove part')
      }
      return ok({ removed: true })
    } catch (err) {
      return serverError('Failed to remove part', err)
    }
  },

  // Change a line's price/discount (and cost, for lines without stock) in
  // place. Stock is untouched. Never touches the job total: the edit form
  // sends the new total in the same save. Logged to the job's history.
  async updatePart(request: NextRequest, ctx: RequestContext, id: string, itemId: string) {
    const { data, error } = await validateBody(request, updatePartSchema)
    if (error) return error
    try {
      const repair = await RepairService.getById(id, ctx.auth.branchId ?? undefined).catch(() => null)
      if (!repair) return notFound('Repair not found')
      if (isRefundedStatus((repair as any).status)) {
        return badRequest("This job was refunded, so its parts can't be changed.")
      }
      const item = ((repair as any).repair_items ?? []).find((it: { id: string }) => it.id === itemId)
      if (!item) return notFound('Part not found on this job')

      let stocked = false
      if (item.product_id) {
        const { data: prod } = await adminSupabase.from('products').select('is_service').eq('id', item.product_id).single()
        stocked = !(prod as any)?.is_service
      }

      const gross = data.unit_price * Number(item.quantity)
      const discountAmount = Math.round((data.discount_type === 'percent'
        ? Math.min(gross, (gross * data.discount_value) / 100)
        : Math.min(gross, data.discount_value)) * 100) / 100

      const patch: Record<string, unknown> = {
        unit_price: data.unit_price,
        discount_type: data.discount_type,
        discount_value: data.discount_value,
        discount_amount: discountAmount,
      }
      if (!stocked && data.unit_cost != null) patch.unit_cost = data.unit_cost

      const { error: upErr } = await adminSupabase.from('repair_items').update(patch as any).eq('id', itemId)
      if (upErr) return badRequest(upErr.message ?? 'Failed to update part')

      // History (the table trigger only logs part add/remove).
      const money = (n: unknown) => `£${Number(n ?? 0).toFixed(2)}`
      const lineNet = (price: number, discAmt: number) => Math.max(0, price * Number(item.quantity) - discAmt)
      const rows: Record<string, unknown>[] = []
      const base = { business_id: ctx.businessId, repair_id: id, job_number: (repair as any).job_number, changed_by: ctx.auth.userId, action: 'field_change' }
      const oldNet = lineNet(Number(item.unit_price ?? 0), Number(item.discount_amount ?? 0))
      const newNet = lineNet(data.unit_price, discountAmount)
      if (Math.abs(oldNet - newNet) >= 0.005 || Number(item.unit_price) !== data.unit_price) {
        rows.push({ ...base, field: 'part_price', label: `Part price: ${item.name}`,
          old_value: `${item.quantity} × ${money(item.unit_price)}${Number(item.discount_amount) > 0 ? ` − ${money(item.discount_amount)}` : ''}`,
          new_value: `${item.quantity} × ${money(data.unit_price)}${discountAmount > 0 ? ` − ${money(discountAmount)}` : ''}`,
          details: { item_id: itemId } })
      }
      if (patch.unit_cost !== undefined && Number(item.unit_cost ?? 0) !== data.unit_cost) {
        rows.push({ ...base, field: 'part_cost', label: `Part cost: ${item.name}`,
          old_value: money(item.unit_cost), new_value: money(data.unit_cost), details: { item_id: itemId } })
      }
      if (rows.length) {
        const { error: logErr } = await (adminSupabase as any).from('repair_edit_log').insert(rows)
        if (logErr) console.error('[RepairController.updatePart] history insert failed:', logErr)
      }
      return ok({ updated: true })
    } catch (err) {
      return serverError('Failed to update part', err)
    }
  },

  async remove(_request: NextRequest, ctx: RequestContext, id: string) {
    const branchId = ctx.auth.branchId ?? undefined
    try {
      await RepairService.stampEditor(id, ctx.auth.userId)
      await RepairService.remove(id, branchId)
      return ok({ deleted: true })
    } catch (err: any) {
      if (err?.message?.includes('not found')) return notFound('Repair not found')
      return serverError('Failed to delete repair', err)
    }
  },
}
