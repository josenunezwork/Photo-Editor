import { checkedRgba16BufferByteLength } from '@/lib/dimensions';
import type { Zippable } from 'fflate';

import { ArchiveLimitError, limitedUnzipSync, type ArchiveLimits } from '@/lib/platform/archiveLimits';

/** Binary framing for `.gimpshop` V8 deep raster layer assets (`layers/<id>.deep.bin`). */
export const DEEP_RASTER_ASSET_MAGIC = [0x47, 0x53, 0x44, 0x50] as const; // 'GSDP'
export const DEEP_RASTER_ASSET_VERSION = 1 as const;
export const DEEP_RASTER_HEADER_BYTES = 16;

export type DeepProjectRasterFormat = 'rgba16f-half' | 'rgba16-srgb';

export interface DeepProjectRasterPixels {
  readonly format: DeepProjectRasterFormat;
  readonly width: number;
  readonly height: number;
  /** Four little-endian 16-bit samples per pixel (`rgba16f-half`: binary16 linear; `rgba16-srgb`: u16 sRGB). */
  readonly data: Uint16Array;
}

const FORMAT_TO_CODE: Record<DeepProjectRasterFormat, number> = {
  'rgba16f-half': 1,
  'rgba16-srgb': 2,
};

const CODE_TO_FORMAT: Record<number, DeepProjectRasterFormat> = {
  1: 'rgba16f-half',
  2: 'rgba16-srgb',
};

export function isDeepProjectRasterFormat(value: unknown): value is DeepProjectRasterFormat {
  return value === 'rgba16f-half' || value === 'rgba16-srgb';
}

export function encodeDeepRasterAsset(pixels: DeepProjectRasterPixels): Uint8Array {
  if (!isDeepProjectRasterFormat(pixels.format)) {
    throw new Error('Unsupported deep project raster pixel format.');
  }
  const payloadBytes = checkedRgba16BufferByteLength(pixels.width, pixels.height, 'Deep project raster');
  if (pixels.data.byteLength !== payloadBytes) {
    throw new Error('Deep project raster buffer length does not match its dimensions.');
  }
  const out = new Uint8Array(DEEP_RASTER_HEADER_BYTES + payloadBytes);
  out[0] = DEEP_RASTER_ASSET_MAGIC[0];
  out[1] = DEEP_RASTER_ASSET_MAGIC[1];
  out[2] = DEEP_RASTER_ASSET_MAGIC[2];
  out[3] = DEEP_RASTER_ASSET_MAGIC[3];
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(4, DEEP_RASTER_ASSET_VERSION, true);
  view.setUint16(6, FORMAT_TO_CODE[pixels.format], true);
  view.setUint32(8, pixels.width, true);
  view.setUint32(12, pixels.height, true);
  const sampleCount = pixels.data.length;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pixels.data[i]!;
    const at = DEEP_RASTER_HEADER_BYTES + i * 2;
    out[at] = sample & 0xff;
    out[at + 1] = (sample >>> 8) & 0xff;
  }
  return out;
}

/** Byte length of an encoded deep raster asset (header plus four 16-bit samples per pixel). */
export function deepRasterAssetByteLength(width: number, height: number): number {
  return DEEP_RASTER_HEADER_BYTES + checkedRgba16BufferByteLength(width, height, 'Deep project raster');
}

/** One raster layer's deep pixels offered to a V8 save, at its position in the manifest's layer list. */
export interface DeepRasterCandidate {
  readonly manifestIndex: number;
  readonly asset: string;
  readonly pixels: DeepProjectRasterPixels;
}

const VERIFY_LABEL = '.gimpshop ZIP archive';

/**
 * How far a finished archive is over the reader's limits, read from its own central directory by the same
 * `limitedUnzipSync` checks `parseGimpshopProject` runs (nothing is inflated). 0 means the reader opens it.
 */
function readerOverflowBytes(archive: Uint8Array, limits: Readonly<ArchiveLimits>): number {
  try {
    limitedUnzipSync(archive, VERIFY_LABEL, limits, { include: () => false });
    return 0;
  } catch (error) {
    if (!(error instanceof ArchiveLimitError)) throw error;
    return Math.max(1, error.actual - error.limit);
  }
}

