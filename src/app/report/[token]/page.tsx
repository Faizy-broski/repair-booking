// Public diagnostic report page — opened by the customer from the WhatsApp / email link.
// No login: access is the unguessable token (see DiagnosticReportService.ensureToken).
// '/report/' is in middleware.ts PUBLIC_PATHS.
import type { Metadata } from 'next'
import { DiagnosticReportService, type ReportCheck } from '@/backend/services/diagnostic-report.service'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Diagnostic report',
  robots: { index: false, follow: false },
}

const RESULT = {
  passed:     { text: 'Passed',     cls: 'bg-green-100 text-green-700' },
  failed:     { text: 'Failed',     cls: 'bg-red-100 text-red-700' },
  not_tested: { text: 'Not tested', cls: 'bg-slate-200 text-slate-600' },
} as const

function fmtDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
  } catch { return iso }
}

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      {title && <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>}
      {children}
    </section>
  )
}

function Row({ k, v, mono }: { k: string; v: string | null | undefined; mono?: boolean }) {
  if (!v) return null
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-slate-500">{k}</span>
      <span className={`text-right text-slate-900 ${mono ? 'font-mono' : ''}`}>{v}</span>
    </div>
  )
}

function Checks({ title, checks }: { title: string; checks: ReportCheck[] }) {
  if (checks.length === 0) return null
  return (
    <Card title={title}>
      <ul className="divide-y divide-slate-100">
        {checks.map((c, i) => {
          const r = RESULT[c.result]
          return (
            <li key={i} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-sm text-slate-900">{c.label}</p>
                {c.notes && <p className="mt-0.5 text-xs text-slate-500">{c.notes}</p>}
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.cls}`}>{c.missing ? 'Missing' : r.text}</span>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <Card title={title}>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
        {items.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </Card>
  )
}

export default async function DiagnosticReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const data = await DiagnosticReportService.getByToken(token)

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm text-center">
          <h1 className="text-lg font-semibold text-slate-900">This report isn&apos;t available</h1>
          <p className="mt-2 text-sm text-slate-500">The link may be wrong or the report has been removed. Please contact the shop that sent it.</p>
        </div>
      </main>
    )
  }

  const b = data.business
  const d = data.device
  const outcome =
    data.outcome === 'fault' ? { text: 'A fault was found', icon: '✕', cls: 'bg-red-600' }
    : data.outcome === 'passed' ? { text: 'All checks passed', icon: '✓', cls: 'bg-green-600' }
    : { text: 'Not yet tested', icon: '–', cls: 'bg-slate-500' }
  const headline = [d.name, d.storage, d.colour].filter(Boolean).join(' · ')
  const hasBattery = !!(data.battery.health || data.battery.cycles)

  return (
    <main className="min-h-screen bg-slate-50 pb-10">
      <div className="mx-auto max-w-xl space-y-4 px-4 pt-6">
        {/* Shop header */}
        <header className="flex items-start justify-between gap-4">
          {b.logoUrl
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={b.logoUrl} alt={b.name} className="max-h-14 max-w-[140px] object-contain" />
            : <span className="text-xl font-bold text-slate-900">{b.name}</span>}
          <div className="text-right text-xs leading-relaxed text-slate-500">
            {b.logoUrl && <p className="text-sm font-semibold text-slate-900">{b.name}</p>}
            {b.address && <p>{b.address}</p>}
            {b.phone && <p><a href={`tel:${b.phone.replace(/\s/g, '')}`} className="underline">{b.phone}</a></p>}
            {b.email && <p>{b.email}</p>}
          </div>
        </header>

        <div>
          <p className="text-sm text-slate-500">Diagnostic report</p>
          <p className="font-mono text-base text-slate-900">{data.reportNumber}</p>
          <p className="text-xs text-slate-500">{fmtDate(data.reportDate)} · Checked by {b.name}</p>
        </div>

        <a
          href={`/api/public/diagnostic-report/${token}`}
          className="inline-flex w-full items-center justify-center rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow hover:bg-blue-700 sm:w-auto"
        >
          Download the PDF
        </a>

        {/* Outcome */}
        <Card>
          <div className="flex items-center gap-3">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-lg font-bold text-white ${outcome.cls}`}>{outcome.icon}</span>
            <p className="text-lg font-semibold text-slate-900">{outcome.text}</p>
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-medium">
            <span className="text-green-700">{data.counts.passed} passed</span>
            <span className="text-red-700">{data.counts.failed} failed</span>
            <span className="text-slate-600">{data.counts.notTested} not tested</span>
          </div>
          {data.countsStage && <p className="mt-1 text-xs text-slate-500">{data.countsStage === 'post' ? 'Based on the checks after repair' : 'Based on the checks before repair'}</p>}
        </Card>

        <Card title="Device details">
          {headline && <p className="mb-2 font-semibold text-slate-900">{headline}</p>}
          <Row k="Type" v={d.type} />
          <Row k="IMEI" v={d.imeiMasked} mono />
          <Row k="Serial" v={d.serialMasked} mono />
          <Row k="OS version" v={d.osVersion} />
          <Row k="Find My / iCloud" v={d.findMy === 'on' ? 'On' : d.findMy === 'off' ? 'Off' : null} />
        </Card>

        {hasBattery && (
          <Card title="Battery">
            {data.battery.health && (
              <p className="text-3xl font-bold text-slate-900">{data.battery.health.replace(/%$/, '')}%<span className="ml-2 text-sm font-normal text-slate-500">health</span></p>
            )}
            <Row k="Cycles" v={data.battery.cycles} />
          </Card>
        )}

        <Bullets title="Faults reported" items={data.faultsReported} />
        <Checks title="Pre-repair checks" checks={data.preChecks} />
        <Checks title="Post-repair checks" checks={data.postChecks} />
        <Bullets title="Work carried out" items={data.workDone} />

        {data.notes && (
          <Card title="Technician notes">
            <p className="whitespace-pre-line text-sm text-slate-800">{data.notes}</p>
          </Card>
        )}

        <p className="pt-2 text-center text-xs text-slate-400">Checked by {b.name} · {data.reportNumber}</p>
      </div>
    </main>
  )
}
