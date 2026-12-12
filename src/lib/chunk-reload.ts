// After a deploy, a tab still running the old build asks for JS files that
// no longer exist ("Failed to load chunk …" / ChunkLoadError). The only cure
// is loading the new build, so reload the page, at most once per 30 seconds
// so a real outage can't cause a reload loop.

const KEY = 'chunk-reload-at'

export function isChunkLoadError(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null
  const msg = String(e?.message ?? '')
  return e?.name === 'ChunkLoadError'
    || /Failed to load chunk|Loading chunk [\w-]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg)
}

/** Reloads once if this is a stale-build error. Returns true if it reloaded. */
export function reloadOnChunkError(error: unknown): boolean {
  if (typeof window === 'undefined' || !isChunkLoadError(error)) return false
  const last = Number(sessionStorage.getItem(KEY) ?? 0)
  if (Date.now() - last < 30_000) return false
  sessionStorage.setItem(KEY, String(Date.now()))
  window.location.reload()
  return true
}
