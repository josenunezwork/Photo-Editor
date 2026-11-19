import { zlibSync } from 'fflate';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_LIMITS } from './types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { bytesToBase64, decodeGeneralImageBytes } from './pixels';

export const IMAGE_PACKET_TYPE = 'application/vnd.gimpshop.image-packet-v1';
export const IMAGE_PACKET_VERSION = 'binary-rgba-cache-v1';
export const IMAGE_PACKET_HEADER = 'X-Gimpshop-Image-Transport';
export const IMAGE_PACKET_RASTERS_HEADER = 'X-Gimpshop-Image-Rasters';
export const IMAGE_PACKET_CACHE_MAX_BYTES = 96 * 1024 * 1024;
/** Tied to `GENERAL_IMAGE_LIMITS.taskTimeoutMs` so slow model or image-service turns do not evict active rasters mid-request. */
export const IMAGE_PACKET_CACHE_TTL_MS = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
const SG01_B0 = 0x53; // 'S'
const SG01_B1 = 0x47; // 'G'
const SG01_B2 = 0x30; // '0'
const SG01_B3 = 0x31; // '1'
const SG01_HEADER_BYTES = 13;
const INFLATE_SLICE_BYTES = 16 * 1024;

export interface ImagePacketCacheOptions {
  readonly maxBytes?: number;
  readonly ttlMs?: number;
}

/** Cached rasters are memory-only, bounded, and rechecked by the normal request parser after expansion. */
export class ImagePacketCache {
  private readonly entries = new Map<string, { value: string; bytes: number; at: number }>();
  private readonly maxBytes: number;
  private readonly ttlMs: number;
  private size = 0;

  constructor(options: ImagePacketCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? IMAGE_PACKET_CACHE_MAX_BYTES;
    this.ttlMs = options.ttlMs ?? IMAGE_PACKET_CACHE_TTL_MS;
  }

  get byteSize(): number { return this.size; }

  prune(now = Date.now()): void {
    for (const [key, entry] of this.entries) {
      if (now - entry.at > this.ttlMs) {
        this.entries.delete(key);
        this.size -= entry.bytes;
      }
    }
  }

  get(id: string): string | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (Date.now() - entry.at > this.ttlMs) { this.entries.delete(id); this.size -= entry.bytes; return undefined; }
    // Keep active rasters (such as the original photo) ahead of stale intermediates under LRU eviction without extending TTL.
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.value;
  }

  set(id: string, value: string): void {
    const now = Date.now();
    const bytes = value.length * 2;
    const existing = this.entries.get(id);
    if (existing) {
      this.entries.delete(id);
      this.size -= existing.bytes;
    }
    if (bytes > this.maxBytes) return;
    this.prune(now);
    this.entries.set(id, { value, bytes, at: now }); this.size += bytes;
    while (this.size > this.maxBytes && this.entries.size) {
      const [key, entry] = this.entries.entries().next().value!;
      this.entries.delete(key); this.size -= entry.bytes;
    }
  }

  clear(): void { this.entries.clear(); this.size = 0; }
}

const rasterDigests = new Map<string, string>();

export interface ImagePacket { readonly bytes: Uint8Array; readonly ids: readonly string[] }

export interface PreparedPacketRaster {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly slice?: Uint8Array;
  readonly bytes?: Uint8Array;
}

export interface DecodedPacketRaster {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly rgbaBase64: string;
}

function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dc = Math.abs(estimate - corner);
  return dl <= du && dl <= dc ? left : du <= dc ? up : corner;
}

/**
 * Lossless planar subtract-green (`G`, `R - G`, `B - G`, plus `A` when non-opaque) + Paeth + fast zlib slice.
 * Preserves every straight-alpha byte, including RGB hidden beneath zero alpha.
 */
