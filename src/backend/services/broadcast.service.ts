import { adminSupabase } from '@/backend/config/supabase'

export type BroadcastType = 'info' | 'warning' | 'downtime' | 'maintenance' | 'feature'
export type BroadcastStatus = 'draft' | 'active' | 'archived'

export interface GuideStep {
  title: string
  body: string
  image_url?: string | null
}

export interface SystemBroadcast {
  id: string
  created_by: string
  type: BroadcastType
  title: string
  body: string
  target_scope: 'all' | 'business'
  target_business_id: string | null
  status: BroadcastStatus
  expires_at: string | null
  created_at: string
  updated_at: string
  // Feature announcements (migration 219) — optional so older rows / pre-migration reads still type-check
  guide?: GuideStep[] | null
  cta_label?: string | null
  cta_url?: string | null
  target_plan_ids?: string[] | null
  target_vertical_ids?: string[] | null
  show_popup?: boolean
  send_email?: boolean
  published_at?: string | null
}

export interface BroadcastRecipient {
  profile_id: string
  business_id: string
  email: string
}

const db = (table: string): any => (adminSupabase as any).from(table) // eslint-disable-line @typescript-eslint/no-explicit-any

/** Plan / business-type targeting. Empty or null arrays mean "any". */
export function matchesTargeting(
  b: Pick<SystemBroadcast, 'target_plan_ids' | 'target_vertical_ids'>,
  planId: string | null,
  verticalId: string | null,
): boolean {
  if (b.target_plan_ids?.length && (!planId || !b.target_plan_ids.includes(planId))) return false
  if (b.target_vertical_ids?.length && (!verticalId || !b.target_vertical_ids.includes(verticalId))) return false
  return true
}

/** Businesses created before business types existed have no vertical_template_id —
 *  they're all repair shops, so they count as "Repair Shop" for targeting. Cached per process. */
let repairShopIdPromise: Promise<string | null> | null = null
function repairShopVerticalId(): Promise<string | null> {
  repairShopIdPromise ??= db('business_vertical_templates').select('id').eq('slug', 'repair-shop').maybeSingle()
    .then(({ data }: { data: { id: string } | null }) => data?.id ?? null)
    .catch(() => { repairShopIdPromise = null; return null })
  return repairShopIdPromise!
}

