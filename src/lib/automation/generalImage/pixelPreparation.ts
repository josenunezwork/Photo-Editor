import { measureGeneralImagePartialApplication, type PartialApplicationDiagnostics } from './partialApplicationDiagnostics';
import { downsampleWholePhotoRgba, renderScaledPreviewWithPlan, type WholePhotoChangePlan } from './wholePhotoScale';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import {
  decodeImagePacket,
  encodeImagePacket,
  encodeRasterSlice,
  ImagePacketCache,
  type DecodedPacketRaster,
  type ImagePacket,
  type PreparedPacketRaster,
} from './binaryTransport';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  bytesToBase64,
  createGeneralImagePreview,
  createGeneralImagePreviewCrop,
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
  measureGeneralImageCandidate,
  measureGeneralImageVerifiedFacts,
  renderGeneralImagePreviewFromBytes,
} from './pixels';
import type { GeneralImageInspectionRect, GeneralImageMeasurement, GeneralImageVerifiedFacts, GeneralImagePixels, GeneralImagePreview } from './types';

interface RecentWorkerRaster extends PreparedPacketRaster {
  readonly bytes: Uint8Array;
  readonly rgbaBase64: string;
  slice?: Uint8Array;
}

export interface EncodedSourcePreparation {
  readonly pixels: GeneralImagePixels;
  readonly sha256: string;
  readonly preview: Readonly<{ width: number; height: number; dataUrl: string }>;
}

export interface DecodedQuickPreview {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly rgbaBase64: string;
  readonly dataUrl: string;
}

export interface DecodedPacketPreparation {
  readonly body: unknown;
  readonly previews: readonly DecodedQuickPreview[];
}

const MAX_RECENT_RASTERS = 6;
const recentRasters = new Map<string, RecentWorkerRaster>();
const responsePacketCache = new ImagePacketCache();

function rememberRecentRaster(
  id: string,
  width: number,
  height: number,
  bytes: Uint8Array,
  rgbaBase64: string,
  slice?: Uint8Array,
): RecentWorkerRaster {
  const existing = recentRasters.get(rgbaBase64);
  if (existing && existing.width === width && existing.height === height && existing.id === id) {
    if (slice && !existing.slice) existing.slice = slice;
    return existing;
  }
  const entry: RecentWorkerRaster = { id, width, height, bytes, rgbaBase64, ...(slice ? { slice } : {}) };
  recentRasters.set(rgbaBase64, entry);
  while (recentRasters.size > MAX_RECENT_RASTERS) {
    recentRasters.delete(recentRasters.keys().next().value!);
  }
  return entry;
}

export function resolvePreparedRasterBytes(pixels: GeneralImagePixels): Uint8Array | null {
  const hit = recentRasters.get(pixels.rgbaBase64);
  if (hit && hit.width === pixels.width && hit.height === pixels.height && hit.bytes.byteLength === pixels.width * pixels.height * 4) {
    return hit.bytes;
  }
  return decodeGeneralImagePixels(pixels);
}

function encodeQuickPreviewPngBytes(raster: DecodedPacketRaster): DecodedQuickPreview {
  const scale = Math.min(1, 512 / Math.max(raster.width, raster.height));
  const width = Math.max(1, Math.round(raster.width * scale));
  const height = Math.max(1, Math.round(raster.height * scale));
  let data = raster.data;
  if (width !== raster.width || height !== raster.height) {
    data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const srcY = Math.min(raster.height - 1, Math.floor(y / scale)) * raster.width;
      const dstRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const source = (srcY + Math.min(raster.width - 1, Math.floor(x / scale))) * 4;
        const dst = (dstRow + x) * 4;
        data[dst] = raster.data[source]!;
        data[dst + 1] = raster.data[source + 1]!;
        data[dst + 2] = raster.data[source + 2]!;
        data[dst + 3] = raster.data[source + 3]!;
      }
    }
  }
  const pngBytes = encodeRgba8PngFastBytes({ width, height, data });
  return {
    id: raster.id,
    width: raster.width,
    height: raster.height,
    rgbaBase64: raster.rgbaBase64,
    dataUrl: `data:image/png;base64,${bytesToBase64(pngBytes)}`,
  };
}

export type PixelPreparation =
  | { readonly kind: 'partial'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly protectionMask: GeneralImagePixels | null }
  | { readonly kind: 'scaled'; readonly base: Uint8Array | null; readonly width: number; readonly height: number; readonly source: Uint8Array; readonly candidate: Uint8Array; readonly requestWidth: number; readonly requestHeight: number }
  | { readonly kind: 'packet'; readonly body: unknown; readonly known: readonly string[] }
  | { readonly kind: 'decodePacket'; readonly bytes: Uint8Array }
  | { readonly kind: 'png'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'encode'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'encodeSource'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'preview'; readonly pixels: GeneralImagePixels; readonly assetId: string; readonly role: GeneralImagePreview['role']; readonly rect?: GeneralImageInspectionRect }
  | { readonly kind: 'digest'; readonly pixels: GeneralImagePixels }
  | { readonly kind: 'measure'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly mask: GeneralImagePixels | null; readonly baseline: GeneralImagePixels; readonly comparisonMask: GeneralImagePixels | null };

