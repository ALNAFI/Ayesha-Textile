"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  cacheGet,
  cachePeek,
  cacheSet,
  hydrateClientCache,
} from "@/lib/client-cache";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * offline: the request itself failed (no network) or the browser reports offline.
 * server:  the server answered with an error (Drive error, timeout, 5xx).
 * updating: saved data is on screen while a background check runs.
 * syncing: the user pressed Refresh.
 * A 401 is not a status: PwaClient sends the user to /login.
 */
export type SyncStatus =
  | "loading"
  | "updating"
  | "syncing"
  | "fresh"
  | "uptodate"
  | "partial"
  | "offline"
  | "server"
  | "error";

const CACHE_VERSION = 1;
const SYNC_LOCK = "ayesha-sync";
const SYNC_CHANNEL = "ayesha-sync";
const PARTIAL_AT_KEY = "last-partial-at";
const PARTIAL_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 10 * 1000;
const UP_TO_DATE_MS = 2 * 1000;
const CACHE_KEYS = ["dashboard", "customers"] as const;

type CacheRecord<T> = { v: number; data: T; sig: string };
type FetchFailure = "offline" | "server" | "auth";
type SyncResult = "fresh" | "partial" | FetchFailure;

type SyncPayload = {
  signature: string | null;
  complete?: boolean;
  failedFiles?: unknown;
  dashboard: unknown;
  customers: unknown;
};

let tabWasHidden = false;
let refreshLocked = false;
const refreshListeners = new Set<() => void>();

function notifyRefreshLock() {
  for (const listener of refreshListeners) listener();
}

function lockRefreshButton() {
  refreshLocked = true;
  notifyRefreshLock();
  window.setTimeout(() => {
    refreshLocked = false;
    notifyRefreshLock();
  }, REFRESH_COOLDOWN_MS);
}

function asCurrent<T>(value: unknown): CacheRecord<T> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Partial<CacheRecord<T>>;
  if (record.v !== CACHE_VERSION || typeof record.sig !== "string" || !("data" in record)) {
    return undefined;
  }
  return record as CacheRecord<T>;
}

const listeners = new Set<() => void>();
let syncInflight: Promise<SyncResult> | null = null;
let channel: BroadcastChannel | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function openSyncChannel() {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
  if (channel) return;
  channel = new BroadcastChannel(SYNC_CHANNEL);
  channel.onmessage = () => notify();
}

function publishSync() {
  notify();
  try {
    openSyncChannel();
    channel?.postMessage({ type: "synced" });
  } catch {
    // BroadcastChannel can be missing or closed. Other tabs still recheck on focus.
  }
}

async function readRecord(key: string) {
  return asCurrent(await cacheGet<unknown>(key));
}

function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** A thrown request means no network; any HTTP error is the server's. */
async function fetchOrFail(
  url: string,
  init: RequestInit
): Promise<Response | FetchFailure> {
  if (browserOffline()) return "offline";
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    return "offline";
  }
  if (response.status === 401) return "auth";
  if (!response.ok) return "server";
  return response;
}

async function fetchSignature(): Promise<{ signature: string } | { failure: FetchFailure }> {
  const response = await fetchOrFail("/api/drive-signature", { cache: "no-store" });
  if (typeof response === "string") return { failure: response };
  try {
    const body = (await response.json()) as { signature?: unknown };
    if (typeof body.signature !== "string" || body.signature.length === 0) {
      return { failure: "server" };
    }
    return { signature: body.signature };
  } catch {
    return { failure: "server" };
  }
}

function recordsMatch(
  signature: string,
  records: Array<CacheRecord<unknown> | undefined>
) {
  return records.every((record) => record?.sig === signature);
}

function isIncomplete(records: Array<CacheRecord<unknown> | undefined>) {
  return records.every((record) => record != null && record.sig === "");
}

function partialAttemptAt(value: unknown): number | null {
  if (typeof value !== "object" || value === null) return null;
  const mark = value as { v?: unknown; at?: unknown };
  if (mark.v !== CACHE_VERSION || typeof mark.at !== "number") return null;
  return mark.at;
}

