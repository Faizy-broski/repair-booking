// GET   /api/repairs/{id}/diagnostic-report  → the branded diagnostic report PDF (staff preview)
// PATCH /api/repairs/{id}/diagnostic-report  → save the staff-entered report fields (custom_fields.diag_*)
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withMiddleware, type RequestContext } from '@/backend/middleware'
import { adminSupabase } from '@/backend/config/supabase'
import { RepairService } from '@/backend/services/repair.service'
import { DiagnosticReportService } from '@/backend/services/diagnostic-report.service'
import { ok, notFound, serverError } from '@/backend/utils/api-response'
import { validateBody } from '@/backend/utils/validate'

const patchSchema = z.object({
  diag_battery_health: z.string().trim().max(10).optional().nullable(),
  diag_battery_cycles: z.string().trim().max(10).optional().nullable(),
  diag_storage:        z.string().trim().max(40).optional().nullable(),
  diag_colour:         z.string().trim().max(40).optional().nullable(),
  diag_os_version:     z.string().trim().max(40).optional().nullable(),
  diag_find_my:        z.enum(['on', 'off', '']).optional().nullable(),
  diag_notes:          z.string().trim().max(2000).optional().nullable(),
})

async function getHandler(_req: NextRequest, ctx: RequestContext, id: string) {
  try {
    const data = await DiagnosticReportService.getForRepair(id, ctx.businessId)
    if (!data) return notFound('Repair not found')
    const buffer = await DiagnosticReportService.renderPdf(data)
    return new NextResponse(buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="diagnostic-report-${data.jobNumber}.pdf"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return serverError('Failed to generate diagnostic report', err)
  }
}

async function patchHandler(req: NextRequest, ctx: RequestContext, id: string) {
  const { data, error } = await validateBody(req, patchSchema)
  if (error) return error
  try {
    const { data: repair } = await (adminSupabase as any)
      .from('repairs')
      .select('id, custom_fields, branches!inner(business_id)')
      .eq('id', id)
      .eq('branches.business_id', ctx.businessId)
      .maybeSingle()
    if (!repair) return notFound('Repair not found')

    // Merge only the keys that were sent; empty string clears a field.
    const cf: Record<string, unknown> = { ...((repair.custom_fields as Record<string, unknown>) ?? {}) }
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue
      if (value === null || value === '') delete cf[key]
      else cf[key] = value
    }
    // Through RepairService.update so the change is stamped and lands in the job history.
    await RepairService.update(id, undefined, { custom_fields: cf } as any, ctx.auth.userId)
    return ok({ saved: true })
  } catch (err) {
    return serverError('Failed to save diagnostic report details', err)
  }
}

export const GET = withMiddleware(
  (req, ctx, { params }) => params.then((p) => getHandler(req, ctx, p.id)),
  { requiredRole: 'staff' }
)

export const PATCH = withMiddleware(
  (req, ctx, { params }) => params.then((p) => patchHandler(req, ctx, p.id)),
  { requiredRole: 'staff', module: 'repairs' }
)
