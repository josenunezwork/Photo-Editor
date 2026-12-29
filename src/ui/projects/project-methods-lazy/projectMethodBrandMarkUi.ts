import { admitBrandMarkInk, brandMarkAnchorBox, brandMarkInkCorners, brandMarkInkLayer, brandMarkStampLayer, prepareBrandMark,
  retainedBrandMarkBox, type BrandMarkPlacementKind, type DetectedBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import {
  encodeReplacementMarkPng,
  findBrandMark,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkRaster,
  type BrandMarkSet,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { resolveReplacementMarkInsets } from '@/lib/automation/generalImage/methodRecipeTypes';
import { deriveClassicalSubject, validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { inspectPlainPngBase64, probeStillLogoHeader } from '@/lib/image/plainPng';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { uprightImageSource } from '@/lib/image/uprightImageSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Rect, Size } from '@/lib/marketplace/types';
import { parseHexBackgroundColor, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { decodeProjectPhotoForBrandMarks, documentContentVersionKey } from './projectMethodBrandMarks';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import type { RgbaPixels } from './RgbaView';

const MAX_LOGO_UPLOAD_BYTES = 20 * 1024 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47] as const;
const ALLOWED_LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_LOGO_EXT = /\.(png|jpe?g|webp)$/i;
const LIMIT_KB = Math.floor(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes / 1024);

async function decodeBitmapToRgba(blob: Blob, maxEdge?: number): Promise<BrandMarkRaster | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(await uprightImageSource(blob));
  } catch {
    return null;
  }
  try {
    const scale = maxEdge ? Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height)) : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (width < 1 || height < 1) return null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

export interface ReplacementMarkInsets {
  readonly insetX: number;
  readonly insetY: number;
  readonly separateAxes: boolean;
}

/**
 * Reads horizontal and vertical edge-distance fractions from a replacement mark,
 * resolving `insetX` / `insetY` with fallback to legacy single `inset`.
 */
export function readReplacementMarkInsets(
  mark: Pick<GeneralImageMethodReplacementMark, 'inset' | 'insetX' | 'insetY'>,
): ReplacementMarkInsets {
  const { insetX, insetY } = resolveReplacementMarkInsets(mark);
  const separateAxes = typeof mark.insetX === 'number' || typeof mark.insetY === 'number';
  return {
    insetX,
    insetY,
    separateAxes,
  };
}

export function withReplacementMarkInset(
  mark: GeneralImageMethodReplacementMark,
  inset: number,
  axis?: 'x' | 'y',
): GeneralImageMethodReplacementMark {
  const clamped = Math.max(0, Math.min(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction, Math.round(inset * 1000) / 1000));
  if (axis === 'x') {
    const current = readReplacementMarkInsets(mark);
    return { ...mark, inset: clamped, insetX: clamped, insetY: current.insetY };
  }
  if (axis === 'y') {
    const current = readReplacementMarkInsets(mark);
    return { ...mark, inset: current.insetX, insetX: current.insetX, insetY: clamped };
  }
  return { ...mark, inset: clamped, insetX: clamped, insetY: clamped };
}

export function replacementMarkPlacementBox(
  mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset' | 'insetX' | 'insetY' | 'placement'>,
  target: Size,
): Rect {
  const insets = readReplacementMarkInsets(mark);
  if (mark.placement === 'canvas-anchor') {
    const box = brandMarkAnchorBox(target, mark, { kind: mark.placement, corner: mark.corner, size: mark.size, ...insets });
    if (box) return box;
  }
  const placedWidth = Math.max(4, Math.round(target.width * mark.size));
  const placedHeight = Math.max(4, Math.round(placedWidth * (mark.height / mark.width)));
  const edge = Math.min(target.width, target.height);
  const insetX = Math.round(edge * insets.insetX);
  const insetY = Math.round(edge * insets.insetY);
  const x = mark.corner.endsWith('right') ? target.width - insetX - placedWidth : insetX;
  const y = mark.corner.startsWith('bottom') ? target.height - insetY - placedHeight : insetY;
  return { x, y, width: placedWidth, height: placedHeight };
}

export type ReplacementMarkPlacementIssue = 'too-tall' | 'out-of-bounds' | null;

export function replacementMarkPlacementIssue(
  mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset' | 'insetX' | 'insetY' | 'placement'>,
  target: Size,
): ReplacementMarkPlacementIssue {
  if (mark.placement === 'surface-quad') return null;
  if (mark.placement === 'canvas-anchor' && !brandMarkAnchorBox(target, mark, {
    kind: mark.placement, corner: mark.corner, size: mark.size, ...readReplacementMarkInsets(mark),
  })) return 'out-of-bounds';
  const box = replacementMarkPlacementBox(mark, target);
  if (box.width > Math.round(target.width * 0.40) || box.height > Math.round(target.height * 0.25)) {
    return 'too-tall';
  }
  if (box.x < 0 || box.y < 0 || box.x + box.width > target.width || box.y + box.height > target.height) {
    return 'out-of-bounds';
  }
  return null;
}

export function defaultReplacementSizeForLogo(logoWidth: number, logoHeight: number, target?: Size): number {
  const { minSizeFraction, maxSizeFraction, defaultSizeFraction } = GENERAL_IMAGE_METHOD_MARK_LIMITS;
  if (!target || target.width < 1 || target.height < 1 || logoWidth < 1 || logoHeight < 1) {
    return defaultSizeFraction;
  }
  const maxForHeight = (target.height * 0.24 * logoWidth) / (target.width * logoHeight);
  const clamped = Math.max(minSizeFraction, Math.min(maxSizeFraction, defaultSizeFraction, maxForHeight));
  return Math.round(clamped * 100) / 100;
}

export type DecodeReplacementLogoResult =
  | {
      readonly ok: true;
      readonly mark: GeneralImageMethodReplacementMark;
      readonly pixels: RgbaPixels;
      readonly byteLength: number;
    }
  | {
      readonly ok: false;
      readonly error: 'unsupported' | 'too-large-dimensions' | 'too-large-bytes' | 'blank' | 'unreadable';
      readonly message: string;
    };

function isPngBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_MAGIC.every((byte, index) => bytes[index] === byte);
}

