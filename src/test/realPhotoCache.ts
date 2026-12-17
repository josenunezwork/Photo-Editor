import { readFile, stat } from 'node:fs/promises';

/**
 * Per-worker memo of decoded development-photo rasters for the real-photo parity tests.
 *
 * Decoding a 12 MP JPEG costs far more than copying it, so each file is decoded once per worker and every caller
 * receives its own copy of the pixels (copy-on-read): a test that mutates its raster cannot change the next read.
 * Entries are keyed on exact path + size + mtime, so an edited file is never served stale. Total cached bytes are
 * capped (least recently used leaves first). Nothing is written to disk. Paths that look held-out are refused.
 * Only node:fs is imported eagerly; the decoders load on first use, so skipped suites (CI) pay nothing.
 */

export interface CachedRaster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export const REAL_PHOTO_CACHE_MAX_BYTES = 512 * 1024 * 1024;

const HELD_OUT = /hold[-_ ]?out|held[-_ ]?out/iu;

interface Entry { readonly raster: CachedRaster; readonly bytes: number }

const entries = new Map<string, Entry>();
let totalBytes = 0;
let maxBytes = REAL_PHOTO_CACHE_MAX_BYTES;
const counters = { hits: 0, misses: 0, evictions: 0 };

export function realPhotoCacheStats(): { hits: number; misses: number; evictions: number; entries: number; bytes: number } {
  return { ...counters, entries: entries.size, bytes: totalBytes };
}

/** Test hook: change the byte cap (evicting down to it) and return the previous cap. */
export function setRealPhotoCacheMaxBytes(bytes: number): number {
  const previous = maxBytes;
  maxBytes = bytes;
  evictToCap();
  return previous;
}

function evictToCap(): void {
  while (totalBytes > maxBytes) {
    const oldest = entries.entries().next().value as [string, Entry];
    entries.delete(oldest[0]);
    totalBytes -= oldest[1].bytes;
    counters.evictions++;
  }
}

export function clearRealPhotoCache(): void {
  entries.clear();
  totalBytes = 0;
  counters.hits = counters.misses = counters.evictions = 0;
}

async function decode(path: string, bytes: Uint8Array): Promise<CachedRaster> {
  if (path.toLowerCase().endsWith('.png')) {
    const { decodePngPixels } = await import('@/lib/image/pngDecoder');
    const dec = await decodePngPixels(bytes);
    return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
  }
  const jpeg = (await import('jpeg-js')).default;
  const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
  return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
}

function copyOf(raster: CachedRaster): CachedRaster {
  return { width: raster.width, height: raster.height, rgba: raster.rgba.slice() };
}

/** Decoded RGBA of an exact photo path, decoded once per worker; the caller owns the returned pixels. */
export function readRealPhoto(path: string): Promise<CachedRaster> {
  return readRealPhotoWith(path, 'default', async () => decode(path, new Uint8Array(await readFile(path))));
}

/** As readRealPhoto with the caller's own decoder; `decoderTag` keeps different decoders of one file apart. */
export async function readRealPhotoWith(path: string, decoderTag: string, decodeFile: () => Promise<CachedRaster>): Promise<CachedRaster> {
  if (HELD_OUT.test(path)) throw new Error('realPhotoCache refuses a held-out path.');
  const info = await stat(path);
  const key = `${decoderTag}\u0000${path}\u0000${info.size}\u0000${info.mtimeMs}`;
  const hit = entries.get(key);
  if (hit) {
    counters.hits++;
    entries.delete(key);
    entries.set(key, hit);
    return copyOf(hit.raster);
  }
  counters.misses++;
  const raster = await decodeFile();
  const entry: Entry = { raster, bytes: raster.rgba.byteLength };
  if (entry.bytes <= maxBytes) {
    entries.set(key, entry);
    totalBytes += entry.bytes;
    evictToCap();
    return copyOf(raster);
  }
  return raster;
}
