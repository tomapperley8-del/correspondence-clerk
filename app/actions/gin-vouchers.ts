'use server'

// Gin vouchers page: Sipsmith tour codes (gin_vouchers) and the reader emails to info@ (reader_mail).
// Codes are reserved by record_info_mail() and issued when Tom's reply is seen going out
// (file_sent_mail -> cc_reader_reply_seen). Here Tom settles the rest by hand.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentUser, getCurrentUserOrganizationId } from '@/lib/auth-helpers'

export type GinStatus = 'unused' | 'reserved' | 'issued' | 'void'

export type GinVoucher = {
  code: string
  sheet_row: number | null
  member_name: string | null
  email: string | null
  requested_on: string | null
  issued_on: string | null
  reserved_at: string | null
  status: GinStatus
  note: string | null
}

export type ReaderMail = {
  id: string
  from_email: string | null
  from_name: string | null
  subject: string | null
  preview: string | null
  category: string
  status: string
  voucher_code: string | null
  note: string | null
  web_link: string | null
  draft_web_link: string | null
  received_at: string | null
  drafted_at: string | null
  sent_at: string | null
}

export type GinPageData = {
  vouchers: GinVoucher[]
  readers: ReaderMail[]
  /** Reader tables are missing until migration 20261130_001 is applied. */
  readersReady: boolean
  unfinishedTemplates: string[]
}

async function context() {
  const user = await getCurrentUser()
  if (!user) return { error: 'Unauthorized' as const }
  const supabase = await createClient()
  const orgId = await getCurrentUserOrganizationId()
  if (!orgId) return { error: 'No organization found' as const }
  return { supabase, orgId }
}

export async function getGinPage(): Promise<{ data?: GinPageData; error?: string }> {
  const ctx = await context()
  if ('error' in ctx) return { error: ctx.error }
  const { supabase, orgId } = ctx

  // Supabase returns at most 1,000 rows a request; there are over 1,000 codes, so read in pages.
  const vouchers: GinVoucher[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('gin_vouchers')
      .select('code, sheet_row, member_name, email, requested_on, issued_on, reserved_at, status, note')
      .eq('organization_id', orgId)
      .order('sheet_row', { ascending: false })
      .range(from, from + 999)
    if (error) return { error: error.message }
    vouchers.push(...(data as GinVoucher[]))
    if (!data || data.length < 1000) break
  }

  const [readersRes, tplRes] = await Promise.all([
    supabase
      .from('reader_mail')
      .select('id, from_email, from_name, subject, preview, category, status, voucher_code, note, web_link, draft_web_link, received_at, drafted_at, sent_at')
      .eq('organization_id', orgId)
      .order('received_at', { ascending: false })
      .limit(300),
    supabase.from('resources').select('title, content_text').eq('organization_id', orgId).eq('category', 'template'),
  ])

  // A template is unfinished when it still has a "---" gap or an old XXX placeholder.
  const unfinishedTemplates = (tplRes.data ?? [])
    .filter((t) => /---|XXX|XXx/.test(t.content_text ?? '') && t.title !== 'Word press login')
    .map((t) => t.title as string)

  return {
    data: {
      vouchers,
      readers: (readersRes.data ?? []) as ReaderMail[],
      readersReady: !readersRes.error,
      unfinishedTemplates,
    },
  }
}

/** Mark a reserved code issued, release it back to unused, or void it. */
export async function setGinVoucher(code: string, action: 'issue' | 'release' | 'void' | 'unvoid'): Promise<{ ok: boolean; error?: string }> {
  const ctx = await context()
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const { supabase, orgId } = ctx
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  const now = new Date().toISOString()

  const change =
    action === 'issue' ? { status: 'issued', issued_on: today, updated_at: now }
    : action === 'release' ? { status: 'unused', email: null, reserved_at: null, requested_on: null, updated_at: now }
    : action === 'void' ? { status: 'void', updated_at: now }
    : { status: 'unused', updated_at: now }
  const from: GinStatus[] =
    action === 'issue' || action === 'release' ? ['reserved'] : action === 'void' ? ['unused', 'reserved'] : ['void']

  const { data, error } = await supabase
    .from('gin_vouchers')
    .update(change)
    .eq('organization_id', orgId)
    .eq('code', code)
    .in('status', from)
    .select('code')
  if (error) return { ok: false, error: error.message }
  if (!data || data.length === 0) return { ok: false, error: 'That code has changed since the page loaded. Refresh and try again.' }
  revalidatePath('/gin-vouchers')
  return { ok: true }
}

/** Close a reader email by hand: Done (dealt with) or Dismiss (nothing to do). */
export async function closeReaderMail(id: string, status: 'done' | 'dismissed'): Promise<{ ok: boolean; error?: string }> {
  const ctx = await context()
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const { supabase, orgId } = ctx
  const now = new Date().toISOString()
  const { error } = await supabase
    .from('reader_mail')
    .update({ status, closed_at: now, updated_at: now })
    .eq('organization_id', orgId)
    .eq('id', id)
  if (error) return { ok: false, error: error.message }
  revalidatePath('/gin-vouchers')
  return { ok: true }
}
