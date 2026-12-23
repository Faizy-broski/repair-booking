/**
 * Customer diagnostic report for a repair job — one data builder shared by the
 * branded PDF (staff preview, email attachment, public download) and the
 * public /report/{token} web page.
 *
 * Deliberately customer-safe: never includes the passcode/pattern, the
 * customer's phone/email/address, prices or payments. Serial/IMEI are masked
 * to the last 4 characters.
 */
import { randomBytes } from 'node:crypto'
import { adminSupabase } from '@/backend/config/supabase'
import { InvoiceSettingsService } from '@/backend/services/invoice-settings.service'
import { MemoryCache } from '@/backend/utils/memory-cache'

const db = (table: string): any => (adminSupabase as any).from(table)

export type CheckResult = 'passed' | 'failed' | 'not_tested'

export interface ReportCheck {
  label: string
  result: CheckResult
  /** Legacy 'missing' rows are failed with this flag. */
  missing?: boolean
  notes: string | null
}

export interface DiagnosticReportData {
  reportNumber: string
  jobNumber: string
  reportDate: string
  /** 'fault' = at least one check failed; 'passed' = none failed and at least one passed. */
  outcome: 'fault' | 'passed' | 'not_tested'
  counts: { passed: number; failed: number; notTested: number }
  /** Which checklist the counts/outcome come from: after repair if done, else before. */
  countsStage: 'pre' | 'post' | null
  business: {
    name: string
    branchName: string | null
    address: string | null
    phone: string | null
    email: string | null
    logoUrl: string | null
  }
  customerFirstName: string | null
  device: {
    name: string
    type: string | null
    model: string | null
    colour: string | null
    storage: string | null
    osVersion: string | null
    serialMasked: string | null
    imeiMasked: string | null
    findMy: 'on' | 'off' | null
  }
  battery: { health: string | null; cycles: string | null }
  faultsReported: string[]
  preChecks: ReportCheck[]
  postChecks: ReportCheck[]
  workDone: string[]
  notes: string | null
  status: string
}

/** Keys staff can set from the job page (stored in repairs.custom_fields). */
export const DIAG_FIELDS = [
  'diag_battery_health', 'diag_battery_cycles', 'diag_storage', 'diag_colour',
  'diag_os_version', 'diag_find_my', 'diag_notes',
] as const
export type DiagField = typeof DIAG_FIELDS[number]

function mask(value: unknown): string | null {
  const v = String(value ?? '').trim()
  if (!v || v.toUpperCase() === 'N/A') return null
  return v.length <= 4 ? v : `•••• ${v.slice(-4)}`
}

function text(value: unknown): string | null {
  const v = String(value ?? '').trim()
  return v ? v : null
}

function toCheck(row: { label: string; status: string; notes: string | null }): ReportCheck {
  const result: CheckResult =
    row.status === 'ok' ? 'passed' : row.status === 'not_tested' ? 'not_tested' : 'failed'
  return { label: row.label, result, missing: row.status === 'missing' || undefined, notes: row.notes?.trim() || null }
}

async function build(repair: any): Promise<DiagnosticReportData> {
  const branch = repair.branches
  const businessId: string = branch.business_id
  const cf = (repair.custom_fields && typeof repair.custom_fields === 'object') ? repair.custom_fields : {}

  const [business, settings, conditionsRes] = await Promise.all([
    db('businesses').select('name').eq('id', businessId).single().then((r: any) => r.data),
    InvoiceSettingsService.get(businessId, repair.branch_id ?? null).catch(() => null),
    db('repair_condition_items').select('stage, label, status, notes, created_at').eq('repair_id', repair.id).order('created_at'),
  ])

  const conditions: Array<{ stage: string; label: string; status: string; notes: string | null; created_at: string }> = conditionsRes.data ?? []
  const preChecks = conditions.filter((c) => c.stage === 'pre').map(toCheck)
  const postChecks = conditions.filter((c) => c.stage === 'post').map(toCheck)

  // The post-repair result is the device's current state; fall back to pre-repair if not done yet.
  const current = postChecks.length > 0 ? postChecks : preChecks
  const counts = {
    passed: current.filter((c) => c.result === 'passed').length,
    failed: current.filter((c) => c.result === 'failed').length,
    notTested: current.filter((c) => c.result === 'not_tested').length,
  }
  const outcome: DiagnosticReportData['outcome'] =
    counts.failed > 0 ? 'fault' : counts.passed > 0 ? 'passed' : 'not_tested'

  const latestCheck = conditions.reduce<string | null>((max, c) => (!max || c.created_at > max ? c.created_at : max), null)

  const faultsReported: string[] = cf.faults
    ? (Array.isArray(cf.faults) ? cf.faults.map(String) : [String(cf.faults)])
    : repair.issue ? [String(repair.issue)] : []

  const items: Array<{ name: string; quantity: number }> = Array.isArray(repair.repair_items) ? repair.repair_items : []
  const workDone = items.map((it) => (it.quantity > 1 ? `${it.quantity}× ${it.name}` : it.name))

  const findMy = cf.diag_find_my === 'on' || cf.diag_find_my === 'off' ? cf.diag_find_my : null
  const logoUrl = (settings?.show_logo !== false ? (settings?.logo_url ?? branch.logo_url) : null) ?? null
  const customerFirstName = text(repair.customers?.first_name)

  return {
    reportNumber: `DR-${repair.job_number}`,
    jobNumber: repair.job_number,
    reportDate: latestCheck ?? repair.updated_at ?? repair.created_at,
    outcome,
    counts,
    countsStage: postChecks.length > 0 ? 'post' : preChecks.length > 0 ? 'pre' : null,
    business: {
      name: business?.name ?? branch.name ?? 'Repair shop',
      branchName: text(branch.name),
      address: text(branch.address),
      phone: text(branch.phone),
      email: text(branch.email),
      logoUrl,
    },
    customerFirstName,
    device: {
      name: [repair.device_brand, repair.device_model].filter(Boolean).join(' ') || repair.device_type || 'Device',
      type: text(repair.device_type),
      model: text(repair.device_model),
      colour: text(cf.diag_colour),
      storage: text(cf.diag_storage),
      osVersion: text(cf.diag_os_version),
      serialMasked: mask(repair.serial_number),
      imeiMasked: mask(cf.imei),
      findMy,
    },
    battery: { health: text(cf.diag_battery_health), cycles: text(cf.diag_battery_cycles) },
    faultsReported,
    preChecks,
    postChecks,
    workDone,
    notes: text(cf.diag_notes),
    status: String(repair.status ?? ''),
  }
}

