'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentUserOrganizationId } from '@/lib/auth-helpers'
import { createTask } from '@/app/actions/tasks'
import { clearFollowUpFlag } from '@/app/actions/today'

// "My list" on Today (Tom, 1 Dec 2026): lines Tom copies from the dropdowns, in his order.
// A pin is the line's key (see migration 20261201_001_today_pins); the line is worked out live.

export type TodayPin = { item_key: string; position: number; label: string | null; done_on?: string | null }

async function ctx() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' as const }
  const orgId = await getCurrentUserOrganizationId()
  if (!orgId) return { error: 'No organisation found' as const }
  return { supabase, orgId }
}

/**
 * The pins in Tom's order. Empty (not an error) until the table exists. Lines ticked before
 * `today` are cleared here (a ticked line stays struck through for the rest of its day, 8 Dec).
 * Works before migration 20261208_001 too (no done_on: ticked lines just go).
 */
export async function getTodayPins(today?: string): Promise<TodayPin[]> {
  const c = await ctx()
  if ('error' in c) return []
  const withDone = await c.supabase
    .from('today_pins')
    .select('item_key, position, label, done_on')
    .eq('organization_id', c.orgId)
    .not('item_key', 'like', '%|%') // other lists' lines: Newsletter 'nl|', business pages 'biz|<id>|'
    .order('position')
  if (!withDone.error) {
    const pins = (withDone.data ?? []) as TodayPin[]
    if (!today) return pins
    const old = pins.filter((p) => p.done_on && p.done_on < today).map((p) => p.item_key)
    if (old.length) await c.supabase.from('today_pins').delete().eq('organization_id', c.orgId).in('item_key', old)
    return pins.filter((p) => !old.includes(p.item_key))
  }
  const { data, error } = await c.supabase
    .from('today_pins')
    .select('item_key, position, label')
    .eq('organization_id', c.orgId)
    .not('item_key', 'like', '%|%') // other lists' lines: Newsletter 'nl|', business pages 'biz|<id>|'
    .order('position')
  if (error) return []
  return (data ?? []) as TodayPin[]
}

// ---- My list as a document (Tom, 8 Dec 2026) -------------------------------------------------
// Every save here is small and does not reload the page: the list on screen already shows the
// change. Text is always Tom's own, saved exactly as typed (Hard Rule 1).

/** A new typed line at a given place: an ordinary hand-written to-do, pinned there. */
export async function addMyListLine(input: { title: string; position: number; due_date?: string | null; business_id?: string | null }): Promise<{ key?: string; taskId?: string; error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { data, error } = await c.supabase
    .from('tasks')
    .insert({
      title: input.title,
      due_date: input.due_date || null,
      business_id: input.business_id || null,
      category: 'work',
      type: 'task',
      status: 'open',
      is_priority: false,
      source: 'manual',
      organization_id: c.orgId,
      position: 0,
    })
    .select('id')
    .single()
  if (error || !data) return { error: error?.message ?? 'Not added' }
  const key = `task:${data.id}`
  const pinned = await c.supabase
    .from('today_pins')
    .insert({ organization_id: c.orgId, item_key: key, label: input.title, position: input.position })
  if (pinned.error) return { error: pinned.error.message }
  return { key, taskId: data.id as string }
}

/** A heading line (Tom's own words), at a given place. `list` is '' for My list, 'nl|' for the Newsletter tab, 'biz|<id>|' for a business page. */
export async function addMyListHeading(text: string, position: number, list = ''): Promise<{ key?: string; error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const key = `${list}heading:${crypto.randomUUID()}`
  const { error } = await c.supabase.from('today_pins').insert({ organization_id: c.orgId, item_key: key, label: text, position })
  return error ? { error: error.message } : { key }
}

/** Save a typed line's words as Tom typed them (a to-do's title, or a heading's text). */
export async function saveMyListText(key: string, text: string): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const bare = key.replace(/^.*\|/, '')
  if (bare.startsWith('task:')) {
    if (!text.trim()) return {}
    const { error } = await c.supabase.from('tasks').update({ title: text }).eq('id', bare.slice(5)).eq('organization_id', c.orgId)
    if (error) return { error: error.message }
  }
  const { error } = await c.supabase.from('today_pins').update({ label: text }).eq('organization_id', c.orgId).eq('item_key', key)
  return error ? { error: error.message } : {}
}

