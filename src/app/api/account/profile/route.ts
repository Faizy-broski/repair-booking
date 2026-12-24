import { withMiddleware } from '@/backend/middleware'
import { adminSupabase } from '@/backend/config/supabase'
import { ok, serverError } from '@/backend/utils/api-response'
import type { RequestContext } from '@/backend/middleware'
import type { NextRequest } from 'next/server'

async function getProfile(request: NextRequest, ctx: RequestContext) {
  try {
    const db = adminSupabase as any
    const [{ data: profile, error }, { data: bizData }] = await Promise.all([
      db.from('profiles').select('*').eq('id', ctx.auth.userId).single(),
      ctx.businessId
        ? db.from('businesses').select('name, business_vertical_templates(slug)').eq('id', ctx.businessId).single()
        : Promise.resolve({ data: null }),
    ])
    if (error) throw error
    const verticalTemplateSlug = (bizData?.business_vertical_templates as { slug?: string } | null)?.slug ?? null
    return ok({ ...profile, verticalTemplateSlug, businessName: bizData?.name ?? null })
  } catch (err) {
    return serverError('Failed to fetch profile', err)
  }
}

async function patchProfile(request: NextRequest, ctx: RequestContext) {
  try {
    const body = await request.json()
    // Boolean-only self-service fields
    const allowed = ['tour_completed', 'product_update_emails'] as const
    const update: Record<string, unknown> = {}
    for (const key of allowed) {
      if (key in body && typeof body[key] === 'boolean') update[key] = body[key]
    }
    if (Object.keys(update).length === 0) return ok({})
    const { data, error } = await adminSupabase
      .from('profiles')
      .update(update)
      .eq('id', ctx.auth.userId)
      .select('*')
      .single()
    if (error) throw error
    return ok(data)
  } catch (err) {
    return serverError('Failed to update profile', err)
  }
}

export const GET   = withMiddleware(getProfile)
export const PATCH = withMiddleware(patchProfile)
