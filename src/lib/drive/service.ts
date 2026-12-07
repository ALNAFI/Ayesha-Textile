/**
 * Preserved from legacy Ayesha Textile Drive service.
 * Server-only Google Drive read + Excel parse pipeline.
 */

import "server-only";
import { google, type drive_v3 } from "googleapis";
import type { DriveExcelFile } from "@/lib/excel/ledger";
import { parseExcelBuffer } from "@/lib/excel/parser";
import { isExcelDriveItem } from "@/lib/drive/excel-files";
import {
  DRIVE_REQUEST_TIMEOUT_MS,
  clearFolderListCache,
  listFolderShared,
  mapWithConcurrency,
  peekFolderListing,
  withDriveRetry,
} from "@/lib/drive/folder-list";
import { excelFolderSignature } from "@/lib/drive/signature";
import { addTiming } from "@/lib/server-timing";

export interface DriveConfigStatus {
  isConfigured: boolean;
  hasFolderId: boolean;
  hasServiceAccount: boolean;
  folderIdMasked: string;
  rawFolderIdMasked: string;
  clientEmailMasked: string;
  scope: string;
  mode: "real_drive" | "error" | "not_configured";
  lastSyncedAt: string | null;
  fileCount: number;
  dueCount: number;
  otherCount: number;
  message: string;
  keyStatus: "valid_pem" | "invalid_key_id" | "missing" | "invalid_format";
  keyStatusMessage: string;
  error?: string | null;
}

export type DriveWorkspaceMeta = {
  id: string;
  name: string;
  modifiedTime: string | null;
  modifiedAt: number;
  lastModified: string;
  size: string;
};

export type DriveWorkspace = {
  ok: boolean;
  files: DriveExcelFile[];
  items: DriveWorkspaceMeta[];
  signature: string;
  /** Workbooks that failed after the media retry and were not replaced. */
  failedFiles: string[];
  syncedAt: string;
  syncedAtIso: string;
  error?: string | null;
};

interface CacheState extends DriveWorkspace {
  cachedAt: number;
}

type ParsedEntry = {
  modifiedTime: string;
  parsed: DriveExcelFile;
};

let memoryCache: CacheState | null = null;
/** Parsed workbook by Drive file id. Survives forceRefresh. */
const parsedById = new Map<string, ParsedEntry>();
/**
 * Raw workbook bytes by Drive file id, from sync or detail downloads, so a
 * customer page can reuse a file sync already fetched at the same modifiedTime.
 * shortcut: per-file size cap only, no total cap; add an LRU if the folder grows large.
 */
const rawById = new Map<string, { modifiedTime: string; buffer: Buffer }>();
const RAW_MAX_BYTES = 2 * 1024 * 1024;

function rememberRaw(id: string, modifiedTime: string | null, buffer: Buffer) {
  if (!modifiedTime || buffer.byteLength > RAW_MAX_BYTES) {
    rawById.delete(id);
    return;
  }
  rawById.set(id, { modifiedTime, buffer });
}
let workspaceInflight: Promise<DriveWorkspace> | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;
const DOWNLOAD_CONCURRENCY = 8;

/**
 * Extracts raw folder ID from folder URL or plain ID
 */
export function extractFolderId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/folders\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed;
}

/**
 * Safely validates private key format to detect common configuration errors
 * such as pasting the 40-character SHA-1 Key ID instead of the RSA PEM private key.
 */
