/**
 * Billing history from the previous Stripe account (Delta Wrap, CAD), kept so
 * clients still see their old payments after moving to the TSN account (GBP).
 *
 * The old account no longer bills POS clients, so its paid invoices are fixed —
 * they were exported once into src/data/legacy-stripe-invoices.json (keyed by
 * businessId). No key or call to the old account is needed.
 */
import type Stripe from 'stripe'
import legacyInvoices from '@/data/legacy-stripe-invoices.json'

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

/** Paid invoices this business had on the old Stripe account. */
export async function listLegacyInvoices(businessId: string): Promise<BillingInvoice[]> {
  return (legacyInvoices as Record<string, BillingInvoice[]>)[businessId] ?? []
}