const REPAIR_SELECT =
  'id, job_number, status, branch_id, device_type, device_brand, device_model, serial_number, issue, custom_fields, created_at, updated_at, ' +
  'customers(first_name), repair_items(name, quantity), branches!inner(name, address, phone, email, logo_url, business_id)'

// Logo as a data URI so @react-pdf doesn't download it on every render.
const logoCache = new MemoryCache<string | null>(50, 30 * 60 * 1000)
async function logoDataUri(url: string | null): Promise<string | null> {
  if (!url) return null
  if (url.startsWith('data:')) return url
  const hit = logoCache.get(url)
  if (hit !== undefined) return hit
  let uri: string | null = null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) })
    if (res.ok) uri = `data:${res.headers.get('content-type') ?? 'image/png'};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
  } catch { uri = null }
  logoCache.set(url, uri)
  return uri
}

export const DiagnosticReportService = {
  /** Staff: report for a repair in this business (null if not found / other business). */
  async getForRepair(repairId: string, businessId: string): Promise<DiagnosticReportData | null> {
    const { data } = await db('repairs').select(REPAIR_SELECT).eq('id', repairId).eq('branches.business_id', businessId).maybeSingle()
    return data ? build(data) : null
  },

  /** Public: report behind a share token (null if unknown). */
  async getByToken(token: string): Promise<DiagnosticReportData | null> {
    if (!/^[A-Za-z0-9]{20,40}$/.test(token)) return null
    const { data } = await db('repairs').select(REPAIR_SELECT).eq('report_token', token).maybeSingle()
    return data ? build(data) : null
  },

  /** Returns the repair's share token, creating it on first share. */
  async ensureToken(repairId: string, businessId: string): Promise<string | null> {
    const { data } = await db('repairs').select('id, report_token, branches!inner(business_id)').eq('id', repairId).eq('branches.business_id', businessId).maybeSingle()
    if (!data) return null
    if (data.report_token) return data.report_token as string
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    const bytes = randomBytes(24)
    const token = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
    // Only set it if still empty, so two simultaneous shares agree on one token.
    const { data: updated, error } = await db('repairs').update({ report_token: token }).eq('id', repairId).is('report_token', null).select('report_token').maybeSingle()
    if (error) throw new Error(error.message)
    if (updated?.report_token) return updated.report_token as string
    const { data: again } = await db('repairs').select('report_token').eq('id', repairId).single()
    return (again?.report_token as string) ?? null
  },

  publicUrl(token: string): string {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://repairbooking.co.uk'
    return `${appUrl}/report/${token}`
  },

  async renderPdf(data: DiagnosticReportData): Promise<Buffer> {
    const [renderToBuffer, { DiagnosticReportPdf }, React, logo] = await Promise.all([
      import('@react-pdf/renderer').then((m) => m.renderToBuffer),
      import('@/components/pdf/diagnostic-report-pdf'),
      import('react').then((m) => m.default),
      logoDataUri(data.business.logoUrl),
    ])
    const doc = React.createElement(DiagnosticReportPdf, { data: { ...data, business: { ...data.business, logoUrl: logo } } })
    return Buffer.from(await renderToBuffer(doc as any))
  },
}
