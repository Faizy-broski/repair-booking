'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Wrench, ShoppingBag, ChevronLeft, ChevronRight, ArrowDownLeft, ArrowUpRight, Lock } from 'lucide-react'
import { useAuthStore } from '@/store/auth.store'
import { usePosStore } from '@/store/pos.store'
import { formatCurrency } from '@/lib/utils'
import { usePinPrompt } from '@/components/ui/pin-prompt'
import { useModuleConfigStore } from '@/store/module-config.store'
import { channelLabel, type RegisterSession, type ZReport } from './_types'

import { Button } from '@/components/ui/button'
import { RegisterGate } from './_components/register-gate'
import { CartPanel } from './_components/cart-panel'
import { RepairsTab } from './_components/repairs-tab'
import { ProductsTab } from './_components/products-tab'
import { CloseRegisterModal } from './_components/modals/close-register-modal'
import { CashMovementModal, type BuybackPayload } from './_components/modals/cash-movement-modal'
import { useHidScanner } from '@/hooks/use-hid-scanner'
import { useRealtime } from '@/hooks/use-realtime'

import { toast } from 'sonner'
import type { Product } from '@/types/database'

type PosTab = 'repairs' | 'products'

export default function PosPage() {
  const { activeBranch, profile, verticalTemplateSlug } = useAuthStore()

  const isRetail = verticalTemplateSlug === 'retail-store'
  const TABS: { key: PosTab; label: string; icon: React.ReactNode }[] = [
    { key: 'products', label: 'Products', icon: <ShoppingBag className="h-4 w-4" /> },
    ...(!isRetail ? [{ key: 'repairs' as PosTab, label: 'Repairs', icon: <Wrench className="h-4 w-4" /> }] : []),
  ]
  const pos = usePosStore()
  const { PinModal } = usePinPrompt()
  // Riseteck-only: custom split-payment channels (eBay/Deliveroo/Website).
  // Empty for every other business. See Part 12 of the plan.
  const customChannels: string[] = useModuleConfigStore().getConfig('pos')?.custom_payment_channels ?? []

  // ── Tab ───────────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<PosTab>('products')
  const [mobileView, setMobileView] = useState<'browse' | 'cart'>('browse')

  // ── Register session ──────────────────────────────────────────────────────────
  // Skip session loading when POS shift management is disabled for this branch
  const shiftRequired = activeBranch?.pos_require_shift !== false
  const [sessionLoading, setSessionLoading] = useState(shiftRequired && !pos.sessionLoaded)
  const [sessionProcessing, setSessionProcessing] = useState(false)
  const [joinShiftOpen, setJoinShiftOpen] = useState(false)
  const [prevClosingBalance, setPrevClosingBalance] = useState<number | null>(null)

  // Refs to avoid stale closure deps in fetchSession without re-creating it on every store change
  const activeBranchRef = useRef(activeBranch)
  const profileRef = useRef(profile)
  const fetchAbortRef = useRef<AbortController | null>(null)
  const openingInFlight = useRef(false)
  useEffect(() => { activeBranchRef.current = activeBranch }, [activeBranch])
  useEffect(() => { profileRef.current = profile }, [profile])

  // ── Opening denomination counting ─────────────────────────────────────────────
  const [openingFloat, setOpeningFloat] = useState('')
  const [openingDenoms, setOpeningDenoms] = useState<Record<string, number>>({})
  const [openingNote, setOpeningNote] = useState('')

  // ── Close register modal ──────────────────────────────────────────────────────
  const [closeRegisterModal, setCloseRegisterModal] = useState(false)
  const [closingDenoms, setClosingDenoms] = useState<Record<string, number>>({})
  const [closingCardTotal, setClosingCardTotal] = useState('')
  const [closingNote, setClosingNote] = useState('')
  const [zReport, setZReport] = useState<ZReport | null>(null)
  const [expectedCash, setExpectedCash] = useState<number | null>(null)
  // Captures Expected Cash the instant the modal opens, so we can tell staff
  // if it moved (a new sale/repair/cash movement landed) while they were
  // counting the drawer — see Part 10: the modal used to fetch this once and
  // never again, so the number on screen could silently go stale for as long
  // as counting a full drawer takes.
  const expectedCashAtOpenRef = useRef<number | null>(null)
  const [expectedCashChangedSinceOpen, setExpectedCashChangedSinceOpen] = useState(false)

  // ── Live session stats (net sales / repair / product / credit / cash in-out) ──
  const [sessionStats, setSessionStats] = useState<{
    total_sales: number; repair_sales: number; total_refunds: number; repair_refunds: number
    store_credit_sales: number; loyalty_points_sales: number; on_account_sales: number
    repair_cash_sales: number; repair_card_sales: number
    repair_cash_deposits: number; repair_card_deposits: number
    repair_store_credit_sales: number; repair_loyalty_points_sales: number; repair_other_sales: number
    cash_sales: number; card_sales: number; other_sales: number
    // Riseteck-only: other_sales broken down by individual custom channel
    // (eBay/Deliveroo/Website) — empty for every other business.
    other_sales_breakdown?: Record<string, number>
    cash_in: number; cash_out: number; buyback_out: number
    credit_repayments_cash: number; credit_repayments_total: number
    credit_repayments_card?: number
    expected_cash: number; opening_float: number; expenses?: number
    // Card portion of total_refunds/repair_refunds (migration 201) — used to
    // derive a cash-only drawer figure below, since Expected Cash itself is
    // deliberately a combined cash+card number (migration 190) and can't be
    // reconciled against a physical cash count on its own.
    card_refunds?: number; repair_cash_refunds?: number; repair_card_refunds?: number
    // Card-tendered portion of cash_in/cash_out (migration 202) — a cash
    // movement can be logged as paid via card/bank instead of physically
    // moving till cash, so this must be subtracted out for the same reason
    // card_refunds is above. Already returned by the RPC (report.service.ts
    // previewExpectedCash spreads it through); just wasn't declared here.
    cash_in_card?: number; cash_out_card?: number
  } | null>(null)

  const fetchSessionStats = useCallback(async (sessionId: string) => {
    try {
      const res = await fetch(`/api/pos/session/${sessionId}/expected-cash`)
      if (!res.ok) return
      const j = await res.json()
      if (j.data) setSessionStats(j.data)
    } catch { /* best-effort — live stats aren't critical path */ }
  }, [])

  useEffect(() => {
    if (!pos.session) { setSessionStats(null); return }
    const sessionId = pos.session.id
    fetchSessionStats(sessionId)
    // Background refresh only while the till is actually on screen: a hidden
    // POS tab used to poll this aggregate every 30s all day. Sales/refunds
    // already trigger refreshSessionStats directly, so 60s is plenty, and
    // coming back to the tab refreshes immediately.
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchSessionStats(sessionId)
    }, 60000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchSessionStats(sessionId)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [pos.session, fetchSessionStats])

  const refreshSessionStats = useCallback(() => {
    if (pos.session) fetchSessionStats(pos.session.id)
  }, [pos.session, fetchSessionStats])

  // Keep `expectedCash` in lockstep with sessionStats (already live — 30s
  // poll + realtime push on sales/repairs/cash_movements above) instead of
  // the old one-shot fetch taken only when the Close Register modal opened.
  // If it moves while the modal is open, flag it so staff know their count
  // may already be stale rather than silently disagreeing with the server.
  useEffect(() => {
    const next = sessionStats?.expected_cash ?? null
    setExpectedCash(next)
    if (
      closeRegisterModal &&
      expectedCashAtOpenRef.current !== null &&
      next !== null &&
      Math.abs(next - expectedCashAtOpenRef.current) > 0.01
    ) {
      setExpectedCashChangedSinceOpen(true)
    }
  }, [sessionStats, closeRegisterModal])

  useRealtime({ table: 'sales', filterColumn: 'branch_id', filterValue: activeBranch?.id, onInsert: refreshSessionStats, onUpdate: refreshSessionStats })
  useRealtime({ table: 'repairs', filterColumn: 'branch_id', filterValue: activeBranch?.id, onInsert: refreshSessionStats, onUpdate: refreshSessionStats })
  useRealtime({ table: 'cash_movements', filterColumn: 'branch_id', filterValue: activeBranch?.id, onInsert: refreshSessionStats })

  // ── Live stats bar horizontal scroll affordance ───────────────────────────────
  // The stats row (Net Sales…Expected Cash) overflows on most screens with no
  // visible scrollbar (hidden by design for a cleaner look) — without this,
  // there's no indication cards like Refunds/Cash In/Expected Cash exist off
  // to the right, so staff never discover they can scroll to see them.
  const statsScrollRef = useRef<HTMLDivElement>(null)
  const [statsCanScrollLeft, setStatsCanScrollLeft] = useState(false)
  const [statsCanScrollRight, setStatsCanScrollRight] = useState(false)

  const updateStatsScrollState = useCallback(() => {
    const el = statsScrollRef.current
    if (!el) return
    setStatsCanScrollLeft(el.scrollLeft > 4)
    setStatsCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4)
  }, [])

  function scrollStatsBy(delta: number) {
    statsScrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }

  useEffect(() => {
    if (!statsScrollRef.current) return
    updateStatsScrollState()
    window.addEventListener('resize', updateStatsScrollState)
    return () => window.removeEventListener('resize', updateStatsScrollState)
    // Re-run whenever the tile set changes (session opens/closes, custom
    // channels/expense tile appear) — scrollWidth depends on how many tiles
    // are actually rendered, so mount-only would miss changes to that count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionStats, updateStatsScrollState])

  // ── Cash In/Out modal ─────────────────────────────────────────────────────────
  const [cashMovementOpen, setCashMovementOpen] = useState(false)
  const [cashMovementType, setCashMovementType] = useState<'cash_in' | 'cash_out'>('cash_in')
  const [cashMovementAmount, setCashMovementAmount] = useState('')
  const [cashMovementNotes, setCashMovementNotes] = useState('')
  const [cashMovementSaving, setCashMovementSaving] = useState(false)
  // Cash vs Card — how the money actually moved (e.g. a cash-out paid via
  // card/bank instead of physically taken from the till). Defaults to cash
  // so existing behavior is unchanged unless the cashier explicitly picks Card.
  const [cashMovementPaymentType, setCashMovementPaymentType] = useState<'cash' | 'card'>('cash')



  // ── Session fetch ─────────────────────────────────────────────────────────────

  // fetchSession has stable [] deps — reads branch/profile from refs, store via getState().
  // This prevents the useEffect from firing on every Zustand store update (cart changes, etc.)
  // and eliminates the spurious "Loading session..." flash the user sees as a "reload".
  const fetchSession = useCallback(async () => {
    const branch = activeBranchRef.current
    const user = profileRef.current
    if (!branch) return

    fetchAbortRef.current?.abort()
    const ctrl = new AbortController()
    fetchAbortRef.current = ctrl

    const store = usePosStore.getState()
    if (!store.sessionLoaded) setSessionLoading(true)

    try {
      const [sessionRes, prevRes] = await Promise.all([
        fetch(`/api/pos/session?branch_id=${branch.id}`, { signal: ctrl.signal }),
        fetch(`/api/reports?branch_id=${branch.id}&type=sessions&from=${new Date(Date.now() - 7 * 86400000).toISOString()}&to=${new Date().toISOString()}`, { signal: ctrl.signal }),
      ])
      if (sessionRes.ok) {
        const j = await sessionRes.json()
        const s = j.data ?? null
        store.setExistingSession(s)
        if (s && user) {
          const members: Array<{ profile_id: string }> = s.register_session_members ?? []
          const isMember = s.cashier_id === user.id || members.some((m: { profile_id: string }) => m.profile_id === user.id)
          store.setSession(isMember ? s : null)
          if (!isMember) setJoinShiftOpen(true)
        } else {
          store.setSession(s)
        }
      }
      if (prevRes.ok) {
        const j = await prevRes.json()
        const sessions = j.data ?? []
        const lastClosed = sessions.find((s: any) => s.status === 'closed')
        setPrevClosingBalance(lastClosed?.closing_cash ?? null)
      }
      store.setSessionLoaded(true)
      setSessionLoading(false)
    } catch (e: any) {
      if (e?.name === 'AbortError') return
      setSessionLoading(false)
    }
  }, [])

  useEffect(() => { 
    if (shiftRequired && !pos.sessionLoaded) fetchSession() 
  }, [fetchSession, pos.sessionLoaded, shiftRequired])

  // ── Register handlers ─────────────────────────────────────────────────────────

  async function handleOpenRegister() {
    if (!activeBranch || openingInFlight.current) return
    openingInFlight.current = true
    setSessionProcessing(true)
    try {
      const DENOMINATIONS = [
        { value: 50 }, { value: 20 }, { value: 10 }, { value: 5 },
        { value: 2 }, { value: 1 }, { value: 0.50 }, { value: 0.20 },
        { value: 0.10 }, { value: 0.05 }, { value: 0.02 }, { value: 0.01 },
      ]
      const total = DENOMINATIONS.reduce((sum, d) => sum + (openingDenoms[String(d.value)] ?? 0) * d.value, 0)
      const res = await fetch('/api/pos/session/open', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          opening_float: total || parseFloat(openingFloat) || 0,
          branch_id: activeBranch.id,
          opening_note: openingNote || undefined,
          opening_denominations: openingDenoms,
        }),
      })
      if (res.ok) {
        const j = await res.json()
        const returned = j.data ?? null
        if (returned && returned.cashier_id !== profile?.id) {
          pos.setExistingSession(returned)
          setJoinShiftOpen(true)
        } else {
          await fetchSession()
          setOpeningFloat('')
          setOpeningDenoms({})
          setOpeningNote('')
        }
      }
    } finally {
      openingInFlight.current = false
      setSessionProcessing(false)
    }
  }

  async function handleJoinShift() {
    if (!pos.existingSession) return
    setSessionProcessing(true)
    const res = await fetch('/api/pos/session/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: pos.existingSession.id }),
    })
    if (res.ok) { setJoinShiftOpen(false); await fetchSession() }
    setSessionProcessing(false)
  }

  function openCloseRegisterModal() {
    // No fetch needed here anymore -- sessionStats (and the expectedCash
    // that mirrors it) is already kept live in the background the whole
    // time the register is open, via the 30s poll + realtime subscriptions
    // above. We just snapshot the value staff are looking at right now, so
    // we can tell them later if it moved while they were counting.
    expectedCashAtOpenRef.current = sessionStats?.expected_cash ?? null
    setExpectedCashChangedSinceOpen(false)
    // Pre-fill Card Total with the expected NET figure (card sales minus any
    // card refunds this shift) rather than leaving it blank — staff were
    // typing in the raw gross "Card Sales" tile instead, which produces a
    // false discrepancy equal to exactly the card refund amount. Still
    // editable — this is a starting point to check against the card
    // machine's own report, not a substitute for actually looking at it.
    if (sessionStats) {
      // Includes card credit repayments — money paid off by card this shift
      // is card takings too (it was missing, so the pre-fill came up short
      // by exactly the repaid amount and showed a false discrepancy).
      const expectedNetCard = (sessionStats.card_sales ?? 0) + (sessionStats.repair_card_deposits ?? 0)
        + (sessionStats.credit_repayments_card ?? 0)
        - (sessionStats.card_refunds ?? 0) - (sessionStats.repair_card_refunds ?? 0)
      setClosingCardTotal(expectedNetCard.toFixed(2))
    }
    setCloseRegisterModal(true)
  }

  async function handleCloseRegister() {
    if (!pos.session) return
    const DENOMINATIONS = [
      { value: 50 }, { value: 20 }, { value: 10 }, { value: 5 },
      { value: 2 }, { value: 1 }, { value: 0.50 }, { value: 0.20 },
      { value: 0.10 }, { value: 0.05 }, { value: 0.02 }, { value: 0.01 },
    ]
    const total = DENOMINATIONS.reduce((sum, d) => sum + (closingDenoms[String(d.value)] ?? 0) * d.value, 0)
    const cardTotal = parseFloat(closingCardTotal) || 0

    // One last fresh read of Expected Cash right before submitting -- staff
    // may have spent several minutes counting the drawer since this modal
    // opened, and sessionStats can be up to ~30s behind even with realtime.
    // This makes sure the "must add a note" gate below (and the number the
    // client sees) matches, as closely as possible, what the server
    // independently recomputes and enforces on submit. See Part 10.
    let freshExpectedCash = expectedCash
    try {
      const res = await fetch(`/api/pos/session/${pos.session.id}/expected-cash`)
      const j = await res.json()
      if (res.ok && typeof j.data?.expected_cash === 'number') {
        freshExpectedCash = j.data.expected_cash
        setExpectedCash(freshExpectedCash)
      }
    } catch { /* fall back to the last-known value if this fails */ }

    // Expected Cash now includes card takings (see migration 190), so the
    // counted-cash total needs the entered card total added before comparing.
    const hasDiscrepancy = freshExpectedCash !== null && Math.abs((total + cardTotal) - freshExpectedCash) > 0.01
    if (hasDiscrepancy && !closingNote.trim()) {
      // Was a silent no-op before — staff would click End Shift, see
      // nothing happen (no toast, no spinner), and conclude the button
      // was broken. The fresh Expected Cash re-check above (Part 10) makes
      // this more likely to trigger right at submit time than before, so
      // it needs an explicit, visible explanation now, not silence.
      toast.error('The counted total doesn\'t match Expected Cash. Add a note explaining the difference below, then try again.')
      return
    }
    setSessionProcessing(true)
    const res = await fetch('/api/pos/session/close', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: pos.session.id,
        closing_cash: total || 0,
        closing_card_total: cardTotal,
        closing_note: closingNote || undefined,
      }),
    })
    const j = await res.json()
    if (res.ok) {
      setZReport(j.data ?? null)
      pos.setSession(null)
      pos.setSessionLoaded(false)
      setClosingDenoms({})
      setClosingCardTotal('')
      setClosingNote('')
      setExpectedCash(null)
    } else if (j?.error?.message?.includes('Session already closed')) {
      // Session was already closed externally — sync local state
      pos.setSession(null)
      pos.setSessionLoaded(false)
      setClosingDenoms({})
      setClosingCardTotal('')
      setClosingNote('')
      setExpectedCash(null)
      await fetchSession()
    } else {
      // Also previously a silent no-op for any other server-side rejection
      // (e.g. the server's own fresh check finding a discrepancy the
      // client-side one above missed by a hair). Same fix: always tell
      // the user something, never fail silently.
      toast.error(j?.error?.message ?? 'Failed to close the register. Please try again.')
    }
    setSessionProcessing(false)
  }

  async function handleCashMovement(categoryId: string | null, addToLedger: boolean, buyback?: BuybackPayload | null, supplierId?: string | null) {
    if (!pos.session || !cashMovementAmount) return
    setCashMovementSaving(true)
    const amount = parseFloat(cashMovementAmount)

    const purpose = cashMovementType !== 'cash_out' ? 'plain'
      : addToLedger ? 'expense'
      : buyback ? 'buyback'
      : supplierId ? 'supplier'
      : 'plain'

    // Everything (cash movement + its offsetting expense/buyback entry) is
    // recorded atomically server-side (record_cash_movement RPC) — if the
    // offsetting side fails (e.g. a duplicate barcode), the whole thing rolls
    // back, so we never end up with cash removed from the drawer and nothing
    // to show for it.
    const res = await fetch('/api/pos/session/movements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: pos.session.id,
        branch_id: activeBranch?.id,
        type: cashMovementType,
        amount,
        payment_type: cashMovementPaymentType,
        notes: cashMovementNotes || undefined,
        purpose,
        expense_category_id: purpose === 'expense' ? (categoryId || null) : undefined,
        expense_title: purpose === 'expense' ? (cashMovementNotes?.trim() || 'POS Cash Out') : undefined,
        buyback_name: purpose === 'buyback' ? buyback?.name : undefined,
        buyback_selling_price: purpose === 'buyback' ? buyback?.selling_price : undefined,
        buyback_barcode: purpose === 'buyback' ? buyback?.barcode : undefined,
        supplier_id: purpose === 'supplier' ? supplierId : undefined,
      }),
    })

    if (res.ok) {
      if (purpose === 'expense') toast.success(`Cash out of ${formatCurrency(amount)} recorded as expense`)
      else if (purpose === 'buyback') toast.success(`Cash out of ${formatCurrency(amount)} recorded as buyback — 1 unit added to stock`)
      else if (purpose === 'supplier') toast.success(`Cash out of ${formatCurrency(amount)} recorded as a supplier payment`)
      else if (cashMovementType === 'cash_out') toast.success(`Cash out of ${formatCurrency(amount)} recorded`)
      else toast.success(`Cash in of ${formatCurrency(amount)} recorded`)
      setCashMovementOpen(false)
      setCashMovementAmount('')
      setCashMovementNotes('')
      setCashMovementPaymentType('cash')
    } else {
      const errJson = await res.json().catch(() => ({}))
      toast.error(errJson?.error?.message ?? 'Failed to record cash movement')
    }
    setCashMovementSaving(false)
  }

  // ── Register gate ─────────────────────────────────────────────────────────────

  if (sessionLoading) {
    return (
      <div className="flex items-center justify-center h-[calc(100vh-3.5rem)] text-sm text-on-surface-variant">
        Loading session...
      </div>
    )
  }

  if (!pos.session && shiftRequired) {
    return (
      <>
        <RegisterGate
          activeBranchName={activeBranch?.name}
          existingSession={pos.existingSession}
          sessionProcessing={sessionProcessing}
          prevClosingBalance={prevClosingBalance}
          openingDenoms={openingDenoms}
          setOpeningDenoms={setOpeningDenoms}
          openingFloat={openingFloat}
          setOpeningFloat={setOpeningFloat}
          openingNote={openingNote}
          setOpeningNote={setOpeningNote}
          joinShiftOpen={joinShiftOpen}
          setJoinShiftOpen={setJoinShiftOpen}
          handleOpenRegister={handleOpenRegister}
          handleJoinShift={handleJoinShift}
        />
        {/* Kept alive here too: closing the register nulls pos.session, which
            triggers this early return — without this, the Z-Report summary
            modal would unmount before the cashier ever saw it. */}
        <CloseRegisterModal
          open={closeRegisterModal}
          onClose={() => { setCloseRegisterModal(false); setZReport(null); setExpectedCash(null) }}
          zReport={zReport}
          sessionProcessing={sessionProcessing}
          closingDenoms={closingDenoms}
          setClosingDenoms={setClosingDenoms}
          closingCardTotal={closingCardTotal}
          setClosingCardTotal={setClosingCardTotal}
          closingNote={closingNote}
          setClosingNote={setClosingNote}
          handleCloseRegister={handleCloseRegister}
          expectedCash={expectedCash}
          expectedCashLoading={!sessionStats}
          expectedCashChangedSinceOpen={expectedCashChangedSinceOpen}
          sessionStats={sessionStats}
        />
      </>
    )
  }

  // ── Main layout ───────────────────────────────────────────────────────────────

  return (
    <div className="absolute inset-0 flex flex-col gap-3 overflow-hidden bg-surface p-3 sm:p-4">

      {/* Register open banner */}
      {pos.session && (
        <div className="flex shrink-0 flex-col gap-2 rounded-2xl border border-primary/20 bg-primary/5 py-2 pl-5 pr-2 sm:flex-row sm:items-center sm:justify-between sm:rounded-full">
          <div className="flex items-center gap-3 whitespace-nowrap text-sm">
            <span className="flex items-center gap-2 font-medium text-on-surface">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
              Register Open
            </span>
            <span className="h-4 w-px bg-outline-variant" />
            <span className="text-on-surface-variant">
              Float <span className="font-medium text-on-surface">{formatCurrency(pos.session.opening_float)}</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setCashMovementType('cash_in'); setCashMovementOpen(true) }}
              className="font-semibold text-primary hover:bg-primary/10"
            >
              <ArrowDownLeft className="h-4 w-4" /> Cash In
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setCashMovementType('cash_out'); setCashMovementOpen(true) }}
              className="font-semibold text-amber-600 hover:bg-amber-500/10"
            >
              <ArrowUpRight className="h-4 w-4" /> Cash Out
            </Button>
            <Button size="sm" onClick={openCloseRegisterModal} className="h-9 px-4">
              <Lock className="h-4 w-4" /> Close Register
            </Button>
          </div>
        </div>
      )}

      {/* Live session stats: net/repair/product/credit sales + cash in/out, updates in realtime */}
      {pos.session && sessionStats && (() => {
        const productSales = sessionStats.total_sales
        const repairSales = sessionStats.repair_sales
        // "Credit Collected" = money taken against on-account balances this
        // shift: deposits on new on-account sales PLUS repayments of older
        // ones, cash and card together (register_session_expected folds
        // credit_repayments_total into on_account_sales, migration 202).
        // Store credit / loyalty are prepaid tenders, so they're excluded.
        const creditSales = sessionStats.on_account_sales
        // Net Sales is pure revenue recognized this session (product + repair,
        // less refunds) — deliberately EXCLUDING Cash In/Out, which are manual
        // drawer adjustments, not sales performance. They're shown as their own
        // tiles instead of being blended into this figure.
        const netSales = (sessionStats.total_sales - sessionStats.total_refunds)
          + (sessionStats.repair_sales - sessionStats.repair_refunds)
        // Cash-drawer-only expected figure — unlike Expected Cash above
        // (deliberately combined cash+card, migration 190), this is the
        // number to compare against a physical till count: same formula,
        // card entirely excluded, and refunds cut down to just their cash
        // leg (total_refunds/repair_refunds minus their card portion).
        //
        // cash_in/cash_out below must be reduced by their card-tendered
        // portion (migration 202) — a card-paid cash movement (e.g. a
        // "Cash Out" logged as payment_type='card' for a card refund/
        // write-off) never touched the till, so including it here made this
        // tile wildly understate cash on hand whenever one occurred (was
        // silently missed when migration 202 added the cash/card split;
        // close-register-modal.tsx already did this correctly — see its
        // `(sessionStats.cash_in ?? 0) - (sessionStats.cash_in_card ?? 0)`
        // pattern, mirrored here).
        const cashDrawerExpected = sessionStats.opening_float
          + sessionStats.cash_sales + sessionStats.repair_cash_deposits + sessionStats.credit_repayments_cash
          + (sessionStats.cash_in - (sessionStats.cash_in_card ?? 0)) - (sessionStats.cash_out - (sessionStats.cash_out_card ?? 0))
          - (sessionStats.total_refunds - (sessionStats.card_refunds ?? 0))
          - (sessionStats.repair_cash_refunds ?? 0)
        return (
          <div className="relative shrink-0">
            <div
              ref={statsScrollRef}
              onScroll={updateStatsScrollState}
              className="flex gap-2 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {([
                ['Net Sales',      netSales,                                'text-primary', 'bg-primary'],
                ['Product Sales',  productSales,                            'text-blue-700',   'bg-blue-500'],
                // Product + Repair combined, tendered by cash/card — the one
                // figure to check against the till count and the card
                // machine's own report. Computed the same way Expected Cash
                // itself combines these two numbers, so it can never
                // disagree with it. See Part 11 of the plan.
                // Every penny taken this shift by tender — product + repair
                // sales PLUS credit repayments on older on-account sales, so
                // money a customer pays off today is counted the day it's paid.
                ['Total Cash',     (sessionStats.cash_sales ?? 0) + (sessionStats.repair_cash_deposits ?? 0) + (sessionStats.credit_repayments_cash ?? 0), 'text-teal-700', 'bg-teal-500'],
                ['Total Card',     (sessionStats.card_sales ?? 0) + (sessionStats.repair_card_deposits ?? 0) + (sessionStats.credit_repayments_card ?? 0), 'text-sky-700', 'bg-sky-500'],
                // Riseteck-only: always shows eBay/Deliveroo/Website as
                // their own tiles (even at £0) when configured, instead of
                // nothing at all (this bar never had an "Other" tile
                // before). See Part 12 of the plan.
                ...customChannels.map(
                  (m) => [channelLabel(m), sessionStats.other_sales_breakdown?.[m] ?? 0, 'text-fuchsia-700', 'bg-fuchsia-500'] as [string, number, string, string]
                ),
                ['Credit Collected', creditSales,                           'text-purple-700', 'bg-purple-500'],
                ['Repair Sales',   repairSales,                             'text-indigo-700', 'bg-indigo-500'],
                ['Credit Repaid (Cash)', sessionStats.credit_repayments_cash ?? 0, 'text-cyan-700', 'bg-cyan-500'],
                // Card leg of credit repayments — counted in the expected
                // card total, so it must be visible to match the card machine.
                ['Credit Repaid (Card)', sessionStats.credit_repayments_card ?? 0, 'text-sky-700', 'bg-sky-500'],
                ['Refunds',        -(sessionStats.total_refunds + sessionStats.repair_refunds), 'text-red-700', 'bg-red-500'],
                ['Cash In',        sessionStats.cash_in,                    'text-green-700',  'bg-green-500'],
                ['Cash Out',       sessionStats.cash_out,                   'text-orange-700', 'bg-orange-500'],
                ['Buyback',        sessionStats.buyback_out ?? 0,           'text-pink-700',   'bg-pink-500'],
                // Expense is a one-off customization for a single business — the
                // backend only returns this field for that business, so it's
                // simply absent (undefined) for everyone else.
                ...(sessionStats.expenses !== undefined ? [['Expense', sessionStats.expenses, 'text-rose-700', 'bg-rose-500']] : []),
                ['Expected Cash',  sessionStats.expected_cash,              'text-amber-700',  'bg-amber-500'],
                // Cash-drawer-only figure — the one to compare against a
                // physical till count (Expected Cash above is deliberately
                // combined cash+card, see comment where cashDrawerExpected
                // is computed).
                ['Cash Drawer Only', cashDrawerExpected,                    'text-lime-700',   'bg-lime-500'],
              ] as [string, number, string, string][]).map(([label, value, textCls, dotCls]) => (
                <div key={label} className="flex min-w-[112px] shrink-0 flex-col gap-1.5 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2.5">
                  <span className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">
                    {label}
                  </span>
                  <span className={`whitespace-nowrap text-lg font-semibold leading-none tabular-nums ${textCls}`}>{formatCurrency(value)}</span>
                  <span className={`h-0.5 w-5 rounded-full ${dotCls}`} />
                </div>
              ))}
            </div>

            {/* Scroll affordance — the row above hides its scrollbar for a
                cleaner look, which otherwise leaves no hint that Refunds/
                Cash In/Cash Out/Expected Cash exist further right. A fade
                edge + clickable arrow appear only on the side there's
                actually more to scroll to. */}
            {statsCanScrollLeft && (
              <>
                <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-surface to-transparent" />
                <button
                  type="button"
                  aria-label="Scroll stats left"
                  onClick={() => scrollStatsBy(-220)}
                  className="absolute left-0 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-primary text-on-primary hover:bg-primary/90 sm:left-1"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              </>
            )}
            {statsCanScrollRight && (
              <>
                <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-surface to-transparent" />
                <button
                  type="button"
                  aria-label="Scroll stats right"
                  onClick={() => scrollStatsBy(220)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-primary text-on-primary hover:bg-primary/90 sm:right-1"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        )
      })()}

      <div className="flex flex-1 gap-4 overflow-hidden">

        {/* ── LEFT: Cart Panel ── */}
        <CartPanel mobileView={mobileView} />

        {/* ── RIGHT: Tabbed browser ── */}
        <div className={`flex-1 flex-col overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest ${mobileView === 'browse' ? 'flex' : 'hidden lg:flex'}`}>

          {/* Tab bar */}
          {TABS.length > 1 && (
            <div className="flex shrink-0 items-center gap-2 border-b border-outline-variant px-4">
              {TABS.map(tab => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-2 py-3.5 text-sm font-semibold transition-colors lg:text-[15px] ${
                    activeTab === tab.key
                      ? 'border-primary text-primary'
                      : 'border-transparent text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {tab.icon}{tab.label}
                </button>
              ))}
            </div>
          )}

          {/* Tab content */}
          <div className="flex flex-1 flex-col overflow-hidden bg-surface-container-lowest">
            {activeTab === 'repairs' && <RepairsTab />}
            {activeTab === 'products' && <ProductsTab />}
          </div>
        </div>
      </div>

      {/* ── Mobile bottom nav ── */}
      <div className="flex shrink-0 lg:hidden border-t border-outline-variant bg-surface">
        <button
          onClick={() => setMobileView('browse')}
          className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold transition-colors ${mobileView === 'browse' ? 'text-primary bg-primary/5' : 'text-outline'}`}
        >
          <Wrench className="h-5 w-5" />
          Browse
        </button>
        <button
          onClick={() => setMobileView('cart')}
          className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold transition-colors ${mobileView === 'cart' ? 'text-primary bg-primary/5' : 'text-outline'}`}
        >
          <ShoppingBag className="h-5 w-5" />
          Cart
          {pos.cart.length > 0 && (
            <span className="absolute right-[calc(50%-18px)] top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white">
              {pos.cart.length}
            </span>
          )}
        </button>
      </div>

      {/* ── Modals ── */}
      <CloseRegisterModal
        open={closeRegisterModal}
        onClose={() => { setCloseRegisterModal(false); setZReport(null); setExpectedCash(null) }}
        zReport={zReport}
        sessionProcessing={sessionProcessing}
        closingDenoms={closingDenoms}
        setClosingDenoms={setClosingDenoms}
        closingCardTotal={closingCardTotal}
        setClosingCardTotal={setClosingCardTotal}
        closingNote={closingNote}
        setClosingNote={setClosingNote}
        handleCloseRegister={handleCloseRegister}
        expectedCash={expectedCash}
        expectedCashLoading={!sessionStats}
        expectedCashChangedSinceOpen={expectedCashChangedSinceOpen}
        sessionStats={sessionStats}
      />

      <CashMovementModal
        open={cashMovementOpen}
        onClose={() => setCashMovementOpen(false)}
        cashMovementType={cashMovementType}
        setCashMovementType={setCashMovementType}
        cashMovementAmount={cashMovementAmount}
        setCashMovementAmount={setCashMovementAmount}
        cashMovementNotes={cashMovementNotes}
        setCashMovementNotes={setCashMovementNotes}
        cashMovementPaymentType={cashMovementPaymentType}
        setCashMovementPaymentType={setCashMovementPaymentType}
        cashMovementSaving={cashMovementSaving}
        handleCashMovement={handleCashMovement}
        businessId={activeBranch?.business_id}
      />

      <PinModal />
    </div>
  )
}
