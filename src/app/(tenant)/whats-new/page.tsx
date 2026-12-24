'use client'
/**
 * What's new — every live feature announcement for this business (read or not).
 * ?open={id} (from the announcement email) opens that guide straight away.
 */
import { Suspense, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { Sparkles, ArrowRight } from 'lucide-react'
import { useBroadcastsStore } from '@/store/broadcasts.store'
import { formatDateTime } from '@/lib/utils'

function WhatsNewInner() {
  const params = useSearchParams()
  const broadcasts = useBroadcastsStore((s) => s.broadcasts)
  const readIds = useBroadcastsStore((s) => s.readIds)
  const isLoaded = useBroadcastsStore((s) => s.isLoaded)
  const openGuide = useBroadcastsStore((s) => s.openGuide)
  const autoOpened = useRef(false)

  const features = broadcasts
    .filter((b) => b.type === 'feature')
    .sort((a, b) => new Date(b.published_at ?? b.created_at).getTime() - new Date(a.published_at ?? a.created_at).getTime())

  useEffect(() => {
    const id = params.get('open')
    if (!id || !isLoaded || autoOpened.current) return
    autoOpened.current = true
    if (features.some((b) => b.id === id)) openGuide(id)
  }, [params, isLoaded, features, openGuide])

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-on-surface">What&apos;s new</h1>
        <p className="mt-1 text-sm text-on-surface-variant">New features and improvements, with a short guide for each.</p>
      </div>

      {!isLoaded ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface-container" />)}
        </div>
      ) : features.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-outline-variant py-16 text-center">
          <Sparkles className="h-8 w-8 text-on-surface-variant opacity-40" />
          <p className="text-sm font-medium text-on-surface-variant">No new features right now. Check back soon.</p>
        </div>
      ) : (
        features.map((b) => {
          const hero = b.guide?.find((s) => s.image_url)?.image_url
          const isNew = !readIds.has(b.id)
          return (
            <article key={b.id} className="flex flex-col overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest sm:flex-row">
              {hero ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={hero} alt="" className="h-40 w-full object-cover sm:h-auto sm:w-56" />
              ) : (
                <div className="flex h-24 w-full items-center justify-center bg-gradient-to-br from-brand-teal to-brand-teal-dark sm:h-auto sm:w-40">
                  <Sparkles className="h-8 w-8 text-white/90" />
                </div>
              )}
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center gap-2">
                  {isNew && <span className="rounded bg-brand-teal px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">New</span>}
                  <span className="text-xs text-on-surface-variant">{formatDateTime(b.published_at ?? b.created_at)}</span>
                </div>
                <h2 className="mt-1 text-lg font-semibold text-on-surface">{b.title}</h2>
                <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-on-surface-variant">{b.body}</p>
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => openGuide(b.id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-teal px-4 text-sm font-semibold text-white hover:bg-brand-teal-dark"
                  >
                    View guide <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          )
        })
      )}
    </div>
  )
}

export default function WhatsNewPage() {
  return (
    <Suspense fallback={null}>
      <WhatsNewInner />
    </Suspense>
  )
}
