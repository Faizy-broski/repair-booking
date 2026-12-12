'use client'
import { useEffect } from 'react'
import { isChunkLoadError, reloadOnChunkError } from '@/lib/chunk-reload'

export default function TenantError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  // Stale tab after a deploy: load the new version instead of showing an error.
  useEffect(() => { reloadOnChunkError(error) }, [error])
  const stale = isChunkLoadError(error)

  return (
    <div className="flex min-h-[400px] flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="rounded-full bg-red-100 p-4">
        <svg className="h-8 w-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
      </div>
      <div>
        <h2 className="text-lg font-semibold text-on-surface">Something went wrong</h2>
        <p className="mt-1 text-sm text-on-surface-variant">
          {stale ? 'The app was just updated. Reload to get the latest version.' : error.message}
        </p>
      </div>
      <button
        onClick={() => (stale ? window.location.reload() : reset())}
        className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-on-primary hover:bg-primary-dim"
      >
        {stale ? 'Reload' : 'Try again'}
      </button>
    </div>
  )
}
