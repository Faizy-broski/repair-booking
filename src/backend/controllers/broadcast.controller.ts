import { NextRequest } from 'next/server'
import { z } from 'zod'
import { BroadcastService, type SystemBroadcast } from '@/backend/services/broadcast.service'
import { AnnouncementEmailService } from '@/backend/services/announcement-email.service'
import { adminSupabase } from '@/backend/config/supabase'
import { type RequestContext } from '@/backend/middleware'
import { ok, created, badRequest, notFound, serverError } from '@/backend/utils/api-response'
import { validateBody } from '@/backend/utils/validate'

const guideStepSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(600).default(''),
  image_url: z.string().url().startsWith('https://').nullable().optional().or(z.literal('').transform(() => null)),
})

const createSchema = z.object({
  type: z.enum(['info', 'warning', 'downtime', 'maintenance', 'feature']).default('info'),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(2000),
  target_scope: z.enum(['all', 'business']).default('all'),
  target_business_id: z.string().uuid().nullable().optional(),
  status: z.enum(['draft', 'active']).default('draft'),
  expires_at: z.string().datetime().nullable().optional(),
  // Feature announcements
  guide: z.array(guideStepSchema).max(8).nullable().optional(),
  cta_label: z.string().trim().max(40).nullable().optional(),
  // In-app path only — blocks external / javascript: links
  cta_url: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&#.-]*$/, 'Must be an in-app path like /repairs').nullable().optional().or(z.literal('').transform(() => null)),
  target_plan_ids: z.array(z.string().uuid()).nullable().optional(),
  target_vertical_ids: z.array(z.string().uuid()).nullable().optional(),
  show_popup: z.boolean().optional(),
  send_email: z.boolean().optional(),
})

const updateSchema = createSchema.partial()

/** Strip feature-only fields from other types so old broadcasts stay as they were. */
function normalise<T extends Partial<z.infer<typeof createSchema>>>(data: T, type: string | undefined): T {
  if (type && type !== 'feature') {
    const { guide, cta_label, cta_url, show_popup, send_email, ...rest } = data // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest as T
  }
  // Empty arrays mean "any"
  if (data.target_plan_ids?.length === 0) data.target_plan_ids = null
  if (data.target_vertical_ids?.length === 0) data.target_vertical_ids = null
  return data
}

/**
 * Runs when a broadcast first goes live (create-as-active, PATCH draft→active, or /publish).
 * Stamps published_at and queues emails; email problems never undo the publish.
 */
