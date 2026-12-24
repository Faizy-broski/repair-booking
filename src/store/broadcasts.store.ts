import { create } from 'zustand'
import type { SystemBroadcast } from '@/backend/services/broadcast.service'

// ── helpers ──────────────────────────────────────────────────────────────────

function isRelevant(b: SystemBroadcast, businessId: string): boolean {
  if (b.status !== 'active') return false
  if (b.expires_at && new Date(b.expires_at) < new Date()) return false
  return b.target_scope === 'all' || b.target_business_id === businessId
}

const publishedTime = (b: SystemBroadcast) => new Date(b.published_at ?? b.created_at).getTime()

function derive(broadcasts: SystemBroadcast[], readIds: Set<string>) {
  const unreadList = broadcasts.filter((b) => !readIds.has(b.id))
  const bannerBroadcast =
    unreadList.find((b) => b.type === 'downtime' || b.type === 'maintenance') ?? null
  // Oldest unread feature guide first, so several announcements show one after another
  const popupBroadcast =
    unreadList
      .filter((b) => b.type === 'feature' && b.show_popup && (b.guide?.length ?? 0) > 0)
      .sort((a, b) => publishedTime(a) - publishedTime(b))[0] ?? null
  return { unreadList, unreadCount: unreadList.length, bannerBroadcast, popupBroadcast }
}

// ── store ─────────────────────────────────────────────────────────────────────

interface BroadcastsState {
  broadcasts: SystemBroadcast[]
  readIds: Set<string>
  isLoaded: boolean

  // Pre-computed — stable references, safe to use in selectors
  unreadList: SystemBroadcast[]
  unreadCount: number
  bannerBroadcast: SystemBroadcast | null
  /** Next feature guide to auto-show (unread, show_popup) */
  popupBroadcast: SystemBroadcast | null
  /** Guide opened by hand (megaphone / What's new) — shown even if already read */
  openGuideId: string | null
  openGuide: (id: string) => void
  closeGuide: () => void

  setLoaded: (broadcasts: SystemBroadcast[], readIds: string[]) => void
  addBroadcast: (b: SystemBroadcast, businessId: string) => void
  syncBroadcast: (b: SystemBroadcast, businessId: string) => void
  markRead: (id: string) => void
  reset: () => void
}

export const useBroadcastsStore = create<BroadcastsState>((set, get) => ({
  broadcasts: [],
  readIds: new Set(),
  isLoaded: false,
  unreadList: [],
  unreadCount: 0,
  bannerBroadcast: null,
  popupBroadcast: null,
  openGuideId: null,

  openGuide: (id) => set({ openGuideId: id }),
  closeGuide: () => set({ openGuideId: null }),

  setLoaded: (broadcasts, readIds) => {
    const ids = new Set(readIds)
    const d = derive(broadcasts, ids)
    set({ broadcasts, readIds: ids, isLoaded: true, ...d })
  },

  addBroadcast: (b, businessId) => {
    if (!isRelevant(b, businessId)) return
    const { broadcasts, readIds } = get()
    if (broadcasts.some((x) => x.id === b.id)) return
    const next = [b, ...broadcasts]
    const d = derive(next, readIds)
    set({ broadcasts: next, ...d })
  },

  syncBroadcast: (b, businessId) => {
    const { broadcasts, readIds } = get()
    let next: SystemBroadcast[]

    if (b.status === 'archived' || !isRelevant(b, businessId)) {
      next = broadcasts.filter((x) => x.id !== b.id)
    } else {
      next = broadcasts.some((x) => x.id === b.id)
        ? broadcasts.map((x) => (x.id === b.id ? b : x))
        : [b, ...broadcasts]
    }

    const d = derive(next, readIds)
    set({ broadcasts: next, ...d })
  },

  markRead: (id) => {
    const { broadcasts, readIds } = get()
    const next = new Set(readIds)
    next.add(id)
    const d = derive(broadcasts, next)
    set({ readIds: next, ...d })
  },

  reset: () =>
    set({
      broadcasts: [],
      readIds: new Set(),
      isLoaded: false,
      unreadList: [],
      unreadCount: 0,
      bannerBroadcast: null,
      popupBroadcast: null,
      openGuideId: null,
    }),
}))