async function readBlobBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsArrayBuffer(file);
  });
}

function base64DecodedBytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

/**
 * Decodes a user-chosen PNG, JPEG, or WebP logo completely on this device and encodes it into the bounded
 * straight-alpha PNG payload stored inside the look.
 */
export async function decodeReplacementLogoFile(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'> & Blob,
  options: {
    readonly corner?: GeneralImageMethodLogoCorner;
    readonly placement?: BrandMarkPlacementKind;
    readonly size?: number;
    readonly inset?: number;
    readonly insetX?: number;
    readonly insetY?: number;
    readonly targetSize?: Size;
  } = {},
): Promise<DecodeReplacementLogoResult> {
  const { maxDimension, maxPngBytes } = GENERAL_IMAGE_METHOD_MARK_LIMITS;
  const typeOk = ALLOWED_LOGO_TYPES.has(file.type.toLowerCase()) || ALLOWED_LOGO_EXT.test(file.name);
  if (!typeOk) {
    return { ok: false, error: 'unsupported', message: COPY.logoUnreadableError };
  }
  if (file.size > MAX_LOGO_UPLOAD_BYTES) {
    return { ok: false, error: 'too-large-bytes', message: COPY.logoTooLargeBytes(LIMIT_KB, maxDimension) };
  }
  const probed = await probeImageMetadataDimensionsFast(file).catch(() => null);
  if (probed && (probed.width > maxDimension || probed.height > maxDimension)) {
    return {
      ok: false,
      error: 'too-large-dimensions',
      message: COPY.logoTooLargeDimensions(probed.width, probed.height, maxDimension, LIMIT_KB),
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBlobBytes(file);
  } catch {
    return { ok: false, error: 'unreadable', message: COPY.logoUnreadableError };
  }

  // Always verify container header, still-image status, and dimensions BEFORE any pixel decode or allocation.
  const header = probeStillLogoHeader(bytes);
  if (!header.ok) {
    return header.reason === 'animated'
      ? { ok: false, error: 'unsupported', message: COPY.logoAnimatedError }
      : { ok: false, error: 'unreadable', message: COPY.logoUnreadableError };
  }
  if (header.width > maxDimension || header.height > maxDimension) {
    return {
      ok: false,
      error: 'too-large-dimensions',
      message: COPY.logoTooLargeDimensions(header.width, header.height, maxDimension, LIMIT_KB),
    };
  }

  let pixels: RgbaPixels | null = null;
  if (header.format === 'png' && isPngBytes(bytes) && canDecodePngWithoutColorConversion(bytes)) {
    try {
      const decoded = await decodePngPixels(bytes);
      pixels = {
        width: decoded.width,
        height: decoded.height,
        rgba: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      };
    } catch {
      pixels = null;
    }
  }
  if (!pixels) {
    const decoded = await decodeBitmapToRgba(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: file.type || undefined }));
    if (decoded) pixels = decoded;
  }
  if (!pixels) {
    return { ok: false, error: 'unreadable', message: COPY.logoUnreadableError };
  }
  if (pixels.width > maxDimension || pixels.height > maxDimension) {
    return {
      ok: false,
      error: 'too-large-dimensions',
      message: COPY.logoTooLargeDimensions(pixels.width, pixels.height, maxDimension, LIMIT_KB),
    };
  }

  const prepared = options.placement && prepareBrandMark({ ...pixels, data: pixels.rgba });
  if (options.placement && !prepared) return { ok: false, error: 'blank', message: COPY.logoMatteError };
  const sizing = prepared || pixels;
  const target = options.targetSize;
  const sizingTarget = options.placement && target ? { ...target, width: Math.min(target.width, target.height) } : target;
  const size = options.size ?? defaultReplacementSizeForLogo(sizing.width, sizing.height, sizingTarget);
  const baseInset = options.inset ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction;
  const insetX = options.insetX ?? baseInset;
  const insetY = options.insetY ?? baseInset;
  try {
    const mark = await encodeReplacementMarkPng({
      width: pixels.width,
      height: pixels.height,
      rgba: pixels.rgba,
      corner: options.corner ?? 'bottom-right',
      placement: options.placement,
      size,
      inset: baseInset,
      insetX,
      insetY,
    });
    return { ok: true, mark, pixels, byteLength: base64DecodedBytes(mark.pngBase64) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    if (detail.includes(`${maxPngBytes}-byte`) || detail.includes('limit')) {
      return { ok: false, error: 'too-large-bytes', message: COPY.logoTooLargeBytes(LIMIT_KB, maxDimension) };
    }
    if (detail.includes('visible pixels')) {
      return { ok: false, error: 'blank', message: COPY.logoBlankError };
    }
    return { ok: false, error: 'unreadable', message: COPY.logoUnreadableError };
  }
}