async function onFirstPublish(b: SystemBroadcast): Promise<SystemBroadcast> {
  let current = b
  if (!b.published_at) {
    try { current = await BroadcastService.update(b.id, { published_at: new Date().toISOString() } as any) } catch { /* pre-migration */ } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  if (current.type === 'feature' && current.send_email) {
    try {
      await BroadcastService.enqueueEmails(current)
      // Kick off the first batch without blocking the response; cron drains the rest.
      AnnouncementEmailService.processBatch().catch((e) => console.error('[announcements] first batch failed', e))
    } catch (e) {
      console.error('[announcements] enqueue failed', e)
    }
  }
  return current
}

export const BroadcastController = {
  // ── Super-admin handlers ───────────────────────────────────────────────────

  async list(request: NextRequest, ctx: RequestContext) {
    try {
      const url = new URL(request.url)
      const status = url.searchParams.get('status') as 'draft' | 'active' | 'archived' | undefined
      const data = await BroadcastService.listAll(status ?? undefined)
      return ok(data)
    } catch (err) {
      return serverError('Failed to list broadcasts', err)
    }
  },

  async create(request: NextRequest, ctx: RequestContext) {
    const { data, error } = await validateBody(request, createSchema)
    if (error) return error
    try {
      // Guard: business-scoped broadcasts require a target_business_id
      if (data.target_scope === 'business' && !data.target_business_id) {
        return badRequest('target_business_id is required when target_scope is "business"')
      }
      let broadcast = await BroadcastService.create({
        ...normalise(data, data.type),
        created_by: ctx.auth.userId,
        target_business_id: data.target_business_id ?? null,
        expires_at: data.expires_at ?? null,
      } as any) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (broadcast.status === 'active') broadcast = await onFirstPublish(broadcast)
      return created(broadcast)
    } catch (err) {
      return serverError('Failed to create broadcast', err)
    }
  },

  async update(request: NextRequest, ctx: RequestContext, id: string) {
    const { data, error } = await validateBody(request, updateSchema)
    if (error) return error
    try {
      const existing = await BroadcastService.getById(id)
      if (!existing) return notFound('Broadcast not found')

      let broadcast = await BroadcastService.update(id, normalise(data, data.type ?? existing.type) as any) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (existing.status !== 'active' && broadcast.status === 'active') broadcast = await onFirstPublish(broadcast)
      return ok(broadcast)
    } catch (err) {
      return serverError('Failed to update broadcast', err)
    }
  },

  async publish(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const existing = await BroadcastService.getById(id)
      if (!existing) return notFound('Broadcast not found')
      if (existing.status === 'archived') return badRequest('Cannot publish an archived broadcast')

      if (existing.status === 'active') return ok(existing)
      const broadcast = await BroadcastService.update(id, { status: 'active' })
      return ok(await onFirstPublish(broadcast))
    } catch (err) {
      return serverError('Failed to publish broadcast', err)
    }
  },

  async archive(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const existing = await BroadcastService.getById(id)
      if (!existing) return notFound('Broadcast not found')

      const broadcast = await BroadcastService.archive(id)
      return ok(broadcast)
    } catch (err) {
      return serverError('Failed to archive broadcast', err)
    }
  },

  async stats(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      return ok(await BroadcastService.stats(id))
    } catch (err) {
      return serverError('Failed to load stats', err)
    }
  },

  /** Recipient count for an unsaved draft — shown before publishing. */
  async recipientCount(request: NextRequest) {
    const { data, error } = await validateBody(request, updateSchema)
    if (error) return error
    try {
      const recipients = await BroadcastService.resolveRecipients({
        target_scope: data.target_scope ?? 'all',
        target_business_id: data.target_business_id ?? null,
        target_plan_ids: data.target_plan_ids?.length ? data.target_plan_ids : null,
        target_vertical_ids: data.target_vertical_ids?.length ? data.target_vertical_ids : null,
      } as SystemBroadcast)
      return ok({ users: recipients.length, businesses: new Set(recipients.map((r) => r.business_id)).size })
    } catch (err) {
      return serverError('Failed to count recipients', err)
    }
  },

  /** Send the announcement email to the signed-in super admin only. */
  async testEmail(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const b = await BroadcastService.getById(id)
      if (!b) return notFound('Broadcast not found')
      const { data: me } = await (adminSupabase as any).from('profiles').select('email').eq('id', ctx.auth.userId).maybeSingle() // eslint-disable-line @typescript-eslint/no-explicit-any
      if (!me?.email) return badRequest('Your profile has no email address')
      await AnnouncementEmailService.sendTest(b, me.email)
      return ok({ sent: true, to: me.email })
    } catch (err) {
      return serverError('Failed to send test email', err)
    }
  },

  // ── Tenant-facing handlers ─────────────────────────────────────────────────

  /** GET /api/broadcasts — returns active broadcasts for the calling tenant,
   *  plus the IDs this profile has already read (so client can compute unread count).
   *  Both queries run in parallel; intersection computed in JS. */
  async listForTenant(request: NextRequest, ctx: RequestContext) {
    try {
      const [broadcasts, allReadIds] = await Promise.all([
        BroadcastService.listActiveForBusiness(ctx.businessId),
        BroadcastService.getAllReadIdsForUser(ctx.auth.userId),
      ])
      const broadcastIdSet = new Set(broadcasts.map((b) => b.id))
      const readIds = allReadIds.filter((id) => broadcastIdSet.has(id))
      return ok({ broadcasts, readIds })
    } catch (err) {
      return serverError('Failed to fetch broadcasts', err)
    }
  },

  async markRead(request: NextRequest, ctx: RequestContext, id: string) {
    try {
      const body = await request.json().catch(() => ({}))
      await BroadcastService.markRead(id, ctx.auth.userId, body?.cta === true)
      return ok({ marked: true })
    } catch (err) {
      return serverError('Failed to mark broadcast as read', err)
    }
  },

}
