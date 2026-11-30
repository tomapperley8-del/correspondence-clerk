'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from '@/lib/toast'
import { formatDateGB } from '@/lib/utils'
import { closeReaderMail, setGinVoucher, type GinPageData, type GinStatus, type GinVoucher, type ReaderMail } from '@/app/actions/gin-vouchers'

const LOW_STOCK = 20

type View = 'unused' | 'reserved' | 'issued' | 'void' | 'all'
const VIEWS: { key: View; label: string; test: (v: GinVoucher) => boolean }[] = [
  { key: 'reserved', label: 'Reserved', test: (v) => v.status === 'reserved' },
  { key: 'unused', label: 'Unused', test: (v) => v.status === 'unused' },
  { key: 'issued', label: 'Issued', test: (v) => v.status === 'issued' },
  { key: 'void', label: 'Void', test: (v) => v.status === 'void' },
  { key: 'all', label: 'All', test: () => true },
]

const CATEGORY: Record<string, string> = {
  gin_voucher: 'Gin tour code',
  lost_card: 'Lost card',
  card_not_arrived: 'Card not arrived',
  card_digital: 'Digital card',
  reader_other: 'Other',
  freebie_entry: 'Competition entry',
}

const STATUS: Record<string, string> = {
  queued: 'Reply ready, drafted tomorrow morning',
  drafted: 'Drafted in your tom@ Drafts',
  sent: 'Reply sent',
  needs_you: 'Needs you',
  done: 'Done',
  dismissed: 'Dismissed',
  filed: 'Kept, nothing to do',
}

const chip = 'px-2.5 py-1 text-sm rounded-sm border transition-colors duration-200 ease-out whitespace-nowrap'
const btn = 'px-2 py-0.5 text-xs rounded-sm border border-gray-300 bg-white text-brand-navy hover:bg-gray-50 transition-colors duration-200 ease-out disabled:opacity-50'
const d = (s: string | null) => (s ? formatDateGB(s) : '')

type ReaderView = 'needs_you' | 'drafts' | 'closed' | 'entries'
const READER_VIEWS: { key: ReaderView; label: string; test: (r: ReaderMail) => boolean }[] = [
  { key: 'needs_you', label: 'Needs you', test: (r) => r.status === 'needs_you' },
  { key: 'drafts', label: 'Replies ready or drafted', test: (r) => r.status === 'queued' || r.status === 'drafted' },
  { key: 'closed', label: 'Sent or closed', test: (r) => ['sent', 'done', 'dismissed'].includes(r.status) },
  { key: 'entries', label: 'Competition entries', test: (r) => r.status === 'filed' },
]

