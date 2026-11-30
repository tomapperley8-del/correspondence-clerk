'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentUser, getCurrentUserOrganizationId } from '@/lib/auth-helpers'
import type { AttentionRow } from '@/app/actions/attention'

// The business table (UI overhaul Stage 5): one row per business with its main
// contact, current deal, last time in touch and the Stage 4 attention reason,
// like the Mastersheet. Built from plain reads, so it needs no migration. The
// attention reason comes from v_business_attention, read only.

/** Deal types that make a business "active" (Decision 21 Oct). */
const ACTIVE_DEAL_TYPES = ['club_card', 'advertiser']
/** The renewal window from the Needs attention definition: ending within 45 days or ended up to 60 days ago. */
const RENEWAL_AHEAD_DAYS = 45
const RENEWAL_BACK_DAYS = 60

const NOT_A_BUSINESS = 'Not a business'
const PAGE = 1000

export type TableContact = {
  id: string
  name: string
  role: string | null
  email: string | null
  phone: string | null
  /** True when chosen as the main contact; false when it is a fallback. */
  is_primary: boolean
  /** A stand-in such as "Business email", not a named person. */
  is_placeholder: boolean
}

export type TableDeal = {
  membership_type: string | null
  contract_start: string | null
  contract_end: string | null
  in_force: boolean
  /** The contract's amount (GBP), when recorded. */
  amount: number | null
}

export type TableRow = {
  id: string
  name: string
  status: string | null
  business_type: string | null
  business_type_label: string | null
  is_commercial: boolean
  renewal_stage: string | null
  /** Outreach pipeline stage; null when not in outreach. */
  outreach_stage: string | null
  contact: TableContact | null
  contact_count: number
  deal: TableDeal | null
  last_in_touch: string | null
  last_direction: string | null
  last_subject: string | null
  last_type: string | null
  /** Direction of the latest email or call that has one (Mastersheet "Outreach status"). */
  last_email_direction: string | null
  /** Outreach disposition set on the business, and its follow-up date (Mastersheet "Action date"). */
  disposition: string | null
  follow_up_after: string | null
  /** The business's own notes (Tom's, edited in the cell, Stage 13). */
  notes: string | null
  /** Last confirmed mention in the newsletter, from v_business_newsletter (Stage 16a). */
  newsletter: { date: string; url: string | null } | null
  /**
   * The next open hand-written to-do (Stage 13b), the same tasks Today's
   * "Your to-dos" reads: earliest date first, then oldest.
   */
  next_todo: { id: string; title: string; due_date: string | null; more: number } | null
  /** QuickBooks open balance from v_business_financials (voided invoices left out). */
  money: { open_balance: number; days_overdue: number | null } | null
  /** Deal types in force today, e.g. ['club_card', 'advertiser']. */
  deal_types_in_force: string[]
  attention: Pick<AttentionRow, 'reason' | 'detail' | 'since' | 'is_overdue' | 'reasons' | 'priority' | 'is_snoozed' | 'attention_snoozed_until'> | null
  /** Club Card or advertising deal in force, or ended in the last 60 days and not marked not renewing. */
  is_active: boolean
  /** Club Card or advertising deal ending within 45 days or ended up to 60 days ago. */
  in_renewal_window: boolean
  /**
   * Mastersheet "On website?", from the Club Card pages (Stage 6b): live = a page
   * matched to the business; lapsed = card ended but the page is still live;
   * no_card = page but no Club Card on file; missing = member with no page.
   * Null when the business is neither a member nor on the website.
   */
  on_website: { state: 'live' | 'lapsed' | 'no_card' | 'missing'; link: string | null } | null
}

export type BusinessTable = {
  today: string
  rows: TableRow[]
  membershipTypes: { value: string; label: string }[]
  businessTypes: { value: string; label: string; is_commercial: boolean }[]
}


/** Today's date in London, the same clock as cc_today() in the database. */
function londonToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function firstString(value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const s = value.find((v) => typeof v === 'string' && v.trim() !== '')
  return typeof s === 'string' ? s : null
}

type Supabase = Awaited<ReturnType<typeof createClient>>

/**
 * Reads every row of a query past the API's 1,000-row cap. The first page also
 * asks for the total, then the remaining pages are fetched together instead of
 * one after another (the correspondence read is eight pages, so this turns
 * eight round trips in a row into two).
 */
