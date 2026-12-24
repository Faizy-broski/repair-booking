/**
 * AnnouncementEmailService — sends "new feature" emails from broadcast_email_outbox.
 *
 * - Rows are queued by BroadcastService.enqueueEmails() when a feature is published
 *   (UNIQUE(broadcast_id, email) → nobody gets the same announcement twice).
 * - processBatch() claims pending rows with a conditional update (pending → sending),
 *   so overlapping runs (publish kick-off + cron) never send the same row twice.
 * - A row that fails is retried up to MAX_ATTEMPTS times, then marked failed.
 * - Rows left in 'sending' for > 15 min (process crashed mid-batch) are retried.
 */
import { createHmac, timingSafeEqual } from 'crypto'
import { adminSupabase } from '@/backend/config/supabase'
import { getPlatformTransporter, platformFromAddress } from '@/backend/services/email.service'
import type { SystemBroadcast } from '@/backend/services/broadcast.service'

const db = (table: string): any => (adminSupabase as any).from(table) // eslint-disable-line @typescript-eslint/no-explicit-any

const MAX_ATTEMPTS = 3
const STALE_SENDING_MS = 15 * 60 * 1000
const ROOT_DOMAIN = () => process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'repairbooking.co.uk'
const APP_URL = () => process.env.NEXT_PUBLIC_APP_URL || `https://${ROOT_DOMAIN()}`

function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// ── Unsubscribe token: "{profileId}.{hmac}" ─────────────────────────────────
function unsubSecret(): string {
  const s = process.env.ANNOUNCE_UNSUB_SECRET || process.env.CRON_SECRET
  if (!s) throw new Error('ANNOUNCE_UNSUB_SECRET (or CRON_SECRET) is not set')
  return s
}
function sign(profileId: string): string {
  return createHmac('sha256', unsubSecret()).update(`unsub:${profileId}`).digest('base64url').slice(0, 32)
}
export function unsubscribeToken(profileId: string): string {
  return `${profileId}.${sign(profileId)}`
}
export function verifyUnsubscribeToken(token: string): string | null {
  const [profileId, sig] = token.split('.')
  if (!profileId || !sig || !/^[0-9a-f-]{36}$/i.test(profileId)) return null
  const expected = Buffer.from(sign(profileId))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given) ? profileId : null
}