/** Decodes an embedded replacement mark's PNG bytes back to straight-alpha RGBA for swatch and corner previews. */
export async function decodeReplacementMarkRgba(mark: GeneralImageMethodReplacementMark): Promise<RgbaPixels | null> {
  const plainPng = inspectPlainPngBase64(mark.pngBase64, {
    maxBytes: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes,
    maxDimension: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension,
  });
  if (!plainPng || plainPng.width !== mark.width || plainPng.height !== mark.height) {
    return null;
  }
  try {
    const decoded = await decodePngPixels(plainPng.bytes);
    if (decoded.width !== mark.width || decoded.height !== mark.height) return null;
    return {
      width: decoded.width,
      height: decoded.height,
      rgba: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
    };
  } catch {
    return null;
  }
}

export const LOGO_FRAME_PREVIEW_EDGE = 220;

/** Cache/invalidation key for loading one sample's cleaned frame preview source. */
export function sampleFramePreviewSourceKey(
  sample: LibraryDocumentRef | undefined,
  markSet: BrandMarkSet | null | undefined,
): string {
  if (!sample) return '';
  const markSig = markSet?.templates.map(t => `${t.id}@${t.corner}:${t.witnesses}:${t.members}`).join(',') ?? '';
  return `${documentContentVersionKey(sample)}#marks:${markSig}`;
}

/**
 * Invalidation key for the whole-frame logo placement preview covering every setting that changes the frame:
 * corner, width, distance, result size, margin, background, enlargement/small-photo policy, logo bytes, and sample version.
 */
export function logoFramePreviewKey(input: {
  readonly target: Size;
  readonly backgroundHex: string;
  readonly margin: number;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: GeneralImageMethodWhenTooSmall;
  readonly mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset' | 'insetX' | 'insetY' | 'placement' | 'sha256' | 'pngBase64'>;
  readonly sample?: LibraryDocumentRef;
  readonly markSet?: BrandMarkSet | null;
  readonly hasLoadedSample: boolean;
}): string {
  const { insetX, insetY } = readReplacementMarkInsets(input.mark);
  const maxEnlargement = input.maxEnlargement ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;
  const whenTooSmall = input.whenTooSmall ?? 'needs-check';
  const sampleKey = sampleFramePreviewSourceKey(input.sample, input.markSet);
  return JSON.stringify([
    input.mark.corner,
    input.mark.placement,
    input.mark.size,
    insetX,
    insetY,
    input.mark.width,
    input.mark.height,
    input.mark.sha256,
    input.mark.pngBase64,
    input.target.width,
    input.target.height,
    input.margin,
    input.backgroundHex.toLowerCase(),
    maxEnlargement,
    whenTooSmall,
    sampleKey,
    input.hasLoadedSample,
  ]);
}

