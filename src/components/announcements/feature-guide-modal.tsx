'use client'
/**
 * FeatureGuideModal — step-by-step "What's new" guide for a feature announcement.
 *
 * Two ways to open:
 *  - auto: the oldest unread feature with show_popup (once per user — closing marks it read)
 *  - by hand: openGuide(id) from the megaphone or the What's new page (works for read ones too)
 *
 * "Remind me later" hides the auto pop-up for this browser session only.
 * Pass `preview` to render a draft (super admin) without any read tracking.
 */
import { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, Sparkles, X } from 'lucide-react'
import { useBroadcastsStore } from '@/store/broadcasts.store'
import type { SystemBroadcast } from '@/backend/services/broadcast.service'

const SNOOZE_KEY = 'feature-guide-snoozed'

function snoozedIds(): string[] {
  try { return JSON.parse(sessionStorage.getItem(SNOOZE_KEY) ?? '[]') } catch { return [] }
}

interface GuideViewProps {
  broadcast: SystemBroadcast
  onClose: (reason: 'done' | 'later' | 'cta') => void
  isAuto: boolean
}

function GuideView({ broadcast, onClose, isAuto }: GuideViewProps) {
  const steps = broadcast.guide?.length ? broadcast.guide : [{ title: broadcast.title, body: broadcast.body, image_url: null }]
  const [i, setI] = useState(0)
  const step = steps[i]
  const last = i === steps.length - 1

  return (
    <>
      {step.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={step.image_url} alt="" className="aspect-video w-full bg-gray-100 object-cover" />
      ) : (
        <div className="flex aspect-[3/1] w-full items-center justify-center bg-gradient-to-br from-brand-teal to-brand-teal-dark">
          <Sparkles className="h-12 w-12 text-white/90" />
        </div>
      )}

      <div className="p-6">
        <div className="mb-2 flex items-center gap-2">
          <span className="rounded-full bg-brand-teal/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-brand-teal">New feature</span>
          {steps.length > 1 && <span className="text-xs font-medium text-gray-600 dark:text-on-surface-variant">Step {i + 1} of {steps.length}</span>}
        </div>
        {i === 0 && steps.length > 1 && (
          <p className="mb-1 text-sm font-semibold text-gray-600 dark:text-on-surface-variant">{broadcast.title}</p>
        )}
        <Dialog.Title className="text-xl font-bold text-gray-900 dark:text-on-surface">{step.title}</Dialog.Title>
        <Dialog.Description className="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-700 dark:text-on-surface-variant">
          {step.body || (i === 0 ? broadcast.body : '')}
        </Dialog.Description>

        {steps.length > 1 && (
          <div className="mt-5 flex justify-center gap-1.5" aria-hidden>
            {steps.map((_, k) => (
              <button
                key={k}
                type="button"
                tabIndex={-1}
                onClick={() => setI(k)}
                className={`h-2 rounded-full transition-all ${k === i ? 'w-6 bg-brand-teal' : 'w-2 bg-gray-300 hover:bg-gray-400'}`}
              />
            ))}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {isAuto && (
            <button type="button" onClick={() => onClose('later')} className="text-sm font-medium text-gray-600 hover:text-gray-900 dark:text-on-surface-variant">
              Remind me later
            </button>
          )}
          <div className="flex-1" />
          {i > 0 && (
            <button
              type="button"
              onClick={() => setI(i - 1)}
              className="flex h-10 items-center gap-1 rounded-lg border border-gray-300 px-4 text-sm font-semibold text-gray-800 hover:bg-gray-50 dark:border-outline-variant dark:text-on-surface"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          )}
          {!last ? (
            <button
              type="button"
              onClick={() => setI(i + 1)}
              className="flex h-10 items-center gap-1 rounded-lg bg-brand-teal px-4 text-sm font-semibold text-white hover:bg-brand-teal-dark"
            >
              Next <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onClose('done')}
                className={`h-10 rounded-lg px-4 text-sm font-semibold ${broadcast.cta_url ? 'border border-gray-300 text-gray-800 hover:bg-gray-50 dark:border-outline-variant dark:text-on-surface' : 'bg-brand-teal text-white hover:bg-brand-teal-dark'}`}
              >
                Got it
              </button>
              {broadcast.cta_url && (
                <button
                  type="button"
                  onClick={() => onClose('cta')}
                  className="flex h-10 items-center gap-1 rounded-lg bg-brand-teal px-4 text-sm font-semibold text-white hover:bg-brand-teal-dark"
                >
                  {broadcast.cta_label || 'Try it now'} <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

function Shell({ open, onOpenChange, children }: { open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-[2px] animate-in fade-in" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[91] max-h-[92vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white shadow-2xl animate-in fade-in zoom-in-95 focus:outline-none dark:bg-surface-container-lowest"
        >
          <Dialog.Close asChild>
            <button
              type="button"
              aria-label="Close"
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60"
            >
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Super-admin preview of an unsaved draft — no tracking, no navigation. */
export function FeatureGuidePreview({ broadcast, onClose }: { broadcast: SystemBroadcast; onClose: () => void }) {
  return (
    <Shell open onOpenChange={(o) => { if (!o) onClose() }}>
      <GuideView broadcast={broadcast} onClose={onClose} isAuto />
    </Shell>
  )
}

/** Mounted once in the tenant layout. */
export function FeatureGuideModal({ disabled = false }: { disabled?: boolean }) {
  const router = useRouter()
  const broadcasts = useBroadcastsStore((s) => s.broadcasts)
  const popup = useBroadcastsStore((s) => s.popupBroadcast)
  const openGuideId = useBroadcastsStore((s) => s.openGuideId)
  const closeGuide = useBroadcastsStore((s) => s.closeGuide)
  const markRead = useBroadcastsStore((s) => s.markRead)
  const [snoozed, setSnoozed] = useState<string[]>([])
  // Short delay so the pop-up doesn't fight the page's first paint
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setSnoozed(snoozedIds())
    const t = setTimeout(() => setReady(true), 1200)
    return () => clearTimeout(t)
  }, [])

  const manual = useMemo(() => broadcasts.find((b) => b.id === openGuideId) ?? null, [broadcasts, openGuideId])
  const auto = !disabled && ready && popup && !snoozed.includes(popup.id) ? popup : null
  const current = manual ?? auto
  if (!current) return null
  const isAuto = !manual

  function persistRead(cta: boolean) {
    markRead(current!.id)
    fetch(`/api/broadcasts/${current!.id}/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cta }),
    }).catch(() => {})
  }

  function handleClose(reason: 'done' | 'later' | 'cta') {
    if (reason === 'later') {
      const next = [...snoozedIds(), current!.id]
      try { sessionStorage.setItem(SNOOZE_KEY, JSON.stringify(next)) } catch { /* private mode */ }
      setSnoozed(next)
    } else {
      persistRead(reason === 'cta')
      if (reason === 'cta' && current!.cta_url) router.push(current!.cta_url)
    }
    closeGuide()
  }

  return (
    <Shell open onOpenChange={(o) => { if (!o) handleClose('done') }}>
      {/* key resets the step index when the next announcement takes over */}
      <GuideView key={current.id} broadcast={current} onClose={handleClose} isAuto={isAuto} />
    </Shell>
  )
}