/** A typed line's date (null clears it). */
export async function setMyListDate(taskId: string, date: string | null): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase.from('tasks').update({ due_date: date }).eq('id', taskId).eq('organization_id', c.orgId)
  return error ? { error: error.message } : {}
}

/** A typed line's business (null takes it off). */
export async function setMyListBusiness(taskId: string, businessId: string | null): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase.from('tasks').update({ business_id: businessId }).eq('id', taskId).eq('organization_id', c.orgId)
  return error ? { error: error.message } : {}
}

/**
 * Tick or untick a line. A to-do is marked done (or open again); a flagged email's flag is
 * cleared; any other line just stays struck through on My list until tomorrow.
 */
export async function setMyListDone(input: { key: string; done: boolean; today: string }): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const bare = input.key.replace(/^.*\|/, '') // a business page's 'biz|<id>|task:…'
  const [kind, id] = [bare.split(':')[0], bare.slice(bare.indexOf(':') + 1)]
  if (kind === 'task') {
    const { error } = await c.supabase
      .from('tasks')
      .update({ status: input.done ? 'done' : 'open', completed_at: input.done ? new Date().toISOString() : null })
      .eq('id', id)
      .eq('organization_id', c.orgId)
    if (error) return { error: error.message }
  } else if (kind === 'flag' && input.done) {
    const r = await clearFollowUpFlag(id)
    if (r.error) return { error: r.error }
  }
  const { error } = await c.supabase
    .from('today_pins')
    .update({ done_on: input.done ? input.today : null })
    .eq('organization_id', c.orgId)
    .eq('item_key', input.key)
  // Before migration 20261208_001 there is no done_on: the tick still counts, the line just goes.
  if (error && !/done_on/.test(error.message)) return { error: error.message }
  return {}
}

/** Move one line to a new place (between its new neighbours). */
export async function moveMyListLine(key: string, position: number): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase.from('today_pins').update({ position }).eq('organization_id', c.orgId).eq('item_key', key)
  return error ? { error: error.message } : {}
}

/** Notes Tom types under lines the app made, by line key. Empty until the table exists. */
export async function getTodayNotes(): Promise<Record<string, string>> {
  const c = await ctx()
  if ('error' in c) return {}
  const { data, error } = await c.supabase.from('today_notes').select('item_key, note').eq('organization_id', c.orgId)
  if (error) return {}
  return Object.fromEntries((data ?? []).map((n) => [n.item_key as string, n.note as string]))
}

/** Save (or, when empty, remove) the note under a line. */
export async function saveTodayNote(itemKey: string, note: string): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const q = note.trim()
    ? c.supabase.from('today_notes').upsert({ organization_id: c.orgId, item_key: itemKey, note, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,item_key' })
    : c.supabase.from('today_notes').delete().eq('organization_id', c.orgId).eq('item_key', itemKey)
  const { error } = await q
  if (error) return { error: /today_notes/.test(error.message) ? 'Notes need a database update first (ask Claude to apply it)' : error.message }
  return {}
}

/** Copy a line to the bottom of My list. */
export async function pinTodayItem(itemKey: string, label: string | null): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { data: last } = await c.supabase
    .from('today_pins')
    .select('position')
    .eq('organization_id', c.orgId)
    .order('position', { ascending: false })
    .limit(1)
  const position = (last?.[0]?.position ?? 0) + 1
  const { error } = await c.supabase
    .from('today_pins')
    .upsert({ organization_id: c.orgId, item_key: itemKey, label, position }, { onConflict: 'organization_id,item_key', ignoreDuplicates: true })
  return error ? { error: error.message } : {}
}

/** Take lines off My list (the lines themselves are untouched). Also clears pins whose line has gone. */
export async function unpinTodayItems(itemKeys: string[]): Promise<{ error?: string }> {
  if (itemKeys.length === 0) return {}
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase.from('today_pins').delete().eq('organization_id', c.orgId).in('item_key', itemKeys)
  return error ? { error: error.message } : {}
}

