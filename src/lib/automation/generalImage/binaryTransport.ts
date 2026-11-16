import { encodeRgba8PngFast } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_LIMITS } from './types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { bytesToBase64, decodeGeneralImageBytes } from './pixels';

export const IMAGE_PACKET_TYPE = 'application/vnd.gimpshop.image-packet-v1';
export const IMAGE_PACKET_VERSION = 'binary-rgba-cache-v1';
export const IMAGE_PACKET_HEADER = 'X-Gimpshop-Image-Transport';
export const IMAGE_PACKET_RASTERS_HEADER = 'X-Gimpshop-Image-Rasters';
const MAX_CACHE_BYTES = 96 * 1024 * 1024;
const TTL_MS = 60_000;

/** Cached rasters are memory-only, bounded, and rechecked by the normal request parser after expansion. */
export class ImagePacketCache {
  private readonly entries = new Map<string, { value: string; bytes: number; at: number }>();
  private size = 0;
  get(id: string): string | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (Date.now() - entry.at > TTL_MS) { this.entries.delete(id); this.size -= entry.bytes; return undefined; }
    return entry.value;
  }
  set(id: string, value: string): void {
    if (this.entries.has(id)) return;
    this.entries.set(id, { value, bytes: value.length * 2, at: Date.now() }); this.size += value.length * 2;
    while (this.size > MAX_CACHE_BYTES && this.entries.size) {
      const [key, entry] = this.entries.entries().next().value!;
      this.entries.delete(key); this.size -= entry.bytes;
    }
  }
  clear(): void { this.entries.clear(); this.size = 0; }
}

const rasterDigests = new Map<string, string>();

export interface ImagePacket { readonly bytes: Uint8Array; readonly ids: readonly string[] }

/** Only pixel fields become binary; text and all task, consent and budget fields keep their existing JSON contract. */
export async function encodeImagePacket(body: unknown, known: readonly string[] = []): Promise<ImagePacket> {
  const rasters = new Map<string, string>();
  const dimensions = new Map<string, { width: number; height: number }>();
  JSON.stringify(body, function(this: Record<string, unknown>, key, value: unknown) {
    if (key === 'rgbaBase64' && typeof value === 'string') {
      rasters.set(value, '');
      if (typeof this.width === 'number' && typeof this.height === 'number') dimensions.set(value, { width: this.width, height: this.height });
    }
    return value;
  });
  const chunks: Uint8Array[] = []; const descriptors: { id: string; offset: number; length: number; width: number; height: number }[] = [];
  const knownIds = new Set(known); let offset = 0;
  for (const value of rasters.keys()) {
    const cached = rasterDigests.get(value);
    if (cached && knownIds.has(cached)) { rasters.set(value, cached); continue; }
    const length = value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
    const bytes = decodeGeneralImageBytes(value, length);
    if (!bytes) throw new Error('Invalid image packet pixels.');
    const id = cached ?? await sha256Bytes(bytes); rasters.set(value, id);
    rasterDigests.set(value, id);
    while (rasterDigests.size > 2) rasterDigests.delete(rasterDigests.keys().next().value!);
    if (knownIds.has(id)) continue;
    const size = dimensions.get(value);
    if (!size || size.width * size.height * 4 !== bytes.length) throw new Error('Invalid image packet pixels.');
    const png = new Uint8Array(await (await encodeRgba8PngFast({ ...size, data: bytes })).arrayBuffer());
    descriptors.push({ id, offset, length: png.length, ...size }); chunks.push(png); offset += png.length;
  }
  const serialized = JSON.stringify(body, (key, value: unknown) => key === 'rgbaBase64' && typeof value === 'string' ? { $rgba: rasters.get(value) } : value);
  const metadata = new TextEncoder().encode(JSON.stringify({ version: IMAGE_PACKET_VERSION, body: JSON.parse(serialized) as unknown, rasters: descriptors }));
  const bytes = new Uint8Array(4 + metadata.length + offset);
  new DataView(bytes.buffer).setUint32(0, metadata.length);
  bytes.set(metadata, 4); offset = 4 + metadata.length;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { bytes, ids: [...rasters.values()] };
}

export async function decodeImagePacket(bytes: Uint8Array, cache: ImagePacketCache): Promise<unknown> {
  if (bytes.length < 4) throw new Error('invalid-image-packet');
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (size > bytes.length - 4) throw new Error('invalid-image-packet');
  const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, size + 4))) as { version?: unknown; body?: unknown; rasters?: unknown };
  if (metadata.version !== IMAGE_PACKET_VERSION) throw new Error('image-transport-mismatch');
  if (!Array.isArray(metadata.rasters) || metadata.rasters.length > 32) throw new Error('invalid-image-packet');
  const local = new Map<string, string>(); let offset = 0; let decodedBytes = 0;
  for (const item of metadata.rasters as unknown[]) {
    const descriptor = item as { id?: unknown; offset?: unknown; length?: unknown; width?: unknown; height?: unknown } | null;
    if (!descriptor || typeof descriptor.id !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.id) || descriptor.offset !== offset || typeof descriptor.length !== 'number' || !Number.isSafeInteger(descriptor.length) || descriptor.length < 1 || descriptor.length > bytes.length - size - 4 - offset || local.has(descriptor.id)) throw new Error('invalid-image-packet');
    if (typeof descriptor.width !== 'number' || typeof descriptor.height !== 'number' || !Number.isSafeInteger(descriptor.width) || !Number.isSafeInteger(descriptor.height) || descriptor.width < 1 || descriptor.height < 1 || descriptor.width * descriptor.height > GENERAL_IMAGE_LIMITS.maxPixels) throw new Error('invalid-image-packet');
    decodedBytes += descriptor.width * descriptor.height * 4;
    if (decodedBytes > GENERAL_IMAGE_LIMITS.maxTotalPixels * 4) throw new Error('invalid-image-packet');
    const png = bytes.subarray(4 + size + offset, 4 + size + offset + descriptor.length);
    if (png.length < 24 || new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16) !== descriptor.width || new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(20) !== descriptor.height) throw new Error('invalid-image-packet');
    let raster: Awaited<ReturnType<typeof decodeRgba8Png>>;
    try { raster = await decodeRgba8Png(png); } catch { throw new Error('invalid-image-packet'); }
    if (raster.width !== descriptor.width || raster.height !== descriptor.height || await sha256Bytes(raster.data) !== descriptor.id) throw new Error('invalid-image-packet');
    local.set(descriptor.id, bytesToBase64(raster.data)); offset += descriptor.length;
  }
  if (offset !== bytes.length - size - 4) throw new Error('invalid-image-packet');
  const body: unknown = JSON.parse(JSON.stringify(metadata.body), (key, value: unknown) => {
    if (key !== 'rgbaBase64') return value;
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || !('$rgba' in value) || typeof value.$rgba !== 'string' || !/^[a-f0-9]{64}$/.test(value.$rgba)) throw new Error('invalid-image-packet');
    const pixels = local.get(value.$rgba) ?? cache.get(value.$rgba);
    if (pixels === undefined) throw new Error('image-cache-miss');
    return pixels;
  });
  for (const [id, value] of local) cache.set(id, value);
  return body;
}
