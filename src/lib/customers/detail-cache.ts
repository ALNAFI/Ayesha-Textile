/**
 * Client-side copy of each customer's detail snapshot, so a customer page seen
 * before shows instantly while the server re-checks Drive in the background.
 * Memory + IndexedDB only: previews can be large, so localStorage is skipped.
 * shortcut: no limit on how many customers are kept; add one if devices run low on storage.
 */
import {
  CACHE_VERSION,
  cacheDelete,
  cacheGet,
  cachePeek,
  cacheSet,
} from "@/lib/client-cache";
import type { CustomerDetailSnapshot } from "@/lib/customers/detail-types";

type DetailRecord = { v: number; data: CustomerDetailSnapshot };

function keyFor(fileId: string) {
  return `customer-detail:${fileId}`;
}

/** Synchronous (memory) read, for the first render. */
export function peekCustomerDetail(fileId: string): CustomerDetailSnapshot | null {
  return cachePeek<DetailRecord>(keyFor(fileId))?.data ?? null;
}

export async function readCustomerDetail(
  fileId: string
): Promise<CustomerDetailSnapshot | null> {
  try {
    return (await cacheGet<DetailRecord>(keyFor(fileId)))?.data ?? null;
  } catch {
    return null;
  }
}

/** Only good snapshots are kept; errors are never saved over good data. */
export function saveCustomerDetail(snapshot: CustomerDetailSnapshot): void {
  if (snapshot.status !== "ready") return;
  const record: DetailRecord = { v: CACHE_VERSION, data: snapshot };
  void cacheSet(keyFor(snapshot.id), record, { local: false }).catch(() => undefined);
}

export function forgetCustomerDetail(fileId: string): void {
  void cacheDelete(keyFor(fileId)).catch(() => undefined);
}

/** True when the new snapshot differs in a way the user can see. */
export function customerDetailChanged(
  current: CustomerDetailSnapshot,
  next: CustomerDetailSnapshot
): boolean {
  return (
    current.modifiedAt !== next.modifiedAt ||
    current.status !== next.status ||
    current.balance !== next.balance ||
    current.message !== next.message ||
    current.transactions.length !== next.transactions.length
  );
}
