import { describe, expect, it } from "vitest";
import { classifyFile, splitCustomerFileName } from "@/lib/dashboard/classify";
import { parseExcelBuffer } from "@/lib/excel/parser";
import { HEADER, xlsxBuffer } from "./xlsx-fixture";

const ledger = xlsxBuffer([HEADER, ["01/01/2026", "Bill", "F1", 0, 1000, 1000]]);
const notLedger = xlsxBuffer([["Item", "Qty", "Price"], ["Shirt", 2, 500]]);
const parse = (buffer: Buffer, name: string) => parseExcelBuffer(buffer, name, "id", "", "");

describe("customer detection: ledger headers decide, name only splits", () => {
  it("good name with ledger headers: customer, split into name and location", () => {
    const parsed = parse(ledger, "Rahim Store - Dhaka.xlsx");
    expect(classifyFile("Rahim Store - Dhaka.xlsx", parsed)).toMatchObject({
      kind: "customer",
      customerName: "Rahim Store",
      location: "Dhaka",
    });
  });

  it("odd name with ledger headers: still a customer, whole name, empty location", () => {
    const parsed = parse(ledger, "Rahim-Dhaka.xlsx");
    expect(parsed.isDueFile).toBe(true);
    expect(classifyFile("Rahim-Dhaka.xlsx", parsed)).toMatchObject({
      kind: "customer",
      customerName: "Rahim-Dhaka",
      location: "",
    });
  });

  it('"Name - Location" without ledger headers: other file, flagged for the Issues box', () => {
    const parsed = parse(notLedger, "Karim - Khulna.xlsx");
    expect(parsed.isDueFile).toBe(false);
    expect(classifyFile("Karim - Khulna.xlsx", parsed)).toEqual({
      kind: "other",
      baseName: "Karim - Khulna",
      noLedgerHeaders: true,
    });
  });

  it("plain other file is not flagged", () => {
    expect(classifyFile("Price list.xlsx", parse(notLedger, "Price list.xlsx"))).toEqual({
      kind: "other",
      baseName: "Price list",
      noLedgerHeaders: false,
    });
  });

  it('two " - " with ledger headers: customer, whole name, empty location', () => {
    expect(splitCustomerFileName("A - B - C.xlsx")).toEqual({ customerName: "A - B - C", location: "" });
    expect(classifyFile("A - B - C.xlsx", parse(ledger, "A - B - C.xlsx"))).toMatchObject({
      kind: "customer",
      customerName: "A - B - C",
      location: "",
    });
  });

  it("no parse result (download failed): the name decides so the file is not silently dropped", () => {
    expect(classifyFile("Rahim - Dhaka.xlsx", undefined).kind).toBe("customer");
    expect(classifyFile("Notes.xlsx", undefined).kind).toBe("other");
  });
});
