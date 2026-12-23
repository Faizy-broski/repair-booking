// GET /api/repairs/{id}/diagnostic-report/whatsapp-link        → { url } wa.me link with the report link
// GET /api/repairs/{id}/diagnostic-report/whatsapp-link?copy=1 → { link } just the public report link
// Same response shape as the invoice whatsapp-link, so SendDocumentActions works unchanged.
import { NextRequest } from 'next/server'
import { withMiddleware, type RequestContext } from '@/backend/middleware'
import { adminSupabase } from '@/backend/config/supabase'
import { DiagnosticReportService } from '@/backend/services/diagnostic-report.service'
import { ok, notFound, badRequest, serverError } from '@/backend/utils/api-response'

async function handler(req: NextRequest, ctx: RequestContext, id: string) {
  try {
    const copyOnly = req.nextUrl.searchParams.has('copy')
    const { data: repair } = await (adminSupabase as any)
      .from('repairs')
      .select('id, device_brand, device_model, device_type, customers(first_name, phone), branches!inner(business_id)')
      .eq('id', id)
      .eq('branches.business_id', ctx.businessId)
      .maybeSingle()
    if (!repair) return notFound('Repair not found')

    const phone: string | null = repair.customers?.phone ?? null
    if (!copyOnly && !phone) return badRequest('This customer has no phone number on file.')

    const token = await DiagnosticReportService.ensureToken(id, ctx.businessId)
    if (!token) return serverError('Could not create the report link')
    const link = DiagnosticReportService.publicUrl(token)
    if (copyOnly) return ok({ link })

    const { data: biz } = await (adminSupabase as any).from('businesses').select('name').eq('id', ctx.businessId).single()
    const device = [repair.device_brand, repair.device_model].filter(Boolean).join(' ') || repair.device_type || 'device'
    const name = repair.customers?.first_name ? ` ${repair.customers.first_name}` : ''
    const message =
      `Hi${name}, here is the diagnostic report for your ${device}${biz?.name ? ` from ${biz.name}` : ''}:\n` +
      `${link}\n\nYou can view it online or download the PDF.`
    return ok({ url: `https://wa.me/${phone!.replace(/\D/g, '')}?text=${encodeURIComponent(message)}` })
  } catch (err) {
    return serverError('Failed to prepare the report link', err)
  }
}

export const GET = withMiddleware(
  (req, ctx, { params }) => params.then((p) => handler(req, ctx, p.id)),
  { requiredRole: 'staff' }
)
