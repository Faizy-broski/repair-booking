'use client'
import { useState, useEffect } from 'react'
import { Plus, Trash2, ChevronDown, ChevronRight, Save, Check, X, Minus, type LucideIcon } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'

// 'ok' = Passed, 'damaged' = Failed, 'not_tested' = Not tested.
// 'missing' is legacy (before migration 218) — shown as Failed (missing).
type CheckStatus = 'ok' | 'damaged' | 'not_tested' | 'missing'

interface ConditionItem {
  id?: string
  label: string
  status: CheckStatus
  notes: string
}

// active = solid fill when selected; idle = hover tint when not selected
const STATUS_CONFIG: Record<'ok' | 'damaged' | 'not_tested', { label: string; icon: LucideIcon; active: string; idle: string }> = {
  ok:         { label: 'Passed',     icon: Check, active: 'bg-emerald-600 border-emerald-600 text-white', idle: 'hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-700' },
  damaged:    { label: 'Failed',     icon: X,     active: 'bg-red-600 border-red-600 text-white',         idle: 'hover:border-red-500 hover:bg-red-50 hover:text-red-700' },
  not_tested: { label: 'Not tested', icon: Minus, active: 'bg-slate-600 border-slate-600 text-white',     idle: 'hover:border-slate-500 hover:bg-slate-100 hover:text-slate-800' },
}

const DEFAULT_LABELS = [
  'Screen', 'Battery', 'Camera', 'Charging Port', 'Buttons', 'Speaker', 'Microphone',
  'Back Cover', 'SIM Tray', 'Headphone Jack',
]

interface ConditionChecklistProps {
  repairId: string
  stage: 'pre' | 'post'
  title: string
}

export function ConditionChecklist({ repairId, stage, title }: ConditionChecklistProps) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ConditionItem[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState('')
  const queryClient = useQueryClient()

  const { data: serverItems, isLoading: loading } = useQuery({
    queryKey: ['conditions', repairId],
    queryFn: async () => {
      const res = await fetch(`/api/repairs/${repairId}/conditions`)
      const json = await res.json()
      return json.data ?? []
    },
    // Prefetch on page load (pre + post share this query) so opening is instant
    staleTime: 5 * 60 * 1000,
  })

  // Sync server data to local mutable state when it arrives
  useEffect(() => {
    if (serverItems) {
      const stageItems = serverItems
        .filter((i: ConditionItem & { stage: string }) => i.stage === stage)
        .map((i: any) => ({ id: i.id, label: i.label, status: i.status, notes: i.notes ?? '' }))
      if (stageItems.length > 0) {
        setItems(stageItems)
      } else {
        setItems(DEFAULT_LABELS.map((label) => ({ label, status: 'not_tested' as const, notes: '' })))
      }
    }
  }, [serverItems, stage])

  function addItem() {
    setItems((prev) => [...prev, { label: '', status: 'not_tested', notes: '' }])
  }

  function updateItem(idx: number, patch: Partial<ConditionItem>) {
    setItems((prev) => prev.map((item, i) => i === idx ? { ...item, ...patch } : item))
  }

  function removeItem(idx: number) {
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }

  async function handleSave() {
    setSaving(true)
    setSaveError('')
    try {
      const res = await fetch(`/api/repairs/${repairId}/conditions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stage,
          items: items.filter((i) => i.label.trim()).map((i) => ({
            label: i.label.trim(),
            status: i.status,
            notes: i.notes.trim() || null,
          })),
        }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setSaveError(json.error?.message ?? 'Could not save the checks.')
        return
      }
      queryClient.invalidateQueries({ queryKey: ['conditions', repairId] })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setSaving(false)
    }
  }

  const counted = items.filter((i) => i.label.trim())
  const passed = counted.filter((i) => i.status === 'ok').length
  const failed = counted.filter((i) => i.status === 'damaged' || i.status === 'missing').length
  const notTested = counted.filter((i) => i.status === 'not_tested').length
  // Collapsed header only shows counts once this stage has been saved (not for the unsaved defaults)
  const hasSaved = (serverItems ?? []).some((i: { stage: string }) => i.stage === stage)

  return (
    <div className="rounded-lg border border-outline-variant">
      {/* Header */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-surface-container-low"
      >
        <span className="text-sm font-semibold text-gray-900 dark:text-on-surface">{title}</span>
        <div className="flex items-center gap-1.5">
          {counted.length > 0 && (open || hasSaved) && (
            <>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">{passed} passed</span>
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">{failed} failed</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{notTested} not tested</span>
            </>
          )}
          {open ? <ChevronDown className="h-4 w-4 text-gray-700 dark:text-on-surface-variant" /> : <ChevronRight className="h-4 w-4 text-gray-700 dark:text-on-surface-variant" />}
        </div>
      </button>

      {/* Body */}
      {open && (
        <div className="border-t border-outline-variant px-4 pb-4 pt-3">
          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => <div key={i} className="h-8 animate-pulse rounded bg-surface-container" />)}
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={item.label}
                      onChange={(e) => updateItem(idx, { label: e.target.value })}
                      placeholder="Check name"
                      className="h-9 min-w-[140px] flex-1 rounded-lg border border-gray-300 px-3 text-sm font-medium text-gray-900 placeholder:text-gray-500 focus:border-primary focus:outline-none dark:border-outline-variant dark:bg-transparent dark:text-on-surface"
                    />
                    {/* Result buttons */}
                    <div className="flex gap-1.5" role="radiogroup" aria-label={`Result for ${item.label || 'check'}`}>
                      {(Object.keys(STATUS_CONFIG) as Array<keyof typeof STATUS_CONFIG>).map((s) => {
                        const cfg = STATUS_CONFIG[s]
                        const Icon = cfg.icon
                        const active = item.status === s || (s === 'damaged' && item.status === 'missing')
                        return (
                          <button
                            key={s}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => updateItem(idx, { status: s })}
                            className={`flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                              active ? `${cfg.active} shadow-sm` : `border-gray-300 bg-white text-gray-800 dark:border-outline-variant dark:bg-transparent dark:text-on-surface ${cfg.idle}`
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" strokeWidth={2.5} />
                            {s === 'damaged' && item.status === 'missing' ? 'Failed (missing)' : cfg.label}
                          </button>
                        )
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-red-50 hover:text-red-600"
                      aria-label="Remove check"
                      title="Remove check"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <input
                    value={item.notes}
                    onChange={(e) => updateItem(idx, { notes: e.target.value })}
                    placeholder="Notes (optional) — e.g. cracked top-left corner"
                    className="h-8 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-900 placeholder:text-gray-500 focus:border-primary focus:outline-none dark:border-outline-variant dark:bg-transparent dark:text-on-surface"
                  />
                </div>
              ))}

              <div className="flex items-center gap-2 border-t border-gray-200 pt-3 dark:border-outline-variant">
                <Button size="sm" variant="outline" type="button" onClick={addItem}>
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add check
                </Button>
                <div className="flex-1" />
                {saveError && <span className="text-sm font-medium text-red-600">{saveError}</span>}
                <Button size="sm" loading={saving} onClick={handleSave}>
                  <Save className="h-3.5 w-3.5 mr-1" />
                  {saved ? 'Saved!' : `Save ${stage === 'pre' ? 'pre-repair' : 'post-repair'} checks`}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
