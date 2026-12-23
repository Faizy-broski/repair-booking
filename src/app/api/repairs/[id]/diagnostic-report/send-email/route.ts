// POST /api/repairs/{id}/diagnostic-report/send-email
// Emails the customer the report link with the PDF attached (business's own SMTP if set up).
import { NextRequest } from 'next/server'
import { withMiddleware, type RequestContext } from '@/backend/middleware'
import { adminSupabase } from '@/backend/config/supabase'
import { DiagnosticReportService } from '@/backend/services/diagnostic-report.service'
import { EmailService } from '@/backend/services/email.service'
import { ok, notFound, badRequest, serverError } from '@/backend/utils/api-response'

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

async function handler(_req: NextRequest, ctx: RequestContext, id: string) {
  try {
    const { data: repair } = await (adminSupabase as any)
      .from('repairs')
      .select('id, customers(email), branches!inner(business_id)')
      .eq('id', id)
      .eq('branches.business_id', ctx.businessId)
      .maybeSingle()
    if (!repair) return notFound('Repair not found')
    const email: string | null = repair.customers?.email ?? null
    if (!email) return badRequest('This customer has no email address on file.')

    const data = await DiagnosticReportService.getForRepair(id, ctx.businessId)
    if (!data) return notFound('Repair not found')
    const token = await DiagnosticReportService.ensureToken(id, ctx.businessId)
    if (!token) return serverError('Could not create the report link')
    const link = DiagnosticReportService.publicUrl(token)
    const buffer = await DiagnosticReportService.renderPdf(data)

    const b = data.business
    const outcome =
      data.outcome === 'fault' ? 'A fault was found'
      : data.outcome === 'passed' ? 'All checks passed'
      : 'Checks not yet completed'
    const html = `
      <p>Hi${data.customerFirstName ? ` ${esc(data.customerFirstName)}` : ''},</p>
      <p>Here is the diagnostic report for your <strong>${esc(data.device.name)}</strong> (report ${esc(data.reportNumber)}).</p>
      <p><strong>${outcome}</strong> — ${data.counts.passed} passed, ${data.counts.failed} failed, ${data.counts.notTested} not tested.</p>
      <p><a href="${link}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">View your report</a></p>
      <p>The full report is also attached as a PDF.</p>
      <p>Thank you,<br/>${esc(b.name)}</p>`

    await EmailService.sendTemplated({
      to: email,
      subject: `Your diagnostic report ${data.reportNumber} — ${b.name}`,
      html,
      fromName: b.name,
      businessId: ctx.businessId,
      logoUrl: b.logoUrl,
      storePhone: b.phone ?? undefined,
      storeEmail: b.email ?? undefined,
      attachments: [{ filename: `diagnostic-report-${data.jobNumber}.pdf`, content: buffer, contentType: 'application/pdf' }],
    })
    return ok({ sent: true })
  } catch (err) {
    return serverError('Failed to send the diagnostic report', err)
  }
}

export const POST = withMiddleware(
  (req, ctx, { params }) => params.then((p) => handler(req, ctx, p.id)),
  { requiredRole: 'staff', module: 'repairs' }
)