async function readLastPartialAt(): Promise<number | null> {
  return partialAttemptAt(await cacheGet<unknown>(PARTIAL_AT_KEY));
}

function partialCoolingDown(at: number | null, now = Date.now()): boolean {
  return at != null && now - at < PARTIAL_RETRY_COOLDOWN_MS;
}

async function writeLastPartialAt(at: number | null): Promise<void> {
  await cacheSet(PARTIAL_AT_KEY, { v: CACHE_VERSION, at });
}

async function withSyncLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks?.request) return run();
  return locks.request(SYNC_LOCK, () => run());
}

/** `knownSignature`: a signature the caller just fetched, so it is not fetched again. */
async function runSharedSync(
  force: boolean,
  knownSignature: string | null = null
): Promise<SyncResult> {
  if (!force && partialCoolingDown(await readLastPartialAt())) return "partial";

  const before = await Promise.all(CACHE_KEYS.map((key) => readRecord(key)));
  const startedIncomplete = isIncomplete(before);
  let signature = knownSignature;
  if (!signature) {
    const got = await fetchSignature();
    if ("failure" in got) return got.failure;
    signature = got.signature;
  }
  const sig = signature;
  if (!force && recordsMatch(signature, before)) {
    await writeLastPartialAt(null);
    return "fresh";
  }

  try {
    return await withSyncLock(async () => {
      if (!force && partialCoolingDown(await readLastPartialAt())) return "partial";

      // Another tab may have synced while we waited for the lock. Its records
      // carry the same signature, so no second signature request is needed.
      const again = await Promise.all(CACHE_KEYS.map((key) => readRecord(key)));
      if (!force && recordsMatch(sig, again)) {
        await writeLastPartialAt(null);
        return "fresh";
      }
      // Another tab already stored this attempt as incomplete. Do not POST again.
      if (!force && !startedIncomplete && isIncomplete(again)) return "partial";

      const response = await fetchOrFail(`/api/sync?sig=${encodeURIComponent(sig)}`, {
        method: "POST",
        cache: "no-store",
      });
      if (typeof response === "string") return response;
      const payload = (await response.json()) as Partial<SyncPayload>;
      if (payload.dashboard == null || payload.customers == null) return "server";
      const saved =
        payload.complete === false || typeof payload.signature !== "string"
          ? ""
          : payload.signature;
      const incomplete = saved === "";
      await cacheSet("dashboard", {
        v: CACHE_VERSION,
        data: payload.dashboard,
        sig: saved,
      });
      await cacheSet("customers", {
        v: CACHE_VERSION,
        data: payload.customers,
        sig: saved,
      });
      await writeLastPartialAt(incomplete ? Date.now() : null);
      publishSync();
      return incomplete ? "partial" : "fresh";
    });
  } catch {
    // A bad JSON body or a local storage failure; the network itself worked.
    return browserOffline() ? "offline" : "server";
  }
}

async function refreshIfNeeded(): Promise<SyncResult | "uptodate"> {
  const before = await Promise.all(CACHE_KEYS.map((key) => readRecord(key)));
  const lastWasPartial = isIncomplete(before) || (await readLastPartialAt()) != null;
  const got = await fetchSignature();
  if ("failure" in got) return got.failure;
  if (!lastWasPartial && recordsMatch(got.signature, before)) return "uptodate";
  return startSync(true, got.signature);
}

/** Settings full resync: hard-reset server caches, then always POST /api/sync. */
export async function fullResync(): Promise<{ resetOk: boolean; result: SyncResult }> {
  let resetOk = false;
  try {
    const reset = await fetch("/api/settings/refresh", {
      method: "POST",
      cache: "no-store",
    });
    resetOk = reset.ok;
  } catch {
    resetOk = false;
  }
  return { resetOk, result: await startSync(true) };
}

function startSync(
  force: boolean,
  knownSignature: string | null = null
): Promise<SyncResult> {
  if (syncInflight) {
    if (!force) return syncInflight;
    const current = syncInflight;
    return current.then(() => startSync(true, knownSignature));
  }
  const job = runSharedSync(force, knownSignature).finally(() => {
    if (syncInflight === job) syncInflight = null;
  });
  syncInflight = job;
  return job;
}

