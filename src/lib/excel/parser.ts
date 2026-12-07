/**
 * Preserved from legacy Ayesha Textile Excel parsing.
 * Parses Drive workbook buffers into customer ledgers or general sheets.
 */

import "server-only";
import * as XLSX from "xlsx";
import {
  CustomerLedger,
  GeneralExcelFile,
  LedgerEntry,
  calculateLedgerBalances,
  formatDate,
} from "./ledger";
import type { PreviewSheet } from "@/lib/excel/preview-types";
import { findLedgerHeaderRow } from "@/lib/excel/ledger-detect";
import { splitCustomerFileName } from "@/lib/dashboard/classify";

export { detectLedgerHeaders } from "@/lib/excel/ledger-detect";

export interface ParseResult {
  isDueFile: boolean;
  customerLedger?: CustomerLedger;
  generalExcelFile?: GeneralExcelFile;
  error?: string;
}

/** Name and location come from the shared file-name split (lib/dashboard/classify). */
export function parseCustomerMetadataFromFilename(fileName: string): {
  customerName: string;
  shopName: string;
  location: string;
  fileNo: string;
} {
  const { customerName, location } = splitCustomerFileName(fileName);
  return {
    customerName,
    shopName: `${customerName} & Bastra Bitan`,
    location,
    fileNo: `AT-LDG-${Math.abs(hashString(fileName) % 900 + 100)}`,
  };
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

/**
 * Parses an Excel file buffer (.xlsx or .xls) from Google Drive
 */
export function parseExcelBuffer(
  buffer: Buffer | ArrayBuffer,
  fileName: string,
  fileId: string,
  lastModified: string,
  fileSize: string
): ParseResult {
  try {
    const workbook = XLSX.read(buffer, {
      type: "buffer",
      cellDates: false,
      cellNF: true,
    });

    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      return {
        isDueFile: false,
        error: "Empty workbook with no sheets",
      };
    }

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const sheetData: unknown[][] = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        defval: "",
        blankrows: false,
      });

      if (!sheetData || sheetData.length === 0) continue;

      const found = findLedgerHeaderRow(sheetData.length, (r) =>
        (sheetData[r] || []).map((c) => String(c || ""))
      );

      if (found) {
        const headerRowIdx = found.row;
        const meta = parseCustomerMetadataFromFilename(fileName);
        const { colMap } = found;
        const rawEntries: Omit<LedgerEntry, "balance">[] = [];
        let initialBalance = 0;
        let runningCheck = 0;
        let balanceReliable = true;
        let sawStatedBalance = false;
        let seenMovement = false;

        for (let r = headerRowIdx + 1; r < sheetData.length; r++) {
          const row = sheetData[r];
          if (!row || row.length === 0) continue;

          const dateRaw = row[colMap.date];
          const descRaw = row[colMap.description];
          const fileNoRaw = colMap.fileNo !== -1 ? row[colMap.fileNo] : "";
          const debitVal = parseCurrencyNumber(row[colMap.debit]);
          const creditVal = parseCurrencyNumber(row[colMap.credit]);
          const statedBalance = parseOptionalCurrency(row[colMap.balance]);

          const descStr = String(descRaw ?? "").trim();
          const fileNoStr = String(fileNoRaw ?? "").trim();

          if (isSubtotalRow(descStr)) {
            continue;
          }

          const isSabek = /^(sabek|সাবেক|opening|forward|prev)/i.test(descStr);
          const hasDate =
            dateRaw != null &&
            String(dateRaw).trim() !== "" &&
            String(dateRaw).trim() !== "—";
          const balanceOnly =
            debitVal === 0 && creditVal === 0 && statedBalance != null;

          // Sabek, or a leading balance-only row, is the opening balance.
          if (balanceOnly && (isSabek || !seenMovement)) {
            initialBalance = statedBalance;
            runningCheck = statedBalance;
            sawStatedBalance = true;
            if (!descStr && !hasDate && !fileNoStr) {
              continue;
            }
            rawEntries.push({
              id: `${fileId}-row-${r}`,
              date: formatLedgerDate(dateRaw),
              description: descStr,
              fileNo: fileNoStr,
              debit: 0,
              credit: 0,
            });
            continue;
          }

          if (!descStr && !hasDate && debitVal === 0 && creditVal === 0) {
            continue;
          }

          if (debitVal !== 0 || creditVal !== 0) {
            seenMovement = true;
          }

          runningCheck = runningCheck + creditVal - debitVal;
          if (statedBalance != null) {
            sawStatedBalance = true;
            if (Math.abs(runningCheck - statedBalance) > 1) {
              balanceReliable = false;
            }
          }

          rawEntries.push({
            id: `${fileId}-row-${r}`,
            date: formatLedgerDate(dateRaw),
            description: descStr,
            fileNo: fileNoStr,
            debit: debitVal,
            credit: creditVal,
          });
        }

        const calculated = calculateLedgerBalances(rawEntries, initialBalance);
        if (
          sawStatedBalance &&
          Math.abs(calculated.outstandingBalance - runningCheck) > 1
        ) {
          balanceReliable = false;
        }

        const customerLedger: CustomerLedger = {
          id: fileId,
          fileName,
          customerName: meta.customerName,
          shopName: meta.shopName,
          location: meta.location,
          phone: "+880 1712-000000",
          fileNo: meta.fileNo,
          lastModified,
          fileSize,
          sheetCount: workbook.SheetNames.length,
          isDueFile: true,
          entries: calculated.entriesWithBalance,
          outstandingBalance: calculated.outstandingBalance,
          totalDebit: calculated.totalDebit,
          totalCredit: calculated.totalCredit,
          initialBalance,
          balanceReliable,
        };

        return {
          isDueFile: true,
          customerLedger,
        };
      }
    }

    const parsedSheets = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const json: unknown[][] = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        defval: "",
        blankrows: false,
      });

      if (!json || json.length === 0) {
        return {
          sheetName: name,
          headers: ["Column 1"],
          rows: [],
        };
      }

      const headers = (json[0] || []).map((c, i) =>
        c ? String(c).trim() : `Column ${i + 1}`
      );
      const rows: (string | number)[][] = json.slice(1).map((row) =>
        (row || []).map((cell) => {
          if (typeof cell === "number") return cell;
          if (typeof cell === "string") return cell;
          return cell != null ? String(cell) : "";
        })
      );

      return {
        sheetName: name,
        headers,
        rows,
      };
    });

    const generalExcelFile: GeneralExcelFile = {
      id: fileId,
      fileName,
      category: "catalog",
      description: `Excel workbook containing ${workbook.SheetNames.length} sheet${workbook.SheetNames.length > 1 ? "s" : ""}`,
      lastModified,
      fileSize,
      sheetCount: workbook.SheetNames.length,
      isDueFile: false,
      sheets: parsedSheets,
    };

    return {
      isDueFile: false,
      generalExcelFile,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      isDueFile: false,
      error: `Failed to parse Excel buffer: ${errorMsg}`,
    };
  }
}