export interface SampleFramePreviewSource {
  readonly pixels: RgbaPixels;
  readonly sourceSize: Size;
  readonly oldMarkBox: BrandMarkBox | null;
  readonly originalMark?: { readonly pixels: RgbaPixels; readonly detected: DetectedBrandMark; readonly corner: BrandMarkCorner };
  readonly subjectAlpha: Uint8Array | null;
  readonly subjectBounds: Rect | null;
}

export async function loadSampleFramePreviewSource(
  ref: LibraryDocumentRef | undefined,
  markSet: BrandMarkSet | null | undefined,
  signal?: AbortSignal,
): Promise<SampleFramePreviewSource | null> {
  if (!ref) return null;
  const decoded = await decodeProjectPhotoForBrandMarks(ref);
  signal?.throwIfAborted();
  if (!decoded) return null;
  const found = markSet?.templates.length ? findBrandMark(decoded, markSet) : null;
  let pixels: RgbaPixels = decoded;
  if (found?.onPlainBackground) {
    const validated = validateLocalMethodMarkEvidence(
      decoded,
      'logo-frame-preview',
      {
        width: decoded.width,
        height: decoded.height,
        pixelDigest: 'logo-frame-preview',
        mark: {
          template: found.template,
          corner: found.corner,
          templateBox: found.templateBox,
          templatePatchRgba: found.templatePatchRgba,
          templatePatchInk: found.templatePatchInk,
          box: found.box,
          ink: found.ink,
          onPlainBackground: found.onPlainBackground,
          touchesProduct: found.touchesProduct,
          hasUnexplainedInk: found.hasUnexplainedInk,
          confidence: found.confidence,
        },
      },
    );
    if (validated.ok && validated.mark?.cleanedRgba) {
      pixels = { width: decoded.width, height: decoded.height, rgba: validated.mark.cleanedRgba };
    }
  }
  const classical = deriveClassicalSubject(pixels, false);
  const subjectAlpha = classical.evidence.alpha && !classical.evidence.reason ? classical.evidence.alpha : null;
  const subjectBounds = subjectAlpha ? wholeProductBounds(subjectAlpha, pixels) : null;
  const ink = found?.onPlainBackground ? admitBrandMarkInk(found.box, found.ink) : null;
  const corners = found && ink ? brandMarkInkCorners(found.box, ink) : null;
  return {
    pixels,
    ...(found && ink && corners ? { originalMark: {
      pixels: decoded, detected: { grid: decoded, box: found.box, ink, corners }, corner: found.corner,
    } } : {}),
    sourceSize: {
      width: Math.max(1, ref.width || pixels.width),
      height: Math.max(1, ref.height || pixels.height),
    },
    oldMarkBox: found?.box ?? null,
    subjectAlpha: subjectBounds ? subjectAlpha : null,
    subjectBounds,
  };
}

function resampleLinearStraightRgba(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh * 4);
  const scaleX = sw / dw;
  const scaleY = sh / dh;
  const supportX = Math.max(1, scaleX);
  const supportY = Math.max(1, scaleY);
  for (let dy = 0; dy < dh; dy++) {
    const cy = (dy + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.floor(cy - supportY));
    const y1 = Math.min(sh - 1, Math.ceil(cy + supportY));
    for (let dx = 0; dx < dw; dx++) {
      const cx = (dx + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.floor(cx - supportX));
      const x1 = Math.min(sw - 1, Math.ceil(cx + supportX));
      let wSum = 0, pr = 0, pg = 0, pb = 0, pa = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const wy = Math.max(0, 1 - Math.abs(sy - cy) / supportY);
        if (wy <= 0) continue;
        for (let sx = x0; sx <= x1; sx++) {
          const wx = Math.max(0, 1 - Math.abs(sx - cx) / supportX);
          const w = wx * wy;
          if (w <= 0) continue;
          const p = (sy * sw + sx) * 4;
          const a = src[p + 3]! / 255;
          wSum += w;
          pa += w * a;
          if (a > 0) {
            pr += w * a * srgbToLinearChannel(src[p]! / 255);
            pg += w * a * srgbToLinearChannel(src[p + 1]! / 255);
            pb += w * a * srgbToLinearChannel(src[p + 2]! / 255);
          }
        }
      }
      const outOffset = (dy * dw + dx) * 4;
      const alpha = wSum > 0 ? Math.max(0, Math.min(1, pa / wSum)) : 0;
      const aByte = Math.round(alpha * 255);
      if (aByte === 0 || pa <= 1e-7) continue;
      out[outOffset] = Math.round(linearToSrgbChannel(pr / pa) * 255);
      out[outOffset + 1] = Math.round(linearToSrgbChannel(pg / pa) * 255);
      out[outOffset + 2] = Math.round(linearToSrgbChannel(pb / pa) * 255);
      out[outOffset + 3] = aByte;
    }
  }
  return out;
}