/** Latest subscription plan + business type for one business. */
async function businessTargetingInfo(businessId: string): Promise<{ planId: string | null; verticalId: string | null }> {
  const [{ data: sub }, { data: biz }, repairShopId] = await Promise.all([
    db('subscriptions').select('plan_id').eq('business_id', businessId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db('businesses').select('vertical_template_id').eq('id', businessId).maybeSingle(),
    repairShopVerticalId(),
  ])
  return { planId: sub?.plan_id ?? null, verticalId: biz?.vertical_template_id ?? repairShopId }
}

export const BroadcastService = {
  /** Super-admin: list all broadcasts with optional status filter */
  async listAll(status?: BroadcastStatus): Promise<SystemBroadcast[]> {
    let query = db('system_broadcasts')
      .select('*')
      .order('created_at', { ascending: false })

    if (status) query = query.eq('status', status)

    const { data, error } = await query
    if (error) throw error
    return (data ?? []) as SystemBroadcast[]
  },

  /** Tenant-facing: active broadcasts relevant to a given business, not expired */
  async listActiveForBusiness(businessId: string): Promise<SystemBroadcast[]> {
    const now = new Date().toISOString()
    const [{ data, error }, info] = await Promise.all([
      db('system_broadcasts')
        .select('*')
        .eq('status', 'active')
        .or(`target_scope.eq.all,target_business_id.eq.${businessId}`)
        .or(`expires_at.is.null,expires_at.gt.${now}`)
        .order('created_at', { ascending: false }),
      businessTargetingInfo(businessId),
    ])

    if (error) throw error
    // Plan / business-type targeting applies to "all" broadcasts; a single-business one always matches.
    return ((data ?? []) as SystemBroadcast[]).filter(
      (b) => b.target_scope === 'business' || matchesTargeting(b, info.planId, info.verticalId)
    )
  },

  /** Everyone who should get the email: active users with an email + opted in, in matching, non-suspended businesses. */
  async resolveRecipients(b: SystemBroadcast): Promise<BroadcastRecipient[]> {
    let bizQuery = db('businesses').select('id, vertical_template_id').eq('is_suspended', false)
    if (b.target_scope === 'business' && b.target_business_id) bizQuery = bizQuery.eq('id', b.target_business_id)
    const { data: businesses, error: bizErr } = await bizQuery
    if (bizErr) throw bizErr

    let bizIds: string[] = (businesses ?? []).map((x: { id: string }) => x.id)
    if (b.target_scope === 'all' && (b.target_plan_ids?.length || b.target_vertical_ids?.length)) {
      // Latest subscription per business → plan
      const { data: subs } = await db('subscriptions').select('business_id, plan_id, created_at').in('business_id', bizIds).order('created_at', { ascending: false })
      const planOf = new Map<string, string>()
      for (const s of subs ?? []) if (!planOf.has(s.business_id)) planOf.set(s.business_id, s.plan_id)
      const repairShopId = await repairShopVerticalId()
      const verticalOf = new Map<string, string | null>((businesses ?? []).map((x: { id: string; vertical_template_id: string | null }) => [x.id, x.vertical_template_id ?? repairShopId]))
      bizIds = bizIds.filter((id) => matchesTargeting(b, planOf.get(id) ?? null, verticalOf.get(id) ?? null))
    }
    if (bizIds.length === 0) return []

    const out: BroadcastRecipient[] = []
    const seen = new Set<string>()
    // Chunk the IN list to keep URLs short
    for (let i = 0; i < bizIds.length; i += 100) {
      const { data: profiles, error } = await db('profiles')
        .select('id, business_id, email, is_active, product_update_emails')
        .in('business_id', bizIds.slice(i, i + 100))
        .not('email', 'is', null)
      if (error) throw error
      for (const p of profiles ?? []) {
        const email = String(p.email ?? '').trim().toLowerCase()
        if (!email || p.is_active === false || p.product_update_emails === false || seen.has(email)) continue
        seen.add(email)
        out.push({ profile_id: p.id, business_id: p.business_id, email })
      }
    }
    return out
  },

  /** Queue the email for every recipient. Safe to call twice — UNIQUE(broadcast_id, email). */
  async enqueueEmails(b: SystemBroadcast): Promise<number> {
    const recipients = await BroadcastService.resolveRecipients(b)
    for (let i = 0; i < recipients.length; i += 500) {
      const rows = recipients.slice(i, i + 500).map((r) => ({ broadcast_id: b.id, ...r }))
      const { error } = await db('broadcast_email_outbox').upsert(rows, { onConflict: 'broadcast_id,email', ignoreDuplicates: true })
      if (error) throw error
    }
    return recipients.length
  },

  /** Seen / clicked / email counts for the super-admin list. */
  async stats(id: string) {
    const count = async (q: any) => (await q).count ?? 0 // eslint-disable-line @typescript-eslint/no-explicit-any
    const outbox = (status: string) => count(db('broadcast_email_outbox').select('id', { count: 'exact', head: true }).eq('broadcast_id', id).eq('status', status))
    const [seen, clicked, sent, pending, sending, failed] = await Promise.all([
      count(db('broadcast_reads').select('broadcast_id', { count: 'exact', head: true }).eq('broadcast_id', id)),
      count(db('broadcast_reads').select('broadcast_id', { count: 'exact', head: true }).eq('broadcast_id', id).not('cta_clicked_at', 'is', null)),
      outbox('sent'), outbox('pending'), outbox('sending'), outbox('failed'),
    ])
    return { seen, clicked, emails: { sent, pending: pending + sending, failed } }
  },

  async getById(id: string): Promise<SystemBroadcast | null> {
    const { data, error } = await db('system_broadcasts')
      .select('*')
      .eq('id', id)
      .single()
    if (error) return null
    return data as SystemBroadcast
  },

  async create(payload: Partial<SystemBroadcast> & Record<string, unknown>): Promise<SystemBroadcast> {
    const { data, error } = await db('system_broadcasts')
      .insert({ ...payload, updated_at: new Date().toISOString() })
      .select()
      .single()
    if (error) throw error
    return data as SystemBroadcast
  },

  async update(id: string, payload: Partial<SystemBroadcast> & Record<string, unknown>): Promise<SystemBroadcast> {
    const { data, error } = await db('system_broadcasts')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error
    return data as SystemBroadcast
  },

  /** Publish a draft — triggers Realtime UPDATE event to all connected tenants */
  async publish(id: string): Promise<SystemBroadcast> {
    return BroadcastService.update(id, { status: 'active', published_at: new Date().toISOString() } as any) // eslint-disable-line @typescript-eslint/no-explicit-any
  },

  async archive(id: string): Promise<SystemBroadcast> {
    return BroadcastService.update(id, { status: 'archived' })
  },

  /** Mark a broadcast read for a profile — upserts to avoid duplicates */
  async markRead(broadcastId: string, profileId: string, ctaClicked = false): Promise<void> {
    const now = new Date().toISOString()
    const row: Record<string, string> = { broadcast_id: broadcastId, profile_id: profileId, read_at: now }
    if (ctaClicked) row.cta_clicked_at = now
    const { error } = await db('broadcast_reads').upsert(row, { onConflict: 'broadcast_id,profile_id' })
    if (error) throw error
  },

  /** Get set of broadcast IDs already read by this profile */
  async getReadIds(profileId: string, broadcastIds: string[]): Promise<string[]> {
    if (broadcastIds.length === 0) return []
    const { data, error } = await db('broadcast_reads')
      .select('broadcast_id')
      .eq('profile_id', profileId)
      .in('broadcast_id', broadcastIds)
    if (error) throw error
    return (data ?? []).map((r: { broadcast_id: string }) => r.broadcast_id)
  },

  /** All broadcast IDs read by this profile (no broadcast-list filter needed) */
  async getAllReadIdsForUser(profileId: string): Promise<string[]> {
    const { data, error } = await db('broadcast_reads')
      .select('broadcast_id')
      .eq('profile_id', profileId)
    if (error) throw error
    return (data ?? []).map((r: { broadcast_id: string }) => r.broadcast_id)
  },
}
