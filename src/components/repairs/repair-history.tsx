'use client'
import { useMemo, useState } from 'react'
import { Clock, Pencil, Package, PoundSterling, Trash2, RefreshCw } from 'lucide-react'
import { formatDateTime } from '@/lib/utils'
import { repairStatusChip } from '@/components/repairs/repair-status-chip'

// One read-only timeline for a job: status changes (repair_status_history)
// merged with every field edit, part, payment and deletion (repair_edit_log,
// migration 215). Nothing here can be edited — both sources are append-only.

export type StatusHistoryRow = {
  id: string
  new_status: string
  old_status: string | null
  note: string | null
  email_sent: boolean
  created_at: string
  profiles: { full_name: string | null } | null
}

export type EditLogRow = {
  id: string
  action: 'field_change' | 'part_added' | 'part_removed' | 'payment_added' | 'job_deleted'
  field: string | null
  label: string | null
  old_value: string | null
  new_value: string | null
  created_at: string
  profiles: { full_name: string | null } | null
}

type Filter = 'all' | 'status' | 'edits' | 'parts' | 'payments'

type Entry =
  | { kind: 'status'; at: string; row: StatusHistoryRow }
  | { kind: 'edit'; at: string; row: EditLogRow }

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'status', label: 'Status' },
  { key: 'edits', label: 'Edits' },
  { key: 'parts', label: 'Parts' },
  { key: 'payments', label: 'Payments' },
]

function matches(e: Entry, f: Filter) {
  if (f === 'all') return true
  if (e.kind === 'status') return f === 'status'
  const a = e.row.action
  if (f === 'parts') return a === 'part_added' || a === 'part_removed'
  if (f === 'payments') return a === 'payment_added'
  return a === 'field_change' || a === 'job_deleted'
}

function Who({ name, at }: { name: string | null | undefined; at: string }) {
  return (
    <p className="text-xs text-outline">
      {formatDateTime(at)} · {name || 'System'}
    </p>
  )
}

export function RepairHistory({
  statusHistory,
  editLog,
  statusColor,
}: {
  statusHistory: StatusHistoryRow[]
  editLog: EditLogRow[]
  statusColor: (status: string) => string | undefined
}) {
  const [filter, setFilter] = useState<Filter>('all')

  const entries = useMemo(() => {
    const all: Entry[] = [
      ...statusHistory.map((row) => ({ kind: 'status' as const, at: row.created_at, row })),
      ...editLog.map((row) => ({ kind: 'edit' as const, at: row.created_at, row })),
    ]
    return all.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [statusHistory, editLog])

  const shown = entries.filter((e) => matches(e, filter))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${filter === f.key ? 'border-primary bg-primary text-white' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-low'}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 && <p className="text-sm text-outline">Nothing recorded yet.</p>}

      <div className="space-y-3">
        {shown.map((e) => {
          if (e.kind === 'status') {
            const h = e.row
            const color = statusColor(h.new_status)
            return (
              <div key={`s-${h.id}`} className="flex items-start gap-3 text-sm">
                <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-on-surface-variant">Status</span>
                    {h.old_status && <span className="text-xs text-outline line-through">{h.old_status}</span>}
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${repairStatusChip(h.new_status)}`}>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" style={color ? { backgroundColor: color } : undefined} />
                      {h.new_status}
                    </span>
                    {h.email_sent && <span className="text-xs text-green-600">Email sent</span>}
                  </div>
                  {h.note && <p className="mt-0.5 text-on-surface-variant">{h.note}</p>}
                  <Who name={h.profiles?.full_name} at={h.created_at} />
                </div>
              </div>
            )
          }

          const r = e.row
          const Icon =
            r.action === 'payment_added' ? PoundSterling
            : r.action === 'part_added' || r.action === 'part_removed' ? Package
            : r.action === 'job_deleted' ? Trash2
            : Pencil
          return (
            <div key={`e-${r.id}`} className="flex items-start gap-3 text-sm">
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${r.action === 'part_removed' || r.action === 'job_deleted' ? 'text-red-600' : r.action === 'payment_added' ? 'text-green-600' : 'text-amber-600'}`} />
              <div className="min-w-0 flex-1">
                {r.action === 'field_change' ? (
                  <p className="break-words text-on-surface">
                    <span className="font-medium">{r.label}</span>{' '}
                    <span className="text-outline line-through">{r.old_value || 'empty'}</span>
                    {' → '}
                    <span>{r.new_value || 'empty'}</span>
                  </p>
                ) : (
                  <p className="break-words text-on-surface">
                    <span className="font-medium">{r.label}</span>
                    {(r.new_value || r.old_value) && <>: {r.new_value || r.old_value}</>}
                  </p>
                )}
                <Who name={r.profiles?.full_name} at={r.created_at} />
              </div>
            </div>
          )
        })}
      </div>
      <p className="flex items-center gap-1 text-[11px] text-outline">
        <Clock className="h-3 w-3" /> History is permanent and can&apos;t be edited or deleted.
      </p>
    </div>
  )
}