/** Save Tom's order after a drag: positions follow the order of the keys given. */
export async function reorderTodayPins(itemKeys: string[]): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const results = await Promise.all(
    itemKeys.map((key, i) =>
      c.supabase.from('today_pins').update({ position: i + 1 }).eq('organization_id', c.orgId).eq('item_key', key),
    ),
  )
  const failed = results.find((r) => r.error)
  return failed?.error ? { error: failed.error.message } : {}
}

/** Not relevant: hide a line until it changes (money, renewals, lapsed cards, card pages). */
export async function hideTodayItem(itemKey: string, fingerprint: string, label: string | null): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase
    .from('today_hidden')
    .upsert({ organization_id: c.orgId, item_key: itemKey, fingerprint, label }, { onConflict: 'organization_id,item_key' })
  if (error) return { error: error.message }
  await c.supabase.from('today_pins').delete().eq('organization_id', c.orgId).eq('item_key', itemKey)
  return {}
}

/** Put a hidden line back. */
export async function unhideTodayItem(itemKey: string): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { error } = await c.supabase.from('today_hidden').delete().eq('organization_id', c.orgId).eq('item_key', itemKey)
  return error ? { error: error.message } : {}
}

/** A typed line: an ordinary hand-written to-do (in Tom's words, untouched), pinned to My list. */
export async function addTypedTodayItem(input: { title: string; due_date?: string | null; business_id?: string | null }): Promise<{ error?: string }> {
  const title = input.title.trim()
  if (!title) return { error: 'Type something first' }
  const created = await createTask({ title, due_date: input.due_date || null, business_id: input.business_id || null })
  if (created.error || !created.data) return { error: created.error ?? 'Not added' }
  return pinTodayItem(`task:${created.data.id}`, title)
}

/**
 * Another list's order (Stage 21: the Newsletter tab 'nl|', a business page 'biz|<id>|'). Lines not
 * placed yet go to the end in the order given; lines ticked before today are cleared.
 */
export async function getListPins(prefix: string, itemKeys: string[], today: string): Promise<TodayPin[]> {
  const fallback = itemKeys.map((k, i) => ({ item_key: `${prefix}${k}`, position: i + 1, label: null, done_on: null }))
  if (!/^[a-z]+\|([0-9a-f-]{36}\|)?$/.test(prefix)) return fallback
  const c = await ctx()
  if ('error' in c) return []
  const { data, error } = await c.supabase
    .from('today_pins')
    .select('item_key, position, label, done_on')
    .eq('organization_id', c.orgId)
    .like('item_key', `${prefix}%`)
    .order('position')
  if (error) return fallback
  let pins = (data ?? []) as TodayPin[]
  const old = pins.filter((p) => p.done_on && p.done_on < today).map((p) => p.item_key)
  if (old.length) {
    await c.supabase.from('today_pins').delete().eq('organization_id', c.orgId).in('item_key', old)
    pins = pins.filter((p) => !old.includes(p.item_key))
  }
  const have = new Set(pins.map((p) => p.item_key))
  let last = pins.at(-1)?.position ?? 0
  const missing = itemKeys.filter((k) => !have.has(`${prefix}${k}`)).map((k) => ({ organization_id: c.orgId, item_key: `${prefix}${k}`, position: ++last, label: null }))
  if (missing.length) {
    const added = await c.supabase.from('today_pins').upsert(missing, { onConflict: 'organization_id,item_key', ignoreDuplicates: true })
    if (!added.error) pins = [...pins, ...missing.map((m) => ({ item_key: m.item_key, position: m.position, label: null, done_on: null }))]
  }
  return pins
}

/** A to-do typed on a business page's list: a hand-written to-do for that business, placed there. */
export async function addBusinessLine(input: { businessId: string; title: string; position: number }): Promise<{ key?: string; error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { data, error } = await c.supabase
    .from('tasks')
    .insert({
      title: input.title,
      business_id: input.businessId,
      category: 'work',
      type: 'task',
      status: 'open',
      is_priority: false,
      source: 'manual',
      organization_id: c.orgId,
      position: 0,
    })
    .select('id')
    .single()
  if (error || !data) return { error: error?.message ?? 'Not added' }
  const key = `biz|${input.businessId}|task:${data.id}`
  const pinned = await c.supabase.from('today_pins').insert({ organization_id: c.orgId, item_key: key, label: input.title, position: input.position })
  if (pinned.error) return { error: pinned.error.message }
  return { key }
}
