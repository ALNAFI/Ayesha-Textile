import Link from "next/link";
import { FileSpreadsheet, Users, Wallet } from "lucide-react";
import type { CustomerListSnapshot } from "@/lib/customers/types";
import { BUSINESS_TIME_ZONE } from "@/lib/dashboard/format";
import type { DashboardStats } from "@/lib/dashboard/types";
import { cn } from "@/lib/utils";

type StatusCounts = CustomerListSnapshot["statusCounts"];

type StatCardsProps = {
  stats: DashboardStats;
  available: boolean;
  statusCounts: StatusCounts | null;
  refreshedAtIso: string | null;
};

const amountFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** "About 44.8 lakh" / "About 1.2 crore"; null under 1 lakh. */
export function approxLakhCrore(amount: number): string | null {
  const abs = Math.abs(amount);
  // 99.95+ lakh would round to "100.0 lakh", so show it as crore.
  if (abs >= 9.995e6) return `About ${(abs / 1e7).toFixed(1)} crore`;
  if (abs >= 1e5) return `About ${(abs / 1e5).toFixed(1)} lakh`;
  return null;
}

function formatHourMinute(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: BUSINESS_TIME_ZONE,
  });
}

const SEGMENTS = [
  { key: "outstanding", label: "Due", color: "bg-amber-500" },
  { key: "settled", label: "Paid", color: "bg-emerald-500" },
  { key: "advance", label: "Advance", color: "bg-accent" },
  { key: "unavailable", label: "Unavailable", color: "bg-zinc-400 dark:bg-zinc-500" },
] as const;

function TotalDueCard({
  stats,
  available,
  statusCounts,
  refreshedAtIso,
}: StatCardsProps) {
  const updated = formatHourMinute(refreshedAtIso);
  const approx = available ? approxLakhCrore(stats.totalOutstanding) : null;
  const dueCount = statusCounts?.outstanding;
  const segments = SEGMENTS.map((s) => ({ ...s, count: statusCounts?.[s.key] ?? 0 })).filter(
    (s) => s.count > 0
  );
  const segmentTotal = segments.reduce((sum, s) => sum + s.count, 0);
  const notCounted = stats.incompleteCustomerCount;

  return (
    <article
      className={cn(
        "dash-card flex min-w-0 flex-col rounded-[var(--radius-lg)] border border-border bg-surface p-5 shadow-[var(--shadow-soft)] sm:p-6",
        "transition-[transform,background-color] duration-[var(--motion-base)] ease-[var(--ease-out)]",
        "hover:-translate-y-0.5 hover:bg-surface-muted/40"
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <Wallet className="h-4 w-4" aria-hidden />
          </span>
          <p className="text-sm font-medium text-muted">Total due</p>
        </div>
        {updated ? <p className="shrink-0 text-xs text-muted">Updated {updated}</p> : null}
      </div>

      <p className="mt-4 flex min-w-0 items-baseline gap-1.5 font-semibold tracking-tight tabular-nums text-foreground">
        <span className="text-xl text-muted sm:text-2xl" aria-hidden={!available}>
          {available ? "৳" : ""}
        </span>
        <span className="min-w-0 text-[clamp(1.75rem,9vw,3rem)] font-bold leading-none [overflow-wrap:anywhere]">
          {available ? `${stats.totalOutstanding < 0 ? "-" : ""}${amountFormat.format(Math.abs(Math.round(stats.totalOutstanding)))}` : "—"}
        </span>
      </p>
      {approx ? (
        <p className="mt-2 text-sm text-muted">
          {approx}
          {dueCount != null
            ? `, owed by ${dueCount} customer${dueCount === 1 ? "" : "s"}`
            : ""}
        </p>
      ) : null}

      {segmentTotal > 0 ? (
        <div className="mt-5">
          <div
            className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-surface-muted"
            role="img"
            aria-label={segments.map((s) => `${s.label} ${s.count}`).join(", ")}
          >
            {segments.map((s) => (
              <span
                key={s.key}
                className={cn("h-full", s.color)}
                style={{ width: `${(s.count / segmentTotal) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {segments.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", s.color)} aria-hidden />
                {s.label}
                <span className="font-medium tabular-nums text-foreground">{s.count}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Pushes the footer to the bottom when the grid row is taller than the content. */}
      <div className="min-h-5 flex-1" aria-hidden />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-4 text-sm">
        {notCounted > 0 ? (
          <a
            href="#issues"
            className="font-medium text-amber-700 hover:underline dark:text-amber-300"
          >
            {notCounted} ledger{notCounted === 1 ? "" : "s"} not counted
          </a>
        ) : (
          <span />
        )}
        <Link
          href="/customers?status=due"
          className="font-medium text-accent hover:underline"
        >
          View due customers →
        </Link>
      </div>
    </article>
  );
}

export function StatCards({ stats, available, statusCounts, refreshedAtIso }: StatCardsProps) {
  return (
    <div className="grid gap-4 lg:grid-cols-[1.45fr_0.9fr]">
      <TotalDueCard
        stats={stats}
        available={available}
        statusCounts={statusCounts}
        refreshedAtIso={refreshedAtIso}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
        <article
          className={cn(
            "dash-card rounded-[var(--radius-lg)] border border-border bg-surface p-5 shadow-[var(--shadow-soft)]",
            "transition-[transform,background-color] duration-[var(--motion-base)] ease-[var(--ease-out)]",
            "hover:-translate-y-0.5 hover:bg-surface-muted/40"
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted">Total Customers</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                {available ? stats.totalCustomers : "—"}
              </p>
            </div>
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] bg-accent-soft text-accent">
              <Users className="h-4.5 w-4.5 h-[1.125rem] w-[1.125rem]" />
            </span>
          </div>
        </article>

        <article
          className={cn(
            "dash-card rounded-[var(--radius-lg)] border border-border bg-surface p-5 shadow-[var(--shadow-soft)]",
            "transition-[transform,background-color] duration-[var(--motion-base)] ease-[var(--ease-out)]",
            "hover:-translate-y-0.5 hover:bg-surface-muted/40"
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted">Other Files</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                {available ? stats.otherFiles : "—"}
              </p>
            </div>
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] bg-accent-soft text-accent">
              <FileSpreadsheet className="h-[1.125rem] w-[1.125rem]" />
            </span>
          </div>
        </article>
      </div>
    </div>
  );
}
