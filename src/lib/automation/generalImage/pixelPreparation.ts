import { restoreCompositeProduct, type CompositeProductInterior } from './compositeProductProtection';
import {
  measureGeneralImagePartialApplication,
  measurePartialApplicationDiagnostics,
  type PartialApplicationDiagnostics,
} from './partialApplicationDiagnostics';
import { buildWholePhotoChangePlan, createWholePhotoStripCompositor, downsampleWholePhotoRgba, renderScaledPreviewWithPlan, type WholePhotoChangePlan } from './wholePhotoScale';
import { encodeRgba8Png, encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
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
import { generalImageCandidateChangeRectsFromBytes } from './candidateChangeRects';
import {
  createGeneralImageSubjectMaskCache,
  generalImageCriticCoverage,
  type GeneralImageCriticCoverage,
  type GeneralImageSubjectRegion,
} from './criticCoverageKernel';
import {
  bytesToBase64,
  createGeneralImagePreview,
  createGeneralImagePreviewCrop,
  decodeGeneralImageBytes,
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
  measureGeneralImageCandidateFromBytes,
  measureGeneralImageVerifiedFactsFromBytes,
  renderGeneralImagePreviewCropFromBytes,
  renderGeneralImagePreviewFromBytes,
} from './pixels';
import { GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE, GENERAL_IMAGE_PREVIEW_EDGE } from './types';
import type { GeneralImageInspectionRect, GeneralImageMeasurement, GeneralImageVerifiedFacts, GeneralImagePixels, GeneralImagePreview } from './types';
import { renderOwnDetail, type OwnDetailJob } from './replyAtFullSize';
import { findGeneralImageRecolorResidue } from './recolorResidue';

interface RecentWorkerRaster extends PreparedPacketRaster {
  readonly bytes: Uint8Array;
  readonly rgbaBase64: string;
  slice?: Uint8Array;
  quickPreviewDataUrl?: string;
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

export interface ScaledPreviewPreparation {
  readonly previewRgba: Uint8Array;
  readonly changePlan: WholePhotoChangePlan;
  readonly pngBytes?: Uint8Array;
}

const MAX_RECENT_RASTERS = 6;
const recentRasters = new Map<string, RecentWorkerRaster>();
const responsePacketCache = new ImagePacketCache();
const workerSubjectMaskCache = createGeneralImageSubjectMaskCache(decodeGeneralImageBytes);

function rememberRecentRaster(
  id: string,
  width: number,
  height: number,
  bytes: Uint8Array,
  rgbaBase64: string,
  slice?: Uint8Array,
): RecentWorkerRaster {
  const existing = recentRasters.get(rgbaBase64);
  if (existing && existing.width === width && existing.height === height && (existing.id === id || !existing.id)) {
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
  const decoded = decodeGeneralImagePixels(pixels);
  if (decoded && decoded.byteLength > 262_144) {
    rememberRecentRaster('', pixels.width, pixels.height, decoded, pixels.rgbaBase64);
  }
  return decoded;
}

function buildQuickPreviewDataUrl(width: number, height: number, bytes: Uint8Array): string {
  const scale = Math.min(1, 512 / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  let data = bytes;
  if (outW !== width || outH !== height) {
    data = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < outH; y += 1) {
      const srcY = Math.min(height - 1, Math.floor(y / scale)) * width;
      const dstRow = y * outW;
      for (let x = 0; x < outW; x += 1) {
        const source = (srcY + Math.min(width - 1, Math.floor(x / scale))) * 4;
        const dst = (dstRow + x) * 4;
        data[dst] = bytes[source]!;
        data[dst + 1] = bytes[source + 1]!;
        data[dst + 2] = bytes[source + 2]!;
        data[dst + 3] = bytes[source + 3]!;
      }
    }
  }
  const pngBytes = encodeRgba8PngFastBytes({ width: outW, height: outH, data });
  return `data:image/png;base64,${bytesToBase64(pngBytes)}`;
}

function encodeQuickPreviewPngBytes(raster: DecodedPacketRaster, entry: RecentWorkerRaster): DecodedQuickPreview {
  const dataUrl = entry.quickPreviewDataUrl ?? (entry.quickPreviewDataUrl = buildQuickPreviewDataUrl(raster.width, raster.height, raster.data));
  return {
    id: raster.id,
    width: raster.width,
    height: raster.height,
    rgbaBase64: raster.rgbaBase64,
    dataUrl,
  };
}

export type PixelPreparation =
  | { readonly kind: 'partial'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly protectionMask: GeneralImagePixels | null }
  | { readonly kind: 'scaled'; readonly base: Uint8Array | null; readonly width: number; readonly height: number; readonly source: Uint8Array; readonly candidate: Uint8Array | GeneralImagePixels; readonly requestWidth: number; readonly requestHeight: number; readonly encodePng?: boolean; readonly overlay?: boolean; readonly protectedAlpha?: Uint8Array }
  | { readonly kind: 'nativeScaled'; readonly product?: CompositeProductInterior; readonly original: Uint8Array; readonly source: Uint8Array; readonly candidate: GeneralImagePixels; readonly documentWidth: number; readonly documentHeight: number; readonly rect: Readonly<{ x: number; y: number; width: number; height: number }> }
  | { readonly kind: 'packet'; readonly body: unknown; readonly known: readonly string[] }
  | { readonly kind: 'decodePacket'; readonly bytes: Uint8Array }
  | { readonly kind: 'collectionEncodePng'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'collectionDecodePng'; readonly bytes: Uint8Array }
  | { readonly kind: 'png'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'encode'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'encodeSource'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'preview'; readonly criticOverview?: boolean; readonly pixels: GeneralImagePixels; readonly assetId: string; readonly role: GeneralImagePreview['role']; readonly rect?: GeneralImageInspectionRect; readonly zoom?: import('./types').GeneralImageInspectionZoom }
  | { readonly kind: 'ownDetail'; readonly job: OwnDetailJob }
  | { readonly kind: 'digest'; readonly pixels: GeneralImagePixels }
  | { readonly kind: 'measure'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly mask: GeneralImagePixels | null; readonly baseline: GeneralImagePixels; readonly comparisonMask: GeneralImagePixels | null; readonly inspectRecolor?: true }
  | { readonly kind: 'changeRects'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly mask: GeneralImagePixels | null; readonly k: number }
  | { readonly kind: 'criticCoverage'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly views: readonly GeneralImageInspectionRect[]; readonly regions: readonly GeneralImageSubjectRegion[]; readonly maxPairs: number };

/** The worker runs the same straight-alpha math as the fallback; only its scheduling changes. */
export async function preparePixels<T extends PixelPreparation>(input: T): Promise<PixelPreparationResults[T['kind']]>;
export async function preparePixels(input: PixelPreparation) {
  const start = performance.now();
  try {
    switch (input.kind) {
      case 'ownDetail': return renderOwnDetail(input.job).data;
      case 'partial': {
        const { source, candidate, effectiveMask, protectionMask } = input;
        if (source.width !== candidate.width || source.height !== candidate.height) return null;
        if (effectiveMask && (effectiveMask.width !== source.width || effectiveMask.height !== source.height)) return null;
        if (protectionMask && (protectionMask.width !== source.width || protectionMask.height !== source.height)) return null;
        const sourceBytes = resolvePreparedRasterBytes(source);
        const candidateBytes = resolvePreparedRasterBytes(candidate);
        const effectiveBytes = effectiveMask ? resolvePreparedRasterBytes(effectiveMask) : null;
        const protectionBytes = protectionMask ? (protectionMask.rgbaBase64 === effectiveMask?.rgbaBase64 ? effectiveBytes : resolvePreparedRasterBytes(protectionMask)) : null;
        if (!sourceBytes || !candidateBytes || (effectiveMask && !effectiveBytes) || (protectionMask && !protectionBytes)) {
          return measureGeneralImagePartialApplication(input);
        }
        try {
          return measurePartialApplicationDiagnostics({
            source: { width: source.width, height: source.height, rgba: sourceBytes },
            candidate: { width: candidate.width, height: candidate.height, rgba: candidateBytes },
            effectiveMask: effectiveMask && effectiveBytes ? { width: effectiveMask.width, height: effectiveMask.height, rgba: effectiveBytes } : null,
            protectionMask: protectionMask && protectionBytes ? { width: protectionMask.width, height: protectionMask.height, rgba: protectionBytes } : null,
          });
        } catch {
          return null;
        }
      }
      case 'scaled': {
        const candidateBytes = input.candidate instanceof Uint8Array
          ? input.candidate
          : resolvePreparedRasterBytes(input.candidate);
        if (!candidateBytes) return null;
        const base = input.base ?? downsampleWholePhotoRgba(input.source, input.requestWidth, input.requestHeight, input.width, input.height);
        const rendered = renderScaledPreviewWithPlan(base, input.width, input.height, input.source, candidateBytes, input.requestWidth, input.requestHeight, input.overlay, input.protectedAlpha);
        if (!rendered) return null;
        if (!input.encodePng) return rendered;
        const pngBytes = encodeRgba8PngFastBytes({ width: input.width, height: input.height, data: rendered.previewRgba });
        return { ...rendered, pngBytes };
      }
      case 'nativeScaled': {
        const candidate = resolvePreparedRasterBytes(input.candidate);
        if (!candidate) return null;
        const plan = buildWholePhotoChangePlan(input.source, candidate, input.candidate.width, input.candidate.height, input.documentWidth, input.documentHeight);
        const compositor = createWholePhotoStripCompositor(plan, input.source, candidate, input.rect);
        const strip = compositor.compositeStrip(input.original, 0, input.rect.height);
        const size = { width: input.rect.width, height: input.rect.height };
        const result = { ...size, data: strip.compositedStripRgba };
        return encodeRgba8PngFastBytes(input.product ? restoreCompositeProduct({ ...size, data: input.original }, result, input.product) : result);
      }
      case 'packet': {
        const cached = new Map<string, PreparedPacketRaster>();
        for (const [key, entry] of recentRasters) {
          if (entry.id) cached.set(key, entry);
        }
        return await encodeImagePacket(input.body, input.known, cached);
      }
      case 'decodePacket': {
        const previews: DecodedQuickPreview[] = [];
        const body = await decodeImagePacket(input.bytes, responsePacketCache, raster => {
          const entry = rememberRecentRaster(raster.id, raster.width, raster.height, raster.data, raster.rgbaBase64);
          previews.push(encodeQuickPreviewPngBytes(raster, entry));
        });
        return { body, previews };
      }
      case 'collectionEncodePng': return encodeRgba8Png({ width: input.width, height: input.height, data: input.rgba });
      case 'collectionDecodePng': {
        const decoded = await decodeRgba8Png(input.bytes);
        return encodeGeneralImagePixels(decoded.width, decoded.height, decoded.data);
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
        const hit = recentRasters.get(input.pixels.rgbaBase64);
        if (hit && hit.width === input.pixels.width && hit.height === input.pixels.height) {
          return input.rect
            ? renderGeneralImagePreviewCropFromBytes(hit.width, hit.height, hit.bytes, input.assetId, input.role, input.rect, input.zoom)
            : renderGeneralImagePreviewFromBytes(hit.width, hit.height, hit.bytes, input.assetId, input.role, input.criticOverview ? GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE : GENERAL_IMAGE_PREVIEW_EDGE);
        }
        return await (input.rect ? createGeneralImagePreviewCrop(input.pixels, input.assetId, input.role, input.rect, input.zoom) : createGeneralImagePreview(input.pixels, input.assetId, input.role, input.criticOverview));
      }
      case 'digest': {
        const hit = recentRasters.get(input.pixels.rgbaBase64);
        if (hit && hit.width === input.pixels.width && hit.height === input.pixels.height && hit.id) return hit.id;
        const bytes = hit && hit.width === input.pixels.width && hit.height === input.pixels.height ? hit.bytes : decodeGeneralImagePixels(input.pixels);
        if (!bytes) throw new Error('Invalid image pixels.');
        const id = await sha256Bytes(bytes);
        rememberRecentRaster(id, input.pixels.width, input.pixels.height, bytes, input.pixels.rgbaBase64);
        return id;
      }
      case 'measure': {
        const sourceBytes = resolvePreparedRasterBytes(input.source);
        const candidateBytes = resolvePreparedRasterBytes(input.candidate);
        const maskInvalid = Boolean(input.mask && (input.mask.width !== input.source.width || input.mask.height !== input.source.height));
        const maskBytes = !maskInvalid && input.mask ? resolvePreparedRasterBytes(input.mask) : null;
        const sameBaseline = input.baseline.width === input.source.width
          && input.baseline.height === input.source.height
          && input.baseline.rgbaBase64 === input.source.rgbaBase64;
        const baselineBytes = sameBaseline ? sourceBytes : resolvePreparedRasterBytes(input.baseline);
        const compInvalid = Boolean(input.comparisonMask && (input.comparisonMask.width !== input.baseline.width || input.comparisonMask.height !== input.baseline.height));
        const sameCompMask = input.comparisonMask !== null
          && input.mask !== null
          && input.comparisonMask.width === input.mask.width
          && input.comparisonMask.height === input.mask.height
          && input.comparisonMask.rgbaBase64 === input.mask.rgbaBase64;
        const compBytes = !compInvalid && input.comparisonMask
          ? (sameCompMask ? maskBytes : resolvePreparedRasterBytes(input.comparisonMask))
          : null;

        const measurement = baselineBytes
          && candidateBytes
          && input.baseline.width === input.candidate.width
          && input.baseline.height === input.candidate.height
          && !compInvalid
          && (!input.comparisonMask || compBytes)
          ? measureGeneralImageCandidateFromBytes(
              input.baseline.width,
              input.baseline.height,
              baselineBytes,
              candidateBytes,
              compBytes,
              input.comparisonMask !== null,
            )
          : null;

        const verifiedFacts = sourceBytes
          && candidateBytes
          && !maskInvalid
          && (!input.mask || maskBytes)
          ? measureGeneralImageVerifiedFactsFromBytes(
              input.source.width,
              input.source.height,
              sourceBytes,
              input.candidate.width,
              input.candidate.height,
              candidateBytes,
              maskBytes,
              input.mask !== null,
            )
          : null;

        let quickPreviewDataUrl: string | undefined;
        if (candidateBytes && input.candidate.width * input.candidate.height > 65_536) {
          const hit = recentRasters.get(input.candidate.rgbaBase64);
          quickPreviewDataUrl = hit?.quickPreviewDataUrl
            ?? buildQuickPreviewDataUrl(input.candidate.width, input.candidate.height, candidateBytes);
          if (hit) hit.quickPreviewDataUrl = quickPreviewDataUrl;
        }
        return {
          measurement,
          verifiedFacts,
          ...(input.inspectRecolor && !maskInvalid && (!input.mask || maskBytes) ? { recolorResidue: findGeneralImageRecolorResidue(
            sourceBytes, candidateBytes, input.source.width, input.source.height, maskBytes,
          ) } : {}),
          ...(quickPreviewDataUrl ? { quickPreviewDataUrl } : {}),
        };
      }
      case 'changeRects': {
        const { source, candidate, mask, k } = input;
        if (k <= 0 || source.width !== candidate.width || source.height !== candidate.height || (mask && (mask.width !== source.width || mask.height !== source.height))) return [];
        const before = resolvePreparedRasterBytes(source);
        const after = resolvePreparedRasterBytes(candidate);
        const support = mask ? resolvePreparedRasterBytes(mask) : null;
        if (!before || !after || (mask && !support)) return [];
        return generalImageCandidateChangeRectsFromBytes(source.width, source.height, before, after, support, k);
      }
      case 'criticCoverage': {
        const { source, candidate, views, regions, maxPairs } = input;
        if (source.width !== candidate.width || source.height !== candidate.height) return null;
        const sourceBytes = resolvePreparedRasterBytes(source);
        const candidateBytes = resolvePreparedRasterBytes(candidate);
        if (!sourceBytes || !candidateBytes) return null;
        const subject = workerSubjectMaskCache(regions, source.width, source.height);
        return generalImageCriticCoverage({
          source: sourceBytes,
          candidate: candidateBytes,
          width: source.width,
          height: source.height,
          views,
          subject,
          maxPairs: Math.max(0, maxPairs),
        });
      }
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
  readonly nativeScaled: Uint8Array | null;
  readonly partial: PartialApplicationDiagnostics | null;
  readonly scaled: ScaledPreviewPreparation | null;
  readonly packet: ImagePacket;
  readonly decodePacket: DecodedPacketPreparation;
  readonly collectionEncodePng: Uint8Array;
  readonly collectionDecodePng: GeneralImagePixels | null;
  readonly png: Uint8Array;
  readonly encode: GeneralImagePixels | null;
  readonly encodeSource: EncodedSourcePreparation | null;
  readonly preview: GeneralImagePreview;
  readonly ownDetail: Uint8Array;
  readonly digest: string;
  readonly measure: {
    readonly measurement: GeneralImageMeasurement | null;
    readonly verifiedFacts: GeneralImageVerifiedFacts | null;
    readonly recolorResidue?: GeneralImageInspectionRect | null;
    readonly quickPreviewDataUrl?: string;
  };
  readonly changeRects: readonly GeneralImageInspectionRect[];
  readonly criticCoverage: GeneralImageCriticCoverage | null;
}
