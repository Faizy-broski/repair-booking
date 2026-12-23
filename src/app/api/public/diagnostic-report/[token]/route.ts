// GET /api/public/diagnostic-report/{token} — public PDF download behind an unguessable
// share token (no login). Under /api/public/, which middleware.ts already treats as public.
import { NextRequest, NextResponse } from 'next/server'
import { rateLimitMiddleware } from '@/backend/middleware/rate-limit.middleware'
import { DiagnosticReportService } from '@/backend/services/diagnostic-report.service'

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const rateLimited = await rateLimitMiddleware(request, { limit: 60, windowMs: 60_000, prefix: 'diag-report' })
  if (rateLimited) return rateLimited

  const { token } = await params
  try {
    const data = await DiagnosticReportService.getByToken(token)
    if (!data) return new NextResponse('This report is not available.', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    const buffer = await DiagnosticReportService.renderPdf(data)
    return new NextResponse(buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="diagnostic-report-${data.jobNumber}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
    })
  } catch (err) {
    console.error('[public/diagnostic-report]', err)
    return new NextResponse('Could not load this report.', { status: 500, headers: { 'Content-Type': 'text/plain' } })
  }
}
