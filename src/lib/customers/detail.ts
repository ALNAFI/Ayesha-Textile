import "server-only";
import { cache } from "react";

import { splitCustomerFileName } from "@/lib/dashboard/classify";
import type { CustomerDetailSnapshot } from "@/lib/customers/detail-types";
import { statusFromBalance } from "@/lib/customers/status";
import {
  formatFileSize,
  getDriveExcelMeta,
  formatIsoToDisplay,
  isDriveConfigured,
  readDriveExcelBuffer,
} from "@/lib/drive/service";
import { extractWorkbookPreview, parseExcelBuffer } from "@/lib/excel/parser";
import { addTiming } from "@/lib/server-timing";

const OUTDATED_MS = 90 * 24 * 60 * 60 * 1000;

type CacheEntry = {
  modifiedTime: string | null;
  snapshot: CustomerDetailSnapshot;
};

const detailCache = new Map<string, CacheEntry>();

export function invalidateCustomerDetail(fileId?: string) {
  if (fileId) {
    detailCache.delete(fileId);
    return;
  }
  detailCache.clear();
}

function emptySnapshot(
  id: string,
  status: CustomerDetailSnapshot["status"],
  message: string
): CustomerDetailSnapshot {
  return {
    available: false,
    status,
    message,
    refreshedAtIso: new Date().toISOString(),
    id,
    fileName: "",
    customerName: "",
    location: "",
    lastModified: "—",
    modifiedAt: 0,
    outdated: false,
    href: `/customers/${id}`,
    balance: null,
    balanceAvailable: false,
    financialStatus: "unavailable",
    openingBalance: null,
    totalCredit: null,
    totalDebit: null,
    transactions: [],
    sheets: [],
  };
}

export const getCustomerDetail = cache(async function getCustomerDetail(
  fileId: string,
  forceRefresh = false
): Promise<CustomerDetailSnapshot> {
  if (!/^[a-zA-Z0-9_-]+$/.test(fileId)) {
    return emptySnapshot(fileId, "missing", "This customer file could not be found.");
  }

  if (!isDriveConfigured()) {
    return emptySnapshot(
      fileId,
      "not_configured",
      "Google Drive credentials are not configured yet. Customer details will appear after Drive integration."
    );
  }

  // One cheap metadata call every time, so a changed file is never served from cache.
  let meta: Awaited<ReturnType<typeof getDriveExcelMeta>>;
  const metaStarted = performance.now();
  try {
    meta = await getDriveExcelMeta(fileId);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The customer workbook could not be read.";
    return emptySnapshot(fileId, "error", message);
  }
  addTiming("drive-meta", performance.now() - metaStarted);

  if (!meta) {
    return emptySnapshot(
      fileId,
      "missing",
      "This file is missing, was renamed, or is not an Excel file in the connected Drive folder."
    );
  }

  const cached = detailCache.get(fileId);
  if (!forceRefresh && cached && meta.modifiedTime && cached.modifiedTime === meta.modifiedTime) {
    addTiming("detail", 0, "unchanged");
    return cached.snapshot;
  }

  // Name and location only; whether this is a customer ledger is decided after parsing.
  const classification = splitCustomerFileName(meta.name);

  let downloaded: typeof meta & { buffer: Buffer };
  try {
    const buffer = await readDriveExcelBuffer(fileId, meta.modifiedTime, forceRefresh);
    downloaded = { ...meta, buffer };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The customer workbook could not be read.";
    return emptySnapshot(fileId, "error", message);
  }

  const lastModified = formatIsoToDisplay(downloaded.modifiedTime);
  const modifiedAt = downloaded.modifiedTime
    ? new Date(downloaded.modifiedTime).getTime()
    : 0;
  const fileSize = formatFileSize(downloaded.size);
  const refreshedAtIso = new Date().toISOString();

  let parsed;
  let sheets: CustomerDetailSnapshot["sheets"] = [];
  const parseStarted = performance.now();
  try {
    parsed = parseExcelBuffer(
      downloaded.buffer,
      downloaded.name,
      fileId,
      lastModified,
      fileSize
    );
    sheets = extractWorkbookPreview(downloaded.buffer);
    addTiming("parse", performance.now() - parseStarted, "ledger + preview");
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "This workbook could not be parsed.";
    return {
      ...emptySnapshot(fileId, "error", message),
      fileName: downloaded.name,
      customerName: classification.customerName,
      location: classification.location,
      lastModified,
      modifiedAt,
      outdated: modifiedAt > 0 && Date.now() - modifiedAt > OUTDATED_MS,
      refreshedAtIso,
    };
  }

  if (!parsed.isDueFile) {
    return emptySnapshot(
      fileId,
      "missing",
      "This workbook is not a customer ledger: no Date, Description, Debit, Credit and Balance header row was found."
    );
  }

  const ledger = parsed.customerLedger;
  const reliable = Boolean(ledger && ledger.balanceReliable !== false && parsed.isDueFile);
  const balance = reliable ? ledger!.outstandingBalance : null;

  const snapshot: CustomerDetailSnapshot = {
    available: true,
    status: "ready",
    message: reliable
      ? parsed.error || "Live customer ledger."
      : parsed.error ||
        "This ledger could not be calculated reliably. Balances are unavailable.",
    refreshedAtIso,
    id: fileId,
    fileName: downloaded.name,
    customerName: classification.customerName,
    location: classification.location,
    lastModified,
    modifiedAt: Number.isFinite(modifiedAt) ? modifiedAt : 0,
    outdated: modifiedAt > 0 && Date.now() - modifiedAt > OUTDATED_MS,
    href: `/customers/${fileId}`,
    balance: reliable && balance != null && Number.isFinite(balance) ? balance : null,
    balanceAvailable: reliable && balance != null && Number.isFinite(balance),
    financialStatus: statusFromBalance(
      reliable && balance != null && Number.isFinite(balance) ? balance : null,
      reliable && balance != null && Number.isFinite(balance)
    ),
    openingBalance: reliable ? ledger!.initialBalance : null,
    totalCredit: reliable ? ledger!.totalCredit : null,
    totalDebit: reliable ? ledger!.totalDebit : null,
    transactions: reliable
      ? ledger!.entries.map((entry) => ({
          id: entry.id,
          date: entry.date || "—",
          description: entry.description || "—",
          fileNo: entry.fileNo || "—",
          debit: entry.debit,
          credit: entry.credit,
          balance: entry.balance ?? null,
        }))
      : ledger
        ? ledger.entries.map((entry) => ({
            id: entry.id,
            date: entry.date || "—",
            description: entry.description || "—",
            fileNo: entry.fileNo || "—",
            debit: entry.debit,
            credit: entry.credit,
            balance: null,
          }))
        : [],
    sheets,
  };

  if (!reliable && snapshot.transactions.length === 0 && sheets.length === 0) {
    snapshot.message =
      parsed.error || "This workbook does not contain a readable customer ledger.";
  }

  detailCache.set(fileId, {
    modifiedTime: downloaded.modifiedTime,
    snapshot,
  });

  return snapshot;
});
