import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReaderDesk, ReaderLine } from '@/lib/email/desk-email'

type Row = { from_email: string | null; from_name: string | null; subject: string | null; category: string; note: string | null }

const who = (r: Row) => r.from_name || r.from_email || 'unknown sender'
const toLine = (r: Row): ReaderLine => ({ who: who(r), subject: r.subject, category: r.category, note: r.note })

/**
 * Reader emails for the desk email: replies drafted since `since`, open ones needing Tom, and the gin stock.
 * Returns null if the reader tables are not there yet (migration 20261130_001 not applied), so the
 * desk email never fails because of them.
 */
export async function loadReaderDesk(supabase: SupabaseClient, orgId: string, since: string): Promise<ReaderDesk | null> {
  const cols = 'from_email, from_name, subject, category, note'
  const [drafted, needsYou, gin] = await Promise.all([
    supabase.from('reader_mail').select(cols).eq('organization_id', orgId).eq('status', 'drafted').gte('drafted_at', since).order('received_at'),
    supabase.from('reader_mail').select(cols).eq('organization_id', orgId).eq('status', 'needs_you').order('received_at'),
    supabase.from('gin_vouchers').select('code', { count: 'exact', head: true }).eq('organization_id', orgId).eq('status', 'unused'),
  ])
  if (drafted.error || needsYou.error || gin.error) {
    console.error('[readers] desk read skipped:', (drafted.error ?? needsYou.error ?? gin.error)?.message)
    return null
  }
  return {
    drafted: (drafted.data as Row[]).map(toLine),
    needsYou: (needsYou.data as Row[]).map(toLine),
    ginUnused: gin.count ?? 0,
  }
}