// ── Email HTML ──────────────────────────────────────────────────────────────
export function buildAnnouncementEmail(b: SystemBroadcast, opts: { subdomain: string | null; profileId: string | null }) {
  const base = opts.subdomain ? `https://${opts.subdomain}.${ROOT_DOMAIN()}` : APP_URL()
  const link = `${base}/whats-new?open=${b.id}`
  const unsubUrl = opts.profileId ? `${APP_URL()}/api/public/unsubscribe-updates?t=${encodeURIComponent(unsubscribeToken(opts.profileId))}` : null
  const steps = (b.guide ?? []).slice(0, 4)
  const hero = steps.find((s) => s.image_url)?.image_url ?? null

  const stepsHtml = steps.length
    ? `<ol style="margin:0 0 24px;padding-left:20px;color:#374151;font-size:14px;line-height:1.6;">
        ${steps.map((s) => `<li style="margin-bottom:8px;"><strong>${esc(s.title)}</strong>${s.body ? `<br/><span style="color:#6B7280;">${esc(s.body)}</span>` : ''}</li>`).join('')}
      </ol>`
    : ''

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f8f9fa;font-family:Arial,sans-serif;">
  <div style="max-width:600px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <div style="background:#008080;padding:28px 40px;text-align:center;">
      <p style="color:rgba(255,255,255,0.85);margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:2px;">NEW IN REPAIRBOOKING</p>
      <h1 style="color:#fff;margin:0;font-size:24px;font-weight:800;">${esc(b.title)}</h1>
    </div>
    ${hero ? `<img src="${esc(hero)}" alt="" style="display:block;width:100%;max-height:320px;object-fit:cover;" />` : ''}
    <div style="padding:32px 40px;">
      <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 20px;white-space:pre-line;">${esc(b.body)}</p>
      ${stepsHtml}
      <div style="text-align:center;">
        <a href="${esc(link)}" style="display:inline-block;background:#008080;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:8px;text-decoration:none;">See what's new →</a>
      </div>
    </div>
    <div style="background:#F9FAFB;border-top:1px solid #F3F4F6;padding:20px 40px;text-align:center;">
      <p style="color:#9CA3AF;font-size:12px;margin:0 0 6px;">© ${new Date().getFullYear()} The Social Nexus Ltd · <a href="https://${ROOT_DOMAIN()}" style="color:#9CA3AF;">repairbooking.co.uk</a></p>
      ${unsubUrl ? `<p style="color:#9CA3AF;font-size:12px;margin:0;">You're receiving this because you use RepairBooking. <a href="${esc(unsubUrl)}" style="color:#9CA3AF;">Unsubscribe from product updates</a></p>` : ''}
    </div>
  </div>
</body></html>`

  return { subject: `New: ${b.title}`, html, unsubUrl }
}

export const AnnouncementEmailService = {
  /** Send one test copy (not logged in the outbox). */
  async sendTest(b: SystemBroadcast, to: string) {
    const { subject, html } = buildAnnouncementEmail(b, { subdomain: null, profileId: null })
    const transport = await getPlatformTransporter()
    await transport.sendMail({ from: platformFromAddress('RepairBooking'), to, subject: `[Test] ${subject}`, html })
  },

  async processBatch(limit = Number(process.env.ANNOUNCE_EMAIL_BATCH) || 40) {
    // Recover rows stuck in 'sending' from a crashed run
    await db('broadcast_email_outbox')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('status', 'sending')
      .lt('updated_at', new Date(Date.now() - STALE_SENDING_MS).toISOString())

    const { data: candidates, error } = await db('broadcast_email_outbox')
      .select('id')
      .eq('status', 'pending')
      .order('created_at')
      .limit(limit)
    if (error) throw error
    if (!candidates?.length) return { sent: 0, failed: 0, skipped: 0 }

    // Claim: only rows still pending flip to sending (concurrency guard)
    const { data: claimed, error: claimErr } = await db('broadcast_email_outbox')
      .update({ status: 'sending', updated_at: new Date().toISOString() })
      .in('id', candidates.map((c: { id: string }) => c.id))
      .eq('status', 'pending')
      .select('id, broadcast_id, profile_id, business_id, email, attempts')
    if (claimErr) throw claimErr
    if (!claimed?.length) return { sent: 0, failed: 0, skipped: 0 }

    const broadcastIds = [...new Set(claimed.map((r: { broadcast_id: string }) => r.broadcast_id))]
    const businessIds = [...new Set(claimed.map((r: { business_id: string | null }) => r.business_id).filter(Boolean))]
    const [{ data: broadcasts }, { data: businesses }] = await Promise.all([
      db('system_broadcasts').select('*').in('id', broadcastIds),
      businessIds.length ? db('businesses').select('id, subdomain').in('id', businessIds) : Promise.resolve({ data: [] }),
    ])
    const bMap = new Map<string, SystemBroadcast>((broadcasts ?? []).map((b: SystemBroadcast) => [b.id, b]))
    const subMap = new Map<string, string>((businesses ?? []).map((x: { id: string; subdomain: string }) => [x.id, x.subdomain]))

    const transport = await getPlatformTransporter()
    const from = platformFromAddress('RepairBooking')
    let sent = 0, failed = 0, skipped = 0

    for (const row of claimed) {
      const b = bMap.get(row.broadcast_id)
      const now = new Date().toISOString()
      // Archived/withdrawn before sending → don't email
      if (!b || b.status !== 'active') {
        await db('broadcast_email_outbox').update({ status: 'skipped', updated_at: now }).eq('id', row.id)
        skipped++
        continue
      }
      try {
        const { subject, html, unsubUrl } = buildAnnouncementEmail(b, { subdomain: subMap.get(row.business_id) ?? null, profileId: row.profile_id })
        await transport.sendMail({
          from,
          to: row.email,
          subject,
          html,
          headers: unsubUrl ? { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
        })
        await db('broadcast_email_outbox').update({ status: 'sent', sent_at: now, attempts: row.attempts + 1, last_error: null, updated_at: now }).eq('id', row.id)
        sent++
      } catch (err) {
        const attempts = row.attempts + 1
        await db('broadcast_email_outbox').update({
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          attempts,
          last_error: String((err as Error)?.message ?? err).slice(0, 500),
          updated_at: now,
        }).eq('id', row.id)
        failed++
      }
      // Gentle pacing for SMTP providers
      await new Promise((r) => setTimeout(r, 150))
    }
    return { sent, failed, skipped }
  },
}
