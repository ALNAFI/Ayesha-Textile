/**
 * The one rule for "is this sheet a customer ledger": a header row with
 * Date, Description, Debit, Credit and Balance columns, found in the first
 * HEADER_SCAN_ROWS non-blank rows. Used by the parser (SheetJS) and the
 * data-entry editor (ExcelJS). Pure: no server-only imports, so it is testable.
 */

/** Non-blank rows searched for the header row, in parser and editor alike. */
export const HEADER_SCAN_ROWS = 12;

export type LedgerColMap = {
  date: number;
  description: number;
  fileNo: number;
  debit: number;
  credit: number;
  balance: number;
};

function normalizeHeader(str: unknown): string {
  if (typeof str !== "string") return "";
  return str.toLowerCase().trim().replace(/[\s_\\/-]+/g, " ");
}

/**
 * Checks if a row appears to be a Customer Due Ledger header row:
 * Must contain Date, Description, File No, Debit, Credit, Balance (or standard variations/spelling).
 * Handles Bengali clothing shop accounting spellings: "Discriptio", "Cradit", "Dabit", "File\No".
 */
export function detectLedgerHeaders(headers: string[]): {
  isMatch: boolean;
  colMap: LedgerColMap;
} {
  const norm = headers.map(normalizeHeader);

  let dateIdx = -1;
  let descIdx = -1;
  let fileNoIdx = -1;
  let debitIdx = -1;
  let creditIdx = -1;
  let balanceIdx = -1;

  norm.forEach((h, idx) => {
    if (h.includes("date") || h.includes("তারিখ") || h === "dt") {
      dateIdx = idx;
    } else if (
      h.includes("desc") ||
      h.includes("discrip") ||
      h.includes("particular") ||
      h.includes("item") ||
      h.includes("বিবরণ")
    ) {
      descIdx = idx;
    } else if (
      h.includes("file") ||
      h.includes("voucher") ||
      h.includes("challan") ||
      h.includes("ref") ||
      h.includes("নং") ||
      h.includes("no")
    ) {
      fileNoIdx = idx;
    } else if (
      h.includes("debit") ||
      h.includes("dabit") ||
      h.includes("payment") ||
      h.includes("paid") ||
      h.includes("জমা")
    ) {
      debitIdx = idx;
    } else if (
      h.includes("credit") ||
      h.includes("cradit") ||
      h.includes("kredit") ||
      h.includes("due") ||
      h.includes("bill") ||
      h.includes("invoice") ||
      h.includes("বাকি")
    ) {
      creditIdx = idx;
    } else if (
      h.includes("balance") ||
      h.includes("outstanding") ||
      h.includes("জের") ||
      h === "bal"
    ) {
      balanceIdx = idx;
    }
  });

  // A valid Due Ledger MUST have Date, Description, Debit, Credit, and Balance columns
  const isMatch =
    dateIdx !== -1 &&
    descIdx !== -1 &&
    debitIdx !== -1 &&
    creditIdx !== -1 &&
    balanceIdx !== -1;

  return {
    isMatch,
    colMap: {
      date: dateIdx,
      description: descIdx,
      fileNo: fileNoIdx,
      debit: debitIdx,
      credit: creditIdx,
      balance: balanceIdx,
    },
  };
}


function isBlankCell(text: string): boolean {
  const t = text.trim();
  return t === "" || t === "—";
}

/**
 * Scans rows firstRow .. firstRow + rowCount - 1, counting only non-blank
 * rows, and returns the first header row within HEADER_SCAN_ROWS of them.
 */
export function findLedgerHeaderRow(
  rowCount: number,
  getRow: (row: number) => string[],
  firstRow = 0
): { row: number; colMap: LedgerColMap } | null {
  let seen = 0;
  for (let r = firstRow; r < firstRow + rowCount && seen < HEADER_SCAN_ROWS; r++) {
    const cells = getRow(r);
    if (cells.every(isBlankCell)) continue;
    seen += 1;
    const match = detectLedgerHeaders(cells);
    if (match.isMatch) return { row: r, colMap: match.colMap };
  }
  return null;
}
