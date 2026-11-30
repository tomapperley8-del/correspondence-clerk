import { getGinPage } from '@/app/actions/gin-vouchers'
import { GinVouchersTab } from './_components/GinVouchersTab'

// Gin vouchers: the Sipsmith tour codes for Club Card holders, and the reader emails to info@
// that the daily desk routine sorts (template replies drafted in tom@'s Drafts; the rest need Tom).

export const metadata = {
  title: 'Gin vouchers — Correspondence Clerk',
}

export default async function GinVouchersPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const [result, params] = await Promise.all([getGinPage(), searchParams])

  return (
    <div className="mx-auto px-4 py-4 max-w-[1400px]">
      <div className="mb-4">
        <h1 className="text-3xl font-bold mb-1" style={{ fontFamily: 'var(--font-serif)', color: 'var(--brand-dark)' }}>
          Gin vouchers and reader emails
        </h1>
        <p className="text-sm" style={{ color: 'rgba(0,0,0,0.5)' }}>
          Sipsmith tour codes for Club Card holders, and readers&apos; emails to info@. Template replies are drafted in your tom@ Drafts each weekday morning; nothing is sent until you send it.
        </p>
      </div>
      {result.error || !result.data ? (
        <p className="text-sm text-red-700">Could not load the gin vouchers: {result.error ?? 'no data'}</p>
      ) : (
        <GinVouchersTab data={result.data} initialView={params.view} initialQuery={params.q} />
      )}
    </div>
  )
}