async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>
): Promise<T[]> {
  const first = await build(0, PAGE - 1)
  if (first.error) throw new Error(first.error.message)
  const out: T[] = [...(first.data ?? [])]
  if (!first.data || first.data.length < PAGE) return out
  const total = typeof first.count === 'number' ? first.count : null
  if (total !== null) {
    const starts: number[] = []
    for (let from = PAGE; from < total; from += PAGE) starts.push(from)
    const rest = await Promise.all(starts.map((from) => build(from, from + PAGE - 1)))
    for (const r of rest) {
      if (r.error) throw new Error(r.error.message)
      out.push(...(r.data ?? []))
    }
    return out
  }
  // No total available: fall back to one page at a time.
  for (let from = PAGE; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return out
  }
}

type BizRow = {
  id: string
  name: string
  status: string | null
  business_type: string | null
  renewal_stage: string | null
  outreach_stage: string | null
  disposition: string | null
  follow_up_after: string | null
  notes: string | null
  main_contact_id: string | null
  last_contacted_at: string | null
}
type ContractRow = {
  business_id: string
  membership_type: string | null
  contract_start: string | null
  contract_end: string | null
  is_current: boolean
  contract_amount: number | string | null
}
type TaskRow = { id: string; business_id: string; title: string; due_date: string | null; created_at: string }
type ContactRow = {
  id: string
  business_id: string
  name: string
  role: string | null
  emails: unknown
  phones: unknown
  is_primary: boolean | null
  is_active: boolean | null
  name_is_placeholder: boolean | null
}
type EntryRow = {
  business_id: string
  contact_id: string | null
  entry_date: string | null
  direction: string | null
  subject: string | null
  type: string | null
  qbo: string | null
}

async function loadAll(supabase: Supabase, orgId: string) {
  return Promise.all([
    fetchAll<BizRow>((from, to) =>
      supabase
        // Stage 11a: status, main contact and last in touch come from the truth layer
        .from('v_businesses')
        .select('id, name, status, business_type, renewal_stage, outreach_stage, disposition, follow_up_after, notes, main_contact_id, last_contacted_at', { count: 'exact' })
        .eq('organization_id', orgId)
        .is('merged_into', null)
        .or(`status.is.null,status.neq."${NOT_A_BUSINESS}"`)
        .order('id')
        .range(from, to)
    ),
    fetchAll<ContractRow>((from, to) =>
      supabase
        .from('contracts')
        .select('business_id, membership_type, contract_start, contract_end, is_current, contract_amount', { count: 'exact' })
        .eq('organization_id', orgId)
        .order('id')
        .range(from, to)
    ),
    fetchAll<ContactRow>((from, to) =>
      supabase
        .from('contacts')
        .select('id, business_id, name, role, emails, phones, is_primary, is_active, name_is_placeholder', { count: 'exact' })
        .eq('organization_id', orgId)
        .order('id')
        .range(from, to)
    ),
    // Newest first, so the first entry seen for a business is its latest.
    // Drafts are not contact, and QuickBooks invoices filed as notes are not either.
    fetchAll<EntryRow>((from, to) =>
      supabase
        .from('correspondence')
        .select('business_id, contact_id, entry_date, direction, subject, type, qbo:ai_metadata->>qbo_invoice_id', { count: 'exact' })
        .eq('organization_id', orgId)
        .not('entry_date', 'is', null)
        .or('type.is.null,type.neq.Draft')
        .order('entry_date', { ascending: false })
        .order('id')
        .range(from, to)
    ),
    supabase.from('v_business_attention').select('*').eq('organization_id', orgId),
    supabase.from('org_membership_types').select('value, label, sort_order').eq('org_id', orgId).order('sort_order'),
    supabase.from('org_business_types').select('value, label, is_commercial, sort_order').eq('org_id', orgId).order('sort_order'),
    supabase.from('v_club_card_members').select('business_id, page_link, issues').eq('organization_id', orgId),
    // RLS scopes it to the organisation; the view has no organization_id column.
    supabase.from('v_business_newsletter').select('business_id, last_in_newsletter, last_issue_url'),
    // Stage 13b: the same open to-dos as v_business_attention's "Your to-dos".
    fetchAll<TaskRow>((from, to) =>
      supabase
        .from('tasks')
        .select('id, business_id, title, due_date, created_at', { count: 'exact' })
        .eq('organization_id', orgId)
        .eq('status', 'open')
        .eq('source', 'manual')
        .not('business_id', 'is', null)
        .order('id')
        .range(from, to)
    ),
    supabase.from('v_business_financials').select('business_id, open_balance, days_overdue').gt('open_balance', 0),
  ])
}

