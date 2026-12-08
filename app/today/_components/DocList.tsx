'use client'

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from '@/lib/toast'
import { cn, formatDateGB } from '@/lib/utils'
import { addDays, daysFrom } from '@/lib/today'
import { CALENDAR_KINDS, type CalendarKind } from '@/lib/calendar'
import { ActionMenu, type MenuEntry } from '@/components/ui/action-menu'
import { deleteTodayTask, undoDeleteTodayTask, getBusinessNames } from '@/app/actions/today'
import { changeTaskKind } from '@/app/actions/calendar'
import {
  addMyListLine, addMyListHeading, saveMyListText, setMyListDate, setMyListBusiness, setMyListDone,
  moveMyListLine, unpinTodayItems, pinTodayItem, saveTodayNote, type TodayPin,
} from '@/app/actions/today-pins'

// My list as a document (Tom, 8 Dec 2026: "click in and type and edit immediately ... segmented
// by visible lines that I can drag around"). Every line is a line of text you can click into.
// Typing saves by itself a moment after you stop (no Add or Save button), and nothing reloads the
// page: the list on screen is changed first, then saved.
//   Enter          a new line under this one
//   Backspace      on an empty line deletes it
//   Up / Down      move between lines
//   Alt+Up / Down  move the line itself (or drag it by its grip)
//   "# " + words   on a new line makes a heading; or use Add heading
// Each line: a tick box (struck through until tomorrow), a date chip and a business chip, and on
// hover Delete and More (Snooze, Change to). Lines the app made (money owed, renewals, emails)
// keep their own wording and can be ticked, moved or taken off, not retyped (Hard Rule 1).

/** What the page knows about a pinned line. */
export type DocSource = {
  key: string
  /** A hand-written to-do: its words, date and business can change here. */
  editable: boolean
  taskId: string | null
  text: string
  /** The grey line under a line the app made. */
  detail: string | null
  date: string | null
  businessId: string | null
  businessName: string | null
  pill: { text: string; className: string } | null
  muted: boolean
  /** A line the app made whose date can still be moved (newsletter items). */
  dateEditable?: boolean
  /** Where the line comes from, for lists that need it (the newsletter's item kind and id). */
  ref?: { kind: string; id: string }
}

type Result = { error?: string }

/** How a list saves. My list on Today uses TODAY_OPS; the Newsletter tab has its own. */
export type DocOps = {
  addLine: (title: string, position: number) => Promise<{ key?: string; error?: string }>
  addHeading: (text: string, position: number) => Promise<{ key?: string; error?: string }>
  saveText: (key: string, text: string) => Promise<Result>
  setDate: (src: DocSource, date: string | null) => Promise<Result>
  setBusiness: (taskId: string, businessId: string | null) => Promise<Result>
  setDone: (key: string, done: boolean, today: string, label: string) => Promise<Result>
  move: (key: string, position: number) => Promise<Result>
  unpin: (keys: string[]) => Promise<Result>
  /** Delete the line's own record (a typed to-do, a newsletter item); returns an Undo when it can. */
  remove: (key: string, src: DocSource | null, label: string) => Promise<{ error?: string; undo?: () => Promise<Result> }>
  changeKind: (src: DocSource, to: CalendarKind) => Promise<Result>
  /** Kinds offered under Change to. */
  kinds: readonly { value: CalendarKind; label: string }[]
  /** Whether a ticked line can be unticked. */
  canUntick: (key: string) => boolean
  /** What the tick box means, for screen readers ("Done", "It has gone in"). */
  tickLabel: string
}

/** Strip a list's key prefix ("nl|", "biz|<id>|"). */
const bareKey = (k: string) => k.replace(/^.*\|/, '')

