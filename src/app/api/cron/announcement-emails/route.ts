/**
 * GET /api/cron/announcement-emails
 *
 * EVERY 5 MINUTES. Drains broadcast_email_outbox (feature announcement emails).
 * Safe to run as often as you like — rows are claimed before sending and each
 * address gets an announcement at most once.
 *
 * Security: fails closed — requires CRON_SECRET via x-cron-secret header or ?secret=.
 */
import { NextRequest, NextResponse } from 'next/server'
import { AnnouncementEmailService } from '@/backend/services/announcement-email.service'

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[cron/announcement-emails] CRON_SECRET is not set — refusing all requests')
    return NextResponse.json({ error: 'Server misconfigured: CRON_SECRET is not set' }, { status: 500 })
  }
  const provided = req.headers.get('x-cron-secret') ?? req.nextUrl.searchParams.get('secret')
  if (provided !== secret) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    // A few batches per run so a large send finishes in reasonable time
    const total = { sent: 0, failed: 0, skipped: 0 }
    for (let i = 0; i < 5; i++) {
      const r = await AnnouncementEmailService.processBatch()
      total.sent += r.sent; total.failed += r.failed; total.skipped += r.skipped
      if (r.sent + r.failed + r.skipped === 0) break
    }
    return NextResponse.json({ ok: true, ...total })
  } catch (err) {
    console.error('[cron/announcement-emails]', err)
    return NextResponse.json({ error: 'Failed to process announcement emails' }, { status: 500 })
  }
}