/** The worker runs the same straight-alpha math as the fallback; only its scheduling changes. */
export async function preparePixels(input: PixelPreparation) {
  const start = performance.now();
  try {
    switch (input.kind) {
      case 'partial': return measureGeneralImagePartialApplication(input);
      case 'scaled': {
        const base = input.base ?? downsampleWholePhotoRgba(input.source, input.requestWidth, input.requestHeight, input.width, input.height);
        return renderScaledPreviewWithPlan(base, input.width, input.height, input.source, input.candidate, input.requestWidth, input.requestHeight);
      }
      case 'packet': return await encodeImagePacket(input.body, input.known, recentRasters);
      case 'decodePacket': {
        const previews: DecodedQuickPreview[] = [];
        const body = await decodeImagePacket(input.bytes, responsePacketCache, raster => {
          rememberRecentRaster(raster.id, raster.width, raster.height, raster.data, raster.rgbaBase64);
          previews.push(encodeQuickPreviewPngBytes(raster));
        });
        return { body, previews };
      }
      case 'png': return encodeRgba8PngFastBytes({ width: input.width, height: input.height, data: input.rgba });
      case 'encode': return encodeGeneralImagePixels(input.width, input.height, input.rgba);
      case 'encodeSource': {
        const pixels = encodeGeneralImagePixels(input.width, input.height, input.rgba);
        if (!pixels) return null;
        const ownedBytes = input.rgba.slice();
        const sha256 = await sha256Bytes(ownedBytes);
        const preview = renderGeneralImagePreviewFromBytes(input.width, input.height, ownedBytes, 'source', 'source');
        const entry = rememberRecentRaster(sha256, input.width, input.height, ownedBytes, pixels.rgbaBase64);
        if (typeof self !== 'undefined' && 'WorkerGlobalScope' in self && ownedBytes.byteLength > 262_144) {
          setTimeout(() => {
            if (!entry.slice && recentRasters.get(entry.rgbaBase64) === entry) {
              entry.slice = encodeRasterSlice(entry.width, entry.height, entry.bytes);
            }
          }, 0);
        }
        return {
          pixels,
          sha256,
          preview: { width: preview.width, height: preview.height, dataUrl: preview.dataUrl },
        };
      }
      case 'preview': {
        if (!input.rect) {
          const hit = recentRasters.get(input.pixels.rgbaBase64);
          if (hit && hit.width === input.pixels.width && hit.height === input.pixels.height) {
            return renderGeneralImagePreviewFromBytes(hit.width, hit.height, hit.bytes, input.assetId, input.role);
          }
        }
        return await (input.rect ? createGeneralImagePreviewCrop(input.pixels, input.assetId, input.role, input.rect) : createGeneralImagePreview(input.pixels, input.assetId, input.role));
      }
      case 'digest': {
        const hit = recentRasters.get(input.pixels.rgbaBase64);
        if (hit && hit.width === input.pixels.width && hit.height === input.pixels.height) return hit.id;
        const bytes = decodeGeneralImagePixels(input.pixels);
        if (!bytes) throw new Error('Invalid image pixels.');
        const id = await sha256Bytes(bytes);
        rememberRecentRaster(id, input.pixels.width, input.pixels.height, bytes, input.pixels.rgbaBase64);
        return id;
      }
      case 'measure': return {
        measurement: measureGeneralImageCandidate(input.baseline, input.candidate, input.comparisonMask),
        verifiedFacts: measureGeneralImageVerifiedFacts(input.source, input.candidate, input.mask),
      };
    }
  } finally {
    if (import.meta.env.DEV) {
      const name = `general-image:${input.kind}`;
      performance.clearMeasures(name);
      performance.measure(name, { start, end: performance.now() });
    }
  }
}

export interface PixelPreparationResults {
  readonly partial: PartialApplicationDiagnostics | null;
  readonly scaled: { readonly previewRgba: Uint8Array; readonly changePlan: WholePhotoChangePlan } | null;
  readonly packet: ImagePacket;
  readonly decodePacket: DecodedPacketPreparation;
  readonly png: Uint8Array;
  readonly encode: GeneralImagePixels | null;
  readonly encodeSource: EncodedSourcePreparation | null;
  readonly preview: GeneralImagePreview;
  readonly digest: string;
  readonly measure: { readonly measurement: GeneralImageMeasurement | null; readonly verifiedFacts: GeneralImageVerifiedFacts | null };
}
