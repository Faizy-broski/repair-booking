/**
 * /api/public/unsubscribe-updates?t={profileId}.{hmac}
 * GET  — link in the email footer → turns off product update emails, shows a confirmation page.
 * POST — RFC 8058 one-click unsubscribe (List-Unsubscribe-Post) from mail clients.
 */
import { NextRequest, NextResponse } from 'next/server'
import { adminSupabase } from '@/backend/config/supabase'
import { rateLimitMiddleware } from '@/backend/middleware/rate-limit.middleware'
import { verifyUnsubscribeToken } from '@/backend/services/announcement-email.service'

async function unsubscribe(request: NextRequest): Promise<{ ok: boolean; res?: NextResponse }> {
  const limited = await rateLimitMiddleware(request, { limit: 20, windowMs: 60_000, prefix: 'unsub-updates' })
  if (limited) return { ok: false, res: limited }
  const token = request.nextUrl.searchParams.get('t') ?? ''
  let profileId: string | null = null
  try { profileId = verifyUnsubscribeToken(token) } catch { profileId = null }
  if (!profileId) return { ok: false }
  const { error } = await (adminSupabase as any).from('profiles').update({ product_update_emails: false }).eq('id', profileId) // eslint-disable-line @typescript-eslint/no-explicit-any
  return { ok: !error }
}

function page(title: string, text: string, status = 200) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;font-family:Arial,sans-serif;background:#f8f9fa;display:flex;min-height:100vh;align-items:center;justify-content:center;">
<div style="max-width:420px;margin:24px;background:#fff;border-radius:12px;padding:32px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<h1 style="font-size:20px;color:#111827;margin:0 0 8px;">${title}</h1><p style="color:#6B7280;font-size:14px;line-height:1.6;margin:0;">${text}</p></div></body></html>`
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' } })
}

export async function GET(request: NextRequest) {
  const r = await unsubscribe(request)
  if (r.res) return r.res
  return r.ok
    ? page("You're unsubscribed", "You won't receive product update emails from RepairBooking any more. You can switch them back on in Account settings.")
    : page('Link not valid', 'This unsubscribe link is invalid or has expired.', 400)
}

export async function POST(request: NextRequest) {
  const r = await unsubscribe(request)
  if (r.res) return r.res
  return NextResponse.json({ ok: r.ok }, { status: r.ok ? 200 : 400 })
}
