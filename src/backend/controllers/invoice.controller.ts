import { NextRequest } from 'next/server'
import { type RequestContext } from '@/backend/middleware'
import { InvoiceService } from '@/backend/services/invoice.service'
import { ok, created, notFound, serverError, badRequest } from '@/backend/utils/api-response'
import { validateBody } from '@/backend/utils/validate'
import { getPagination } from '@/backend/utils/pagination'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { PdfCacheService } from '@/backend/services/pdf-cache.service'
import { buildWhatsAppInvoiceLink } from '@/lib/whatsapp-link'
import { adminSupabase } from '@/backend/config/supabase'

import { shortenUrl, sendInvoiceCreatedEmail, WHATSAPP_PDF_TTL_SECONDS } from '@/backend/services/document-share.service'

const lineItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().positive(),
  unit_price: z.number().min(0),
})

const createSchema = z.object({
  branch_id: z.string().uuid(),
  customer_id: z.string().uuid().nullable().optional(),
  reference_type: z.string().optional().nullable(),
  reference_id: z.string().uuid().nullable().optional(),
  items: z.array(lineItemSchema).min(1),
  subtotal: z.number().min(0),
  tax: z.number().min(0).default(0),
  total: z.number().min(0),
  notes: z.string().optional().nullable(),
})

const updateStatusSchema = z.object({
  status: z.enum(['issued', 'paid', 'unpaid', 'partial', 'refunded']),
})

const recordPaymentSchema = z.object({
  amount: z.number().positive(),
})