function parseCurrencyNumber(val: unknown): number {
  if (typeof val === "number") return isNaN(val) ? 0 : Math.round(val);
  if (!val) return 0;
  const str = String(val).replace(/[^0-9.-]/g, "");
  const parsed = parseFloat(str);
  return isNaN(parsed) ? 0 : Math.round(parsed);
}

function isSubtotalRow(description: string): boolean {
  return /^(total|sub\s*total|subtotal|grand\s*total|মোট)$/i.test(
    description.trim()
  );
}

function parseOptionalCurrency(val: unknown): number | null {
  if (val == null || val === "") return null;
  if (typeof val === "number") return Number.isNaN(val) ? null : Math.round(val);
  const str = String(val).trim();
  if (!str || str === "—" || str === "-") return null;
  const parsed = parseFloat(str.replace(/[^0-9.-]/g, ""));
  return Number.isNaN(parsed) ? null : Math.round(parsed);
}

function formatTwoDigitYear(year: number): number {
  if (year >= 100) return year;
  return year >= 70 ? 1900 + year : 2000 + year;
}

function formatDmy(day: number, month: number, year: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const fullYear = formatTwoDigitYear(year);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${fullYear}`;
}

function formatLedgerDate(dateVal: unknown): string {
  if (dateVal == null || dateVal === "") return "—";

  if (dateVal instanceof Date && !Number.isNaN(dateVal.getTime())) {
    return (
      formatDmy(
        dateVal.getUTCDate(),
        dateVal.getUTCMonth() + 1,
        dateVal.getUTCFullYear()
      ) || "—"
    );
  }

  if (typeof dateVal === "string") {
    const trimmed = dateVal.trim();
    const dmy = trimmed.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{2}|\d{4})$/);
    if (dmy) {
      return (
        formatDmy(Number(dmy[1]), Number(dmy[2]), Number(dmy[3])) || trimmed
      );
    }
  }

  if (typeof dateVal === "number" && Number.isFinite(dateVal)) {
    if (dateVal > 20000 && dateVal < 80000) {
      const parsed = XLSX.SSF.parse_date_code(dateVal);
      if (parsed) {
        return (
          formatDmy(parsed.d, parsed.m, parsed.y) || String(dateVal)
        );
      }
    }
    if (Number.isInteger(dateVal)) return String(dateVal);
  }

  return formatDate(dateVal instanceof Date ? dateVal : String(dateVal));
}

const PREVIEW_ROW_CAP = 1500;
const PREVIEW_COL_CAP = 40;

export type { PreviewMerge, PreviewSheet } from "@/lib/excel/preview-types";

function displayCell(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  if (typeof cell.w === "string" && cell.w.length > 0) return cell.w;
  if (cell.v == null || cell.v === "") return "";
  try {
    const formatted = XLSX.utils.format_cell(cell);
    if (formatted) return formatted;
  } catch {
    // Keep the raw value when Excel's number format cannot be applied.
  }
  if (
    typeof cell.v === "string" ||
    typeof cell.v === "number" ||
    typeof cell.v === "boolean"
  ) {
    return String(cell.v);
  }
  return "";
}

/** Read-only grid of original cell text. Does not interpret ledger columns. */
export function extractWorkbookPreview(
  buffer: Buffer | ArrayBuffer
): PreviewSheet[] {
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    cellDates: false,
    cellNF: true,
  });

  return (workbook.SheetNames || []).map((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet || !sheet["!ref"]) {
      return {
        name,
        rows: [],
        originRow: 0,
        originCol: 0,
        rowCount: 0,
        colCount: 0,
        truncated: false,
        merges: [],
      };
    }

    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const rowCount = range.e.r - range.s.r + 1;
    const colCount = range.e.c - range.s.c + 1;
    const rowsToRead = Math.min(rowCount, PREVIEW_ROW_CAP);
    const colsToRead = Math.min(colCount, PREVIEW_COL_CAP);
    const rows: string[][] = [];

    for (let r = 0; r < rowsToRead; r++) {
      const row: string[] = [];
      for (let c = 0; c < colsToRead; c++) {
        const address = XLSX.utils.encode_cell({
          r: range.s.r + r,
          c: range.s.c + c,
        });
        row.push(displayCell(sheet[address]));
      }
      rows.push(row);
    }

    const merges = (sheet["!merges"] || []).flatMap((merge) => {
      const r = merge.s.r - range.s.r;
      const c = merge.s.c - range.s.c;
      const r2 = merge.e.r - range.s.r;
      const c2 = merge.e.c - range.s.c;
      const visibleR1 = Math.max(0, r);
      const visibleC1 = Math.max(0, c);
      const visibleR2 = Math.min(rowsToRead - 1, r2);
      const visibleC2 = Math.min(colsToRead - 1, c2);
      if (visibleR2 < visibleR1 || visibleC2 < visibleC1) return [];
      const spanRows = visibleR2 - visibleR1 + 1;
      const spanCols = visibleC2 - visibleC1 + 1;
      if (spanRows === 1 && spanCols === 1) return [];
      return [{ r: visibleR1, c: visibleC1, rows: spanRows, cols: spanCols }];
    });

    return {
      name,
      rows,
      originRow: range.s.r,
      originCol: range.s.c,
      rowCount,
      colCount,
      truncated: rowCount > PREVIEW_ROW_CAP || colCount > PREVIEW_COL_CAP,
      merges,
    };
  });
}