export function validatePrivateKeyFormat(rawKey: string | null | undefined): {
  status: "valid_pem" | "invalid_key_id" | "missing" | "invalid_format";
  message: string;
  sanitizedKey: string | null;
} {
  if (!rawKey || !rawKey.trim()) {
    return {
      status: "missing",
      message: "GOOGLE_PRIVATE_KEY is not defined in environment variables.",
      sanitizedKey: null,
    };
  }

  let key = rawKey.trim();
  if (key.startsWith('"') && key.endsWith('"')) {
    key = key.slice(1, -1);
  }
  key = key.replace(/\\n/g, "\n");

  if (/^[0-9a-fA-F]{40}$/.test(key)) {
    return {
      status: "invalid_key_id",
      message: `Invalid Private Key format: GOOGLE_PRIVATE_KEY contains a 40-character Key ID ("${key.slice(0, 8)}..."), NOT the RSA PEM private key. A Google Service Account private key begins with "-----BEGIN PRIVATE KEY-----" and contains ~1,700 characters. Please provide the downloaded Service Account JSON key or copy the full "private_key" field.`,
      sanitizedKey: null,
    };
  }

  if (key.includes("BEGIN PRIVATE KEY") || key.includes("BEGIN RSA PRIVATE KEY")) {
    return {
      status: "valid_pem",
      message: "Valid PEM RSA Private Key format detected.",
      sanitizedKey: key,
    };
  }

  return {
    status: "invalid_format",
    message:
      'Invalid Private Key format: The key must begin with "-----BEGIN PRIVATE KEY-----". Please check your environment secret.',
    sanitizedKey: null,
  };
}

/**
 * Extracts and cleans Google Service Account credentials from environment secrets
 */
export function getServiceAccountCredentials(): {
  clientEmail: string | null;
  privateKey: string | null;
  folderId: string | null;
  keyValidation: ReturnType<typeof validatePrivateKeyFormat>;
} {
  const rawFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim() || null;
  const folderId = extractFolderId(rawFolderId);

  if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    try {
      const parsed = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
      if (parsed.client_email && parsed.private_key) {
        const keyVal = validatePrivateKeyFormat(parsed.private_key);
        return {
          clientEmail: parsed.client_email,
          privateKey: keyVal.sanitizedKey,
          folderId,
          keyValidation: keyVal,
        };
      }
    } catch (jsonErr) {
      console.warn(
        "[DriveService] Failed to parse GOOGLE_SERVICE_ACCOUNT_KEY as JSON:",
        jsonErr instanceof Error ? jsonErr.message : String(jsonErr)
      );
    }
  }

  const clientEmail = (
    process.env.GOOGLE_CLIENT_EMAIL ||
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ||
    ""
  ).trim();

  const keyVal = validatePrivateKeyFormat(process.env.GOOGLE_PRIVATE_KEY);

  return {
    clientEmail: clientEmail || null,
    privateKey: keyVal.sanitizedKey,
    folderId,
    keyValidation: keyVal,
  };
}

export function isDriveConfigured(): boolean {
  const { clientEmail, privateKey, folderId, keyValidation } =
    getServiceAccountCredentials();
  return Boolean(
    clientEmail && privateKey && folderId && keyValidation.status === "valid_pem"
  );
}

/** One client per server instance, so its Google access token is reused between requests. */
let readClient: drive_v3.Drive | null = null;

export function createDriveClientFromEnv(): drive_v3.Drive {
  if (readClient) return readClient;
  const { clientEmail, privateKey, keyValidation } = getServiceAccountCredentials();
  if (!clientEmail) {
    throw new Error(
      "Google Drive service account email (GOOGLE_CLIENT_EMAIL) is not configured."
    );
  }
  if (!privateKey || keyValidation.status !== "valid_pem") {
    throw new Error(keyValidation.message);
  }

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });

  readClient = google.drive({ version: "v3", auth });
  return readClient;
}

function createDriveClient() {
  return createDriveClientFromEnv();
}

function excelMetaFromListing(file: {
  id?: string | null;
  name?: string | null;
  modifiedTime?: string | null;
  size?: string | null;
}): DriveWorkspaceMeta | null {
  if (!file.id || !file.name) return null;
  const modifiedAt = file.modifiedTime ? new Date(file.modifiedTime).getTime() : 0;
  return {
    id: file.id,
    name: file.name,
    modifiedTime: file.modifiedTime || null,
    modifiedAt: Number.isFinite(modifiedAt) ? modifiedAt : 0,
    lastModified: formatIsoToDisplay(file.modifiedTime),
    size: formatFileSize(Number(file.size) || 0),
  };
}

function rememberWorkspace(workspace: DriveWorkspace, cachedAt: number): DriveWorkspace {
  memoryCache = { ...workspace, cachedAt };
  return workspace;
}

