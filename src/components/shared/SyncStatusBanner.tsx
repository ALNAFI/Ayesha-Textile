import type { SyncStatus } from "@/hooks/use-synced-data";

/** Short label for the floating banner shown over saved data. */
const BANNER_TEXT: Partial<Record<SyncStatus, string>> = {
  updating: "Updating…",
  offline: "You are offline. Showing saved data.",
  server: "Server or Google Drive is slow. Showing saved data.",
  partial: "Some files could not be updated. Will retry.",
};

/** Why data could not be loaded at all (no saved copy on this device). */
export function syncFailureText(status: SyncStatus): string {
  if (status === "offline") {
    return "You are offline. Connect to the internet and try again.";
  }
  if (status === "server") {
    return "The server or Google Drive is not responding right now. Try again in a minute.";
  }
  return "Something went wrong. Try again.";
}

/** True when the view has no data and should show an error instead of a skeleton. */
export function isSyncFailure(status: SyncStatus): boolean {
  return status === "error" || status === "offline" || status === "server";
}

export function SyncStatusBanner({ status }: { status: SyncStatus }) {
  // Skip brief syncing / uptodate flashes on page navigation.
  const label = BANNER_TEXT[status];
  if (!label) return null;

  return (
    <p
      role="status"
      // "Updating…" fades in late, so a quick background check never flashes it.
      style={
        status === "updating"
          ? { animation: "fade-in 200ms ease-out 600ms both" }
          : undefined
      }
      className="pointer-events-none fixed left-1/2 top-[calc(var(--header-height)+0.5rem)] z-40 -translate-x-1/2 rounded-full border border-border bg-surface/95 px-3 py-1 text-xs text-muted shadow-[var(--shadow-soft)]"
    >
      {label}
    </p>
  );
}
