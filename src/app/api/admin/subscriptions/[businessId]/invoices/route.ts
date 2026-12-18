import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { listLegacyInvoices, formatInvoice } from '@/lib/stripe-legacy'
import { withMiddleware } from '@/backend/middleware'
import type { RequestContext } from '@/backend/middleware'
import { createAdminClient } from '@/backend/config/supabase'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
  apiVersion: '2026-02-25.clover' as any,
})

async function handler(
  _request: NextRequest,
  _ctx: RequestContext,
  routeCtx: { params: Promise<{ businessId: string }> }
) {
  const { businessId } = await routeCtx.params

  const supabase = createAdminClient()

  const { data: business, error: bizErr } = await (supabase as any)
    .from('businesses')
    .select('stripe_customer_id, name')
    .eq('id', businessId)
    .single()

  if (bizErr || !business) {
    return NextResponse.json({ error: 'Business not found' }, { status: 404 })
  }

  let stripeCustomerId: string | null = business.stripe_customer_id ?? null

  if (!stripeCustomerId) {
    const { data: sub } = await (supabase as any)
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    stripeCustomerId = sub?.stripe_customer_id ?? null
  }

  try {
    // Current account (TSN) + read-only history from the previous account (Delta Wrap)
    const [paid, open, legacy] = await Promise.all([
      stripeCustomerId ? stripe.invoices.list({ customer: stripeCustomerId, limit: 24, status: 'paid' }) : { data: [] as Stripe.Invoice[] },
      stripeCustomerId ? stripe.invoices.list({ customer: stripeCustomerId, limit: 5,  status: 'open' }) : { data: [] as Stripe.Invoice[] },
      listLegacyInvoices(businessId),
    ])

    const seen = new Set<string>()
    const formatted = [...paid.data, ...open.data].map(formatInvoice).concat(legacy)
      .filter(inv => (seen.has(inv.id) ? false : (seen.add(inv.id), true)))
      .sort((a, b) => b.date - a.date)

    return NextResponse.json({ data: formatted })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Stripe error'
    console.error('[admin/subscriptions/invoices]', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export const GET = withMiddleware(handler, { requiredRole: 'super_admin', skipTenant: true })