/**
 * Re-list the folder and reuse a parsed workbook only when modifiedTime is unchanged.
 * Does not clear the per-file cache. Overlapping calls share one run.
 */
export async function loadDriveWorkspace(
  forceRefresh = false,
  /** A signature from a fresh folder listing (drive-signature). Matching data is reused. */
  expectedSignature: string | null = null
): Promise<DriveWorkspace> {
  const now = Date.now();
  if (
    expectedSignature &&
    memoryCache?.ok &&
    memoryCache.failedFiles.length === 0 &&
    memoryCache.signature === expectedSignature
  ) {
    addTiming("workspace", 0, "signature match");
    return memoryCache;
  }
  if (!forceRefresh && memoryCache && now - memoryCache.cachedAt < CACHE_TTL_MS) {
    addTiming("workspace", 0, "cached");
    return memoryCache;
  }
  if (workspaceInflight) return workspaceInflight;

  // Skip re-listing when this instance's listing already has the expected signature.
  const listing = peekFolderListing();
  const listingMatches =
    expectedSignature != null &&
    listing != null &&
    excelFolderSignature(listing.filter(isExcelDriveItem)) === expectedSignature;
  const run = readDriveWorkspace(forceRefresh && !listingMatches);
  workspaceInflight = run;
  run.finally(() => {
    if (workspaceInflight === run) workspaceInflight = null;
  });
  return run;
}

