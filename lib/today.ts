// Today page rules (UI overhaul Stage 7). Pure functions, shared by the page,
// the nav badge and the desk email so all three show the same overdue number.
// The plan's section "New layout (Stage 7)" is the source of these rules.
// Stage 14a v2: Do now (at most 8) is gone; the same rules, uncapped, are "overdue".

export type TodayReason = 'money_owed' | 'renewal' | 'club_card_lapsed' | 'waiting_on_you' | 'todo' | 'club_card'

export type TodayItem = {
  key: string
  reason: TodayReason
  business_id: string | null
  business_name: string | null
  detail: string
  /** The date the age is counted from: invoice due, contract end, oldest email, to-do due. */
  since: string | null
  /** For to-dos: a hand-written task, or a "Follow up" flag on an email. */
  todo_kind?: 'task' | 'flag'
  /** A hand-written to-do already on the newsletter list (Stage 12). */
  for_newsletter?: boolean
  /** Task id, contract id, latest email id or flag email id, by reason. */
  ref_id: string | null
  other_reasons: TodayReason[]
}

export const REASON_LABEL: Record<TodayReason, string> = {
  money_owed: 'Money owed',
  renewal: 'Renewal',
  club_card_lapsed: 'Club Card page',
  waiting_on_you: 'Waiting on you',
  todo: 'To-do',
  club_card: 'Club Card page',
}

// The attention view's order (Stage 6b put the two Club Card reasons in).
const REASON_WEIGHT: Record<TodayReason, number> = { money_owed: 6, renewal: 5, club_card_lapsed: 4, waiting_on_you: 3, todo: 2, club_card: 1 }

/** What a hidden line is matched on (today_hidden, 1 Dec 2026): its date and its detail. A change brings it back. */
export function hideFingerprint(i: Pick<TodayItem, 'since' | 'detail'>): string {
  return `${i.since ?? ''}|${i.detail}`
}

/** Whole days from `since` to `today` (both YYYY-MM-DD); negative when `since` is in the future. */
export function daysFrom(since: string | null, today: string): number | null {
  if (!since) return null
  const a = Date.UTC(+since.slice(0, 4), +since.slice(5, 7) - 1, +since.slice(8, 10))
  const b = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

export function addDays(date: string, days: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)))
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Overdue: money more than 30 days overdue; a renewal that ended in the last
 * 30 days or ends within 7; an email waiting 7 days or more; a to-do past its date.
 */
export function isOverdue(item: TodayItem, today: string): boolean {
  const age = daysFrom(item.since, today)
  if (age === null) return false
  switch (item.reason) {
    case 'money_owed':
      return age > 30
    case 'renewal':
      return age >= -7 && age <= 30
    case 'waiting_on_you':
      return age >= 7
    case 'todo':
      return age >= 1
    // Club Card page problems are never overdue: they have no deadline
    case 'club_card_lapsed':
    case 'club_card':
      return false
  }
}

/** Most pressing first: money, renewal, reply, to-do, then the oldest. */
export function pressingOrder(a: TodayItem, b: TodayItem, today: string): number {
  const age = (i: TodayItem) => daysFrom(i.since, today) ?? 0
  return REASON_WEIGHT[b.reason] - REASON_WEIGHT[a.reason] || age(b) - age(a) || (a.business_name ?? '').localeCompare(b.business_name ?? '', 'en-GB')
}

/** The overdue items, most pressing first: the nav badge, Today's count and the desk email's first section. */
export function overdueItems(items: TodayItem[], today: string): TodayItem[] {
  return items.filter((i) => isOverdue(i, today)).sort((a, b) => pressingOrder(a, b, today))
}

/** Today's one list: overdue first, then everything else, each most pressing first. */
export function todayOrder(items: TodayItem[], today: string): TodayItem[] {
  const rank = (i: TodayItem) => (isOverdue(i, today) ? 0 : 1)
  return [...items].sort((a, b) => rank(a) - rank(b) || pressingOrder(a, b, today))
}

/** Plain words for how old an item is. */
export function ageWords(item: TodayItem, today: string): string {
  const age = daysFrom(item.since, today)
  if (age === null) return 'no date'
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`
  switch (item.reason) {
    case 'money_owed':
      return age > 0 ? `${days(age)} overdue` : 'due today'
    case 'renewal':
      return age > 0 ? `ended ${days(age)} ago` : age === 0 ? 'ends today' : `ends in ${days(-age)}`
    case 'waiting_on_you':
      return age === 0 ? 'waiting since today' : `waiting ${days(age)}`
    case 'todo':
      return age > 0 ? `${days(age)} overdue` : age === 0 ? 'due today' : `due in ${days(-age)}`
    case 'club_card_lapsed':
      return age > 0 ? `card ended ${days(age)} ago` : 'card ended'
    case 'club_card':
      return age > 0 ? `offer ended ${days(age)} ago` : age === 0 ? 'offer ends today' : `offer ends in ${days(-age)}`
  }
}

/**
 * Task-engine tasks the app no longer shows (Stage 7): replies, renewals and
 * invoices are worked out by v_business_attention instead. The engine keeps
 * running for the desk email and the routines. Hand-written to-dos, check-ins,
 * stats and editorial still show.
 */
export const HIDDEN_ENGINE_KINDS = [
  'reply', 'unanswered', 'renewal_due', 'renewal_lapsed', 'unrecorded_renewal',
  'invoice_overdue', 'invoice_due_soon', 'corr_flagged', 'auto_business', 'routine_missed', 'commitment',
]

export function isHiddenEngineTask(t: { source?: string | null; signal_key?: string | null }): boolean {
  if (t.source === 'contract_renewal') return true
  if (t.source !== 'signal') return false
  return HIDDEN_ENGINE_KINDS.includes((t.signal_key ?? '').split(':')[0])
}
