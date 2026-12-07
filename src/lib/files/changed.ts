import type { FileListSnapshot } from "@/lib/files/types";
import type { FilePreviewSnapshot } from "@/lib/files/preview-types";

/** A new list is applied only when it loaded and a file was added, removed or modified. */
export function fileListChanged(current: FileListSnapshot, next: FileListSnapshot): boolean {
  if (!next.available) return false;
  if (!current.available || current.items.length !== next.items.length) return true;
  const known = new Map(current.items.map((item) => [item.id, item.modifiedAt]));
  return next.items.some((item) => known.get(item.id) !== item.modifiedAt);
}

/** A new preview is applied only when it loaded and the file was modified. */
export function filePreviewChanged(
  current: FilePreviewSnapshot,
  next: FilePreviewSnapshot
): boolean {
  if (!next.available) return false;
  return !current.available || current.modifiedAt !== next.modifiedAt;
}