async function readDriveWorkspace(forceRefresh: boolean): Promise<DriveWorkspace> {
  const now = Date.now();
  const { clientEmail, privateKey, folderId, keyValidation } =
    getServiceAccountCredentials();
  const syncedAtIso = new Date().toISOString();
  const syncedAt = new Date(syncedAtIso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const fail = (errorMsg: string): DriveWorkspace =>
    rememberWorkspace(
      {
        ok: false,
        files: [],
        items: [],
        signature: "",
        failedFiles: [],
        syncedAt,
        syncedAtIso,
        error: errorMsg,
      },
      now
    );

  console.log("[DriveService] Sync initiated.");
  console.log(
    `[DriveService] Folder ID configured: ${folderId ? maskString(folderId, 4, 4) : "NONE"}`
  );
  console.log(
    `[DriveService] Client Email: ${clientEmail ? maskEmail(clientEmail) : "NONE"}`
  );
  console.log(
    `[DriveService] Private Key status: ${keyValidation.status} (${keyValidation.message})`
  );

  if (!folderId) {
    const errorMsg = "GOOGLE_DRIVE_FOLDER_ID environment variable is missing.";
    console.error(`[DriveService] Configuration error: ${errorMsg}`);
    return fail(errorMsg);
  }

  if (!clientEmail) {
    const errorMsg = "GOOGLE_CLIENT_EMAIL environment variable is missing.";
    console.error(`[DriveService] Configuration error: ${errorMsg}`);
    return fail(errorMsg);
  }

  if (keyValidation.status !== "valid_pem" || !privateKey) {
    const errorMsg = keyValidation.message;
    console.error(`[DriveService] Authentication error: ${errorMsg}`);
    return fail(errorMsg);
  }

  try {
    const drive = createDriveClient();

    console.log(
      `[DriveService] Querying Google Drive folder "${maskString(folderId, 4, 4)}" for files...`
    );

    /** Explains a failed or empty listing: folder missing or not shared. Null when access is fine. */
    const folderAccessError = async (): Promise<string | null> => {
      try {
        const folderStarted = performance.now();
        const folderRes = await drive.files.get({
          fileId: folderId,
          fields: "id, name, mimeType",
          supportsAllDrives: true,
        });
        addTiming("drive-folder", performance.now() - folderStarted);
        console.log(
          `[DriveService] Confirmed folder access: "${folderRes.data.name}" (${folderRes.data.id})`
        );
      } catch (folderAccessErr: unknown) {
        const status = (folderAccessErr as { code?: number })?.code;
        const msg =
          folderAccessErr instanceof Error
            ? folderAccessErr.message
            : String(folderAccessErr);
        if (status === 404 || msg.includes("File not found")) {
          const errorMsg = `Google Drive folder not found (404). Either the folder ID is incorrect or the folder has not been shared with the service account (${clientEmail}). Please share the folder with this email as Viewer.`;
          console.error(`[DriveService] ${errorMsg}`);
          return errorMsg;
        }
        if (status === 403 || msg.includes("permission")) {
          const errorMsg = `Permission denied (403) accessing Google Drive folder. Please share folder "${maskString(folderId, 4, 4)}" with service account "${clientEmail}" as Viewer.`;
          console.error(`[DriveService] ${errorMsg}`);
          return errorMsg;
        }
        throw folderAccessErr;
      }
      return null;
    };

    // Folder access is only checked when the listing fails or is empty, to explain why.
    let allItems: Awaited<ReturnType<typeof listFolderShared>> = [];
    let listError: unknown = null;
    try {
      allItems = await listFolderShared(drive, folderId, forceRefresh);
    } catch (error) {
      listError = error;
    }
    if (listError || allItems.length === 0) {
      const accessError = await folderAccessError();
      if (accessError) return fail(accessError);
      if (listError) throw listError;
    }
    console.log(
      `[DriveService] Drive files.list returned ${allItems.length} total items in folder.`
    );

    const excelFiles = allItems.filter(isExcelDriveItem);
    const signature = excelFolderSignature(excelFiles);

    console.log(
      `[DriveService] Filtered ${excelFiles.length} Excel spreadsheet files (.xlsx/.xls).`
    );

    const items = excelFiles
      .map(excelMetaFromListing)
      .filter((item): item is DriveWorkspaceMeta => item !== null);

    if (excelFiles.length === 0) {
      const infoMsg = `No .xlsx or .xls Excel files were found inside Google Drive folder "${maskString(folderId, 4, 4)}".`;
      console.log(`[DriveService] ${infoMsg}`);
      parsedById.clear();
      rawById.clear();
      return rememberWorkspace(
        {
          ok: true,
          files: [],
          items: [],
          signature,
          failedFiles: [],
          syncedAt,
          syncedAtIso,
          error:
            allItems.length > 0
              ? `${infoMsg} (${allItems.length} non-Excel items found in folder).`
              : infoMsg,
        },
        now
      );
    }

    const liveIds = new Set(
      excelFiles.map((file) => file.id).filter((id): id is string => Boolean(id))
    );
    for (const id of parsedById.keys()) {
      if (!liveIds.has(id)) parsedById.delete(id);
    }
    for (const id of rawById.keys()) {
      if (!liveIds.has(id)) rawById.delete(id);
    }

    const parsedFiles: DriveExcelFile[] = [];
    const failedFiles: string[] = [];
    let downloaded = 0;
    let reused = 0;
    let downloadMs = 0;
    let parseMs = 0;
    const fetchStarted = performance.now();

    await mapWithConcurrency(excelFiles, DOWNLOAD_CONCURRENCY, async (file) => {
      if (!file.id || !file.name) return;
      const modifiedTime = file.modifiedTime ?? "";
      const cached = parsedById.get(file.id);
      if (cached && cached.modifiedTime === modifiedTime) {
        reused += 1;
        parsedFiles.push(cached.parsed);
        return;
      }

      try {
        const downloadStarted = performance.now();
        const buffer = await downloadDriveMedia(drive, file.id);
        downloadMs += performance.now() - downloadStarted;
        rememberRaw(file.id, file.modifiedTime ?? null, buffer);

        const sizeStr = formatFileSize(Number(file.size) || buffer.byteLength);
        const lastModified = formatIsoToDisplay(file.modifiedTime);
        const parseStarted = performance.now();
        const parseResult = parseExcelBuffer(
          buffer,
          file.name,
          file.id,
          lastModified,
          sizeStr
        );
        parseMs += performance.now() - parseStarted;

        const parsed =
          parseResult.isDueFile && parseResult.customerLedger
            ? parseResult.customerLedger
            : parseResult.generalExcelFile;
        if (!parsed) {
          failedFiles.push(file.name);
          if (cached) parsedFiles.push(cached.parsed);
          return;
        }

        parsedById.set(file.id, { modifiedTime, parsed });
        downloaded += 1;
        parsedFiles.push(parsed);
      } catch (fileErr) {
        failedFiles.push(file.name);
        console.warn(
          `[drive] skipped file ${file.id}:`,
          fileErr instanceof Error ? fileErr.message : String(fileErr)
        );
        if (cached) parsedFiles.push(cached.parsed);
      }
    });

    if (failedFiles.length > 0) {
      console.log(`[drive] failed files: ${failedFiles.join(", ")}`);
    }

    addTiming("drive-download", downloadMs, `sum of ${downloaded} files, ${reused} reused`);
    addTiming("download-wall", performance.now() - fetchStarted);
    addTiming("parse", parseMs);
    console.log(`[drive] files downloaded=${downloaded} reused=${reused}`);
    console.log(`[drive] download total ${Math.round(downloadMs)}ms`);
    console.log(`[drive] parse total ${Math.round(parseMs)}ms`);
    console.log(`[drive] fetch wall ${Math.round(performance.now() - fetchStarted)}ms`);

    console.log(
      `[DriveService] Parsed ${parsedFiles.length} workbooks (${parsedFiles.filter((f) => f.isDueFile).length} ledgers, ${parsedFiles.filter((f) => !f.isDueFile).length} other).`
    );

    return rememberWorkspace(
      {
        ok: true,
        files: parsedFiles,
        items,
        signature,
        failedFiles,
        syncedAt,
        syncedAtIso,
        error: null,
      },
      now
    );
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("[DriveService] Google Drive API connection failed:", errorMsg);
    return fail(`Drive API Error: ${errorMsg}`);
  }
}

/**
 * Lists and parses all .xls and .xlsx files from the configured Google Drive folder.
 * NEVER silently falls back to demo data.
 * forceRefresh re-lists and revalidates each file by modifiedTime. It does not drop parsed copies.
 */
export async function getDriveFiles(forceRefresh = false): Promise<{
  files: DriveExcelFile[];
  syncedAt: string;
  error?: string | null;
}> {
  const loaded = await loadDriveWorkspace(forceRefresh);
  return { files: loaded.files, syncedAt: loaded.syncedAt, error: loaded.error };
}

async function downloadDriveMedia(
  drive: ReturnType<typeof createDriveClient>,
  fileId: string
): Promise<Buffer> {
  const response = await withDriveRetry("files.get media", () =>
    drive.files.get(
      { fileId, alt: "media", supportsAllDrives: true },
      {
        responseType: "arraybuffer",
        signal: AbortSignal.timeout(DRIVE_REQUEST_TIMEOUT_MS),
      }
    )
  );
  return Buffer.from(response.data as ArrayBuffer);
}

export async function getDriveFileById(fileId: string): Promise<DriveExcelFile | null> {
  const { files } = await getDriveFiles(false);
  const matched = files.find((f) => f.id === fileId);
  return matched || null;
}

export type DriveExcelMeta = {
  name: string;
  modifiedTime: string | null;
  size: number;
};

/** Metadata for an Excel file directly inside the configured folder; null when it is not one. */
export async function getDriveExcelMeta(fileId: string): Promise<DriveExcelMeta | null> {
  if (!isDriveConfigured()) return null;

  const { folderId } = getServiceAccountCredentials();
  if (!folderId) return null;

  const drive = createDriveClientFromEnv();
  const meta = await drive.files.get({
    fileId,
    fields: "id, name, mimeType, modifiedTime, size, parents, trashed",
    supportsAllDrives: true,
  });

  const name = meta.data.name || "";
  const parents = meta.data.parents || [];
  const excelName = /\.(xlsx|xls)$/i.test(name);
  if (meta.data.trashed || !excelName || !parents.includes(folderId)) {
    return null;
  }

  return {
    name,
    modifiedTime: meta.data.modifiedTime || null,
    size: Number(meta.data.size) || 0,
  };
}

/** File bytes: reused when sync (or an earlier read) already holds this modifiedTime. */
export async function readDriveExcelBuffer(
  fileId: string,
  modifiedTime: string | null,
  forceDownload = false
): Promise<Buffer> {
  const raw = rawById.get(fileId);
  if (!forceDownload && raw && modifiedTime && raw.modifiedTime === modifiedTime) {
    addTiming("drive-download", 0, "reused");
    return raw.buffer;
  }

  const started = performance.now();
  const buffer = await downloadDriveMedia(createDriveClientFromEnv(), fileId);
  addTiming("drive-download", performance.now() - started, "downloaded");
  rememberRaw(fileId, modifiedTime, buffer);
  return buffer;
}

export async function downloadDriveExcelInFolder(fileId: string): Promise<{
  buffer: Buffer;
  name: string;
  modifiedTime: string | null;
  size: number;
} | null> {
  const meta = await getDriveExcelMeta(fileId);
  if (!meta) return null;
  const buffer = await readDriveExcelBuffer(fileId, meta.modifiedTime);
  return { buffer, ...meta };
}

export function getDriveStatus(): DriveConfigStatus {
  const { clientEmail, privateKey, folderId, keyValidation } =
    getServiceAccountCredentials();
  const configured = Boolean(
    clientEmail && privateKey && folderId && keyValidation.status === "valid_pem"
  );

  const folderIdMasked = folderId ? maskString(folderId, 4, 4) : "Not configured";
  const clientEmailMasked = clientEmail ? maskEmail(clientEmail) : "Not configured";

  const files = memoryCache?.files || [];
  const dueCount = files.filter((f) => f.isDueFile).length;
  const otherCount = files.length - dueCount;

  let mode: "real_drive" | "error" | "not_configured" = "not_configured";
  if (configured && !memoryCache?.error) {
    mode = "real_drive";
  } else if (memoryCache?.error || keyValidation.status !== "valid_pem") {
    mode = "error";
  }

  let message = "Operating with real Google Drive API synchronization.";
  if (keyValidation.status !== "valid_pem") {
    message = keyValidation.message;
  } else if (!folderId) {
    message = "GOOGLE_DRIVE_FOLDER_ID is missing.";
  } else if (!clientEmail) {
    message = "GOOGLE_CLIENT_EMAIL is missing.";
  } else if (memoryCache?.error) {
    message = memoryCache.error;
  }

  return {
    isConfigured: configured,
    hasFolderId: Boolean(folderId),
    hasServiceAccount: Boolean(clientEmail && keyValidation.status === "valid_pem"),
    folderIdMasked,
    rawFolderIdMasked: folderIdMasked,
    clientEmailMasked,
    scope: "https://www.googleapis.com/auth/drive.readonly",
    mode,
    lastSyncedAt: memoryCache?.syncedAt || null,
    fileCount: files.length,
    dueCount,
    otherCount,
    message,
    keyStatus: keyValidation.status,
    keyStatusMessage: keyValidation.message,
    error:
      memoryCache?.error ||
      (keyValidation.status !== "valid_pem" ? keyValidation.message : null),
  };
}

/** Drops the short-lived bundle only. Parsed workbooks stay until a hard reset. */
export function invalidateDriveCache() {
  memoryCache = null;
}

/** Clears parsed workbooks and listings. Settings refresh is the only caller. */
export function resetDriveParsedCache() {
  parsedById.clear();
  rawById.clear();
  memoryCache = null;
  clearFolderListCache();
}

export function getParsedDriveFileMap(): Map<string, DriveExcelFile> {
  const map = new Map<string, DriveExcelFile>();
  for (const entry of parsedById.values()) {
    map.set(entry.parsed.id, entry.parsed);
  }
  return map;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || isNaN(bytes)) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatIsoToDisplay(isoStr?: string | null): string {
  if (!isoStr) return "—";
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(d);
  } catch {
    return "—";
  }
}

export function maskString(str: string, keepStart = 3, keepEnd = 3): string {
  if (str.length <= keepStart + keepEnd) return "****";
  return `${str.slice(0, keepStart)}...${str.slice(-keepEnd)}`;
}

export function maskEmail(email: string): string {
  const parts = email.split("@");
  if (parts.length !== 2) return maskString(email);
  const name = parts[0];
  const domain = parts[1];
  const maskedName = name.length > 3 ? `${name.slice(0, 3)}***` : "***";
  return `${maskedName}@${domain}`;
}
