/**
 * One least-recently-used memo for facts about whole-raster base64 strings: that a string is canonical for a byte
 * length, its SHA-256, and a small preview data URL. Each key is a multi-megabyte string, so the cache is bounded by
 * total characters (key plus stored values, counting each key once however many facts it holds), not by entry count,
 * and is released when a task ends. Every fact is a pure memo: a miss only recomputes.
 */
export const GENERAL_IMAGE_PIXEL_STRING_CACHE_BYTES = 64 * 1024 * 1024;
const DIGEST_BYTES = 64;

interface Entry {
  validLength?: number;
  digest?: Readonly<{ width: number; height: number; sha256: string }>;
  preview?: Readonly<{ width: number; height: number; dataUrl: string }>;
  bytes: number;
}

const entries = new Map<string, Entry>();
let totalBytes = 0;

const entryBytes = (key: string, entry: Entry) => key.length + (entry.digest ? DIGEST_BYTES : 0) + (entry.preview?.dataUrl.length ?? 0);

function touch(key: string): Entry | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  entries.delete(key);
  entries.set(key, entry);
  return entry;
}

function store(key: string, update: (entry: Entry) => void): void {
  const entry = touch(key) ?? { bytes: 0 };
  update(entry);
  const bytes = entryBytes(key, entry);
  totalBytes += bytes - entry.bytes;
  entry.bytes = bytes;
  entries.set(key, entry);
  while (totalBytes > GENERAL_IMAGE_PIXEL_STRING_CACHE_BYTES && entries.size > 0) {
    const [oldest, evicted] = entries.entries().next().value!;
    entries.delete(oldest);
    totalBytes -= evicted.bytes;
  }
}

export function rememberValidPixelString(value: string, length: number): void {
  store(value, entry => { entry.validLength = length; });
}
export function knownValidPixelStringLength(value: string): number | undefined {
  return touch(value)?.validLength;
}

export function rememberPixelStringDigest(value: string, digest: Readonly<{ width: number; height: number; sha256: string }>): void {
  store(value, entry => { entry.digest = digest; });
}
export function knownPixelStringDigest(value: string): Readonly<{ width: number; height: number; sha256: string }> | undefined {
  return touch(value)?.digest;
}

export function rememberPixelStringPreview(value: string, preview: Readonly<{ width: number; height: number; dataUrl: string }>): void {
  store(value, entry => { entry.preview = preview; });
}
export function knownPixelStringPreview(value: string): Readonly<{ width: number; height: number; dataUrl: string }> | undefined {
  return touch(value)?.preview;
}

/** Drops every memo; called when a task ends so finished rasters are not retained. */
export function releaseGeneralImagePixelStringCache(): void {
  entries.clear();
  totalBytes = 0;
}

export function generalImagePixelStringCacheBytes(): number {
  return totalBytes;
}
