'use client'
// Job page: staff-entered details for the customer diagnostic report, plus
// Preview / WhatsApp / Copy link / Email. Checks themselves come from the
// pre/post condition checklists.
import { useEffect, useState } from 'react'
import { FileText, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SendDocumentActions } from '@/components/shared/send-document-actions'

const FIELDS = [
  { key: 'diag_battery_health', label: 'Battery health %', placeholder: 'e.g. 87' },
  { key: 'diag_battery_cycles', label: 'Battery cycles',   placeholder: 'e.g. 412' },
  { key: 'diag_storage',        label: 'Storage',          placeholder: 'e.g. 256 GB' },
  { key: 'diag_colour',         label: 'Colour',           placeholder: 'e.g. Black Titanium' },
  { key: 'diag_os_version',     label: 'OS version',       placeholder: 'e.g. iOS 26.1' },
] as const

type Values = Record<string, string>

interface Props {
  repairId: string
  customFields: Record<string, unknown> | null
  phone?: string | null
  email?: string | null
  onSaved?: () => void
}

function pick(cf: Record<string, unknown> | null): Values {
  const out: Values = {}
  for (const k of [...FIELDS.map((f) => f.key), 'diag_find_my', 'diag_notes']) out[k] = String(cf?.[k] ?? '')
  return out
}

export function DiagnosticReportPanel({ repairId, customFields, phone, email, onSaved }: Props) {
  const [values, setValues] = useState<Values>(() => pick(customFields))
  const [saved, setSaved] = useState<Values>(() => pick(customFields))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const v = pick(customFields)
    setValues(v)
    setSaved(v)
  }, [customFields])

  const dirty = Object.keys(values).some((k) => values[k] !== saved[k])
  const set = (k: string, v: string) => setValues((p) => ({ ...p, [k]: v }))

  async function save(): Promise<boolean> {
    setSaving(true)
    try {
      const res = await fetch(`/api/repairs/${repairId}/diagnostic-report`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error?.message ?? 'Could not save the report details.'); return false }
      setSaved(values)
      onSaved?.()
      toast.success('Report details saved.')
      return true
    } finally {
      setSaving(false)
    }
  }

  async function preview() {
    if (dirty && !(await save())) return
    window.open(`/api/repairs/${repairId}/diagnostic-report`, '_blank')
  }

  const inp = 'h-9 w-full rounded-md border border-outline-variant bg-transparent px-2.5 text-sm focus:border-primary focus:outline-none'

  return (
    <div className="space-y-3">
      <p className="text-xs text-on-surface-variant">
        Device details for the customer&apos;s report. Checks come from the pre/post-repair checklists above.
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {FIELDS.map((f) => (
          <label key={f.key} className="space-y-1">
            <span className="text-xs font-medium text-on-surface-variant">{f.label}</span>
            <input value={values[f.key]} onChange={(e) => set(f.key, e.target.value)} placeholder={f.placeholder} className={inp} />
          </label>
        ))}
        <label className="space-y-1">
          <span className="text-xs font-medium text-on-surface-variant">Find My / iCloud</span>
          <select value={values.diag_find_my} onChange={(e) => set('diag_find_my', e.target.value)} className={inp}>
            <option value="">— Not checked —</option>
            <option value="off">Off</option>
            <option value="on">On</option>
          </select>
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-on-surface-variant">Notes for the customer (shown on the report)</span>
        <textarea
          value={values.diag_notes}
          onChange={(e) => set('diag_notes', e.target.value)}
          rows={3}
          placeholder="e.g. Screen replaced, all functions tested and working. Battery at 87% — no replacement needed."
          className="w-full rounded-md border border-outline-variant bg-transparent px-2.5 py-2 text-sm focus:border-primary focus:outline-none"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2 border-t border-outline-variant pt-3">
        <Button size="sm" loading={saving} disabled={!dirty} onClick={save} className="font-semibold">
          <Save className="mr-1 h-3.5 w-3.5" /> Save
        </Button>
        <Button size="sm" onClick={preview} className="border-0 bg-violet-600 font-semibold text-white hover:bg-violet-700">
          <FileText className="mr-1 h-3.5 w-3.5" /> Preview PDF
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="hidden text-xs font-medium text-on-surface-variant sm:inline">Send:</span>
          <SendDocumentActions
            whatsappUrl={`/api/repairs/${repairId}/diagnostic-report/whatsapp-link`}
            emailUrl={`/api/repairs/${repairId}/diagnostic-report/send-email`}
            phone={phone}
            email={email}
          />
        </div>
      </div>
      {dirty && <p className="text-xs text-amber-600">Save your changes before sending, so the customer sees them.</p>}
    </div>
  )
}
