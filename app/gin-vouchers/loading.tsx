import { PageSkeleton, SkeletonBox } from '@/components/ui/page-skeleton'

export default function GinVouchersLoading() {
  return (
    <PageSkeleton label="Gin vouchers" width="max-w-[1400px]">
      <SkeletonBox rows={4} />
      <SkeletonBox rows={8} />
    </PageSkeleton>
  )
}
