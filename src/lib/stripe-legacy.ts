/**
 * Read-only access to the previous Stripe account (Delta Wrap, CAD) so
 * billing history from before the move to the TSN account (GBP) still shows.
 *
 * STRIPE_LEGACY_SECRET_KEY should be a restricted read-only key
 * (Invoices, Subscriptions, Customers: Read). When it isn't set, this is a no-op.
 */
import Stripe from 'stripe'

export interface BillingInvoice {
  id: string
  date: number
  amount: number
  currency: string
  status: string | null
  period_start: number
  period_end: number
  invoice_pdf: string | null | undefined
  hosted_invoice_url: string | null | undefined
  description: string | null
}

export function formatInvoice(inv: Stripe.Invoice): BillingInvoice {
  return {
    id:                 inv.id ?? '',
    date:               inv.created,
    amount:             inv.amount_paid || inv.amount_due,
    currency:           inv.currency,
    status:             inv.status,
    period_start:       inv.period_start,
    period_end:         inv.period_end,
    invoice_pdf:        inv.invoice_pdf,
    hosted_invoice_url: inv.hosted_invoice_url,
    description:        inv.lines?.data?.[0]?.description ?? null,
  }
}

const legacyKey = process.env.STRIPE_LEGACY_SECRET_KEY
const legacyStripe = legacyKey ? new Stripe(legacyKey, { apiVersion: '2026-02-25.clover' }) : null

/** Paid invoices for this business on the old Stripe account. Never throws. */
export async function listLegacyInvoices(businessId: string): Promise<BillingInvoice[]> {
  if (!legacyStripe || !/^[0-9a-f-]{36}$/i.test(businessId)) return []
  try {
    // Every POS subscription carries metadata.businessId — find the old customer(s) through it.
    const subs = await legacyStripe.subscriptions.search({
      query: `metadata['businessId']:'${businessId}'`,
      limit: 20,
    })
    const customerIds = [...new Set(subs.data.map(s => (typeof s.customer === 'string' ? s.customer : s.customer.id)))]
    const lists = await Promise.all(
      customerIds.map(customer => legacyStripe.invoices.list({ customer, status: 'paid', limit: 50 })),
    )
    return lists.flatMap(l => l.data).map(formatInvoice)
  } catch (err) {
    console.error('[stripe-legacy] invoice lookup failed:', err instanceof Error ? err.message : err)
    return []
  }
}
