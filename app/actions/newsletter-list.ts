'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentUserOrganizationId } from '@/lib/auth-helpers'
import { NEWSLETTER_CATEGORY } from '@/lib/calendar'
import { markNewsletterUsed, type NewsletterItem } from '@/app/actions/calendar'
import type { TodayPin } from '@/app/actions/today-pins'

// The Newsletter tab's next-issue list as a document (Stage 21b, Tom 8 Dec 2026). The order and the
// headings live in today_pins under keys that start "nl|" (`nl|task:<id>`, `nl|editorial:<id>`,
// `nl|commitment:<id>`, `nl|heading:<uuid>`), so this list keeps its own order apart from My list on
// Today (getTodayPins leaves "nl|" keys out). The items themselves are the same newsletter items as
// before (getNewsletterList). Saves here don't reload the page.

const NL = 'nl|'

async function ctx() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' as const }
  const orgId = await getCurrentUserOrganizationId()
  if (!orgId) return { error: 'No organisation found' as const }
  return { supabase, orgId }
}

/**
 * The list's order. Items not placed yet (added from a business page, an email, Today) go at the
 * end in date order; lines ticked before today are cleared.
 */
export async function getNewsletterPins(itemKeys: string[], today: string): Promise<TodayPin[]> {
  const c = await ctx()
  if ('error' in c) return []
  const { data, error } = await c.supabase
    .from('today_pins')
    .select('item_key, position, label, done_on')
    .eq('organization_id', c.orgId)
    .like('item_key', `${NL}%`)
    .order('position')
  if (error) return itemKeys.map((k, i) => ({ item_key: `${NL}${k}`, position: i + 1, label: null, done_on: null }))
  let pins = (data ?? []) as TodayPin[]
  const old = pins.filter((p) => p.done_on && p.done_on < today).map((p) => p.item_key)
  if (old.length) {
    await c.supabase.from('today_pins').delete().eq('organization_id', c.orgId).in('item_key', old)
    pins = pins.filter((p) => !old.includes(p.item_key))
  }
  const have = new Set(pins.map((p) => p.item_key))
  let last = pins.at(-1)?.position ?? 0
  const missing = itemKeys.filter((k) => !have.has(`${NL}${k}`)).map((k) => ({ organization_id: c.orgId, item_key: `${NL}${k}`, position: ++last, label: null }))
  if (missing.length) {
    const added = await c.supabase.from('today_pins').upsert(missing, { onConflict: 'organization_id,item_key', ignoreDuplicates: true })
    if (!added.error) pins = [...pins, ...missing.map((m) => ({ item_key: m.item_key, position: m.position, label: null, done_on: null }))]
  }
  return pins
}

/** A line typed on the list: a For Newsletter to-do for the issue, in Tom's words, placed there. */
export async function addNewsletterLine(input: { title: string; position: number; date: string }): Promise<{ key?: string; error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const { data: cat } = await c.supabase
    .from('task_categories')
    .select('id')
    .eq('organization_id', c.orgId)
    .ilike('name', NEWSLETTER_CATEGORY)
    .limit(1)
  const { data, error } = await c.supabase
    .from('tasks')
    .insert({
      title: input.title,
      due_date: input.date,
      category: 'work',
      type: 'task',
      task_category_id: cat?.[0]?.id ?? null,
      status: 'open',
      is_priority: false,
      source: 'manual',
      organization_id: c.orgId,
      position: 0,
    })
    .select('id')
    .single()
  if (error || !data) return { error: error?.message ?? 'Not added' }
  const key = `${NL}task:${data.id}`
  const pinned = await c.supabase.from('today_pins').insert({ organization_id: c.orgId, item_key: key, label: input.title, position: input.position })
  if (pinned.error) return { error: pinned.error.message }
  return { key }
}

/** "It has gone in" (tick), or back on the list (untick; hand-written items only). */
export async function setNewsletterDone(input: { key: string; done: boolean; today: string; label?: string }): Promise<{ error?: string }> {
  const c = await ctx()
  if ('error' in c) return c
  const bare = input.key.slice(NL.length)
  const kind = bare.split(':')[0] as NewsletterItem['kind']
  const id = bare.slice(bare.indexOf(':') + 1)
  if (input.done) {
    const r = await markNewsletterUsed(kind, id)
    if (r.error) return r
  } else {
    if (kind !== 'task') return { error: 'This one came from an email, so it can’t go back on the list from here' }
    const { error } = await c.supabase.from('tasks').update({ status: 'open', completed_at: null }).eq('id', id).eq('organization_id', c.orgId)
    if (error) return { error: error.message }
  }
  const { error } = await c.supabase
    .from('today_pins')
    .update({ done_on: input.done ? input.today : null, ...(input.label ? { label: input.label } : {}) })
    .eq('organization_id', c.orgId)
    .eq('item_key', input.key)
  return error ? { error: error.message } : {}
}
