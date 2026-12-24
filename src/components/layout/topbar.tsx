'use client'
import { useState, useRef, useEffect } from 'react'
import { Menu, ChevronDown, MessageSquare, Mail, ArrowRight, User, Settings, LogOut, Megaphone, Info, AlertTriangle, Wrench, X, Sparkles, Loader2, Plus, Sun, Moon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useAuthStore } from '@/store/auth.store'
import { useMessageStore } from '@/store/message.store'
import { useBroadcastsStore } from '@/store/broadcasts.store'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { formatDateTime } from '@/lib/utils'
import { performSignOut } from '@/lib/sign-out'
import type { SystemBroadcast } from '@/backend/services/broadcast.service'

interface TopbarProps {
  onMenuClick?: () => void
}

const BROADCAST_ICON = {
  info:        { icon: Info,          cls: 'text-blue-500' },
  warning:     { icon: AlertTriangle, cls: 'text-amber-500' },
  downtime:    { icon: AlertTriangle, cls: 'text-red-500' },
  maintenance: { icon: Wrench,        cls: 'text-amber-500' },
  feature:     { icon: Sparkles,      cls: 'text-brand-teal' },
} as const

export function Topbar({ onMenuClick }: TopbarProps) {
  const { profile, branches, verticalTemplateSlug, subscriptionStatus, clear: clearAuthStore } = useAuthStore()
  const hasSubscriptionAccess = subscriptionStatus === null || subscriptionStatus.hasAccess
  const { theme, resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const isRetail = verticalTemplateSlug === 'retail-store'
  const unreadCount = useMessageStore((s) => s.unreadCount)
  const unreadMessages = useMessageStore((s) => s.unreadMessages)
  const setPendingThreadId = useMessageStore((s) => s.setPendingThreadId)
  const broadcastUnreadCount = useBroadcastsStore((s) => s.unreadCount)
  const unreadBroadcasts = useBroadcastsStore((s) => s.unreadList)
  const markBroadcastRead = useBroadcastsStore((s) => s.markRead)
  const openGuide = useBroadcastsStore((s) => s.openGuide)
  const router = useRouter()
  const initials = (profile?.full_name ?? 'U').charAt(0).toUpperCase()

  const [signingOut, setSigningOut] = useState(false)
  const [bellOpen, setBellOpen] = useState(false)
  const bellRef = useRef<HTMLDivElement>(null)

  const [announceOpen, setAnnounceOpen] = useState(false)
  const announceRef = useRef<HTMLDivElement>(null)

  const [userOpen, setUserOpen] = useState(false)
  const userRef = useRef<HTMLDivElement>(null)

  async function dismissBroadcast(b: SystemBroadcast) {
    markBroadcastRead(b.id)
    fetch(`/api/broadcasts/${b.id}/read`, { method: 'POST' }).catch(() => {})
  }

  async function handleSignOut() {
    setSigningOut(true)
    setUserOpen(false)
    await performSignOut()
  }

  // Close dropdowns on outside click
  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (bellOpen && !bellRef.current?.contains(e.target as Node)) setBellOpen(false)
      if (announceOpen && !announceRef.current?.contains(e.target as Node)) setAnnounceOpen(false)
      if (userOpen && !userRef.current?.contains(e.target as Node)) setUserOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [bellOpen, announceOpen, userOpen])

  // Resolve branch name from the branches store (realtime payloads don't carry joins)
  function resolveBranchName(msg: { from_branch_name: string | null; from_branch_id: string | null }) {
    if (msg.from_branch_name) return msg.from_branch_name
    if (!msg.from_branch_id) return null
    return branches.find((b) => b.id === msg.from_branch_id)?.name ?? null
  }

  return (
    <header className="relative flex h-16 shrink-0 items-center gap-3 border-b border-outline-variant bg-surface-container-lowest px-4 sm:px-6">
      {signingOut && (
        <div className="absolute inset-x-0 top-0 h-1.5 overflow-hidden bg-amber-100">
          <div className="h-full w-full animate-[progress-bar_1.4s_ease-in-out_infinite] bg-gradient-to-r from-amber-300 via-amber-500 to-amber-300" />
        </div>
      )}
      {/* Mobile menu toggle */}
      <button
        onClick={onMenuClick}
        className="rounded-lg p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface lg:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Search placeholder */}
      <div className="flex-1" />

      <div className="flex items-center gap-2 ml-auto">
        {!isRetail && (
          hasSubscriptionAccess ? (
            <Link
              href="/repairs?new=true"
              className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-dim"
            >
              <Plus className="h-4 w-4" />
              Book a Repair
            </Link>
          ) : (
            <div
              className="flex items-center gap-1.5 rounded-full bg-primary/40 px-4 py-2 text-sm font-medium text-on-primary opacity-50 cursor-not-allowed select-none"
              title="Your subscription has expired — renew to book new repairs"
            >
              <Plus className="h-4 w-4" />
              Book a Repair
            </div>
          )
        )}

        {/* ── System Announcements (Megaphone) ── */}
        <div ref={announceRef} className="relative">
          <button
            onClick={() => { setAnnounceOpen((v) => !v); setBellOpen(false) }}
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-outline-variant text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface"
            aria-label={broadcastUnreadCount > 0 ? `${broadcastUnreadCount} system announcements` : 'System announcements'}
          >
            <Megaphone style={{ width: '1.125rem', height: '1.125rem' }} />
            {broadcastUnreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-amber-500 px-0.5 text-[10px] font-bold leading-none text-white ring-2 ring-surface-container-lowest">
                {broadcastUnreadCount > 9 ? '9+' : broadcastUnreadCount}
              </span>
            )}
          </button>

          {announceOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-96 rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl">
              <div className="flex items-center justify-between border-b border-outline-variant px-4 py-3">
                <h3 className="text-sm font-semibold text-on-surface">System Announcements</h3>
                {broadcastUnreadCount > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                    {broadcastUnreadCount} unread
                  </span>
                )}
              </div>

              <div className="max-h-[420px] overflow-y-auto divide-y divide-outline-variant">
                {unreadBroadcasts.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-on-surface-variant">
                    <Megaphone className="h-6 w-6 opacity-30" />
                    <p className="text-sm">No announcements</p>
                  </div>
                ) : (
                  unreadBroadcasts.map((b) => {
                    const meta = BROADCAST_ICON[b.type as keyof typeof BROADCAST_ICON] ?? BROADCAST_ICON.info
                    const Icon = meta.icon
                    return (
                      <div key={b.id} className="flex gap-3 px-4 py-3">
                        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${meta.cls}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-on-surface leading-snug">
                              {b.type === 'feature' && (
                                <span className="mr-1.5 rounded bg-brand-teal px-1.5 py-0.5 align-middle text-[9px] font-bold uppercase tracking-wide text-white">New</span>
                              )}
                              {b.title}
                            </p>
                            <button
                              onClick={() => dismissBroadcast(b)}
                              className="shrink-0 rounded p-0.5 text-outline hover:text-on-surface transition-colors"
                              aria-label="Dismiss"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <p className="text-xs text-on-surface-variant mt-0.5 whitespace-pre-wrap">{b.body}</p>
                          {b.type === 'feature' && (b.guide?.length ?? 0) > 0 && (
                            <button
                              onClick={() => { setAnnounceOpen(false); openGuide(b.id) }}
                              className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-brand-teal px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-teal-dark"
                            >
                              <Sparkles className="h-3 w-3" /> View guide
                            </button>
                          )}
                          <p className="text-[10px] text-outline mt-1">{formatDateTime(b.published_at ?? b.created_at)}</p>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
              <Link
                href="/whats-new"
                onClick={() => setAnnounceOpen(false)}
                className="flex items-center justify-center gap-1.5 border-t border-outline-variant px-4 py-2.5 text-sm font-semibold text-primary hover:bg-surface-container-low"
              >
                <Sparkles className="h-3.5 w-3.5" /> See all new features
              </Link>
            </div>
          )}
        </div>

        {/* ── Theme toggle ── */}
        <button
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-outline-variant text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface"
          aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {mounted && resolvedTheme === 'dark' ? (
            <Sun style={{ width: '1.125rem', height: '1.125rem' }} />
          ) : (
            <Moon style={{ width: '1.125rem', height: '1.125rem' }} />
          )}
        </button>

        {/* ── Bell / Messages dropdown ── */}
        <div ref={bellRef} className="relative">
          <button
            onClick={() => setBellOpen((v) => !v)}
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-outline-variant text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface"
            aria-label={unreadCount > 0 ? `${unreadCount} unread messages` : 'Messages'}
          >
            <Mail style={{ width: '1.125rem', height: '1.125rem' }} />
            {unreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-error px-0.5 text-[10px] font-bold leading-none text-on-error ring-2 ring-surface-container-lowest">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {bellOpen && (
            <div className="absolute left-1/2 -translate-x-1/2 top-full z-50 mt-2 w-80 rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-outline-variant px-4 py-3">
                <h3 className="text-sm font-semibold text-on-surface">Messages</h3>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-error/10 px-2 py-0.5 text-xs font-medium text-error">
                    {unreadCount} unread
                  </span>
                )}
              </div>

              {/* Message list */}
              <div className="max-h-72 overflow-y-auto">
                {unreadMessages.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-on-surface-variant">
                    <MessageSquare className="h-6 w-6 opacity-30" />
                    <p className="text-sm">No unread messages</p>
                  </div>
                ) : (
                  unreadMessages.map((msg) => {
                    const fromName = resolveBranchName(msg)
                    return (
                      <button
                        key={msg.id}
                        onClick={() => {
                          setBellOpen(false)
                          setPendingThreadId(msg.id)
                          router.push('/messages')
                        }}
                        className="flex w-full flex-col gap-0.5 border-b border-outline-variant px-4 py-3 text-left transition-colors hover:bg-surface-container-low last:border-b-0"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="truncate text-sm font-semibold text-on-surface">
                            {msg.subject || msg.body?.slice(0, 40) || 'New message'}
                          </p>
                          <span className="shrink-0 text-[11px] text-on-surface-variant">
                            {formatDateTime(msg.created_at)}
                          </span>
                        </div>
                        {fromName && (
                          <p className="text-xs font-medium text-primary">{fromName}</p>
                        )}
                        <p className="line-clamp-1 text-xs text-on-surface-variant">{msg.body}</p>
                      </button>
                    )
                  })
                )}
              </div>

              {/* Footer */}
              <div className="border-t border-outline-variant px-4 py-2.5">
                <Link
                  href="/messages"
                  onClick={() => setBellOpen(false)}
                  className="flex items-center justify-between text-sm font-medium text-primary hover:underline"
                >
                  View all messages
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="mx-2 h-8 w-px bg-outline-variant" />

        {/* User pill + dropdown */}
        <div ref={userRef} className="relative">
          <button
            onClick={() => setUserOpen((v) => !v)}
            className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2.5 transition-colors hover:bg-surface-container-low"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full overflow-hidden bg-gradient-to-br from-primary to-primary-dim text-sm font-semibold text-on-primary">
              {profile?.avatar_url ? (
                <Image
                  src={profile.avatar_url}
                  alt={profile.full_name ?? 'Avatar'}
                  width={36}
                  height={36}
                  className="h-full w-full object-cover"
                  unoptimized
                />
              ) : (
                initials
              )}
            </div>
            {profile?.full_name && (
              <span className="hidden text-[15px] font-medium text-on-surface sm:block max-w-[140px] truncate">
                {profile.full_name}
              </span>
            )}
            <ChevronDown className={`hidden h-4 w-4 text-on-surface-variant sm:block transition-transform ${userOpen ? 'rotate-180' : ''}`} />
          </button>

          {userOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-48 rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl py-1">
              <Link
                href="/account"
                onClick={() => setUserOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-on-surface hover:bg-surface-container-low transition-colors"
              >
                <User className="h-4 w-4 text-outline" />
                Account
              </Link>
              <Link
                href="/settings"
                onClick={() => setUserOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-on-surface hover:bg-surface-container-low transition-colors"
              >
                <Settings className="h-4 w-4 text-outline" />
                Settings
              </Link>
              <div className="my-1 h-px bg-outline-variant mx-2" />
              <button
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm text-error hover:bg-error/5 transition-colors disabled:opacity-60"
              >
                {signingOut ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogOut className="h-4 w-4" />
                )}
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
