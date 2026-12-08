import { redirect } from 'next/navigation'
import { getTodayData, getSystemMisses } from '@/app/actions/today'
import { getCalendarItems, getNewsletterList } from '@/app/actions/calendar'
import { getTodayPins, getTodayNotes } from '@/app/actions/today-pins'
import { addDays } from '@/lib/today'
import { weekStart } from '@/lib/calendar'
import { TodayClient } from './_components/TodayClient'
import { SystemBanner } from './_components/SystemBanner'

// Today (UI overhaul Stage 7): the home page. `/` and sign-in come here, and
// /briefing, /todos and /attention redirect here.

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Today — Correspondence Clerk',
}

export default async function TodayPage() {
  // Everything in one round (Tom, 8 Dec: "the pages take too long to load"). The calendar's week
  // comes from the London date here rather than waiting for the list to say what day it is.
  const london = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
  const start = weekStart(london)
  const [result, misses, pins, notes, calendar, newsletter] = await Promise.all([
    getTodayData(),
    getSystemMisses(),
    getTodayPins(london),
    getTodayNotes(),
    getCalendarItems(start, addDays(start, 6)),
    getNewsletterList(),
  ])
  if (result.error === 'Unauthorized') redirect('/login')

  return (
    <div className="mx-auto px-4 py-4 max-w-[1440px]">
      <SystemBanner misses={misses} />
      {result.error || !result.data ? (
        <p className="text-sm text-red-700">Could not load Today: {result.error ?? 'no data'}</p>
      ) : (
        <TodayClient
          data={result.data}
          calendar={calendar.data ?? []}
          newsletter={newsletter.data ?? { wednesday: result.data.today, items: [] }}
          pins={pins}
          notes={notes}
        />
      )}
    </div>
  )
}
