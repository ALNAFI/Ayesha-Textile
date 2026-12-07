import "server-only";

import { classifyFile } from "@/lib/dashboard/classify";
import {
  balanceFromParsed,
  statusFromBalance,
} from "@/lib/customers/status";
import type {
  CustomerListItem,
  CustomerListSnapshot,
} from "@/lib/customers/types";
import {
  type DriveWorkspace,
} from "@/lib/drive/service";
import type { DriveExcelFile } from "@/lib/excel/ledger";

const OUTDATED_MS = 90 * 24 * 60 * 60 * 1000;

function isOutdated(modifiedAt: number, now = Date.now()): boolean {
  if (!modifiedAt) return false;
  return now - modifiedAt > OUTDATED_MS;
}

function emptyCounts(): CustomerListSnapshot["statusCounts"] {
  return {
    all: 0,
    outstanding: 0,
    settled: 0,
    advance: 0,
    unavailable: 0,
  };
}

export function buildCustomersSnapshot(loaded: DriveWorkspace): CustomerListSnapshot {
  if (!loaded.ok && loaded.items.length === 0) {
    return {
      available: false,
      status: "error",
      message: loaded.error || "Google Drive could not be reached.",
      refreshedAt: loaded.syncedAt,
      refreshedAtIso: loaded.syncedAtIso,
      totalCount: 0,
      statusCounts: emptyCounts(),
      items: [],
    };
  }

  const parsedMap = new Map<string, DriveExcelFile>();
  for (const file of loaded.files) {
    parsedMap.set(file.id, file);
  }

  const now = Date.now();
  const items: CustomerListItem[] = [];
  const statusCounts = emptyCounts();

  for (const meta of loaded.items) {
    const parsed = parsedMap.get(meta.id);
    const classification = classifyFile(meta.name, parsed);
    if (classification.kind !== "customer") continue;

    const { balance, available } = balanceFromParsed(parsed);
    const status = statusFromBalance(balance, available);

    items.push({
      id: meta.id,
      fileName: meta.name,
      customerName: classification.customerName,
      location: classification.location,
      lastModified: meta.lastModified,
      modifiedAt: meta.modifiedAt,
      href: `/customers/${meta.id}`,
      outdated: isOutdated(meta.modifiedAt, now),
      balance,
      balanceAvailable: available,
      status,
    });

    statusCounts.all += 1;
    statusCounts[status] += 1;
  }

  // Default server order: Name A–Z (client may re-sort).
  items.sort((a, b) =>
    a.customerName.localeCompare(b.customerName, undefined, {
      sensitivity: "base",
    })
  );

  const unavailable = statusCounts.unavailable;
  const messageParts: string[] = [];
  if (loaded.error) messageParts.push(loaded.error);
  if (unavailable > 0) {
    messageParts.push(
      `${unavailable} customer ledger${unavailable === 1 ? "" : "s"} could not be calculated reliably.`
    );
  }

  return {
    available: true,
    status: "ready",
    message: messageParts.join(" ") || "Live Google Drive customer ledgers.",
    refreshedAt: loaded.syncedAt,
    refreshedAtIso: loaded.syncedAtIso,
    totalCount: items.length,
    statusCounts,
    items,
  };
}
