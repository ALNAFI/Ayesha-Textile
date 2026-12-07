export function DashboardSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-3">
          <div className="h-8 w-40 animate-pulse rounded-md bg-surface-muted" />
          <div className="h-4 w-56 animate-pulse rounded-md bg-surface-muted" />
        </div>
        <div className="h-10 w-36 animate-pulse rounded-[var(--radius-md)] bg-surface-muted" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.45fr_0.9fr]">
        <div className="flex flex-col gap-4 rounded-[var(--radius-lg)] border border-border bg-surface p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <div className="h-8 w-28 animate-pulse rounded-md bg-surface-muted" />
            <div className="h-3 w-20 animate-pulse rounded-md bg-surface-muted" />
          </div>
          <div className="h-10 w-48 animate-pulse rounded-md bg-surface-muted sm:h-12" />
          <div className="h-4 w-56 max-w-full animate-pulse rounded-md bg-surface-muted" />
          <div className="h-2 w-full animate-pulse rounded-full bg-surface-muted" />
          <div className="flex justify-between border-t border-border pt-4">
            <div className="h-4 w-32 animate-pulse rounded-md bg-surface-muted" />
            <div className="h-4 w-36 animate-pulse rounded-md bg-surface-muted" />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <div className="h-[5.25rem] animate-pulse rounded-[var(--radius-lg)] bg-surface-muted" />
          <div className="h-[5.25rem] animate-pulse rounded-[var(--radius-lg)] bg-surface-muted" />
        </div>
      </div>

      <div className="h-12 animate-pulse rounded-[var(--radius-md)] bg-surface-muted" />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-72 animate-pulse rounded-[var(--radius-lg)] bg-surface-muted lg:col-span-1" />
        <div className="h-72 animate-pulse rounded-[var(--radius-lg)] bg-surface-muted lg:col-span-1" />
        <div className="h-72 animate-pulse rounded-[var(--radius-lg)] bg-surface-muted lg:col-span-1" />
      </div>
    </div>
  );
}
