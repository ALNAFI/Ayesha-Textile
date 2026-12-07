import * as XLSX from "xlsx";

/** Small in-memory .xlsx workbook from rows of cells (one sheet). */
export function xlsxBuffer(rows: unknown[][], sheetName = "Sheet1"): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export const HEADER = ["Date", "Description", "File No", "Debit", "Credit", "Balance"];