export const InvoiceController = {
  async list(request: NextRequest, ctx: RequestContext) {
    const { searchParams } = request.nextUrl
    const branchId = searchParams.get('branch_id') ?? ctx.auth.branchId ?? null
    if (!branchId) return ok([], { page: 1, limit: 20, total: 0 })
    const { page, limit } = getPagination(searchParams)
    const customerId = searchParams.get('customer_id') ?? undefined
    try {
      const { data, count } = await InvoiceService.list(branchId, { page, limit, status: searchParams.get('status') ?? undefined, customer_id: customerId })
      return ok(data, { page, limit, total: count ?? 0 })
    } catch (err) {
      return serverError('Failed to fetch invoices', err)
    }
  },

  async getById(request: NextRequest, ctx: RequestContext, id: string) {
    const branchId = ctx.auth.branchId ?? null
    try {
      const invoice = await InvoiceService.getById(id, branchId, ctx.businessId)
      if (!invoice) return notFound('Invoice not found')
      return ok(invoice)
    } catch (err) {
      return serverError('Failed to fetch invoice', err)
    }
  },

  async create(request: NextRequest, ctx: RequestContext) {
    const { data, error } = await validateBody(request, createSchema)
    if (error) return error
    try {
      const invoice = await InvoiceService.create({ ...data, created_by: ctx.auth.userId })
      return created(invoice)
    } catch (err) {
      return serverError('Failed to create invoice', err)
    }
  },

  async updateStatus(request: NextRequest, ctx: RequestContext, id: string) {
    const branchId = ctx.auth.branchId ?? null
    const body = await request.json().catch(() => ({}))

    // Full update (edit invoice) — sent when body includes 'items' or 'subtotal'
    if (body.items !== undefined || body.subtotal !== undefined) {
      const fullSchema = z.object({
        customer_id: z.string().uuid().nullable().optional(),
        items: z.array(z.object({
          description: z.string().min(1),
          quantity: z.number().positive(),
          unit_price: z.number().min(0),
        })).optional(),
        subtotal: z.number().min(0).optional(),
        discount: z.number().min(0).optional(),
        tax: z.number().min(0).optional(),
        total: z.number().min(0).optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(['issued', 'paid', 'unpaid', 'partial', 'refunded']).optional(),
      })
      const parsed = fullSchema.safeParse(body)
      if (!parsed.success) return badRequest('Invalid invoice update data')
      try {
        const invoice = await InvoiceService.update(id, branchId, parsed.data)
        PdfCacheService.invalidate('invoices', id).catch(() => {})
        return ok(invoice)
      } catch (err) {
        return serverError('Failed to update invoice', err)
      }
    }

    // Status-only update (existing behaviour)
    const parsed = updateStatusSchema.safeParse(body)
    if (!parsed.success) return badRequest('Invalid status')
    try {
      const invoice = await InvoiceService.updateStatus(id, branchId, parsed.data.status)
      PdfCacheService.invalidate('invoices', id).catch(() => {})
      return ok(invoice)
    } catch (err) {
      return serverError('Failed to update invoice status', err)
    }
  },

  async deleteInvoice(_request: NextRequest, ctx: RequestContext, id: string) {
    const branchId = ctx.auth.branchId ?? null
    try {
      await InvoiceService.delete(id, branchId)
      return ok({ deleted: true })
    } catch (err) {
      return serverError('Failed to delete invoice', err)
    }
  },

  async recordPayment(request: NextRequest, ctx: RequestContext, id: string) {
    const { data, error } = await validateBody(request, recordPaymentSchema)
    if (error) return error
    const branchId = ctx.auth.branchId ?? null
    try {
      const invoice = await InvoiceService.recordPayment(id, branchId, data.amount)
      // Amount paid changes — invalidate cached PDF.
      PdfCacheService.invalidate('invoices', id).catch(() => {})
      return ok(invoice)
    } catch (err) {
      return serverError('Failed to record payment', err)
    }
  },

  async getStatusSummary(request: NextRequest, ctx: RequestContext) {
    const branchId = request.nextUrl.searchParams.get('branch_id') ?? ctx.auth.branchId ?? null
    try {
      const summary = await InvoiceService.getStatusSummary(branchId)
      return ok(summary)
    } catch (err) {
      return serverError('Failed to fetch invoice summary', err)
    }
  },

  async generatePdf(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const cachePath = PdfCacheService.cachePath('invoices', id)
      // Filename placeholder — real invoice_number fetched inside generatePdf if needed.
      const filename = `invoice-${id.slice(-8)}.pdf`

      // Single round-trip: createSignedUrl validates existence + produces URL.
      // Cache is invalidated via invalidate() whenever the invoice is mutated.
      const cachedUrl = await PdfCacheService.getSignedUrl(cachePath, filename)
      if (cachedUrl) return NextResponse.redirect(cachedUrl, { status: 302 })

      // Cache miss — generate full PDF (includes invoice_number in output)
      const buffer = await InvoiceService.generatePdf(id, ctx.businessId ?? undefined)
      const signedUrl = await PdfCacheService.store(cachePath, buffer, filename)

      if (signedUrl) return NextResponse.redirect(signedUrl, { status: 302 })

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      })
    } catch (err) {
      return serverError('Failed to generate PDF', err)
    }
  },

  async getWhatsAppLink(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      // ?copy=1 → just the shareable PDF link (for "Copy link"), no phone needed
      const copyOnly = request.nextUrl.searchParams.has('copy')
      const branchId = ctx.auth.branchId ?? null
      const invoice = await InvoiceService.getById(id, branchId, ctx.businessId)
      if (!invoice) return notFound('Invoice not found')
      const customerPhone = (invoice as any).customers?.phone as string | null
      if (!copyOnly && !customerPhone) return badRequest('This customer has no phone number on file.')

      const cachePath = PdfCacheService.cachePath('invoices', id)
      const filename = `invoice-${(invoice as any).invoice_number}.pdf`
      let pdfUrl = await PdfCacheService.getSignedUrl(cachePath, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) {
        const buffer = await InvoiceService.generatePdf(id, ctx.businessId ?? undefined)
        pdfUrl = await PdfCacheService.store(cachePath, buffer, filename, WHATSAPP_PDF_TTL_SECONDS)
      }
      if (!pdfUrl) return serverError('Failed to prepare invoice PDF for sending')
      if (copyOnly) return ok({ link: await shortenUrl(pdfUrl, ctx.businessId, WHATSAPP_PDF_TTL_SECONDS) })

      const { data: business } = await adminSupabase.from('businesses').select('name, currency').eq('id', ctx.businessId).single()

      const link = buildWhatsAppInvoiceLink({
        phone: customerPhone!,
        invoiceNumber: (invoice as any).invoice_number,
        total: (invoice as any).total ?? 0,
        currency: (business as any)?.currency ?? 'GBP',
        pdfUrl: await shortenUrl(pdfUrl, ctx.businessId, WHATSAPP_PDF_TTL_SECONDS),
        businessName: (business as any)?.name ?? null,
      })
      return ok({ url: link })
    } catch (err) {
      return serverError('Failed to build WhatsApp link', err)
    }
  },

  async sendEmail(_request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const invoice = await InvoiceService.getById(id, ctx.auth.branchId ?? null, ctx.businessId) as any
      if (!invoice) return notFound('Invoice not found')
      const customer = invoice.customers
      if (!customer?.email) return badRequest('This customer has no email address on file.')

      const buffer = await InvoiceService.generatePdf(id, ctx.businessId ?? undefined)
      const filename = `invoice-${invoice.invoice_number}.pdf`
      const cachePath = PdfCacheService.cachePath('invoices', id)
      let pdfUrl = await PdfCacheService.getSignedUrl(cachePath, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) pdfUrl = await PdfCacheService.store(cachePath, buffer, filename, WHATSAPP_PDF_TTL_SECONDS)
      if (!pdfUrl) return serverError('Failed to prepare invoice PDF for sending')

      const { data: business } = await adminSupabase.from('businesses').select('name, currency').eq('id', ctx.businessId).single()
      const emailError = await sendInvoiceCreatedEmail({
        businessId: ctx.businessId,
        branchId: ctx.auth.branchId ?? null,
        relatedId: id,
        relatedType: 'invoice',
        customerName: [customer.first_name, customer.last_name].filter(Boolean).join(' ') || 'Customer',
        customerEmail: customer.email,
        invoiceNumber: invoice.invoice_number,
        total: Number(invoice.total ?? 0),
        amountPaid: Number(invoice.amount_paid ?? 0),
        currency: (business as any)?.currency ?? 'GBP',
        storeName: (business as any)?.name ?? '',
        dueAt: invoice.due_date ?? null,
        invoiceLink: await shortenUrl(pdfUrl, ctx.businessId, WHATSAPP_PDF_TTL_SECONDS),
        attachment: { filename, content: buffer },
      })
      if (emailError) return badRequest(emailError)
      return ok({ sent: true })
    } catch (err) {
      return serverError('Failed to send invoice email', err)
    }
  },
}
