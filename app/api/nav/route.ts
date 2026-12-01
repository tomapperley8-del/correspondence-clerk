import { NextResponse } from 'next/server'
import { getNavData } from '@/app/actions/organizations'

// The menu bar's badges (1 Dec 2026). A plain GET rather than a server action: Next.js runs a
// page's server actions one at a time, so a slow badge count made the page's own buttons wait.
export const dynamic = 'force-dynamic'

export async function GET() {
  const nav = await getNavData()
  return NextResponse.json(nav, { headers: { 'Cache-Control': 'no-store' } })
}