export function encodeRasterSlice(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const pixelCount = width * height;
  if (rgba.byteLength !== pixelCount * 4) throw new Error('Invalid image packet pixels.');
  let opaque = true;
  for (let offset = 3; offset < rgba.length; offset += 4) {
    if (rgba[offset] !== 255) { opaque = false; break; }
  }
  const planes = opaque ? 3 : 4;
  const rawPlanes = new Uint8Array(pixelCount * planes);
  for (let i = 0, s = 0; i < pixelCount; i += 1, s += 4) {
    const g = rgba[s + 1]!;
    rawPlanes[i] = g;
    rawPlanes[pixelCount + i] = (rgba[s]! - g) & 255;
    rawPlanes[2 * pixelCount + i] = (rgba[s + 2]! - g) & 255;
    if (!opaque) rawPlanes[3 * pixelCount + i] = rgba[s + 3]!;
  }
  const filtered = new Uint8Array(pixelCount * planes);
  for (let plane = 0; plane < planes; plane += 1) {
    const base = plane * pixelCount;
    filtered[base] = rawPlanes[base]!;
    for (let x = 1; x < width; x += 1) {
      filtered[base + x] = (rawPlanes[base + x]! - rawPlanes[base + x - 1]!) & 255;
    }
    for (let y = 1; y < height; y += 1) {
      const row = base + y * width;
      const prev = row - width;
      filtered[row] = (rawPlanes[row]! - rawPlanes[prev]!) & 255;
      for (let x = 1; x < width; x += 1) {
        filtered[row + x] = (rawPlanes[row + x]! - paeth(rawPlanes[row + x - 1]!, rawPlanes[prev + x]!, rawPlanes[prev + x - 1]!)) & 255;
      }
    }
  }
  const compressed = zlibSync(filtered, { level: 1 });
  const out = new Uint8Array(SG01_HEADER_BYTES + compressed.length);
  out[0] = SG01_B0; out[1] = SG01_B1; out[2] = SG01_B2; out[3] = SG01_B3;
  const view = new DataView(out.buffer);
  view.setUint32(4, width, false);
  view.setUint32(8, height, false);
  out[12] = opaque ? 1 : 0;
  out.set(compressed, SG01_HEADER_BYTES);
  return out;
}

async function inflateZlibExact(compressed: Uint8Array, expected: number): Promise<Uint8Array> {
  const out = new Uint8Array(expected);
  let written = 0;
  const payload = compressed.buffer instanceof ArrayBuffer
    ? (compressed as Uint8Array<ArrayBuffer>)
    : new Uint8Array(compressed);
  // A browser inflates a whole input chunk before the reader can check the size; bounded slices cap that expansion.
  let read = 0;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (read >= payload.length) { controller.close(); return; }
      const end = Math.min(payload.length, read + INFLATE_SLICE_BYTES);
      controller.enqueue(payload.subarray(read, end));
      read = end;
    },
  });
  const reader = stream.pipeThrough(new DecompressionStream('deflate')).getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (written + part.value.length > expected) throw new Error('invalid-image-packet');
      out.set(part.value, written);
      written += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (written !== expected) throw new Error('invalid-image-packet');
  return out;
}

export async function decodeRasterSlice(slice: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  if (
    slice.length >= SG01_HEADER_BYTES + 2
    && slice[0] === SG01_B0
    && slice[1] === SG01_B1
    && slice[2] === SG01_B2
    && slice[3] === SG01_B3
  ) {
    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    const flags = slice[12]!;
    if (view.getUint32(4, false) !== width || view.getUint32(8, false) !== height || (flags & ~1) !== 0) {
      throw new Error('invalid-image-packet');
    }
    const opaque = (flags & 1) === 1;
    const pixelCount = width * height;
    const planes = opaque ? 3 : 4;
    let filtered: Uint8Array;
    try {
      filtered = await inflateZlibExact(slice.subarray(SG01_HEADER_BYTES), pixelCount * planes);
    } catch {
      throw new Error('invalid-image-packet');
    }
    const rawPlanes = new Uint8Array(pixelCount * planes);
    for (let plane = 0; plane < planes; plane += 1) {
      const base = plane * pixelCount;
      rawPlanes[base] = filtered[base]!;
      for (let x = 1; x < width; x += 1) {
        rawPlanes[base + x] = (filtered[base + x]! + rawPlanes[base + x - 1]!) & 255;
      }
      for (let y = 1; y < height; y += 1) {
        const row = base + y * width;
        const prev = row - width;
        rawPlanes[row] = (filtered[row]! + rawPlanes[prev]!) & 255;
        for (let x = 1; x < width; x += 1) {
          rawPlanes[row + x] = (filtered[row + x]! + paeth(rawPlanes[row + x - 1]!, rawPlanes[prev + x]!, rawPlanes[prev + x - 1]!)) & 255;
        }
      }
    }
    const out = new Uint8Array(pixelCount * 4);
    for (let i = 0, d = 0; i < pixelCount; i += 1, d += 4) {
      const g = rawPlanes[i]!;
      out[d] = (rawPlanes[pixelCount + i]! + g) & 255;
      out[d + 1] = g;
      out[d + 2] = (rawPlanes[2 * pixelCount + i]! + g) & 255;
      out[d + 3] = opaque ? 255 : rawPlanes[3 * pixelCount + i]!;
    }
    return out;
  }
  if (slice.length < 24) throw new Error('invalid-image-packet');
  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  if (view.getUint32(16, false) !== width || view.getUint32(20, false) !== height) throw new Error('invalid-image-packet');
  let raster: Awaited<ReturnType<typeof decodeRgba8Png>>;
  try { raster = await decodeRgba8Png(slice); } catch { throw new Error('invalid-image-packet'); }
  if (raster.width !== width || raster.height !== height) throw new Error('invalid-image-packet');
  return raster.data;
}

