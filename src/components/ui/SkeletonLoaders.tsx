export function MenuDishSkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="rounded-2xl sm:rounded-3xl bg-[#140b20] border border-[#2b1942] overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-[#221334]">
        <div className="h-4 w-40 rounded-lg skeleton-shimmer" />
        <div className="h-4 w-4 rounded skeleton-shimmer" />
      </div>
      <div className="divide-y divide-[#221334]">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className="p-3.5 sm:p-4 flex items-start justify-between gap-3">
            <div className="flex-1 space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded skeleton-shimmer" />
                <div className="h-3 w-16 rounded skeleton-shimmer" />
              </div>
              <div className="h-4 w-3/4 rounded-md skeleton-shimmer" />
              <div className="h-3.5 w-24 rounded-md skeleton-shimmer" />
              <div className="h-3 w-11/12 rounded skeleton-shimmer" />
            </div>
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl skeleton-shimmer shrink-0" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function MenuPageSkeleton() {
  return (
    <div className="min-h-screen bg-[#07030b] text-[#f5f5f5]">
      <div className="max-w-lg mx-auto min-h-screen bg-[#0c0615] border-x border-[#2b1942]/40">
        {/* Top bar */}
        <div className="px-4 pt-3 pb-2.5 border-b border-[#2b1942] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full skeleton-shimmer" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-28 rounded skeleton-shimmer" />
              <div className="h-2.5 w-20 rounded skeleton-shimmer" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-20 rounded-xl skeleton-shimmer" />
            <div className="h-8 w-8 rounded-xl skeleton-shimmer" />
          </div>
        </div>

        {/* Search + Circular category strip */}
        <div className="px-4 pt-3 pb-3 border-b border-[#2b1942] space-y-3">
          <div className="flex gap-2">
            <div className="h-10 flex-1 rounded-xl skeleton-shimmer" />
            <div className="h-10 w-10 rounded-xl skeleton-shimmer" />
          </div>
          <div className="flex gap-3 overflow-hidden pt-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex flex-col items-center gap-1.5 shrink-0">
                <div className="w-[50px] h-[50px] rounded-full skeleton-shimmer" />
                <div className="h-2.5 w-11 rounded skeleton-shimmer" />
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-8 w-20 rounded-full skeleton-shimmer" />
            ))}
          </div>
        </div>

        {/* Dish card skeletons */}
        <div className="px-4 pt-4 space-y-4 pb-24">
          <MenuDishSkeletonRows count={4} />
          <MenuDishSkeletonRows count={2} />
        </div>
      </div>
    </div>
  )
}

export function CheckoutPageSkeleton() {
  return (
    <div className="min-h-screen bg-[#07030b] text-[#f5f5f5] pb-10">
      <div className="border-b border-[#2b1942] bg-[#0c0615] px-3 py-2.5">
        <div className="max-w-lg mx-auto flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl skeleton-shimmer" />
          <div className="w-9 h-9 rounded-full skeleton-shimmer" />
          <div className="space-y-1">
            <div className="h-3.5 w-32 rounded skeleton-shimmer" />
            <div className="h-2.5 w-24 rounded skeleton-shimmer" />
          </div>
        </div>
      </div>
      <main className="max-w-lg mx-auto px-3 py-4 space-y-4">
        <div className="p-5 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-3">
          <div className="h-4 w-32 rounded skeleton-shimmer" />
          <div className="h-10 w-full rounded-xl skeleton-shimmer" />
          <div className="h-10 w-full rounded-xl skeleton-shimmer" />
          <div className="h-6 w-2/3 rounded skeleton-shimmer ml-auto" />
        </div>
        <div className="p-5 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-3">
          <div className="h-4 w-44 rounded skeleton-shimmer" />
          <div className="h-11 w-full rounded-2xl skeleton-shimmer" />
          <div className="h-11 w-full rounded-2xl skeleton-shimmer" />
          <div className="h-12 w-full rounded-2xl skeleton-shimmer" />
        </div>
        <div className="h-14 w-full rounded-2xl skeleton-shimmer" />
      </main>
    </div>
  )
}

export function LoyaltyPageSkeleton() {
  return (
    <div className="min-h-screen bg-[#07030b] text-[#f5efe6] pb-16">
      <div className="border-b border-[#2b1942] bg-[#0d0617] px-4 py-3">
        <div className="max-w-xl mx-auto flex items-center justify-between">
          <div className="h-8 w-24 rounded-xl skeleton-shimmer" />
          <div className="h-6 w-36 rounded-lg skeleton-shimmer" />
          <div className="w-14" />
        </div>
      </div>
      <main className="max-w-xl mx-auto px-4 py-5 space-y-4">
        <div className="p-6 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-4">
          <div className="h-5 w-40 rounded skeleton-shimmer" />
          <div className="h-16 w-48 rounded-2xl skeleton-shimmer" />
          <div className="h-10 w-full rounded-xl skeleton-shimmer" />
        </div>
        <div className="p-5 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-3">
          <div className="h-4 w-32 rounded skeleton-shimmer" />
          <div className="h-14 w-full rounded-2xl skeleton-shimmer" />
          <div className="h-14 w-full rounded-2xl skeleton-shimmer" />
        </div>
      </main>
    </div>
  )
}

