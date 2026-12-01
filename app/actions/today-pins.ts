'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentUserOrganizationId } from '@/lib/auth-helpers'
import { createTask } from '@/app/actions/tasks'

// "My list" on Today (Tom, 1 Dec 2026): lines Tom copies from the dropdowns, in his order.
// A pin is the line's key (see migration 20261201_001_today_pins); the line is worked out live.

export type TodayPin = { item_key: string; position: number; label: string | null }

async function ctx() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' as const }
  const orgId = await getCurrentUserOrganizationId()
  if (!orgId) return { error: 'No organisation found' as const }
  return { supabase, orgId }
}

/** The pins in Tom's order. Empty (not an error) until the table exists. */
export async function getTodayPins(): Promise<TodayPin[]> {
  const c = await ctx()
  if ('error' in c) return []
  const { data, error } = await c.supabase
    .from('today_pins')
    .select('item_key, position, label')
    .eq('organization_id', c.orgId)
    .order('position')
  if (error) return []
  return (data ?? []) as TodayPin[]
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
