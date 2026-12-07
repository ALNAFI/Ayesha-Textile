"use client";

import { useEffect } from "react";

const MAX_AGE_MS = 60 * 1000;

/**
 * Stale-while-revalidate for a server-rendered snapshot that the router cache
 * may have kept for a while: when the snapshot on screen is older than a
 * minute, GET it again in the background and apply it only if it changed.
 * `apply` and `changed` must be stable (a state setter, a module function).
 */
export function useBackgroundRevalidate<T extends { refreshedAtIso: string | null }>(
  url: string,
  data: T,
  apply: (next: T) => void,
  changed: (current: T, next: T) => boolean
): void {
  useEffect(() => {
    const shownAt = data.refreshedAtIso ? Date.parse(data.refreshedAtIso) : NaN;
    if (Number.isFinite(shownAt) && Date.now() - shownAt < MAX_AGE_MS) return;

    let cancelled = false;
    void fetch(url, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const next = (await res.json()) as T;
        if (!cancelled && changed(data, next)) apply(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [url, data, apply, changed]);
}