export function OrderConfirmationSkeleton() {
  return (
    <div className="min-h-screen bg-[#07030b] text-[#f5efe6] px-3 py-5">
      <main className="max-w-lg mx-auto space-y-4">
        <div className="p-5 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-3">
          <div className="flex justify-between items-center">
            <div className="h-5 w-32 rounded skeleton-shimmer" />
            <div className="h-6 w-24 rounded-full skeleton-shimmer" />
          </div>
          <div className="h-3 w-52 rounded skeleton-shimmer" />
          <div className="grid grid-cols-4 gap-2 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-14 rounded-2xl skeleton-shimmer" />
            ))}
          </div>
        </div>
        <div className="p-5 rounded-3xl bg-[#140b20] border border-[#2b1942] space-y-3">
          <div className="h-4 w-28 rounded skeleton-shimmer" />
          <div className="h-10 w-full rounded-xl skeleton-shimmer" />
          <div className="h-10 w-full rounded-xl skeleton-shimmer" />
          <div className="h-8 w-full rounded-xl skeleton-shimmer" />
        </div>
      </main>
    </div>
  )
}

export function FeedbackPortalSkeleton() {
  return (
    <div className="min-h-screen bg-[#0e0815] flex items-center justify-center p-4">
      <div className="w-full max-w-md p-6 rounded-3xl bg-[#170e24] border border-amber-500/20 space-y-4">
        <div className="h-6 w-44 mx-auto rounded-full skeleton-shimmer" />
        <div className="h-5 w-3/4 mx-auto rounded skeleton-shimmer" />
        <div className="grid grid-cols-5 gap-2 pt-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 rounded-xl skeleton-shimmer" />
          ))}
        </div>
        <div className="h-11 w-full rounded-xl skeleton-shimmer" />
      </div>
    </div>
  )
}

export function DashboardTabSkeleton({
  variant = 'cards',
}: {
  variant?: 'cards' | 'metrics' | 'list'
}) {
  if (variant === 'metrics') {
    return (
      <div className="space-y-4 animate-in fade-in duration-150">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-2.5">
              <div className="h-3 w-24 rounded skeleton-shimmer-slate" />
              <div className="h-7 w-28 rounded-lg skeleton-shimmer-slate" />
              <div className="h-2.5 w-20 rounded skeleton-shimmer-slate" />
            </div>
          ))}
        </div>
        <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
          <div className="h-4 w-44 rounded skeleton-shimmer-slate" />
          <div className="h-36 w-full rounded-xl skeleton-shimmer-slate" />
        </div>
      </div>
    )
  }

  if (variant === 'list') {
    return (
      <div className="space-y-2.5 animate-in fade-in duration-150">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 flex-1">
              <div className="w-11 h-11 rounded-xl skeleton-shimmer-slate shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-3.5 w-44 rounded skeleton-shimmer-slate" />
                <div className="h-2.5 w-28 rounded skeleton-shimmer-slate" />
              </div>
            </div>
            <div className="h-8 w-24 rounded-xl skeleton-shimmer-slate shrink-0" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 animate-in fade-in duration-150">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
          <div className="flex justify-between items-start">
            <div className="space-y-2">
              <div className="h-4 w-28 rounded skeleton-shimmer-slate" />
              <div className="h-3 w-44 rounded skeleton-shimmer-slate" />
            </div>
            <div className="h-6 w-20 rounded-full skeleton-shimmer-slate" />
          </div>
          <div className="h-5 w-24 rounded skeleton-shimmer-slate" />
          <div className="flex gap-2 pt-2 border-t border-slate-800/70">
            <div className="h-8 w-28 rounded-xl skeleton-shimmer-slate" />
            <div className="h-8 w-16 rounded-xl skeleton-shimmer-slate" />
            <div className="h-8 w-16 rounded-xl skeleton-shimmer-slate" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function DashboardPageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 space-y-5">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl skeleton-shimmer-slate shrink-0" />
          <div className="space-y-2">
            <div className="h-5 w-48 rounded-lg skeleton-shimmer-slate" />
            <div className="h-3 w-64 rounded skeleton-shimmer-slate" />
          </div>
        </div>
        <div className="flex gap-2">
          <div className="h-8 w-24 rounded-xl skeleton-shimmer-slate" />
          <div className="h-8 w-24 rounded-xl skeleton-shimmer-slate" />
        </div>
      </div>

      <div className="h-11 w-full rounded-2xl skeleton-shimmer-slate" />
      <div className="h-11 w-full rounded-2xl skeleton-shimmer-slate" />

      <DashboardTabSkeleton variant="metrics" />
    </div>
  )
}