/** The deal to show: one in force (latest end first), else the one that ended last. Active deal types win over others. */
function pickDeal(contracts: ContractRow[], today: string): TableDeal | null {
  if (contracts.length === 0) return null
  const inForce = (c: ContractRow) =>
    c.is_current && (!c.contract_start || c.contract_start <= today) && (!c.contract_end || c.contract_end >= today)
  const rank = (c: ContractRow) => [
    inForce(c) ? 1 : 0,
    ACTIVE_DEAL_TYPES.includes(c.membership_type ?? '') ? 1 : 0,
    c.is_current ? 1 : 0,
  ]
  const sorted = [...contracts].sort((a, b) => {
    const ra = rank(a)
    const rb = rank(b)
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] - ra[i]
    return (b.contract_end ?? '9999').localeCompare(a.contract_end ?? '9999')
  })
  const c = sorted[0]
  const amount = c.contract_amount === null || c.contract_amount === '' ? null : Number(c.contract_amount)
  return {
    membership_type: c.membership_type,
    contract_start: c.contract_start,
    contract_end: c.contract_end,
    in_force: inForce(c),
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
  }
}

export async function getBusinessTable(): Promise<{ data?: BusinessTable; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await getCurrentUser()
  if (!user) return { error: 'Unauthorized' }
  const orgId = await getCurrentUserOrganizationId()
  if (!orgId) return { error: 'No organisation found' }

  let loaded: Awaited<ReturnType<typeof loadAll>>
  try {
    loaded = await loadAll(supabase, orgId)
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not load the table' }
  }
  const [businesses, contracts, contacts, entries, attentionRes, mtRes, btRes, clubCardRes, newsletterRes, openTasks, financialsRes] = loaded
  // The Club Card view can fail on its own (e.g. before its migration); the column is then just empty.
  const onWebsiteBy = new Map<string, NonNullable<TableRow['on_website']>>()
  for (const m of (clubCardRes.data ?? []) as { business_id: string; page_link: string | null; issues: string[] | null }[]) {
    const issues = m.issues ?? []
    const state = issues.includes('page_lapsed') ? 'lapsed'
      : issues.includes('page_no_member') ? 'no_card'
      : issues.includes('no_page') ? 'missing'
      : m.page_link ? 'live' : null
    if (state) onWebsiteBy.set(m.business_id, { state, link: m.page_link })
  }

  // Missing before the Stage 16a migration: the column is then just empty.
  const newsletterBy = new Map<string, NonNullable<TableRow['newsletter']>>()
  for (const n of (newsletterRes.data ?? []) as { business_id: string; last_in_newsletter: string; last_issue_url: string | null }[]) {
    newsletterBy.set(n.business_id, { date: n.last_in_newsletter, url: n.last_issue_url })
  }

  // Next to-do per business: earliest date first (undated last), then oldest.
  const todosBy = new Map<string, TaskRow[]>()
  for (const t of openTasks) {
    const list = todosBy.get(t.business_id) ?? []
    list.push(t)
    todosBy.set(t.business_id, list)
  }
  const nextTodo = (id: string): TableRow['next_todo'] => {
    const list = todosBy.get(id)
    if (!list?.length) return null
    const first = [...list].sort(
      (a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.created_at.localeCompare(b.created_at)
    )[0]
    return { id: first.id, title: first.title, due_date: first.due_date, more: list.length - 1 }
  }

  // Missing view or no QuickBooks link: the column is just empty.
  const moneyBy = new Map<string, NonNullable<TableRow['money']>>()
  for (const f of (financialsRes.data ?? []) as { business_id: string; open_balance: number | string; days_overdue: number | null }[]) {
    const balance = Number(f.open_balance)
    if (Number.isFinite(balance) && balance > 0) moneyBy.set(f.business_id, { open_balance: balance, days_overdue: f.days_overdue })
  }

  const today = londonToday()
  const renewalFrom = addDays(today, -RENEWAL_BACK_DAYS)
  const renewalTo = addDays(today, RENEWAL_AHEAD_DAYS)

  const businessTypes = (btRes.data ?? []).map((t) => ({ value: t.value as string, label: t.label as string, is_commercial: t.is_commercial !== false }))
  const typeByValue = new Map(businessTypes.map((t) => [t.value, t]))

  const contractsBy = new Map<string, ContractRow[]>()
  for (const c of contracts) {
    const list = contractsBy.get(c.business_id) ?? []
    list.push(c)
    contractsBy.set(c.business_id, list)
  }

  const contactsBy = new Map<string, ContactRow[]>()
  const contactById = new Map<string, ContactRow>()
  for (const c of contacts) {
    contactById.set(c.id, c)
    if (c.is_active === false) continue
    const list = contactsBy.get(c.business_id) ?? []
    list.push(c)
    contactsBy.set(c.business_id, list)
  }

  // Latest entry per business, and the latest named person they were in touch with.
  const latestBy = new Map<string, EntryRow>()
  const latestPersonBy = new Map<string, string>()
  const latestDirectionBy = new Map<string, string>()
  for (const e of entries) {
    if (e.qbo) continue
    if (!latestBy.has(e.business_id)) latestBy.set(e.business_id, e)
    if ((e.direction === 'sent' || e.direction === 'received') && !latestDirectionBy.has(e.business_id)) {
      latestDirectionBy.set(e.business_id, e.direction)
    }
    if (e.contact_id && !latestPersonBy.has(e.business_id)) {
      const person = contactById.get(e.contact_id)
      if (person && person.business_id === e.business_id && !person.name_is_placeholder && person.is_active !== false) {
        latestPersonBy.set(e.business_id, e.contact_id)
      }
    }
  }

  // A missing view (before its migration) just means no attention column.
  const attentionBy = new Map<string, AttentionRow>()
  if (!attentionRes.error) for (const a of (attentionRes.data ?? []) as AttentionRow[]) attentionBy.set(a.business_id, a)

  const toContact = (c: ContactRow, isPrimary: boolean): TableContact => ({
    id: c.id,
    name: c.name,
    role: c.role,
    email: firstString(c.emails),
    phone: firstString(c.phones),
    is_primary: isPrimary,
    is_placeholder: !!c.name_is_placeholder,
  })

  const rows: TableRow[] = businesses.map((b) => {
    const bizContacts = contactsBy.get(b.id) ?? []
    // Main contact (chosen by hand, else automatically by v_businesses), else the
    // person on the latest email, else the first named person with an email.
    const primary = bizContacts.find((c) => c.id === b.main_contact_id)
    const latestPerson = latestPersonBy.get(b.id)
    const fallback =
      (latestPerson ? bizContacts.find((c) => c.id === latestPerson) : undefined) ??
      bizContacts.find((c) => !c.name_is_placeholder && firstString(c.emails)) ??
      bizContacts.find((c) => !c.name_is_placeholder) ??
      bizContacts.find((c) => firstString(c.emails))

    const bizContracts = contractsBy.get(b.id) ?? []
    const activeDeals = bizContracts.filter((c) => ACTIVE_DEAL_TYPES.includes(c.membership_type ?? ''))
    const inForceDeals = bizContracts.filter(
      (c) => c.is_current && (!c.contract_start || c.contract_start <= today) && (!c.contract_end || c.contract_end >= today)
    )
    const currentEnds = activeDeals.filter((c) => c.is_current && c.contract_end).map((c) => c.contract_end as string)
    const latestCurrentEnd = currentEnds.sort().at(-1) ?? null

    const type = b.business_type ? typeByValue.get(b.business_type) : undefined
    const latest = latestBy.get(b.id)
    const att = attentionBy.get(b.id)

    return {
      id: b.id,
      name: b.name,
      status: b.status,
      business_type: b.business_type,
      business_type_label: type?.label ?? b.business_type,
      // An untyped business counts as commercial, as in v_business_attention.
      is_commercial: type ? type.is_commercial : true,
      renewal_stage: b.renewal_stage,
      outreach_stage: b.outreach_stage,
      contact: primary ? toContact(primary, true) : fallback ? toContact(fallback, false) : null,
      contact_count: bizContacts.length,
      deal: pickDeal(bizContracts, today),
      last_in_touch: b.last_contacted_at ?? latest?.entry_date ?? null,
      last_direction: latest?.direction ?? null,
      last_subject: latest?.subject ?? null,
      last_type: latest?.type ?? null,
      last_email_direction: latestDirectionBy.get(b.id) ?? null,
      disposition: b.disposition,
      follow_up_after: b.follow_up_after,
      notes: b.notes,
      newsletter: newsletterBy.get(b.id) ?? null,
      next_todo: nextTodo(b.id),
      money: moneyBy.get(b.id) ?? null,
      deal_types_in_force: [...new Set(inForceDeals.map((c) => c.membership_type).filter((t): t is string => !!t))],
      attention: att
        ? {
            reason: att.reason,
            detail: att.detail,
            since: att.since,
            is_overdue: att.is_overdue,
            reasons: att.reasons,
            priority: att.priority,
            is_snoozed: att.is_snoozed,
            attention_snoozed_until: att.attention_snoozed_until,
          }
        : null,
      // Same rule as everywhere else (v_businesses / cc_business_status), not worked out here
      is_active: b.status === 'Active',
      in_renewal_window: !!latestCurrentEnd && latestCurrentEnd >= renewalFrom && latestCurrentEnd <= renewalTo,
      on_website: onWebsiteBy.get(b.id) ?? null,
    }
  })

  return {
    data: {
      today,
      rows,
      membershipTypes: (mtRes.data ?? []).map((t) => ({ value: t.value as string, label: t.label as string })),
      businessTypes,
    },
  }
}