/**
 * The V8 save step, as a verify-and-shrink loop on the real output: declare the kept deep candidates, encode
 * the final manifest exactly as it will be written, zip the archive, and check it against every limit the
 * reader enforces. If it is over, drop the largest kept candidates (at least as many bytes as the overflow)
 * and repeat. Deep entries are stored (`level: 0`), so their size in the file is exact. A manifest that only
 * overflows with deep fields declared skips deep rather than failing the save. A skipped layer keeps its
 * 8-bit pixels only (already in `files`), and `onSkipped` names it. With every candidate skipped, the archive
 * is the plain 8-bit save byte for byte.
 */
export function zipWithDeepRasterAssets<M extends { readonly id: string; deepRasterAsset?: string; deepRasterFormat?: DeepProjectRasterFormat }>({
  candidates, layerManifests, files, manifestPath, encodeManifest, zip, limits, onSkipped,
}: {
  readonly candidates: readonly DeepRasterCandidate[];
  readonly layerManifests: M[];
  readonly files: Zippable;
  readonly manifestPath: string;
  readonly encodeManifest: () => Uint8Array;
  readonly zip: (files: Zippable) => Uint8Array;
  readonly limits: Readonly<ArchiveLimits>;
  readonly onSkipped?: (layerIds: readonly string[]) => void;
}): Uint8Array {
  const plain = layerManifests.slice();
  const sizeOf = (candidate: DeepRasterCandidate): number => deepRasterAssetByteLength(candidate.pixels.width, candidate.pixels.height);
  const skipped = candidates.filter(candidate => sizeOf(candidate) > limits.maxEntryExpandedBytes);
  const kept = candidates.filter(candidate => !skipped.includes(candidate));
  const encoded = new Map<DeepRasterCandidate, Uint8Array>();
  for (;;) {
    layerManifests.splice(0, layerManifests.length, ...plain);
    const attempt: Zippable = { ...files };
    for (const candidate of kept) {
      let bytes = encoded.get(candidate);
      if (!bytes) {
        bytes = encodeDeepRasterAsset(candidate.pixels);
        encoded.set(candidate, bytes);
      }
      attempt[candidate.asset] = [bytes, { level: 0 }];
      layerManifests[candidate.manifestIndex] = { ...plain[candidate.manifestIndex]!, deepRasterAsset: candidate.asset, deepRasterFormat: candidate.pixels.format };
    }
    let manifest: Uint8Array;
    try {
      manifest = encodeManifest();
    } catch (error) {
      // Only an 8-bit save may fail on its manifest; one that fails only with deep fields skips deep.
      if (kept.length === 0) throw error;
      skipped.push(...kept.splice(0));
      continue;
    }
    attempt[manifestPath] = manifest;
    const archive = zip(attempt);
    const overflow = kept.length > 0 ? readerOverflowBytes(archive, limits) : 0;
    if (overflow === 0) {
      if (skipped.length > 0) {
        const order = new Map(candidates.map((candidate, index) => [candidate, index]));
        skipped.sort((a, b) => order.get(a)! - order.get(b)!);
        onSkipped?.(skipped.map((candidate) => plain[candidate.manifestIndex]!.id));
      }
      return archive;
    }
    kept.sort((a, b) => sizeOf(b) - sizeOf(a));
    let removed = 0;
    while (kept.length > 0 && removed < overflow) {
      const dropped = kept.shift()!;
      removed += sizeOf(dropped);
      skipped.push(dropped);
    }
    kept.sort((a, b) => a.manifestIndex - b.manifestIndex);
  }
}

