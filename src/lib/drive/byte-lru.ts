/**
 * Raw workbook bytes by file id, capped by total size.
 * Least recently used entries are evicted first. Map order is the LRU order.
 */
export type RawEntry = { modifiedTime: string; buffer: Buffer };

export class ByteLru {
  private entries = new Map<string, RawEntry>();
  private total = 0;
  private readonly maxTotalBytes: number;
  private readonly maxEntryBytes: number;

  constructor(maxTotalBytes: number, maxEntryBytes: number) {
    this.maxTotalBytes = maxTotalBytes;
    this.maxEntryBytes = maxEntryBytes;
  }

  get totalBytes() {
    return this.total;
  }

  /** The bytes for this exact modifiedTime, marked as recently used; else undefined. */
  get(id: string, modifiedTime: string | null): Buffer | undefined {
    const entry = this.entries.get(id);
    if (!entry || !modifiedTime || entry.modifiedTime !== modifiedTime) return undefined;
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.buffer;
  }

  set(id: string, modifiedTime: string | null, buffer: Buffer) {
    this.delete(id);
    if (!modifiedTime || buffer.byteLength > this.maxEntryBytes) return;
    this.entries.set(id, { modifiedTime, buffer });
    this.total += buffer.byteLength;
    for (const [oldId, entry] of this.entries) {
      if (this.total <= this.maxTotalBytes) break;
      this.entries.delete(oldId);
      this.total -= entry.buffer.byteLength;
    }
  }

  delete(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    this.total -= entry.buffer.byteLength;
  }

  /** Drops every entry whose id is not in `keep`. */
  retain(keep: Set<string>) {
    for (const id of [...this.entries.keys()]) {
      if (!keep.has(id)) this.delete(id);
    }
  }

  clear() {
    this.entries.clear();
    this.total = 0;
  }
}
