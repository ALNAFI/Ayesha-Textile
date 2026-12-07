/**
 * Customer vs Other file. A file is a customer ledger when the parser found
 * ledger headers (lib/excel/ledger-detect). The file name is only used to
 * split customer name and location.
 */

const EXT_RE = /\.(xlsx|xls)$/i;

export type FileClassification =
  | {
      kind: "customer";
      customerName: string;
      location: string;
      baseName: string;
    }
  | {
      kind: "other";
      baseName: string;
      /** Name looks like "Name - Location" but no ledger headers were found. */
      noLedgerHeaders: boolean;
    };

export function stripExcelExtension(fileName: string): string {
  return fileName.replace(EXT_RE, "").trim();
}

export function isExcelFileName(fileName: string): boolean {
  return EXT_RE.test(fileName);
}

function nameLocationParts(baseName: string): [string, string] | null {
  const parts = baseName.split(" - ").map((part) => part.trim());
  return parts.length === 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null;
}

/** "Name - Location" (exactly one " - "). Not a customer test on its own. */
export function looksLikeCustomerFileName(fileName: string): boolean {
  return nameLocationParts(stripExcelExtension(fileName)) !== null;
}

/** "Name - Location" splits in two; any other name is the customer name, location empty. */
export function splitCustomerFileName(fileName: string): {
  customerName: string;
  location: string;
} {
  const baseName = stripExcelExtension(fileName);
  const parts = nameLocationParts(baseName);
  return parts
    ? { customerName: parts[0], location: parts[1] }
    : { customerName: baseName, location: "" };
}

/**
 * `parsed` is the workbook's parse result. When there is none (download or
 * parse failed), the name decides, so a failed ledger still shows up as a
 * customer whose balance is not counted instead of silently disappearing.
 */
export function classifyFile(
  fileName: string,
  parsed: { isDueFile: boolean } | null | undefined
): FileClassification {
  const baseName = stripExcelExtension(fileName);
  const isLedger = parsed ? parsed.isDueFile === true : looksLikeCustomerFileName(fileName);
  if (isLedger) return { kind: "customer", baseName, ...splitCustomerFileName(fileName) };
  return {
    kind: "other",
    baseName,
    noLedgerHeaders: Boolean(parsed) && looksLikeCustomerFileName(fileName),
  };
}