/** Checks a deep raster asset's framing, version, format and size without copying its samples. */
function readDeepRasterHeader(
  bytes: Uint8Array,
  expected?: { readonly width: number; readonly height: number; readonly format?: DeepProjectRasterFormat },
  assetByteLength = bytes.byteLength,
): { format: DeepProjectRasterFormat; width: number; height: number; payloadBytes: number } {
  if (
    bytes.byteLength < DEEP_RASTER_HEADER_BYTES
    || bytes[0] !== DEEP_RASTER_ASSET_MAGIC[0]
    || bytes[1] !== DEEP_RASTER_ASSET_MAGIC[1]
    || bytes[2] !== DEEP_RASTER_ASSET_MAGIC[2]
    || bytes[3] !== DEEP_RASTER_ASSET_MAGIC[3]
  ) {
    throw new Error('This .gimpshop deep raster asset is malformed.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  if (version !== DEEP_RASTER_ASSET_VERSION) {
    throw new Error(`Unsupported deep raster asset version (${String(version)}).`);
  }
  const format = CODE_TO_FORMAT[view.getUint16(6, true)];
  if (!format) {
    throw new Error('Unsupported deep raster asset pixel format.');
  }
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  const payloadBytes = checkedRgba16BufferByteLength(width, height, 'Deep project raster');
  if (assetByteLength !== DEEP_RASTER_HEADER_BYTES + payloadBytes) {
    throw new Error('This .gimpshop deep raster asset payload length does not match its header.');
  }
  if (expected) {
    if (width !== expected.width || height !== expected.height) {
      throw new Error('This .gimpshop deep raster asset dimensions do not match its layer.');
    }
    if (expected.format && format !== expected.format) {
      throw new Error('This .gimpshop deep raster asset format does not match its manifest.');
    }
  }
  return { format, width, height, payloadBytes };
}

export function decodeDeepRasterAsset(
  bytes: Uint8Array,
  expected?: { readonly width: number; readonly height: number; readonly format?: DeepProjectRasterFormat },
): DeepProjectRasterPixels {
  const { format, width, height, payloadBytes } = readDeepRasterHeader(bytes, expected);
  const sampleCount = payloadBytes >>> 1;
  const data = new Uint16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const at = DEEP_RASTER_HEADER_BYTES + i * 2;
    data[i] = bytes[at]! | (bytes[at + 1]! << 8);
  }
  return { format, width, height, data };
}

/**
 * Reads a layer's deep raster declaration. Absent fields (every V2-V7 layer and every 8-bit V8 layer) mean
 * none; once either field is present, both must be valid on a raster layer, so damaged metadata is refused
 * rather than read as "no deep pixels".
 */
export function parseDeepLayerFields(
  type: string,
  assetValue: unknown,
  formatValue: unknown,
): { deepRasterAsset?: string; deepRasterFormat?: DeepProjectRasterFormat } {
  if (assetValue === undefined && formatValue === undefined) return {};
  if (type !== 'raster' || typeof assetValue !== 'string' || assetValue.length === 0 || !isDeepProjectRasterFormat(formatValue)) {
    throw new Error('This .gimpshop file contains an invalid deep raster declaration.');
  }
  return { deepRasterAsset: assetValue, deepRasterFormat: formatValue };
}

/**
 * Admission check for one V8 layer's deep asset. The deep asset is additive: the layer must also carry its
 * 8-bit raster asset, which is what every current reader opens, so a deep-only layer is refused here instead
 * of reopening blank. Only the header is read; the samples are not copied.
 */
export function validateDeepLayerAsset(
  layer: {
    readonly name: string;
    readonly rasterAsset: string | null;
    readonly deepRasterAsset?: string;
    readonly deepRasterFormat?: DeepProjectRasterFormat;
    readonly sourceSize: { readonly w: number; readonly h: number };
  },
  files: Record<string, Uint8Array>,
  manifestVersion: number,
  deepRasterManifestVersion: number,
  /** The entry's whole size, for a reader that holds only its first bytes. */
  entrySize?: (entryName: string) => number,
): void {
  if (layer.deepRasterAsset === undefined) return;
  if (manifestVersion < deepRasterManifestVersion) {
    throw new Error('This .gimpshop file declares a deep raster layer in a project version that cannot carry one.');
  }
  if (!layer.rasterAsset) {
    throw new Error('Project layer "' + layer.name + '" has a deep raster asset but no 8-bit raster asset.');
  }
  const bytes = files[layer.deepRasterAsset];
  if (!bytes) throw new Error('Project asset "' + layer.deepRasterAsset + '" is missing.');
  readDeepRasterHeader(bytes, { width: layer.sourceSize.w, height: layer.sourceSize.h, format: layer.deepRasterFormat }, entrySize?.(layer.deepRasterAsset));
}

export function readProjectDeepRasterAsset(
  project: { readonly files: Record<string, Uint8Array> },
  path: string,
): DeepProjectRasterPixels {
  const bytes = project.files[path];
  if (!bytes) throw new Error(`Project asset "${path}" is missing.`);
  return decodeDeepRasterAsset(bytes);
}