export function hasRgbaBase64(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) if (hasRgbaBase64(node[i])) return true;
    return false;
  }
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (key === 'rgbaBase64' && typeof value === 'string') return true;
    if (value && typeof value === 'object' && hasRgbaBase64(value)) return true;
  }
  return false;
}

/** Clones plain JSON container structure while sharing immutable string references in O(nodes) instead of copying multi-MB strings. */
export function clonePacketInput<T>(node: T): T {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(item => clonePacketInput(item)) as unknown as T;
  const record = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    out[key] = clonePacketInput(record[key]);
  }
  return out as T;
}

/** Fast packet wrapper for control/turn payloads that carry no pixel rasters. */
export function encodeEmptyImagePacket(body: unknown): ImagePacket {
  const metadata = new TextEncoder().encode(JSON.stringify({ version: IMAGE_PACKET_VERSION, body, rasters: [] }));
  const bytes = new Uint8Array(4 + metadata.length);
  new DataView(bytes.buffer).setUint32(0, metadata.length);
  bytes.set(metadata, 4);
  return { bytes, ids: [] };
}

function collectPacketRasters(
  node: unknown,
  rasters: Map<string, string>,
  dimensions: Map<string, { width: number; height: number }>,
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) collectPacketRasters(node[i], rasters, dimensions);
    return;
  }
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (key === 'rgbaBase64' && typeof value === 'string') {
      rasters.set(value, '');
      if (typeof record.width === 'number' && typeof record.height === 'number') {
        dimensions.set(value, { width: record.width, height: record.height });
      }
    } else if (value && typeof value === 'object') {
      collectPacketRasters(value, rasters, dimensions);
    }
  }
}

function substitutePacketRasters(node: unknown, rasters: ReadonlyMap<string, string>): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(item => substitutePacketRasters(item, rasters));
  const record = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (key === 'rgbaBase64' && typeof value === 'string') {
      out[key] = { $rgba: rasters.get(value) };
    } else if (value && typeof value === 'object') {
      out[key] = substitutePacketRasters(value, rasters);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function restorePacketRasters(
  node: unknown,
  local: ReadonlyMap<string, string>,
  cache: ImagePacketCache,
): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) node[i] = restorePacketRasters(node[i], local, cache);
    return node;
  }
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (key === 'rgbaBase64') {
      if (
        !value
        || typeof value !== 'object'
        || Array.isArray(value)
        || Object.keys(value).length !== 1
        || !('$rgba' in value)
        || typeof (value as { $rgba: unknown }).$rgba !== 'string'
        || !/^[a-f0-9]{64}$/.test((value as { $rgba: string }).$rgba)
      ) {
        throw new Error('invalid-image-packet');
      }
      const id = (value as { $rgba: string }).$rgba;
      const pixels = local.get(id) ?? cache.get(id);
      if (pixels === undefined) throw new Error('image-cache-miss');
      record[key] = pixels;
    } else if (value && typeof value === 'object') {
      record[key] = restorePacketRasters(value, local, cache);
    }
  }
  return record;
}

