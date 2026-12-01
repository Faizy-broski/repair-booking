'use client'
import { useEffect, useState } from 'react'
import { AlertTriangle, Plus, Minus, ChevronDown, ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { formatCurrency } from '@/lib/utils'
import { useModuleConfigStore } from '@/store/module-config.store'
import { DENOMINATIONS, denomTotal, channelLabel, type ZReport } from '../../_types'

interface SessionStats {
  total_sales: number; repair_sales: number; total_refunds: number; repair_refunds: number
  // Card portion of total_refunds (migration 201) -- total_refunds minus
  // this is the cash portion. See the ZReport type's matching comment.
  card_refunds?: number
  store_credit_sales: number; loyalty_points_sales: number; on_account_sales: number
  repair_cash_sales: number; repair_card_sales: number
  // Repair revenue collected via the Repairs module directly, excluding any
  // repair paid through the POS cart (already inside cash_sales/card_sales
  // below) — combining these gives a correct combined total with no double
  // counting. See Part 11 of the plan / migration 197.
  repair_cash_deposits: number; repair_card_deposits: number
  repair_store_credit_sales: number; repair_loyalty_points_sales: number; repair_other_sales: number
  cash_sales: number; card_sales: number; other_sales: number
  // Riseteck-only: other_sales broken down by individual custom channel
  // (eBay/Deliveroo/Website). Empty for every other business. See Part 12
  // of the plan / migration 198.
  other_sales_breakdown?: Record<string, number>
  cash_in: number; cash_out: number; buyback_out: number
  // Card-tendered portion of cash_in/cash_out (migration 202) -- see the
  // ZReport type's matching comment.
  cash_in_card?: number; cash_out_card?: number
  credit_repayments_cash: number; credit_repayments_total: number
  // Card-side counterpart of credit_repayments_cash/repair_card_refunds --
  // needed alongside card_refunds to compute the expected NET card total
  // (see expectedNetCardTotal below), same way cash_refunds/repair_cash_
  // refunds already do for the cash-only figure.
  credit_repayments_card?: number; repair_card_refunds?: number
  expected_cash: number; opening_float: number; expenses?: number
}

interface Props {
  open: boolean
  onClose: () => void
  zReport: ZReport | null
  sessionProcessing: boolean
  closingDenoms: Record<string, number>
  setClosingDenoms: React.Dispatch<React.SetStateAction<Record<string, number>>>
  closingCardTotal: string
  setClosingCardTotal: (v: string) => void
  closingNote: string
  setClosingNote: (v: string) => void
  handleCloseRegister: () => void
  expectedCash: number | null
  expectedCashLoading: boolean
  // True if Expected Cash changed after this modal was opened (a new sale,
  // repair payment, or cash movement was recorded while staff were counting
  // the drawer) — see Part 10 of the plan.
  expectedCashChangedSinceOpen: boolean
  sessionStats: SessionStats | null
}

export function CloseRegisterModal({
  open, onClose, zReport, sessionProcessing,
  closingDenoms, setClosingDenoms, closingCardTotal, setClosingCardTotal, closingNote, setClosingNote, handleCloseRegister,
  expectedCash, expectedCashLoading, expectedCashChangedSinceOpen, sessionStats,
}: Props) {
  // Riseteck-only: always show one tile per configured custom channel
  // (eBay/Deliveroo/Website), even at £0, instead of switching between a
  // lumped "Other" tile and individual ones depending on whether any were
  // used this shift — consistent and predictable either way. Empty for
  // every other business, which keeps seeing the plain "Other" tile
  // exactly as before. See Part 12 of the plan.
  const customChannels: string[] = useModuleConfigStore().getConfig('pos')?.custom_payment_channels ?? []
  // What the card machine's own settlement SHOULD show once any card
  // refunds this shift have gone through it -- i.e. card sales minus card
  // refunds, not the raw "Card Sales" tile. Told to the user directly here
  // so nobody has to work out (or guess wrong) that a card refund needs to
  // be subtracted before typing this figure in -- entering the gross Card
  // Sales number instead produces a false discrepancy equal to exactly the
  // card refund amount.
  const expectedNetCardTotal = sessionStats
    ? (sessionStats.card_sales ?? 0) + (sessionStats.repair_card_deposits ?? 0) + (sessionStats.credit_repayments_card ?? 0)
      - (sessionStats.card_refunds ?? 0) - (sessionStats.repair_card_refunds ?? 0)
    : null
  // Card Total is taken straight from the card payments recorded in the
  // system — staff only count the cash drawer. Kept in sync (and sent to the
  // close RPC via closingCardTotal) whenever the recorded card figure changes.
  useEffect(() => {
    if (!open || zReport || expectedNetCardTotal === null) return
    const next = expectedNetCardTotal.toFixed(2)
    if (closingCardTotal !== next) setClosingCardTotal(next)
  }, [open, zReport, expectedNetCardTotal, closingCardTotal, setClosingCardTotal])
  const verifiedTotal = denomTotal(closingDenoms) + (parseFloat(closingCardTotal) || 0)
  const difference = expectedCash !== null ? verifiedTotal - expectedCash : null
  const hasDiscrepancy = difference !== null && Math.abs(difference) > 0.01
  const [showBreakdown, setShowBreakdown] = useState(false)
  return (
    <Modal open={open} onClose={onClose} title="End Shift" size={zReport ? 'xl' : showBreakdown ? 'xl' : 'lg'}>
      {zReport ? (
        <div className="space-y-5">
          <p className="-mt-2 text-sm text-on-surface-variant">Register closed successfully. Here&apos;s the summary for this shift.</p>

          {/* Sales breakdown: product vs repair */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Sales Breakdown</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-outline-variant bg-surface p-4">
                <p className="text-xs font-medium text-on-surface-variant">Product Sales</p>
                <p className="mt-1 text-xl font-semibold text-on-surface">{formatCurrency(zReport.total_sales ?? 0)}</p>
              </div>
              <div className="rounded-xl border border-outline-variant bg-surface p-4">
                <p className="text-xs font-medium text-on-surface-variant">Repair Sales</p>
                <p className="mt-1 text-xl font-semibold text-on-surface">{formatCurrency(zReport.repair_sales ?? 0)}</p>
                {(zReport.repair_refunds ?? 0) > 0 && (
                  <p className="mt-0.5 text-xs text-red-600">-{formatCurrency(zReport.repair_refunds ?? 0)} refunded</p>
                )}
              </div>
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                <p className="text-xs font-medium text-primary">Total</p>
                <p className="mt-1 text-xl font-semibold text-primary">
                  {formatCurrency(zReport.grand_total ?? (zReport.total_sales ?? 0) + (zReport.repair_sales ?? 0) - (zReport.repair_refunds ?? 0) - (zReport.total_refunds ?? 0))}
                </p>
              </div>
            </div>
          </div>

          {/* Total cash/card taken this shift, product + repair combined --
              the one figure to check against the till count and the card
              machine's own report. Computed exactly the way Expected Cash
              itself combines these two numbers, so it can never disagree
              with it. See Part 11 of the plan. */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Total Tendered (Product + Repair)</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-teal-300 bg-teal-50 p-4">
                <p className="text-xs font-medium text-teal-700">Total Cash Sales</p>
                <p className="mt-1 text-xl font-semibold text-teal-700">{formatCurrency((zReport.cash_sales ?? 0) + (zReport.repair_cash_deposits ?? 0))}</p>
              </div>
              <div className="rounded-xl border border-sky-300 bg-sky-50 p-4">
                <p className="text-xs font-medium text-sky-700">Total Card Sales</p>
                <p className="mt-1 text-xl font-semibold text-sky-700">{formatCurrency((zReport.card_sales ?? 0) + (zReport.repair_card_deposits ?? 0))}</p>
              </div>
            </div>
          </div>

          {/* Cash flow for the shift */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Cash Flow (Product Sales Only — see Repair Sales Detail below for repair tenders)</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([
                ['Product Cash Sales', zReport.cash_sales ?? 0],
                ['Product Card Sales', zReport.card_sales ?? 0],
                ['Store Credit',   zReport.store_credit_sales ?? 0],
                ['Loyalty Points', zReport.loyalty_points_sales ?? 0],
                // Riseteck-only: always shows eBay/Deliveroo/Website as
                // their own tiles (even at £0) instead of one lumped
                // "Other" tile. Every other business still sees the plain
                // "Other" tile exactly as before. See Part 12 of the plan.
                ...(customChannels.length > 0
                  ? customChannels.map((m) => [channelLabel(m), zReport.other_sales_breakdown?.[m] ?? 0] as [string, number])
                  : [['Other', zReport.other_sales ?? 0] as [string, number]]),
                // Split by tender (migration 201) — previously one combined
                // "Refunds" figure, which couldn't be reconciled against a
                // physical cash count since it silently mixed in whatever
                // was refunded back to card. cash = whatever wasn't card.
                ['Refunds (Cash)', -((zReport.total_refunds ?? 0) - (zReport.card_refunds ?? 0))],
                ['Refunds (Card)', -(zReport.card_refunds ?? 0)],
              ] as [string, number][]).map(([l, v]) => (
                <div key={l} className="rounded-xl border border-outline-variant bg-surface p-3">
                  <p className="text-xs text-on-surface-variant">{l}</p>
                  <p className={`mt-0.5 font-semibold ${l.startsWith('Refunds') && v < 0 ? 'text-red-600' : 'text-on-surface'}`}>{formatCurrency(v)}</p>
                </div>
              ))}
              {(zReport.cash_in ?? 0) > 0 && (
                <div className="rounded-xl border border-green-200 bg-emerald-500/5 p-3">
                  <p className="text-xs text-emerald-700">Cash In</p>
                  <p className="mt-0.5 font-semibold text-emerald-700">+{formatCurrency(zReport.cash_in ?? 0)}</p>
                  <p className="mt-0.5 text-[11px] text-emerald-700">
                    Cash: {formatCurrency((zReport.cash_in ?? 0) - (zReport.cash_in_card ?? 0))} · Card: {formatCurrency(zReport.cash_in_card ?? 0)}
                  </p>
                </div>
              )}
              {(zReport.cash_out ?? 0) > 0 && (
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
                  <p className="text-xs text-orange-700">Cash Out</p>
                  <p className="mt-0.5 font-semibold text-orange-700">-{formatCurrency(zReport.cash_out ?? 0)}</p>
                  <p className="mt-0.5 text-[11px] text-orange-600">
                    Cash: {formatCurrency((zReport.cash_out ?? 0) - (zReport.cash_out_card ?? 0))} · Card: {formatCurrency(zReport.cash_out_card ?? 0)}
                  </p>
                </div>
              )}
              {(zReport.buyback_out ?? 0) > 0 && (
                <div className="rounded-xl border border-pink-200 bg-pink-50 p-3">
                  <p className="text-xs text-pink-700">Buyback</p>
                  <p className="mt-0.5 font-semibold text-pink-700">-{formatCurrency(zReport.buyback_out ?? 0)}</p>
                </div>
              )}
              {(zReport.credit_repayments_cash ?? 0) > 0 && (
                <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3">
                  <p className="text-xs text-cyan-700">Credit Repaid (Cash)</p>
                  <p className="mt-0.5 font-semibold text-cyan-700">+{formatCurrency(zReport.credit_repayments_cash ?? 0)}</p>
                </div>
              )}
              {(zReport.credit_repayments_card ?? 0) > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                  <p className="text-xs text-sky-700">Credit Repaid (Card)</p>
                  <p className="mt-0.5 font-semibold text-sky-700">+{formatCurrency(zReport.credit_repayments_card ?? 0)}</p>
                </div>
              )}
              {(zReport.expenses ?? 0) > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                  <p className="text-xs text-rose-700">Expense</p>
                  <p className="mt-0.5 font-semibold text-rose-700">-{formatCurrency(zReport.expenses ?? 0)}</p>
                </div>
              )}
            </div>
            {(zReport.expenses ?? 0) > 0 && (
              <p className="mt-2 text-xs text-outline italic">Expense reflects business expenses logged for this branch since the shift opened — shown for information only and excluded from the cash reconciliation below (cash-drawer expenses are already captured in Cash Out).</p>
            )}
            {((zReport.cash_in ?? 0) > 0 || (zReport.cash_out ?? 0) > 0) && (
              <p className="mt-2 text-xs text-outline italic">Cash In/Out are manual drawer adjustments for the whole shift — not tied to product or repair sales specifically. Buyback is a subset of Cash Out, shown separately for clarity. The card-tendered portion (shown above) is excluded from Expected Cash below, since it never touched the physical till.</p>
            )}
            {(zReport.credit_repayments_cash ?? 0) > 0 && (
              <p className="mt-1 text-xs text-outline italic">Credit Repaid (Cash) is cash collected today against a balance sold in a prior shift — it affects Expected Cash but is not new revenue this shift.</p>
            )}
          </div>

          {/* Repair sales tender breakdown */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Repair Sales Detail</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([
                ['Cash Sales',         zReport.repair_cash_sales ?? 0],
                ['Card Sales',         zReport.repair_card_sales ?? 0],
                ['Store Credit',       zReport.repair_store_credit_sales ?? 0],
                ['Loyalty Points',     zReport.repair_loyalty_points_sales ?? 0],
                ['Other (pickup etc)', zReport.repair_other_sales ?? 0],
                ['Refunds',            -(zReport.repair_refunds ?? 0)],
              ] as [string, number][]).map(([l, v]) => (
                <div key={l} className="rounded-xl border border-outline-variant bg-surface p-3">
                  <p className="text-xs text-on-surface-variant">{l}</p>
                  <p className={`mt-0.5 font-semibold ${l === 'Refunds' && v < 0 ? 'text-red-600' : 'text-on-surface'}`}>{formatCurrency(v)}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-outline italic">Cash/Card reflects deposits only — pickup payments have no recorded tender yet.</p>
          </div>

          {/* Store credit / loyalty redemption trail for this shift */}
          {(zReport.credit_activity?.length ?? 0) > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-outline">Credit &amp; Loyalty Activity</p>
                <Link href="/credits" className="text-xs font-medium text-primary hover:underline">View Full History</Link>
              </div>
              <div className="divide-y divide-outline-variant rounded-xl border border-outline-variant bg-surface">
                {zReport.credit_activity!.map((entry, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-on-surface">{entry.customer_name || 'Unknown customer'}</p>
                      <p className="text-xs text-on-surface-variant">
                        {entry.type === 'store_credit' ? 'Store Credit' : 'Loyalty Points'} · {entry.reference_type} #{entry.reference_id.slice(-8)}
                      </p>
                    </div>
                    <span className="font-semibold text-on-surface">
                      {entry.type === 'store_credit' ? formatCurrency(entry.amount) : `${entry.amount} pts`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cash drawer reconciliation */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Cash Reconciliation</p>
            <div className="rounded-xl border border-outline-variant bg-surface p-4">
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {([
                  ['Opening Float', zReport.opening_float],
                  ['Expected Cash', zReport.expected_cash],
                  ['Closing Cash',  zReport.closing_cash],
                  ['Card Total',    zReport.closing_card_total],
                ] as [string, number | undefined][]).map(([l, v]) => (
                  <div key={l}>
                    <p className="text-xs text-on-surface-variant">{l}</p>
                    <p className="mt-0.5 font-semibold text-on-surface">{formatCurrency(v ?? 0)}</p>
                  </div>
                ))}
              </div>
              <div className={`mt-4 flex items-center justify-between rounded-xl px-4 py-3 ${(zReport.variance ?? 0) < 0 ? 'bg-red-50' : 'bg-emerald-500/5'}`}>
                <span className={`text-sm font-medium ${(zReport.variance ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>Difference (Over/Short)</span>
                <span className={`text-lg font-bold ${(zReport.variance ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{formatCurrency(zReport.variance ?? 0)}</span>
              </div>
              <p className="mt-2 text-xs text-outline italic">Expected Cash includes both cash and card takings; Closing Cash is what was physically counted and Card Total is what was entered from the card machine&apos;s report. Repair balances collected outside POS aren&apos;t captured with a payment method today, so they&apos;re shown above for information only and excluded here.</p>
              <p className="mt-2 text-xs text-outline">Transactions: {zReport.transaction_count ?? 0}</p>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
            {zReport.session_id && (
              <Link href={`/reports/z-report?session=${zReport.session_id}`} className="sm:flex-1">
                <Button variant="outline" className="w-full">View Full Z-Report</Button>
              </Link>
            )}
            <Button className="sm:flex-1" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-xl bg-amber-500/5 p-3 text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Count the cash drawer by denomination, then end the shift to generate the Z-Report.</span>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-on-surface-variant uppercase tracking-wide">Count Denominations</p>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {DENOMINATIONS.map(d => (
                <div key={d.value} className="flex min-w-0 flex-col gap-1 rounded-xl border border-outline-variant bg-surface p-1.5">
                  <span className="truncate text-[10px] font-bold text-outline uppercase text-center">{d.label}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const v = (closingDenoms[String(d.value)] ?? 0)
                        if (v > 0) setClosingDenoms(prev => ({ ...prev, [String(d.value)]: v - 1 }))
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-surface-container text-on-surface-variant hover:bg-surface-container-high sm:h-6 sm:w-6"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <input
                      type="number" min="0" step="1" placeholder="0"
                      value={closingDenoms[String(d.value)] ?? ''}
                      onChange={e => {
                        const v = parseInt(e.target.value) || 0
                        setClosingDenoms(prev => ({ ...prev, [String(d.value)]: v }))
                      }}
                      className="h-7 w-full min-w-0 bg-transparent text-center text-sm font-bold text-on-surface focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none sm:h-6"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = (closingDenoms[String(d.value)] ?? 0)
                        setClosingDenoms(prev => ({ ...prev, [String(d.value)]: v + 1 }))
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary hover:bg-primary/20 sm:h-6 sm:w-6"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-on-surface-variant uppercase tracking-wide">Card Total</p>
            <input
              type="number" readOnly placeholder="0.00"
              value={closingCardTotal}
              className="h-9 w-full cursor-not-allowed rounded-xl border border-outline-variant bg-surface-container-low px-3 text-sm font-semibold text-on-surface focus:outline-none"
            />
            <p className="mt-1 text-xs text-outline">
              Filled in automatically from the card payments recorded this shift
              (sales + repairs + credit repaid by card{(sessionStats?.card_refunds ?? 0) + (sessionStats?.repair_card_refunds ?? 0) > 0 ? ', minus card refunds' : ''}). Just count the cash drawer above.
            </p>
          </div>

          {sessionStats && (() => {
            // Pure revenue (product + repair, less refunds) — Cash In/Out are
            // manual drawer adjustments, shown as their own tiles instead of
            // being blended into this figure.
            const netSales = (sessionStats.total_sales - sessionStats.total_refunds)
              + (sessionStats.repair_sales - sessionStats.repair_refunds)
            return (
              <div>
                <button
                  type="button"
                  onClick={() => setShowBreakdown(v => !v)}
                  className="flex w-full items-center justify-between rounded-xl border border-outline-variant bg-surface px-3 py-2 text-xs font-semibold uppercase tracking-wide text-on-surface-variant hover:bg-surface-container-low"
                >
                  View Full Breakdown
                  {showBreakdown ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                {showBreakdown && (
                  <div className="mt-2 space-y-4">
                    {/* Sales breakdown: product vs repair */}
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Sales Breakdown</p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="rounded-xl border border-outline-variant bg-surface p-4">
                          <p className="text-xs font-medium text-on-surface-variant">Product Sales</p>
                          <p className="mt-1 text-xl font-semibold text-on-surface">{formatCurrency(sessionStats.total_sales ?? 0)}</p>
                        </div>
                        <div className="rounded-xl border border-outline-variant bg-surface p-4">
                          <p className="text-xs font-medium text-on-surface-variant">Repair Sales</p>
                          <p className="mt-1 text-xl font-semibold text-on-surface">{formatCurrency(sessionStats.repair_sales ?? 0)}</p>
                          {(sessionStats.repair_refunds ?? 0) > 0 && (
                            <p className="mt-0.5 text-xs text-red-600">-{formatCurrency(sessionStats.repair_refunds ?? 0)} refunded</p>
                          )}
                        </div>
                        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                          <p className="text-xs font-medium text-primary">Total</p>
                          <p className="mt-1 text-xl font-semibold text-primary">{formatCurrency(netSales)}</p>
                        </div>
                      </div>
                    </div>

                    {/* Total cash/card taken this shift so far, product +
                        repair combined -- see the post-close view's comment
                        above for why this is computed this specific way. */}
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Total Tendered (Product + Repair)</p>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-teal-300 bg-teal-50 p-4">
                          <p className="text-xs font-medium text-teal-700">Total Cash Sales</p>
                          <p className="mt-1 text-xl font-semibold text-teal-700">{formatCurrency((sessionStats.cash_sales ?? 0) + (sessionStats.repair_cash_deposits ?? 0))}</p>
                        </div>
                        <div className="rounded-xl border border-sky-300 bg-sky-50 p-4">
                          <p className="text-xs font-medium text-sky-700">Total Card Sales</p>
                          <p className="mt-1 text-xl font-semibold text-sky-700">{formatCurrency((sessionStats.card_sales ?? 0) + (sessionStats.repair_card_deposits ?? 0))}</p>
                        </div>
                      </div>
                    </div>

                    {/* Cash flow for the shift so far */}
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Cash Flow (Product Sales Only — see Repair Sales Detail below for repair tenders)</p>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {([
                          ['Product Cash Sales', sessionStats.cash_sales ?? 0],
                          ['Product Card Sales', sessionStats.card_sales ?? 0],
                          ['Store Credit',   sessionStats.store_credit_sales ?? 0],
                          ['Loyalty Points', sessionStats.loyalty_points_sales ?? 0],
                          // Riseteck-only breakdown -- see comment in the
                          // post-close view above.
                          ...(customChannels.length > 0
                            ? customChannels.map((m) => [channelLabel(m), sessionStats.other_sales_breakdown?.[m] ?? 0] as [string, number])
                            : [['Other', sessionStats.other_sales ?? 0] as [string, number]]),
                          // Split by tender (migration 201) — see comment in
                          // the post-close view above.
                          ['Refunds (Cash)', -((sessionStats.total_refunds ?? 0) - (sessionStats.card_refunds ?? 0))],
                          ['Refunds (Card)', -(sessionStats.card_refunds ?? 0)],
                        ] as [string, number][]).map(([l, v]) => (
                          <div key={l} className="rounded-xl border border-outline-variant bg-surface p-3">
                            <p className="text-xs text-on-surface-variant">{l}</p>
                            <p className={`mt-0.5 font-semibold ${l.startsWith('Refunds') && v < 0 ? 'text-red-600' : 'text-on-surface'}`}>{formatCurrency(v)}</p>
                          </div>
                        ))}
                        {(sessionStats.cash_in ?? 0) > 0 && (
                          <div className="rounded-xl border border-green-200 bg-emerald-500/5 p-3">
                            <p className="text-xs text-emerald-700">Cash In</p>
                            <p className="mt-0.5 font-semibold text-emerald-700">+{formatCurrency(sessionStats.cash_in ?? 0)}</p>
                            <p className="mt-0.5 text-[11px] text-emerald-700">
                              Cash: {formatCurrency((sessionStats.cash_in ?? 0) - (sessionStats.cash_in_card ?? 0))} · Card: {formatCurrency(sessionStats.cash_in_card ?? 0)}
                            </p>
                          </div>
                        )}
                        {(sessionStats.cash_out ?? 0) > 0 && (
                          <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
                            <p className="text-xs text-orange-700">Cash Out</p>
                            <p className="mt-0.5 font-semibold text-orange-700">-{formatCurrency(sessionStats.cash_out ?? 0)}</p>
                            <p className="mt-0.5 text-[11px] text-orange-600">
                              Cash: {formatCurrency((sessionStats.cash_out ?? 0) - (sessionStats.cash_out_card ?? 0))} · Card: {formatCurrency(sessionStats.cash_out_card ?? 0)}
                            </p>
                          </div>
                        )}
                        {(sessionStats.buyback_out ?? 0) > 0 && (
                          <div className="rounded-xl border border-pink-200 bg-pink-50 p-3">
                            <p className="text-xs text-pink-700">Buyback</p>
                            <p className="mt-0.5 font-semibold text-pink-700">-{formatCurrency(sessionStats.buyback_out ?? 0)}</p>
                          </div>
                        )}
                        {(sessionStats.credit_repayments_cash ?? 0) > 0 && (
                          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3">
                            <p className="text-xs text-cyan-700">Credit Repaid (Cash)</p>
                            <p className="mt-0.5 font-semibold text-cyan-700">+{formatCurrency(sessionStats.credit_repayments_cash ?? 0)}</p>
                          </div>
                        )}
                        {(sessionStats.credit_repayments_card ?? 0) > 0 && (
                          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                            <p className="text-xs text-sky-700">Credit Repaid (Card)</p>
                            <p className="mt-0.5 font-semibold text-sky-700">+{formatCurrency(sessionStats.credit_repayments_card ?? 0)}</p>
                          </div>
                        )}
                        {(sessionStats.expenses ?? 0) > 0 && (
                          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                            <p className="text-xs text-rose-700">Expense</p>
                            <p className="mt-0.5 font-semibold text-rose-700">-{formatCurrency(sessionStats.expenses ?? 0)}</p>
                          </div>
                        )}
                      </div>
                      {(sessionStats.expenses ?? 0) > 0 && (
                        <p className="mt-2 text-xs text-outline italic">Expense reflects business expenses logged for this branch since the shift opened — shown for information only and excluded from the cash reconciliation below (cash-drawer expenses are already captured in Cash Out).</p>
                      )}
                      {((sessionStats.cash_in ?? 0) > 0 || (sessionStats.cash_out ?? 0) > 0) && (
                        <p className="mt-2 text-xs text-outline italic">Cash In/Out are manual drawer adjustments for the whole shift — not tied to product or repair sales specifically. Buyback is a subset of Cash Out, shown separately for clarity. The card-tendered portion (shown above) is excluded from Expected Cash below, since it never touched the physical till.</p>
                      )}
                      {(sessionStats.credit_repayments_cash ?? 0) > 0 && (
                        <p className="mt-1 text-xs text-outline italic">Credit Repaid (Cash) is cash collected today against a balance sold in a prior shift — it affects Expected Cash but is not new revenue this shift.</p>
                      )}
                      {(sessionStats.credit_repayments_card ?? 0) > 0 && (
                        <p className="mt-1 text-xs text-outline italic">Credit Repaid (Card) is card money collected today against an older credit balance — it is included in the expected card total, so it must appear on your card machine report.</p>
                      )}
                    </div>

                    {/* Repair sales tender breakdown */}
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-outline">Repair Sales Detail</p>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {([
                          ['Cash Sales',         sessionStats.repair_cash_sales ?? 0],
                          ['Card Sales',         sessionStats.repair_card_sales ?? 0],
                          ['Store Credit',       sessionStats.repair_store_credit_sales ?? 0],
                          ['Loyalty Points',     sessionStats.repair_loyalty_points_sales ?? 0],
                          ['Other (pickup etc)', sessionStats.repair_other_sales ?? 0],
                          ['Refunds',            -(sessionStats.repair_refunds ?? 0)],
                        ] as [string, number][]).map(([l, v]) => (
                          <div key={l} className="rounded-xl border border-outline-variant bg-surface p-3">
                            <p className="text-xs text-on-surface-variant">{l}</p>
                            <p className={`mt-0.5 font-semibold ${l === 'Refunds' && v < 0 ? 'text-red-600' : 'text-on-surface'}`}>{formatCurrency(v)}</p>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-outline italic">Cash/Card reflects deposits only — pickup payments have no recorded tender yet.</p>
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          <div className="rounded-xl bg-surface-container-low px-4 py-2.5 text-sm">
            <div className="flex items-center justify-between text-on-surface-variant">
              <span>Expected Cash</span>
              <span className="font-semibold text-on-surface">
                {expectedCashLoading ? 'Calculating…' : formatCurrency(expectedCash ?? 0)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between font-semibold text-on-surface">
              <span>Verified Total</span>
              <span className="text-base">{formatCurrency(verifiedTotal)}</span>
            </div>
            {difference !== null && (
              <div className={`mt-1.5 flex items-center justify-between border-t border-outline-variant pt-1.5 text-sm font-semibold ${difference < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                <span>Difference</span>
                <span>{formatCurrency(difference)}</span>
              </div>
            )}
          </div>
          {expectedCashChangedSinceOpen && (
            <p className="-mt-2 text-xs text-amber-700">
              ⚠ Expected Cash updated since you opened this screen — a new sale, repair payment, or cash movement was recorded while you were counting. The figures above are live and reflect it.
            </p>
          )}

          <div>
            <label className={`mb-1 block text-xs font-medium ${hasDiscrepancy ? 'text-amber-700' : 'text-on-surface-variant'}`}>
              {hasDiscrepancy ? (
                <>
                  Discrepancy Note <span className="text-red-500">*</span>
                  <span className="ml-1 text-amber-600">(difference: {formatCurrency(difference ?? 0)})</span>
                </>
              ) : (
                'Note (optional)'
              )}
            </label>
            <textarea
              rows={2}
              placeholder={hasDiscrepancy ? "Explain the discrepancy (e.g. 'Gave incorrect change on a return')" : 'Add a note about discrepancies or cash counts…'}
              value={closingNote}
              onChange={e => setClosingNote(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none ${
                hasDiscrepancy ? 'border-amber-300 focus:border-amber-500' : 'border-outline-variant focus:border-primary'
              }`}
            />
          </div>

          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
            <Button
              className="flex-1"
              loading={sessionProcessing}
              disabled={hasDiscrepancy && !closingNote.trim()}
              onClick={handleCloseRegister}
            >
              End Shift &amp; Z-Report
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