function blendOverLinear(
  out: Uint8Array,
  offset: number,
  sr: number,
  sg: number,
  sb: number,
  aByte: number,
): void {
  if (aByte === 0) return;
  if (aByte === 255) {
    out[offset] = sr;
    out[offset + 1] = sg;
    out[offset + 2] = sb;
    out[offset + 3] = 255;
    return;
  }
  const a = aByte / 255;
  const inv = 1 - a;
  out[offset] = Math.round(linearToSrgbChannel(srgbToLinearChannel(sr / 255) * a + srgbToLinearChannel(out[offset]! / 255) * inv) * 255);
  out[offset + 1] = Math.round(linearToSrgbChannel(srgbToLinearChannel(sg / 255) * a + srgbToLinearChannel(out[offset + 1]! / 255) * inv) * 255);
  out[offset + 2] = Math.round(linearToSrgbChannel(srgbToLinearChannel(sb / 255) * a + srgbToLinearChannel(out[offset + 2]! / 255) * inv) * 255);
  out[offset + 3] = 255;
}

/**
 * Renders a small whole-frame preview (~220 px on the long edge) of one real sample framed at the look's result
 * size and settings with the replacement logo placed in its chosen corner. Pure linear-light compositing; writes nothing.
 */
export function renderReplacementLogoFramePreview(input: {
  readonly target: Size;
  readonly backgroundHex: string;
  readonly margin: number;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: GeneralImageMethodWhenTooSmall;
  readonly mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset' | 'insetX' | 'insetY' | 'placement'>;
  readonly logoPixels: RgbaPixels;
  readonly sample?: SampleFramePreviewSource | null;
  readonly maxEdge?: number;
}): RgbaPixels {
  const { target, backgroundHex, margin, maxEnlargement, whenTooSmall, mark, logoPixels, sample } = input;
  const maxEdge = input.maxEdge ?? LOGO_FRAME_PREVIEW_EDGE;
  const bg = parseHexBackgroundColor(backgroundHex) ?? ([255, 255, 255] as const);
  const previewScale = maxEdge / Math.max(1, target.width, target.height);
  const viewWidth = Math.max(1, Math.round(target.width * previewScale));
  const viewHeight = Math.max(1, Math.round(target.height * previewScale));

  const rgba = new Uint8Array(viewWidth * viewHeight * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = bg[0];
    rgba[i + 1] = bg[1];
    rgba[i + 2] = bg[2];
    rgba[i + 3] = 255;
  }

  if (sample) {
    const { pixels: sp, sourceSize, oldMarkBox, subjectAlpha, subjectBounds } = sample;
    const bounds: Rect = subjectBounds ?? { x: 0, y: 0, width: sp.width, height: sp.height };
    const innerW = Math.max(1, target.width * (1 - 2 * margin));
    const innerH = Math.max(1, target.height * (1 - 2 * margin));
    const fitScale = Math.min(innerW / Math.max(1, bounds.width), innerH / Math.max(1, bounds.height));
    const origRatio = Math.max(sourceSize.width / Math.max(1, sp.width), sourceSize.height / Math.max(1, sp.height));
    const enlargementCap = maxEnlargement ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;
    const enlargementNeeded = fitScale / Math.max(1e-6, origRatio);
    const targetScale = whenTooSmall === 'keep-size' && enlargementNeeded > enlargementCap ? origRatio : fitScale;
    const drawScale = targetScale * previewScale;
    const drawW = bounds.width * drawScale;
    const drawH = bounds.height * drawScale;
    const ox = (viewWidth - drawW) / 2;
    const oy = (viewHeight - drawH) / 2;
    const maskPad = 2;

    const vy0 = Math.max(0, Math.floor(oy));
    const vy1 = Math.min(viewHeight - 1, Math.ceil(oy + drawH) - 1);
    const vx0 = Math.max(0, Math.floor(ox));
    const vx1 = Math.min(viewWidth - 1, Math.ceil(ox + drawW) - 1);

    for (let vy = vy0; vy <= vy1; vy++) {
      const syStart = Math.max(bounds.y, Math.floor(bounds.y + (vy - oy) / drawScale));
      const syEnd = Math.min(bounds.y + bounds.height, Math.max(syStart + 1, Math.ceil(bounds.y + (vy + 1 - oy) / drawScale)));
      for (let vx = vx0; vx <= vx1; vx++) {
        const sxStart = Math.max(bounds.x, Math.floor(bounds.x + (vx - ox) / drawScale));
        const sxEnd = Math.min(bounds.x + bounds.width, Math.max(sxStart + 1, Math.ceil(bounds.x + (vx + 1 - ox) / drawScale)));
        let rLin = 0, gLin = 0, bLin = 0, aSum = 0, count = 0;
        for (let sy = syStart; sy < syEnd; sy++) {
          for (let sx = sxStart; sx < sxEnd; sx++) {
            count++;
            if (!subjectAlpha && oldMarkBox
              && sx >= oldMarkBox.x - maskPad && sx < oldMarkBox.x + oldMarkBox.width + maskPad
              && sy >= oldMarkBox.y - maskPad && sy < oldMarkBox.y + oldMarkBox.height + maskPad) {
              continue;
            }
            const idx = sy * sp.width + sx;
            const sOffset = idx * 4;
            const pixelAlpha = (sp.rgba[sOffset + 3]! / 255) * (subjectAlpha ? subjectAlpha[idx]! / 255 : 1);
            if (pixelAlpha <= 0) continue;
            aSum += pixelAlpha;
            rLin += pixelAlpha * srgbToLinearChannel(sp.rgba[sOffset]! / 255);
            gLin += pixelAlpha * srgbToLinearChannel(sp.rgba[sOffset + 1]! / 255);
            bLin += pixelAlpha * srgbToLinearChannel(sp.rgba[sOffset + 2]! / 255);
          }
        }
        if (count === 0 || aSum <= 1e-6) continue;
        const aByte = Math.round(Math.min(1, aSum / count) * 255);
        const sr = Math.round(linearToSrgbChannel(rLin / aSum) * 255);
        const sg = Math.round(linearToSrgbChannel(gLin / aSum) * 255);
        const sb = Math.round(linearToSrgbChannel(bLin / aSum) * 255);
        blendOverLinear(rgba, (vy * viewWidth + vx) * 4, sr, sg, sb, aByte);
      }
    }
  }

  const prepared = mark.placement && prepareBrandMark({ ...logoPixels, data: logoPixels.rgba });
  const original = sample?.originalMark;
  const box = mark.placement === 'surface-quad'
    ? original && retainedBrandMarkBox(original.detected.box, original.corner, original.pixels, target)
    : replacementMarkPlacementBox(prepared ? { ...mark, width: prepared.width, height: prepared.height } : mark, target);
  if (!box) return { width: viewWidth, height: viewHeight, rgba };
  const px = Math.round(box.x * previewScale);
  const py = Math.round(box.y * previewScale);
  const pw = Math.max(2, Math.round(box.width * previewScale));
  const ph = Math.max(2, Math.round(box.height * previewScale));
  const previewSize = { width: pw, height: ph };
  const layer = prepared && (mark.placement === 'surface-quad'
    ? original && brandMarkInkLayer({ ...original.pixels, data: original.pixels.rgba }, prepared, original.detected, previewSize)
    : brandMarkStampLayer(prepared, previewSize, bg));
  if (mark.placement && !layer) return { width: viewWidth, height: viewHeight, rgba };
  const placedRgba = layer ? layer.data : resampleLinearStraightRgba(logoPixels.rgba, logoPixels.width, logoPixels.height, pw, ph);
  for (let ly = 0; ly < ph; ly++) {
    const vy = py + ly;
    if (vy < 0 || vy >= viewHeight) continue;
    for (let lx = 0; lx < pw; lx++) {
      const vx = px + lx;
      if (vx < 0 || vx >= viewWidth) continue;
      const sOffset = (ly * pw + lx) * 4;
      const dOffset = (vy * viewWidth + vx) * 4;
      blendOverLinear(rgba, dOffset, placedRgba[sOffset]!, placedRgba[sOffset + 1]!, placedRgba[sOffset + 2]!, placedRgba[sOffset + 3]!);
    }
  }

  return { width: viewWidth, height: viewHeight, rgba };
}