export const TODAY_OPS: DocOps = {
  addLine: (title, position) => addMyListLine({ title, position }),
  addHeading: (text, position) => addMyListHeading(text, position),
  saveText: saveMyListText,
  setDate: (src, date) => (src.taskId ? setMyListDate(src.taskId, date) : Promise.resolve({})),
  setBusiness: setMyListBusiness,
  setDone: (key, done, today) => setMyListDone({ key, done, today }),
  move: moveMyListLine,
  unpin: unpinTodayItems,
  remove: async (key, _src, label) => {
    if (!key.startsWith('task:')) return unpinTodayItems([key]) // a heading, or a line the app made: off My list only
    const r = await deleteTodayTask(key.slice(5))
    await unpinTodayItems([key])
    if (r.error || r.backupId === undefined) return { error: r.error ?? 'Not deleted' }
    const backupId = r.backupId
    return {
      undo: async () => {
        const back = await undoDeleteTodayTask(backupId)
        if (back.error) return back
        return pinTodayItem(key, label)
      },
    }
  },
  changeKind: async (src, to) => (src.taskId ? changeTaskKind(src.taskId, to) : { error: 'Not a to-do' }),
  kinds: CALENDAR_KINDS.filter((k) => k.value !== 'todo'),
  canUntick: () => true,
  tickLabel: 'Done',
}

type Line = {
  key: string
  position: number
  heading: boolean
  done: boolean
  /** Not saved yet: made here a moment ago. */
  fresh: boolean
  src: DocSource | null
  /** Words shown when the page no longer has the line (a ticked to-do). */
  label: string
}

type Edit = { text?: string; date?: string | null; businessId?: string | null; businessName?: string | null }

const SAVE_AFTER_MS = 600
const chip = 'inline-flex items-center text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap transition-colors duration-200 ease-out'
const ghostChip = `${chip} text-gray-500 border border-dashed border-black/[0.15] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-brand-dark`
const hoverBtn = 'inline-flex items-center text-xs font-semibold px-2 min-h-7 rounded-sm text-gray-600 hover:text-brand-dark hover:bg-black/[0.05] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 ease-out whitespace-nowrap'