/** Forced background sync, e.g. after a row save. Screens update when it lands. */
export function refreshSyncedData(): Promise<SyncResult> {
  return startSync(true);
}

/** Warm IndexedDB/localStorage and refresh in the background once per session. */
export function warmSyncedCache(): void {
  if (typeof window === "undefined") return;
  void hydrateClientCache().then(() => startSync(false));
}

export function useSyncedData<T>(key: string) {
  // Browser cache is read only after hydration, so the first client render
  // matches the server's (skeleton). Client-side navigations skip hydration
  // and show cached data on their first render.
  const hydrated = useHydrated();
  const seeded = hydrated ? asCurrent<T>(cachePeek<unknown>(key)) : null;
  const [loadedData, setData] = useState<T | null>(null);
  const [loadedStatus, setStatus] = useState<SyncStatus | null>(null);
  const data = loadedData ?? seeded?.data ?? null;
  const status: SyncStatus =
    loadedStatus ?? (!seeded ? "loading" : seeded.sig === "" ? "partial" : "fresh");
  const [refreshBusy, setRefreshBusy] = useState(refreshLocked);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const onLock = () => setRefreshBusy(refreshLocked);
    refreshListeners.add(onLock);
    return () => {
      mounted.current = false;
      refreshListeners.delete(onLock);
    };
  }, []);

  const applyFromCache = useCallback(async (result: SyncResult) => {
    const cached = asCurrent<T>(await cacheGet<unknown>(key));
    if (!mounted.current) return;
    if (cached) setData(cached.data);
    // PwaClient is already sending the user to /login.
    if (result === "auth") return;
    // Kept even without cached data, so the error screen can say why.
    if (result === "offline" || result === "server") {
      setStatus(result);
      return;
    }
    if (!cached) {
      setStatus("error");
      return;
    }
    if (cached.sig === "") {
      setStatus("partial");
      return;
    }
    setStatus("fresh");
  }, [key]);

  const run = useCallback(async (force = false) => {
    await hydrateClientCache();
    const cached = asCurrent<T>(await cacheGet<unknown>(key));
    if (!mounted.current) return;
    if (cached) {
      setData(cached.data);
      // Keep UI on cached data; avoid a loading flash while background sync runs.
      setStatus(cached.sig === "" ? "partial" : "fresh");
    }
    if (!force && partialCoolingDown(await readLastPartialAt())) {
      if (!mounted.current) return;
      setStatus(cached ? "partial" : "error");
      return;
    }
    if (!mounted.current) return;
    // Saved data stays on screen; only a small "Updating…" note shows.
    setStatus(cached ? "updating" : "loading");
    const result = await startSync(force);
    if (!mounted.current) return;
    await applyFromCache(result);
  }, [applyFromCache, key]);

  useEffect(() => {
    openSyncChannel();
    const unsubscribe = subscribe(() => {
      void applyFromCache("fresh");
    });
    const timer = window.setTimeout(() => {
      void run(false);
    }, 0);
    function onVisible() {
      if (document.visibilityState === "hidden") {
        tabWasHidden = true;
        return;
      }
      if (!tabWasHidden) return;
      tabWasHidden = false;
      void run(false);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [applyFromCache, run]);

  const refresh = useCallback(() => {
    if (refreshLocked) return;
    lockRefreshButton();
    void (async () => {
      const cached = asCurrent<T>(await cacheGet<unknown>(key));
      if (!mounted.current) return;
      if (cached) {
        setData(cached.data);
        setStatus("syncing");
      }
      const result = await refreshIfNeeded();
      if (!mounted.current) return;
      if (result === "uptodate") {
        setStatus("uptodate");
        window.setTimeout(() => {
          if (mounted.current) setStatus("fresh");
        }, UP_TO_DATE_MS);
        return;
      }
      await applyFromCache(result);
    })();
  }, [applyFromCache, key]);

  return { data, status, refresh, refreshBusy };
}
