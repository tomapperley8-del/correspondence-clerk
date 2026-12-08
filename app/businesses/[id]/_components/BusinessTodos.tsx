'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CALENDAR_KINDS } from '@/lib/calendar'
import { DocList, TODAY_OPS, type DocOps, type DocSource } from '@/app/today/_components/DocList'
import { addBusinessLine, addMyListHeading, pinTodayItem, unpinTodayItems, type TodayPin } from '@/app/actions/today-pins'
import { deleteTodayTask, undoDeleteTodayTask } from '@/app/actions/today'
import type { GlanceTask } from '@/app/actions/business-glance'

// A business's to-dos as a document (Stage 21c, Tom 8 Dec 2026): the same list as My list on
// Today, holding this business's open hand-written to-dos (calls, meetings, newsletter items
// included) in Tom's own order, with his headings. Order and headings live in today_pins under
// keys starting "biz|<business id>|". Ticking marks the to-do done everywhere; it stays struck
// through here until tomorrow. Typing on the blank line adds a to-do for this business.

/** Other kinds than a plain to-do say what they are under the line. */
const KIND_NAMES = new Set(['Call', 'Meeting', 'Event', 'Deadline', 'For Newsletter'])

export function BusinessTodos({ businessId, tasks, pins, today, onChanged }: {
  businessId: string
  tasks: GlanceTask[]
  pins: TodayPin[]
  today: string
  /** Fetch the page's at-a-glance data again (the timeline lists to-dos too). */
  onChanged: () => void
}) {
  const router = useRouter()
  const prefix = `biz|${businessId}|`
  const [myPins, setMyPins] = useState(pins)
  const [shownPins, setShownPins] = useState(pins)
  if (pins !== shownPins) {
    setShownPins(pins)
    setMyPins([...pins, ...myPins.filter((p) => p.item_key.startsWith('new:'))].sort((a, b) => a.position - b.position))
  }

  const open = useMemo(() => new Map(tasks.filter((t) => t.status === 'open' && t.source === 'manual').map((t) => [`${prefix}task:${t.id}`, t])), [tasks, prefix])

  const lineFor = useCallback(
    (key: string): DocSource | undefined => {
      const t = open.get(key)
      if (!t) return undefined
      const kind = t.task_category?.name
      return {
        key,
        editable: true,
        taskId: t.id,
        text: t.title,
        detail: kind && KIND_NAMES.has(kind) ? kind : null,
        date: t.due_date,
        businessId,
        businessName: null,
        pill: null,
        muted: false,
      }
    },
    [open, businessId],
  )

  const ops = useMemo<DocOps>(
    () => ({
      ...TODAY_OPS,
      addLine: (title, position) => addBusinessLine({ businessId, title, position }),
      addHeading: (text, position) => addMyListHeading(text, position, prefix),
      remove: async (key, _src, label) => {
        if (key.includes('|heading:')) return unpinTodayItems([key])
        const taskId = key.slice(key.indexOf('|task:') + 6)
        const r = await deleteTodayTask(taskId)
        await unpinTodayItems([key])
        if (r.error || r.backupId === undefined) return { error: r.error ?? 'Not deleted' }
        const backupId = r.backupId
        return {
          undo: async () => {
            const back = await undoDeleteTodayTask(backupId)
            return back.error ? back : pinTodayItem(key, label)
          },
        }
      },
      kinds: CALENDAR_KINDS.filter((k) => k.value !== 'todo'),
    }),
    [businessId, prefix],
  )

  return (
    <div className="mb-3">
      <DocList
        pins={myPins}
        setPins={setMyPins}
        lineFor={lineFor}
        today={today}
        ops={ops}
        title="To-dos"
        hint="Click a line to type. Enter for a new line. Saves as you go."
        showBusiness={false}
        onChanged={() => {
          window.dispatchEvent(new Event('cc:nav-refresh'))
          onChanged()
        }}
        onRefresh={() => {
          onChanged()
          router.refresh()
        }}
      />
    </div>
  )
}