/** Nothing typed yet (a new heading's "# " counts as nothing). */
const blank = (t: string) => !t.replace(/^#\s*/, '').trim()

let namesCache: Promise<{ id: string; name: string }[]> | null = null
const businessNames = () => (namesCache ??= getBusinessNames())

function datePill(date: string | null, today: string): { text: string; className: string } | null {
  if (!date) return null
  const late = daysFrom(date, today) ?? 0
  if (late > 0) return { text: `${late} day${late === 1 ? '' : 's'} overdue`, className: 'bg-ms-red text-ms-red-text' }
  if (late === 0) return { text: 'today', className: 'bg-ms-orange text-ms-orange-text' }
  if (late === -1) return { text: 'tomorrow', className: 'bg-ms-blue text-ms-blue-text' }
  return { text: formatDateGB(`${date}T12:00:00Z`).slice(0, 5), className: 'bg-ms-blue text-ms-blue-text' }
}

export function DocList({
  pins,
  setPins,
  lineFor,
  today,
  onChanged,
  onRefresh,
  ops = TODAY_OPS,
  title = 'My list',
  hint = 'Click a line to type. Enter for a new line. Saves as you go.',
  frame = true,
  showBusiness = true,
}: {
  /** The business chip (off on a business's own page). */
  showBusiness?: boolean
  ops?: DocOps
  title?: string
  hint?: string
  /** Draw its own box and heading (Today); off when a page's section already has them. */
  frame?: boolean
  /** Held by the page, so Add to my list elsewhere shows here at once. */
  pins: TodayPin[]
  setPins: React.Dispatch<React.SetStateAction<TodayPin[]>>
  lineFor: (key: string) => DocSource | undefined
  today: string
  /** Counts elsewhere (the nav badge, the calendar) may have changed. */
  onChanged: () => void
  /** Fetch the page again (only for changes that alter which lines exist). */
  onRefresh: () => void
}) {
  const [edits, setEdits] = useState<Map<string, Edit>>(new Map())
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)
  const [tail, setTail] = useState('')
  const inputs = useRef(new Map<string, HTMLElement>())
  const focusNext = useRef<{ key: string; at: 'start' | 'end' } | null>(null)
  const timers = useRef(new Map<string, number>())
  /** A line made here gets its real key from the server; later saves go there. */
  const realKey = useRef(new Map<string, string>())
  const creating = useRef(new Map<string, Promise<string | null>>())

  /** To-dos made (or unticked) here that the page hasn't fetched yet: shown from what's typed. */
  const local = useRef(new Set<string>())
  const sourceFor = (key: string, label: string | null): DocSource | null => {
    const hit = lineFor(key)
    if (hit) return hit
    if (!local.current.has(key) || !bareKey(key).startsWith('task:')) return null
    return { key, editable: true, taskId: bareKey(key).slice(5), text: label ?? '', detail: null, date: null, businessId: null, businessName: null, pill: null, muted: false }
  }

  const lines = useMemo<Line[]>(() => {
    const out: Line[] = []
    for (const p of pins) {
      const heading = bareKey(p.item_key).startsWith('heading:')
      const fresh = p.item_key.startsWith('new:')
      const src = heading || fresh ? null : sourceFor(p.item_key, p.label)
      const done = !!p.done_on
      if (!heading && !fresh && !src && !done) continue // gone: dropped below
      out.push({ key: p.item_key, position: p.position, heading, done, fresh, src, label: p.label ?? '' })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourceFor reads lineFor and a ref
  }, [pins, lineFor])

  // Pins whose line has gone (paid, replied) drop off by themselves (as before, 1 Dec).
  const stale = pins
    .filter((p) => !bareKey(p.item_key).startsWith('heading:') && !p.item_key.startsWith('new:') && !p.done_on && !sourceFor(p.item_key, p.label))
    .map((p) => p.item_key)
    .join('|')
  useEffect(() => {
    if (!stale) return
    const keys = stale.split('|')
    setPins((ps) => ps.filter((p) => !keys.includes(p.item_key)))
    ops.unpin(keys)
  }, [stale, setPins, ops])

  useLayoutEffect(() => {
    const f = focusNext.current
    if (!f) return
    const el = inputs.current.get(f.key)
    if (!el) return
    focusNext.current = null
    el.focus()
    if (el instanceof HTMLInputElement) {
      const at = f.at === 'start' ? 0 : el.value.length
      el.setSelectionRange(at, at)
    }
  })

  // Save anything still waiting when the page is left.
  useEffect(() => {
    const t = timers.current
    return () => t.forEach((id) => window.clearTimeout(id))
  }, [])

  const keyOf = (k: string) => realKey.current.get(k) ?? k
  const edit = (key: string, e: Edit) => setEdits((m) => new Map(m).set(key, { ...m.get(key), ...e }))
  const textOf = (l: Line) => edits.get(l.key)?.text ?? (l.heading ? l.label : l.src?.text ?? l.label)

  function positionAfter(index: number): number {
    const here = lines[index]?.position ?? 0
    const next = lines[index + 1]?.position
    return next === undefined ? here + 1 : (here + next) / 2
  }

  /** Make the server copy of a line typed here; resolves to its real key. */
  function create(tempKey: string, text: string, position: number): Promise<string | null> {
    const had = creating.current.get(tempKey)
    if (had) return had
    const asHeading = /^#\s/.test(text)
    const p = (asHeading ? ops.addHeading(text.replace(/^#\s+/, ''), position) : ops.addLine(text, position)).then((r) => {
      if (r.error || !r.key) {
        toast.error(r.error ?? 'Not saved')
        creating.current.delete(tempKey)
        return null
      }
      const key = r.key
      realKey.current.set(tempKey, key)
      local.current.add(key)
      // Swap the temporary line for the saved one, keeping what's been typed since.
      setPins((ps) => ps.map((x) => (x.item_key === tempKey ? { ...x, item_key: key, label: asHeading ? text.replace(/^#\s+/, '') : text } : x)))
      setEdits((m) => {
        const n = new Map(m)
        const typed = n.get(tempKey)
        n.delete(tempKey)
        if (typed) n.set(key, asHeading && typed.text ? { ...typed, text: typed.text.replace(/^#\s+/, '') } : typed)
        return n
      })
      if (inputs.current.has(tempKey) && document.activeElement === inputs.current.get(tempKey)) focusNext.current = { key, at: 'end' }
      onChanged()
      return key
    })
    creating.current.set(tempKey, p)
    return p
  }

  function scheduleSave(line: Line, text: string) {
    const was = timers.current.get(line.key)
    if (was) window.clearTimeout(was)
    timers.current.set(
      line.key,
      window.setTimeout(() => {
        timers.current.delete(line.key)
        void save(line, text)
      }, SAVE_AFTER_MS),
    )
  }

  async function save(line: Line, text: string) {
    if (line.fresh) {
      if (blank(text)) return
      const before = creating.current.get(line.key)
      const key = await create(line.key, text, line.position)
      // Typed more while it was being made: save the latest words too.
      if (key && before) await ops.saveText(key, text)
      return
    }
    if (!line.heading && !text.trim()) return // an emptied to-do keeps its words until deleted
    const r = await ops.saveText(keyOf(line.key), text)
    if (r.error) toast.error(`Not saved: ${r.error}`)
  }

  function flush(line: Line) {
    const t = timers.current.get(line.key)
    if (!t) return
    window.clearTimeout(t)
    timers.current.delete(line.key)
    void save(line, textOf(line))
  }

  function newLineAfter(index: number, text = '') {
    const key = `new:${crypto.randomUUID()}`
    const position = positionAfter(index)
    setPins((ps) => [...ps, { item_key: key, position, label: text, done_on: null }].sort((a, b) => a.position - b.position))
    if (text) edit(key, { text })
    focusNext.current = { key, at: 'end' }
    if (text) scheduleSave({ key, position, heading: false, done: false, fresh: true, src: null, label: text }, text)
  }

  function addHeading() {
    const key = `new:${crypto.randomUUID()}`
    const position = (lines.at(-1)?.position ?? 0) + 1
    setPins((ps) => [...ps, { item_key: key, position, label: '# ', done_on: null }])
    edit(key, { text: '# ' })
    focusNext.current = { key, at: 'end' }
  }

  async function removeLine(line: Line, index: number) {
    const t = timers.current.get(line.key)
    if (t) window.clearTimeout(t)
    timers.current.delete(line.key)
    const prev = lines[index - 1] ?? lines[index + 1]
    if (prev) focusNext.current = { key: prev.key, at: 'end' }
    setPins((ps) => ps.filter((p) => p.item_key !== line.key))
    const pending = creating.current.get(line.key)
    const key = pending ? await pending : line.fresh ? null : line.key
    if (!key) return
    const words = textOf(line) || line.label || 'line'
    const r = await ops.remove(key, line.src, words)
    if (r.error) {
      toast.error(r.error)
      return
    }
    const undo = r.undo
    if (undo) {
      toast.undo(`Deleted: ${words}`, async () => {
        const back = await undo()
        if (back.error) return toast.error(back.error)
        local.current.add(key)
        await ops.move(key, line.position)
        setPins((ps) => [...ps.filter((p) => p.item_key !== key), { item_key: key, position: line.position, label: words, done_on: null }].sort((a, b) => a.position - b.position))
        onRefresh()
      })
      onChanged()
    }
  }

  function move(line: Line, toIndex: number) {
    const from = lines.findIndex((l) => l.key === line.key)
    if (from < 0 || toIndex < 0 || toIndex >= lines.length || toIndex === from) return
    const rest = lines.filter((l) => l.key !== line.key)
    const before = rest[toIndex - 1]?.position
    const after = rest[toIndex]?.position
    const position =
      before === undefined ? (after ?? 0) - 1 : after === undefined ? before + 1 : (before + after) / 2
    setPins((ps) => ps.map((p) => (p.item_key === line.key ? { ...p, position } : p)).sort((a, b) => a.position - b.position))
    focusNext.current = { key: line.key, at: 'end' }
    void (async () => {
      const pending = creating.current.get(line.key)
      const key = pending ? await pending : line.key
      if (!key) return
      const r = await ops.move(key, position)
      if (r.error) toast.error(r.error)
    })()
  }

  async function tick(line: Line, done: boolean) {
    const key = keyOf(line.key)
    if (!done) local.current.add(key)
    setPins((ps) => ps.map((p) => (p.item_key === line.key ? { ...p, done_on: done ? today : null, label: textOf(line) || p.label } : p)))
    const r = await ops.setDone(key, done, today, textOf(line) || line.label)
    if (r.error) {
      toast.error(r.error)
      setPins((ps) => ps.map((p) => (p.item_key === line.key ? { ...p, done_on: done ? null : today } : p)))
      return
    }
    onChanged()
    if (!done && bareKey(key).startsWith('task:')) onRefresh()
  }

  async function setDate(line: Line, date: string | null) {
    const src = line.src
    if (!src) return
    edit(line.key, { date })
    const r = await ops.setDate(src, date)
    if (r.error) toast.error(r.error)
    else onChanged()
  }

  async function setBusiness(line: Line, biz: { id: string; name: string } | null) {
    const taskId = line.src?.taskId
    if (!taskId) return
    edit(line.key, { businessId: biz?.id ?? null, businessName: biz?.name ?? null })
    const r = await ops.setBusiness(taskId, biz?.id ?? null)
    if (r.error) toast.error(r.error)
  }

  async function changeKind(line: Line, to: CalendarKind) {
    const src = line.src
    if (!src) return
    const r = await ops.changeKind(src, to)
    if (r.error) toast.error(r.error)
    else {
      toast.success(`Now: ${CALENDAR_KINDS.find((k) => k.value === to)?.label}`)
      onRefresh()
    }
  }

  function onKey(e: React.KeyboardEvent, line: Line, index: number) {
    const el = e.currentTarget as HTMLInputElement
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      move(line, index + (e.key === 'ArrowUp' ? -1 : 1))
      return
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const to = e.key === 'ArrowUp' ? lines[index - 1] : lines[index + 1]
      e.preventDefault()
      const target = to ? inputs.current.get(to.key) : e.key === 'ArrowDown' ? inputs.current.get('tail') : undefined
      target?.focus()
      if (target instanceof HTMLInputElement) target.setSelectionRange(target.value.length, target.value.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      flush(line)
      newLineAfter(index)
      return
    }
    if (e.key === 'Backspace' && 'value' in el && el.value === '' && (line.heading || line.fresh || line.src?.editable)) {
      e.preventDefault()
      void removeLine(line, index)
    }
  }

  const menuFor = (line: Line, index: number): MenuEntry[] => {
    const entries: MenuEntry[] = []
    if (line.src?.editable || line.src?.dateEditable) {
      const date = edits.get(line.key)?.date !== undefined ? edits.get(line.key)!.date! : line.src.date
      entries.push({
        group: 'Snooze',
        items: [
          { label: 'Tomorrow', onSelect: () => setDate(line, addDays(today, 1)) },
          { label: '3 days', onSelect: () => setDate(line, addDays(date && date > today ? date : today, 3)) },
          { label: '1 week', onSelect: () => setDate(line, addDays(date && date > today ? date : today, 7)) },
        ],
      })
      entries.push({ group: 'Change to', items: ops.kinds.map((k) => ({ label: k.label, onSelect: () => changeKind(line, k.value) })) })
    }
    const biz = line.src?.businessId
    if (biz) entries.push({ label: 'Open the business', href: `/businesses/${biz}` })
    entries.push({ label: 'Move up', onSelect: () => move(line, index - 1), disabled: index === 0 })
    entries.push({ label: 'Move down', onSelect: () => move(line, index + 1), disabled: index === lines.length - 1 })
    return entries
  }

  return (
    <section aria-label={title} className={frame ? 'bg-white rounded-sm border-2 border-brand-navy/25 shadow-[var(--shadow-md)] overflow-hidden' : undefined}>
      {frame ? (
        <div className="flex items-baseline gap-3 px-4 pt-3 pb-2">
          <h2 className="text-2xl font-semibold text-brand-dark" style={{ fontFamily: 'var(--font-serif)' }}>{title}</h2>
          <span className="text-xs text-gray-600">{hint}</span>
        </div>
      ) : (
        <p className="text-xs text-gray-600 pb-2">{hint}</p>
      )}
      <ul aria-label={title} className="border-t border-black/[0.06]">
        {lines.map((line, index) => {
          const e = edits.get(line.key)
          const text = textOf(line)
          const src = line.src
          const editable = line.heading || line.fresh || !!src?.editable
          const date = e?.date !== undefined ? e.date : src?.date ?? null
          const bizId = e?.businessId !== undefined ? e.businessId : src?.businessId ?? null
          const bizName = e?.businessName !== undefined ? e.businessName : src?.businessName ?? null
          const pill = src?.editable || (src?.dateEditable && e?.date !== undefined) ? datePill(date, today) : src?.pill ?? null
          return (
            <li
              key={line.key}
              onDragOver={(ev) => {
                if (!dragKey) return
                ev.preventDefault()
                setOverKey(line.key)
              }}
              onDragLeave={() => setOverKey((k) => (k === line.key ? null : k))}
              onDrop={(ev) => {
                ev.preventDefault()
                const dragged = lines.find((l) => l.key === dragKey)
                if (dragged) move(dragged, index)
                setDragKey(null)
                setOverKey(null)
              }}
              className={cn(
                'group flex items-center gap-2 pr-3 border-b border-black/[0.08] transition-colors duration-200 ease-out focus-within:bg-brand-warm/60',
                line.heading ? 'pt-4 pb-1 bg-brand-paper' : 'min-h-11',
                dragKey === line.key && 'opacity-40',
                overKey === line.key && dragKey !== line.key && 'border-t-2 border-t-brand-navy',
                src?.muted && 'opacity-70',
              )}
            >
              <span
                draggable
                onDragStart={(ev) => {
                  setDragKey(line.key)
                  ev.dataTransfer.effectAllowed = 'move'
                  const li = (ev.currentTarget as HTMLElement).closest('li')
                  if (li) ev.dataTransfer.setDragImage(li, 12, 12)
                }}
                onDragEnd={() => {
                  setDragKey(null)
                  setOverKey(null)
                }}
                aria-hidden="true"
                title="Drag to move"
                className="pl-2 pr-0.5 self-stretch flex items-center cursor-grab select-none text-gray-300 group-hover:text-gray-500"
              >
                ⋮⋮
              </span>
              {line.heading ? (
                <span className="w-4" aria-hidden="true" />
              ) : (
                <input
                  type="checkbox"
                  checked={line.done}
                  disabled={line.fresh || (line.done && !ops.canUntick(keyOf(line.key)))}
                  onChange={(ev) => tick(line, ev.target.checked)}
                  aria-label={`${ops.tickLabel}: ${text || 'new line'}`}
                  className="size-4 shrink-0 accent-brand-navy cursor-pointer"
                />
              )}
              <div className="min-w-0 flex-1 py-1.5">
                {editable && !line.done ? (
                  <input
                    ref={(el) => {
                      if (el) inputs.current.set(line.key, el)
                      else inputs.current.delete(line.key)
                    }}
                    value={text}
                    onChange={(ev) => {
                      edit(line.key, { text: ev.target.value })
                      scheduleSave(line, ev.target.value)
                    }}
                    onBlur={() => {
                      flush(line)
                      if (line.fresh && blank(textOf(line)) && !creating.current.has(line.key)) {
                        setPins((ps) => ps.filter((p) => p.item_key !== line.key))
                      }
                    }}
                    onKeyDown={(ev) => onKey(ev, line, index)}
                    aria-label={line.heading ? 'Heading' : `Line ${index + 1}`}
                    placeholder={line.heading ? 'Heading' : 'Type here'}
                    className={cn(
                      'w-full bg-transparent border-0 p-0 focus:outline-none focus:ring-0 text-brand-dark placeholder:text-gray-400',
                      line.heading || /^#\s/.test(text) ? 'text-lg font-semibold' : 'text-[0.95rem]',
                    )}
                    style={line.heading ? { fontFamily: 'var(--font-serif)' } : undefined}
                  />
                ) : (
                  <div
                    ref={(el) => {
                      if (el) inputs.current.set(line.key, el)
                      else inputs.current.delete(line.key)
                    }}
                    tabIndex={0}
                    onKeyDown={(ev) => onKey(ev, line, index)}
                    className="focus:outline-none"
                  >
                    <span className={cn('block text-[0.95rem] truncate', line.done ? 'line-through text-gray-500' : 'font-semibold text-brand-dark')}>
                      {text || line.label}
                    </span>
                    {src?.detail && !line.done && <span className="block text-xs text-gray-600 truncate">{src.detail}</span>}
                  </div>
                )}
              </div>
              {!line.heading && !line.done && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {src?.editable ? (
                    <>
                      {showBusiness && <BusinessChip name={bizName} id={bizId} onPick={(b) => setBusiness(line, b)} />}
                      <DateChip date={date} pill={pill} onPick={(d) => setDate(line, d)} />
                    </>
                  ) : src?.dateEditable ? (
                    <DateChip date={date} pill={pill} onPick={(d) => d && setDate(line, d)} />
                  ) : (
                    pill && <span className={cn(chip, pill.className)}>{pill.text}</span>
                  )}
                </div>
              )}
              <div className="flex items-center shrink-0">
                <button type="button" className={hoverBtn} onClick={() => removeLine(line, index)}>
                  {src && !src.editable ? 'Take off' : 'Delete'}<span className="sr-only">: {text || 'line'}</span>
                </button>
                {!line.fresh && !line.done && !line.heading && (
                  <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 ease-out">
                    <ActionMenu entries={menuFor(line, index)} accessibleLabel={`More for ${text || 'line'}`} />
                  </span>
                )}
              </div>
            </li>
          )
        })}
        <li className="flex items-center gap-2 pr-3 min-h-11">
          <span className="pl-2 pr-0.5 text-transparent select-none" aria-hidden="true">⋮⋮</span>
          <span className="size-4 shrink-0 rounded-sm border border-dashed border-black/20" aria-hidden="true" />
          <input
            ref={(el) => {
              if (el) inputs.current.set('tail', el)
            }}
            value={tail}
            onChange={(ev) => {
              const v = ev.target.value
              if (!v) return setTail('')
              setTail('')
              newLineAfter(lines.length - 1, v)
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'ArrowUp' && lines.length) {
                ev.preventDefault()
                inputs.current.get(lines[lines.length - 1].key)?.focus()
              }
            }}
            aria-label="Type a new line"
            placeholder="Type to add a line…"
            className="flex-1 min-w-0 bg-transparent border-0 p-0 py-2 text-[0.95rem] focus:outline-none focus:ring-0 placeholder:text-gray-400"
          />
          <button type="button" onClick={addHeading} className="text-xs font-semibold text-brand-navy hover:underline whitespace-nowrap">
            Add heading
          </button>
        </li>
      </ul>
    </section>
  )
}

/** The date chip: click to pick a date; the picker's Clear takes it off. */
function DateChip({ date, pill, onPick }: { date: string | null; pill: { text: string; className: string } | null; onPick: (d: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => {
          const el = ref.current
          if (!el) return
          try {
            el.showPicker()
          } catch {
            el.focus()
          }
        }}
        className={pill ? cn(chip, pill.className, 'hover:ring-1 hover:ring-black/20') : ghostChip}
      >
        {pill ? pill.text : 'Add date'}
        <span className="sr-only">{date ? `: ${formatDateGB(`${date}T12:00:00Z`)}, change the date` : ''}</span>
      </button>
      <input
        ref={ref}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={date ?? ''}
        onChange={(e) => onPick(e.target.value || null)}
        className="absolute inset-0 opacity-0 pointer-events-none w-full"
      />
    </span>
  )
}

/** The business chip: click to choose a business by name, or take it off. */
function BusinessChip({ name, id, onPick }: { name: string | null; id: string | null; onPick: (b: { id: string; name: string } | null) => void }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [names, setNames] = useState<{ id: string; name: string }[] | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  const listId = `biz-${useId().replace(/:/g, "")}`

  useEffect(() => {
    if (!open) return
    businessNames().then(setNames)
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  function choose(v: string) {
    const hit = names?.find((n) => n.name.toLowerCase() === v.trim().toLowerCase())
    if (!hit) return false
    onPick(hit)
    setOpen(false)
    setValue('')
    return true
  }

  return (
    <span ref={wrap} className="relative inline-flex">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={name ? cn(chip, 'bg-brand-navy/[0.08] text-brand-navy hover:bg-brand-navy/[0.14] max-w-[180px] truncate') : ghostChip}>
        {name ?? 'Add business'}
      </button>
      {open && (
        <span className="absolute right-0 top-full mt-1 z-30 w-72 bg-white border border-black/[0.12] rounded-sm shadow-[var(--shadow-lg)] p-2 space-y-2">
          <input
            autoFocus
            list={listId}
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              choose(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false)
              if (e.key === 'Enter') {
                e.preventDefault()
                if (!choose(value)) toast.error('Choose a business from the list')
              }
            }}
            placeholder={names ? 'Start typing a name' : 'Loading names…'}
            aria-label="Business"
            className="w-full text-sm border border-black/[0.12] rounded-sm px-2 min-h-9 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy"
          />
          <datalist id={listId}>{(names ?? []).map((n) => <option key={n.id} value={n.name} />)}</datalist>
          <span className="flex items-center gap-3 text-xs">
            {id && <Link href={`/businesses/${id}`} className="font-semibold text-brand-navy hover:underline">Open {name}</Link>}
            {id && (
              <button type="button" className="font-semibold text-gray-600 hover:text-brand-dark" onClick={() => { onPick(null); setOpen(false) }}>
                Take the business off
              </button>
            )}
          </span>
        </span>
      )}
    </span>
  )
}

/** A note Tom types under a line the app made ("rang, paying Fri"); saves as he types. */
export function LineNote({ itemKey, initial, autoFocus, onClose }: { itemKey: string; initial: string; autoFocus?: boolean; onClose: () => void }) {
  const [note, setNote] = useState(initial)
  const timer = useRef<number | null>(null)

  function save(v: string) {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      timer.current = null
      const r = await saveTodayNote(itemKey, v)
      if (r.error) toast.error(r.error)
    }, SAVE_AFTER_MS)
  }

  return (
    <div className="flex items-center gap-2 pl-6 pr-3 pb-2 bg-white">
      <span className="text-xs font-semibold text-gray-500 shrink-0">Note</span>
      <input
        autoFocus={autoFocus}
        value={note}
        onChange={(e) => {
          setNote(e.target.value)
          save(e.target.value)
        }}
        onBlur={() => {
          if (!note.trim()) onClose()
        }}
        placeholder="Type a note"
        aria-label="Note on this line"
        className="flex-1 min-w-0 text-sm bg-transparent border-0 border-b border-dashed border-black/[0.15] focus:border-brand-navy focus:outline-none focus:ring-0 py-0.5 text-brand-dark"
      />
    </div>
  )
}
