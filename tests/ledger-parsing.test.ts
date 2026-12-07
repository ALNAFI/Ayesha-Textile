import { describe, expect, it } from "vitest";
import { describeWorkbook } from "@/lib/data-entry/workbook";
import { HEADER_SCAN_ROWS, detectLedgerHeaders, findLedgerHeaderRow } from "@/lib/excel/ledger-detect";
import { parseExcelBuffer } from "@/lib/excel/parser";
import type { CustomerLedger } from "@/lib/excel/ledger";
import { HEADER, xlsxBuffer } from "./xlsx-fixture";

function ledgerOf(rows: unknown[][]): CustomerLedger {
  const result = parseExcelBuffer(xlsxBuffer(rows), "Rahim - Dhaka.xlsx", "id", "", "");
  expect(result.isDueFile).toBe(true);
  return result.customerLedger!;
}

describe("header detection", () => {
  it("English headers", () => {
    expect(detectLedgerHeaders(HEADER).isMatch).toBe(true);
  });

  it("misspelled shop headers", () => {
    const m = detectLedgerHeaders(["Date", "Discriptio", "File\\No", "Dabit", "Cradit", "Balance"]);
    expect(m.isMatch).toBe(true);
    expect(m.colMap).toEqual({ date: 0, description: 1, fileNo: 2, debit: 3, credit: 4, balance: 5 });
  });

  it("Bengali headers", () => {
    expect(detectLedgerHeaders(["তারিখ", "বিবরণ", "নং", "জমা", "বাকি", "জের"]).isMatch).toBe(true);
  });

  it("missing Balance column is not a ledger", () => {
    expect(detectLedgerHeaders(["Date", "Description", "Debit", "Credit"]).isMatch).toBe(false);
  });

  it(`finds the header within the first ${HEADER_SCAN_ROWS} non-blank rows, blank rows not counted`, () => {
    const rows = [["Ayesha Textile"], [], [], ["Ledger"], [], [], [], HEADER];
    expect(findLedgerHeaderRow(rows.length, (r) => rows[r].map(String))?.row).toBe(7);
    const tooLate = [...Array.from({ length: HEADER_SCAN_ROWS }, (_, i) => [`note ${i}`]), HEADER];
    expect(findLedgerHeaderRow(tooLate.length, (r) => tooLate[r].map(String))).toBeNull();
  });

  it("parser and editor agree on the scan limit", async () => {
    const notes = (n: number) => Array.from({ length: n }, (_, i) => [`note ${i}`]);
    const inside = xlsxBuffer([...notes(HEADER_SCAN_ROWS - 1), HEADER, ["01/01/2026", "Bill", "", 0, 100, 100]]);
    const outside = xlsxBuffer([...notes(HEADER_SCAN_ROWS), HEADER, ["01/01/2026", "Bill", "", 0, 100, 100]]);
    const parsed = (b: Buffer) => parseExcelBuffer(b, "X - Y.xlsx", "id", "", "").isDueFile;
    expect(parsed(inside)).toBe(true);
    expect((await describeWorkbook(inside)).mode).toBe("ledger");
    expect(parsed(outside)).toBe(false);
    expect((await describeWorkbook(outside)).mode).toBe("general");
  });
});

describe("ledger balance", () => {
  it("opening balance row (Sabek) starts the running balance", () => {
    const l = ledgerOf([
      HEADER,
      ["", "Sabek", "", "", "", 5000],
      ["01/01/2026", "Bill", "F1", 0, 2000, 7000],
      ["02/01/2026", "Payment", "", 1500, 0, 5500],
    ]);
    expect(l.initialBalance).toBe(5000);
    expect(l.outstandingBalance).toBe(5500);
    expect(l.balanceReliable).toBe(true);
  });

  it("total rows are skipped", () => {
    const l = ledgerOf([
      HEADER,
      ["01/01/2026", "Bill", "", 0, 2000, 2000],
      ["02/01/2026", "Payment", "", 500, 0, 1500],
      ["", "Total", "", 500, 2000, ""],
      ["", "মোট", "", 500, 2000, ""],
    ]);
    expect(l.entries.map((e) => e.description)).toEqual(["Bill", "Payment"]);
    expect(l.totalDebit).toBe(500);
    expect(l.totalCredit).toBe(2000);
    expect(l.outstandingBalance).toBe(1500);
  });

  it("balance = previous + credit − debit", () => {
    const l = ledgerOf([
      HEADER,
      ["01/01/2026", "Bill", "", 0, 1000, ""],
      ["02/01/2026", "Payment", "", 300, 0, ""],
      ["03/01/2026", "Bill", "", 0, 50, ""],
    ]);
    expect(l.entries.map((e) => e.balance)).toEqual([1000, 700, 750]);
    expect(l.outstandingBalance).toBe(750);
  });

  it("reliability check: stated balance off by more than 1 is unreliable", () => {
    const off = (stated: number) =>
      ledgerOf([HEADER, ["01/01/2026", "Bill", "", 0, 1000, stated]]).balanceReliable;
    expect(off(1001)).toBe(true);
    expect(off(999)).toBe(true);
    expect(off(1002)).toBe(false);
    expect(off(998)).toBe(false);
  });
});