/** Only pixel fields become binary; text and all task, consent and budget fields keep their existing JSON contract. */
export async function encodeImagePacket(
  body: unknown,
  known: readonly string[] = [],
  prepared?: ReadonlyMap<string, PreparedPacketRaster>,
): Promise<ImagePacket> {
  const rasters = new Map<string, string>();
  const dimensions = new Map<string, { width: number; height: number }>();
  collectPacketRasters(body, rasters, dimensions);
  if (rasters.size === 0) return encodeEmptyImagePacket(body);
  const chunks: Uint8Array[] = [];
  const descriptors: { id: string; offset: number; length: number; width: number; height: number }[] = [];
  const knownIds = new Set(known);
  let offset = 0;
  for (const value of rasters.keys()) {
    const staged = prepared?.get(value);
    const size = dimensions.get(value);
    const cached = staged?.id ?? rasterDigests.get(value);
    if (cached && knownIds.has(cached)) {
      rasters.set(value, cached);
      continue;
    }
    if (staged && size && staged.width === size.width && staged.height === size.height && (staged.slice || staged.bytes)) {
      rasters.set(value, staged.id);
      rasterDigests.set(value, staged.id);
      while (rasterDigests.size > 8) rasterDigests.delete(rasterDigests.keys().next().value!);
      if (knownIds.has(staged.id)) continue;
      const slice = staged.slice ?? encodeRasterSlice(size.width, size.height, staged.bytes!);
      descriptors.push({ id: staged.id, offset, length: slice.length, ...size });
      chunks.push(slice);
      offset += slice.length;
      continue;
    }
    const length = value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
    const bytes = decodeGeneralImageBytes(value, length);
    if (!bytes) throw new Error('Invalid image packet pixels.');
    const id = cached ?? await sha256Bytes(bytes);
    rasters.set(value, id);
    rasterDigests.set(value, id);
    while (rasterDigests.size > 8) rasterDigests.delete(rasterDigests.keys().next().value!);
    if (knownIds.has(id)) continue;
    if (!size || size.width * size.height * 4 !== bytes.length) throw new Error('Invalid image packet pixels.');
    const slice = encodeRasterSlice(size.width, size.height, bytes);
    descriptors.push({ id, offset, length: slice.length, ...size });
    chunks.push(slice);
    offset += slice.length;
  }
  const stripped = substitutePacketRasters(body, rasters);
  const metadata = new TextEncoder().encode(JSON.stringify({ version: IMAGE_PACKET_VERSION, body: stripped, rasters: descriptors }));
  const bytes = new Uint8Array(4 + metadata.length + offset);
  new DataView(bytes.buffer).setUint32(0, metadata.length);
  bytes.set(metadata, 4);
  offset = 4 + metadata.length;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { bytes, ids: [...rasters.values()] };
}

export async function decodeImagePacket(
  bytes: Uint8Array,
  cache: ImagePacketCache,
  onDecodedRaster?: (raster: DecodedPacketRaster) => void,
): Promise<unknown> {
  if (bytes.length < 4) throw new Error('invalid-image-packet');
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (size > bytes.length - 4) throw new Error('invalid-image-packet');
  const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, size + 4))) as { version?: unknown; body?: unknown; rasters?: unknown };
  if (metadata.version !== IMAGE_PACKET_VERSION) throw new Error('image-transport-mismatch');
  if (!Array.isArray(metadata.rasters) || metadata.rasters.length > 32) throw new Error('invalid-image-packet');
  const local = new Map<string, string>();
  let offset = 0;
  let decodedBytes = 0;
  for (const item of metadata.rasters as unknown[]) {
    const descriptor = item as { id?: unknown; offset?: unknown; length?: unknown; width?: unknown; height?: unknown } | null;
    if (!descriptor || typeof descriptor.id !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.id) || descriptor.offset !== offset || typeof descriptor.length !== 'number' || !Number.isSafeInteger(descriptor.length) || descriptor.length < 1 || descriptor.length > bytes.length - size - 4 - offset || local.has(descriptor.id)) throw new Error('invalid-image-packet');
    if (typeof descriptor.width !== 'number' || typeof descriptor.height !== 'number' || !Number.isSafeInteger(descriptor.width) || !Number.isSafeInteger(descriptor.height) || descriptor.width < 1 || descriptor.height < 1 || descriptor.width * descriptor.height > GENERAL_IMAGE_LIMITS.maxPixels) throw new Error('invalid-image-packet');
    decodedBytes += descriptor.width * descriptor.height * 4;
    if (decodedBytes > GENERAL_IMAGE_LIMITS.maxTotalPixels * 4) throw new Error('invalid-image-packet');
    const slice = bytes.subarray(4 + size + offset, 4 + size + offset + descriptor.length);
    const rasterBytes = await decodeRasterSlice(slice, descriptor.width, descriptor.height);
    if (rasterBytes.length !== descriptor.width * descriptor.height * 4 || await sha256Bytes(rasterBytes) !== descriptor.id) {
      throw new Error('invalid-image-packet');
    }
    const rgbaBase64 = bytesToBase64(rasterBytes);
    local.set(descriptor.id, rgbaBase64);
    onDecodedRaster?.({ id: descriptor.id, width: descriptor.width, height: descriptor.height, data: rasterBytes, rgbaBase64 });
    offset += descriptor.length;
  }
  if (offset !== bytes.length - size - 4) throw new Error('invalid-image-packet');
  const body = restorePacketRasters(metadata.body, local, cache);
  for (const [id, value] of local) cache.set(id, value);
  return body;
}
