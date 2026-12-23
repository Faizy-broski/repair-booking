import { Document, Page, Text, View, Image, StyleSheet } from '@react-pdf/renderer'
import type { DiagnosticReportData, ReportCheck } from '@/backend/services/diagnostic-report.service'

const C = {
  ink: '#0f172a', muted: '#64748b', line: '#e2e8f0', card: '#f8fafc',
  pass: '#15803d', passBg: '#dcfce7', fail: '#b91c1c', failBg: '#fee2e2', skip: '#475569', skipBg: '#e2e8f0',
  brand: '#2563eb',
}

const s = StyleSheet.create({
  page: { padding: 36, fontSize: 10, color: C.ink, fontFamily: 'Helvetica' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 },
  logo: { maxWidth: 140, maxHeight: 60, objectFit: 'contain' },
  bizName: { fontSize: 16, fontFamily: 'Helvetica-Bold' },
  bizLine: { fontSize: 9, color: C.muted, marginTop: 2 },
  rule: { borderBottomWidth: 1, borderBottomColor: C.line, marginVertical: 10 },
  label: { fontSize: 9, color: C.muted },
  reportNo: { fontSize: 12, fontFamily: 'Courier-Bold', marginTop: 2 },
  card: { borderWidth: 1, borderColor: C.line, borderRadius: 6, padding: 12, marginBottom: 10 },
  cardTitle: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginBottom: 8 },
  outcome: { fontSize: 15, fontFamily: 'Helvetica-Bold' },
  counts: { flexDirection: 'row', marginTop: 6 },
  count: { fontSize: 10, marginRight: 14, fontFamily: 'Helvetica-Bold' },
  row: { flexDirection: 'row', paddingVertical: 3 },
  rowKey: { width: 130, color: C.muted },
  rowVal: { flex: 1 },
  deviceName: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginBottom: 6 },
  checkRow: { flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: C.line },
  checkLabel: { flex: 1 },
  checkNotes: { fontSize: 8.5, color: C.muted, marginTop: 1 },
  pill: { fontSize: 8.5, fontFamily: 'Helvetica-Bold', paddingVertical: 2, paddingHorizontal: 6, borderRadius: 8 },
  bullet: { flexDirection: 'row', marginBottom: 2 },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, fontSize: 8.5, color: C.muted, textAlign: 'center' },
})

const RESULT = {
  passed:     { text: 'Passed',     color: C.pass, bg: C.passBg },
  failed:     { text: 'Failed',     color: C.fail, bg: C.failBg },
  not_tested: { text: 'Not tested', color: C.skip, bg: C.skipBg },
} as const

function fmtDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
  } catch { return iso }
}

function Row({ k, v }: { k: string; v: string | null | undefined }) {
  if (!v) return null
  return (
    <View style={s.row}>
      <Text style={s.rowKey}>{k}</Text>
      <Text style={s.rowVal}>{v}</Text>
    </View>
  )
}

function Checks({ title, checks }: { title: string; checks: ReportCheck[] }) {
  if (checks.length === 0) return null
  return (
    <View style={s.card} wrap={false}>
      <Text style={s.cardTitle}>{title}</Text>
      {checks.map((c, i) => {
        const r = RESULT[c.result]
        return (
          <View key={i} style={s.checkRow}>
            <View style={s.checkLabel}>
              <Text>{c.label}</Text>
              {c.notes ? <Text style={s.checkNotes}>{c.notes}</Text> : null}
            </View>
            <Text style={[s.pill, { color: r.color, backgroundColor: r.bg }]}>{c.missing ? 'Missing' : r.text}</Text>
          </View>
        )
      })}
    </View>
  )
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <View style={s.card} wrap={false}>
      <Text style={s.cardTitle}>{title}</Text>
      {items.map((t, i) => (
        <View key={i} style={s.bullet}>
          <Text style={{ width: 10 }}>•</Text>
          <Text style={{ flex: 1 }}>{t}</Text>
        </View>
      ))}
    </View>
  )
}

export function DiagnosticReportPdf({ data }: { data: DiagnosticReportData }) {
  const b = data.business
  const d = data.device
  const outcome =
    data.outcome === 'fault' ? { text: 'A fault was found', color: C.fail }
    : data.outcome === 'passed' ? { text: 'All checks passed', color: C.pass }
    : { text: 'Not yet tested', color: C.skip }
  const bizLines = [b.address, [b.phone, b.email].filter(Boolean).join(' · ')].filter(Boolean) as string[]
  const hasBattery = !!(data.battery.health || data.battery.cycles)

  return (
    <Document title={`Diagnostic report ${data.reportNumber}`} author={b.name}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            {b.logoUrl ? <Image src={b.logoUrl} style={s.logo} /> : <Text style={s.bizName}>{b.name}</Text>}
          </View>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            {b.logoUrl ? <Text style={s.bizName}>{b.name}</Text> : null}
            {bizLines.map((l, i) => <Text key={i} style={s.bizLine}>{l}</Text>)}
          </View>
        </View>

        <Text style={s.label}>Diagnostic report</Text>
        <Text style={s.reportNo}>{data.reportNumber}</Text>
        <Text style={[s.label, { marginTop: 2 }]}>{fmtDate(data.reportDate)} · Job {data.jobNumber}</Text>
        <View style={s.rule} />

        <View style={s.card} wrap={false}>
          <Text style={[s.outcome, { color: outcome.color }]}>{outcome.text}</Text>
          <View style={s.counts}>
            <Text style={[s.count, { color: C.pass }]}>{data.counts.passed} passed</Text>
            <Text style={[s.count, { color: C.fail }]}>{data.counts.failed} failed</Text>
            <Text style={[s.count, { color: C.skip }]}>{data.counts.notTested} not tested</Text>
          </View>
          {data.countsStage && <Text style={[s.label, { marginTop: 4 }]}>{data.countsStage === 'post' ? 'Based on the checks after repair' : 'Based on the checks before repair'}</Text>}
        </View>

        <View style={s.card} wrap={false}>
          <Text style={s.cardTitle}>Device details</Text>
          <Text style={s.deviceName}>{[d.name, d.storage, d.colour].filter(Boolean).join(' · ')}</Text>
          <Row k="Type" v={d.type} />
          <Row k="IMEI" v={d.imeiMasked} />
          <Row k="Serial" v={d.serialMasked} />
          <Row k="OS version" v={d.osVersion} />
          <Row k="Find My / iCloud" v={d.findMy === 'on' ? 'On' : d.findMy === 'off' ? 'Off' : null} />
        </View>

        {hasBattery && (
          <View style={s.card} wrap={false}>
            <Text style={s.cardTitle}>Battery</Text>
            <Row k="Health" v={data.battery.health ? `${data.battery.health.replace(/%$/, '')}%` : null} />
            <Row k="Cycles" v={data.battery.cycles} />
          </View>
        )}

        <Bullets title="Faults reported" items={data.faultsReported} />
        <Checks title="Pre-repair checks" checks={data.preChecks} />
        <Checks title="Post-repair checks" checks={data.postChecks} />
        <Bullets title="Work carried out" items={data.workDone} />

        {data.notes && (
          <View style={s.card} wrap={false}>
            <Text style={s.cardTitle}>Technician notes</Text>
            <Text>{data.notes}</Text>
          </View>
        )}

        <Text style={s.footer} fixed>
          Checked by {b.name}{b.branchName && b.branchName !== b.name ? ` · ${b.branchName}` : ''} · {data.reportNumber}
        </Text>
      </Page>
    </Document>
  )
}