export function GinVouchersTab({ data, initialView, initialQuery }: { data: GinPageData; initialView?: string; initialQuery?: string }) {
  const router = useRouter()
  const [view, setView] = useState<View>(VIEWS.some((v) => v.key === initialView) ? (initialView as View) : 'reserved')
  const [readerView, setReaderView] = useState<ReaderView>('needs_you')
  const [q, setQ] = useState(initialQuery ?? '')
  const [busy, start] = useTransition()

  const counts = useMemo(() => Object.fromEntries(VIEWS.map((v) => [v.key, data.vouchers.filter(v.test).length])), [data.vouchers])
  const readerCounts = useMemo(() => Object.fromEntries(READER_VIEWS.map((v) => [v.key, data.readers.filter(v.test).length])), [data.readers])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    // A search looks across every status
    const base = needle ? data.vouchers : data.vouchers.filter(VIEWS.find((v) => v.key === view)!.test)
    const list = needle
      ? base.filter((v) => [v.email, v.code, v.member_name].some((x) => (x ?? '').toLowerCase().includes(needle)))
      : base
    // Unused in the order they will be handed out: sheet row 1025 up first, the blank-row codes last
    if (view === 'unused' && !needle) return [...list].sort((a, b) => Number((a.sheet_row ?? 0) < 1025) - Number((b.sheet_row ?? 0) < 1025) || (a.sheet_row ?? 0) - (b.sheet_row ?? 0))
    return list
  }, [data.vouchers, view, q])

  const readerRows = useMemo(() => data.readers.filter(READER_VIEWS.find((v) => v.key === readerView)!.test), [data.readers, readerView])

  const pick = (v: View) => {
    setView(v)
    const url = new URL(window.location.href)
    url.searchParams.set('view', v)
    window.history.replaceState(null, '', url)
  }

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) => start(async () => {
    const r = await fn()
    if (!r.ok) return toast.error(r.error ?? 'Something went wrong')
    toast.success(done)
    router.refresh()
  })

  const unused = counts.unused ?? 0

  return (
    <div className="space-y-6">
      {(unused < LOW_STOCK || data.unfinishedTemplates.length > 0 || !data.readersReady) && (
        <div className="border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1">
          {unused < LOW_STOCK && <p><strong>Gin codes running low:</strong> {unused} unused left. Ask Sipsmith for more.</p>}
          {data.unfinishedTemplates.length > 0 && (
            <p><strong>Unfinished {data.unfinishedTemplates.length === 1 ? 'template' : 'templates'}</strong> (in Resources): {data.unfinishedTemplates.join(', ')}.</p>
          )}
          {!data.readersReady && <p>Reader emails are not switched on yet (the database change is waiting to be applied).</p>}
        </div>
      )}

      {data.readersReady && (
        <section className="border border-gray-200 bg-white">
          <div className="px-3 py-2 bg-brand-warm border-b border-gray-200 text-sm font-semibold text-brand-dark">Reader emails to info@</div>
          <div className="p-3">
            <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="Which reader emails">
              {READER_VIEWS.map((v) => (
                <button key={v.key} onClick={() => setReaderView(v.key)} aria-pressed={readerView === v.key}
                  className={`${chip} ${readerView === v.key ? 'bg-brand-navy text-white border-brand-navy' : 'bg-white text-brand-dark border-gray-300 hover:bg-gray-50'}`}>
                  {v.label} <span className="tabular-nums opacity-75">{readerCounts[v.key]}</span>
                </button>
              ))}
            </div>
            {readerRows.length === 0 ? (
              <p className="text-sm text-gray-600">{readerView === 'needs_you' ? 'No reader emails waiting for you.' : 'Nothing here.'}</p>
            ) : (
              <ul className="divide-y divide-gray-100 text-sm max-h-[420px] overflow-y-auto">
                {readerRows.map((r) => (
                  <li key={r.id} className="py-2 flex flex-wrap items-start gap-x-3 gap-y-1">
                    <span className="w-24 shrink-0 text-gray-500 tabular-nums">{d(r.received_at)}</span>
                    <span className="w-36 shrink-0 text-xs font-semibold text-brand-dark pt-0.5">{CATEGORY[r.category] ?? r.category}</span>
                    <div className="min-w-[260px] flex-1">
                      <div><span className="font-semibold">{r.from_name || r.from_email || 'Unknown sender'}</span>{r.from_name && r.from_email ? <span className="text-gray-500"> {r.from_email}</span> : null}</div>
                      <div className="text-gray-700">{r.subject || '(no subject)'}</div>
                      {r.preview && <div className="text-xs text-gray-500 line-clamp-2">{r.preview}</div>}
                      <div className="text-xs text-gray-500">
                        {STATUS[r.status] ?? r.status}
                        {r.voucher_code ? `, code ${r.voucher_code}` : ''}
                        {r.note ? `. ${r.note}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {r.web_link && <a href={r.web_link} target="_blank" rel="noreferrer" className={btn}>Open email in Outlook</a>}
                      {r.draft_web_link && r.status === 'drafted' && <a href={r.draft_web_link} target="_blank" rel="noreferrer" className={btn}>Open draft</a>}
                      {['needs_you', 'queued', 'drafted'].includes(r.status) && (
                        <>
                          <button disabled={busy} className={btn} onClick={() => act(() => closeReaderMail(r.id, 'done'), 'Marked done')}>Done</button>
                          <button disabled={busy} className={btn} onClick={() => act(() => closeReaderMail(r.id, 'dismissed'), 'Dismissed')}>Dismiss</button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="border border-gray-200 bg-white">
        <div className="px-3 py-2 bg-brand-warm border-b border-gray-200 text-sm font-semibold text-brand-dark">Sipsmith tour codes</div>
        <div className="p-3">
          <div className="flex flex-wrap items-center gap-1.5 mb-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which codes">
              {VIEWS.map((v) => (
                <button key={v.key} onClick={() => pick(v.key)} aria-pressed={view === v.key && !q}
                  className={`${chip} ${view === v.key && !q ? 'bg-brand-navy text-white border-brand-navy' : 'bg-white text-brand-dark border-gray-300 hover:bg-gray-50'}`}>
                  {v.label} <span className="tabular-nums opacity-75">{counts[v.key]}</span>
                </button>
              ))}
            </div>
            <label className="ml-auto flex items-center gap-2 text-sm text-gray-600">
              Search email, name or code
              <input value={q} onChange={(e) => setQ(e.target.value)} type="search"
                className="border border-gray-300 rounded-sm px-2 py-1 text-sm w-64" />
            </label>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-gray-600">{q ? 'No code matches that search.' : 'Nothing here.'}</p>
          ) : (
            <div className="overflow-x-auto max-h-[560px] overflow-y-auto border border-gray-100">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="bg-brand-warm text-left text-xs text-gray-600 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Code</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Email</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">Asked</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">Issued</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">Sheet row</th>
                    <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.slice(0, 500).map((v) => (
                    <tr key={v.code} className="align-top">
                      <td className="px-3 py-1.5 font-mono">{v.code}</td>
                      <td className="px-3 py-1.5">{statusLabel(v.status)}</td>
                      <td className="px-3 py-1.5">{v.member_name}</td>
                      <td className="px-3 py-1.5">{v.email}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{d(v.requested_on)}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{d(v.issued_on)}</td>
                      <td className="px-3 py-1.5 tabular-nums" title={v.note ?? undefined}>{v.sheet_row}{v.note ? ' *' : ''}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap space-x-1.5">
                        {v.status === 'reserved' && (
                          <>
                            <button disabled={busy} className={btn} onClick={() => act(() => setGinVoucher(v.code, 'issue'), `${v.code} marked issued`)}>Mark issued</button>
                            <button disabled={busy} className={btn} onClick={() => act(() => setGinVoucher(v.code, 'release'), `${v.code} back to unused`)}>Release</button>
                          </>
                        )}
                        {(v.status === 'unused' || v.status === 'reserved') && (
                          <button disabled={busy} className={btn} onClick={() => act(() => setGinVoucher(v.code, 'void'), `${v.code} voided`)}>Void</button>
                        )}
                        {v.status === 'void' && (
                          <button disabled={busy} className={btn} onClick={() => act(() => setGinVoucher(v.code, 'unvoid'), `${v.code} back to unused`)}>Undo void</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 500 && <p className="px-3 py-2 text-xs text-gray-500">Showing the first 500 of {rows.length}. Search to find a code or a person.</p>}
            </div>
          )}
          <p className="mt-2 text-xs text-gray-500">* has a note: hover the sheet row to read it. Codes are handed out from sheet row 1025 up; the blank-row codes go last.</p>
        </div>
      </section>
    </div>
  )
}

function statusLabel(s: GinStatus) {
  return s === 'unused' ? 'Unused' : s === 'reserved' ? 'Reserved' : s === 'issued' ? 'Issued' : 'Void'
}
