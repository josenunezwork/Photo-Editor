import {
  BRAND_MARK_LEARN_MAX_EDGE,
  createBrandMarkLearner,
  encodeReplacementMarkPng,
  findBrandMark,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type BrandMarkBox,
  type BrandMarkRaster,
  type BrandMarkSet,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodReplacementMark,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { decodeGeneralImageBytes, yieldPixelSlice } from '@/lib/automation/generalImage/pixels';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Rect, Size } from '@/lib/marketplace/types';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { localThumbnailDataUrl, localThumbnailDataUrls } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import type { RgbaPixels } from './RgbaView';

const MARK_CACHE_LIMIT = 4;
const THUMB_READ_BATCH = 32;
const MAX_LOGO_UPLOAD_BYTES = 20 * 1024 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47] as const;
const ALLOWED_LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_LOGO_EXT = /\.(png|jpe?g|webp)$/i;
const LIMIT_KB = Math.floor(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes / 1024);

const thumbnailMarkCache = new Map<string, BrandMarkSet>();

function refsCacheKey(refs: readonly LibraryDocumentRef[]): string {
  return refs
    .map(ref => `${ref.id}@${ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : (ref.revisionAtAdd ?? 0)}:${ref.thumbnail ?? ''}`)
    .join('|');
}

function blobFromDataUrl(dataUrl: string): Blob | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  if (!header.includes(';base64')) return null;
  const mime = header.slice('data:'.length, header.indexOf(';')) || 'image/png';
  try {
    const binary = atob(dataUrl.slice(comma + 1).replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

async function decodeBitmapToRgba(blob: Blob, maxEdge?: number): Promise<BrandMarkRaster | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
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

async function decodeDataUrlRgba(dataUrl: string | null): Promise<BrandMarkRaster | null> {
  if (!dataUrl) return null;
  const blob = blobFromDataUrl(dataUrl);
  if (!blob) return null;
  const decoded = await decodeBitmapToRgba(blob);
  return decoded && decoded.width >= 32 && decoded.height >= 32 ? decoded : null;
}

async function decodeProjectPhotoForBrandMarks(
  ref: LibraryDocumentRef,
  fallbackThumbUrl: string | null,
): Promise<BrandMarkRaster | null> {
  if (ref.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, BRAND_MARK_LEARN_MAX_EDGE);
    if (fitted && fitted.pixels.width >= 32 && fitted.pixels.height >= 32) {
      const { width, height, data } = fitted.pixels;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
  } else if (ref.source.kind === 'handle') {
    try {
      const granted = await ref.source.handle.queryPermission?.({ mode: 'read' }) === 'granted';
      if (granted) {
        const file = await ref.source.handle.getFile();
        const probed = await probeImageDimensionsFast(file).catch(() => null);
        if (!probed || probed.width * probed.height <= 64_000_000) {
          const decoded = await decodeBitmapToRgba(file, BRAND_MARK_LEARN_MAX_EDGE);
          if (decoded && decoded.width >= 32 && decoded.height >= 32) return decoded;
        }
      }
    } catch { /* Fall back to the stored thumbnail below. */ }
  }
  return decodeDataUrlRgba(fallbackThumbUrl);
}

/**
 * Learns repeating corner brand marks across project photos on this device using bounded fitted composites
 * (`<= BRAND_MARK_LEARN_MAX_EDGE`), falling back to CSP-safe thumbnail decoding without prompting for file access.
 */
export async function learnProjectThumbnailBrandMarks(
  refs: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
): Promise<BrandMarkSet | null> {
  if (refs.length === 0) return null;
  if (typeof createImageBitmap !== 'function' || (typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined')) {
    return null;
  }
  signal?.throwIfAborted();
  const bounded = refs.slice(0, MAX_PROJECT_METHOD_TARGETS);
  const key = refsCacheKey(bounded);
  const cached = thumbnailMarkCache.get(key);
  if (cached) return cached;

  const learner = createBrandMarkLearner();
  let unreadablePhotos = 0;
  let processed = 0;
  for (let offset = 0; offset < bounded.length; offset += THUMB_READ_BATCH) {
    signal?.throwIfAborted();
    const slice = bounded.slice(offset, offset + THUMB_READ_BATCH);
    const urls = await localThumbnailDataUrls(slice);
    signal?.throwIfAborted();
    for (let i = 0; i < slice.length; i++) {
      signal?.throwIfAborted();
      const raster = await decodeProjectPhotoForBrandMarks(slice[i]!, urls[i] ?? null);
      if (raster) learner.add(raster);
      else unreadablePhotos++;
      processed++;
      if (processed % 8 === 0) await yieldPixelSlice();
    }
  }
  signal?.throwIfAborted();
  const finished = learner.finish();
  const result = unreadablePhotos > 0 ? { ...finished, unreadablePhotos } : finished;
  if (thumbnailMarkCache.size >= MARK_CACHE_LIMIT) {
    const oldest = thumbnailMarkCache.keys().next().value;
    if (oldest !== undefined) thumbnailMarkCache.delete(oldest);
  }
  thumbnailMarkCache.set(key, result);
  return result;
}

export function clearThumbnailBrandMarkCache(): void {
  thumbnailMarkCache.clear();
}

export interface ReplacementMarkInsets {
  readonly insetX: number;
  readonly insetY: number;
  readonly separateAxes: boolean;
}

/**
 * Reads edge-distance fractions from a replacement mark.
 * Uses the single `inset` field present in the current recipe schema while supporting separate axes if added.
 */
export function readReplacementMarkInsets(mark: GeneralImageMethodReplacementMark): ReplacementMarkInsets {
  const fallback = mark.inset ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction;
  const extended = mark as GeneralImageMethodReplacementMark & { readonly insetX?: number; readonly insetY?: number };
  const hasSeparate = typeof extended.insetX === 'number' || typeof extended.insetY === 'number';
  return {
    insetX: typeof extended.insetX === 'number' ? extended.insetX : fallback,
    insetY: typeof extended.insetY === 'number' ? extended.insetY : fallback,
    separateAxes: hasSeparate,
  };
}

export function withReplacementMarkInset(
  mark: GeneralImageMethodReplacementMark,
  inset: number,
): GeneralImageMethodReplacementMark {
  const clamped = Math.max(0, Math.min(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction, Math.round(inset * 1000) / 1000));
  return { ...mark, inset: clamped };
}

export function replacementMarkPlacementBox(
  mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset'>,
  target: Size,
): Rect {
  const placedWidth = Math.max(4, Math.round(target.width * mark.size));
  const placedHeight = Math.max(4, Math.round(placedWidth * (mark.height / mark.width)));
  const insets = readReplacementMarkInsets(mark as GeneralImageMethodReplacementMark);
  const edge = Math.min(target.width, target.height);
  const insetX = Math.round(edge * insets.insetX);
  const insetY = Math.round(edge * insets.insetY);
  const x = mark.corner.endsWith('right') ? target.width - insetX - placedWidth : insetX;
  const y = mark.corner.startsWith('bottom') ? target.height - insetY - placedHeight : insetY;
  return { x, y, width: placedWidth, height: placedHeight };
}

export type ReplacementMarkPlacementIssue = 'too-tall' | 'out-of-bounds' | null;

export function replacementMarkPlacementIssue(
  mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset'>,
  target: Size,
): ReplacementMarkPlacementIssue {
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
    readonly size?: number;
    readonly inset?: number;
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
  const probed = await probeImageDimensionsFast(file).catch(() => null);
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

  let pixels: RgbaPixels | null = null;
  if (isPngBytes(bytes) && canDecodePngWithoutColorConversion(bytes)) {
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

  const size = options.size ?? defaultReplacementSizeForLogo(pixels.width, pixels.height, options.targetSize);
  try {
    const mark = await encodeReplacementMarkPng({
      width: pixels.width,
      height: pixels.height,
      rgba: pixels.rgba,
      corner: options.corner ?? 'bottom-right',
      size,
      inset: options.inset ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction,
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
  const byteLength = base64DecodedBytes(mark.pngBase64);
  if (!Number.isSafeInteger(byteLength) || byteLength < 33 || byteLength > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes) {
    return null;
  }
  const pngBytes = decodeGeneralImageBytes(mark.pngBase64, byteLength);
  if (!pngBytes) return null;
  try {
    const decoded = await decodePngPixels(pngBytes);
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

export interface SampleCornerPreviewSource {
  readonly pixels: RgbaPixels;
  readonly oldMarkBox: BrandMarkBox | null;
}

export async function loadSampleCornerPreviewSource(
  ref: LibraryDocumentRef | undefined,
  markSet: BrandMarkSet | null | undefined,
  signal?: AbortSignal,
): Promise<SampleCornerPreviewSource | null> {
  if (!ref) return null;
  const dataUrl = await localThumbnailDataUrl(ref);
  signal?.throwIfAborted();
  const pixels = await decodeProjectPhotoForBrandMarks(ref, dataUrl);
  signal?.throwIfAborted();
  if (!pixels) return null;
  const found = markSet?.templates.length ? findBrandMark(pixels, markSet) : null;
  return { pixels, oldMarkBox: found?.box ?? null };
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
 * Renders an exact 100% (1:1 output-pixel) corner preview of the replacement logo over one sample photo,
 * using linear-light compositing that matches `methodLocalRunner`.
 */
export function renderReplacementLogoCornerPreview(input: {
  readonly target: Size;
  readonly backgroundHex: string;
  readonly margin: number;
  readonly mark: Pick<GeneralImageMethodReplacementMark, 'width' | 'height' | 'corner' | 'size' | 'inset'>;
  readonly logoPixels: RgbaPixels;
  readonly sample?: SampleCornerPreviewSource | null;
}): RgbaPixels {
  const { target, backgroundHex, margin, mark, logoPixels, sample } = input;
  const bg = parseHexBackgroundColor(backgroundHex) ?? ([255, 255, 255] as const);
  const box = replacementMarkPlacementBox(mark, target);
  const insets = readReplacementMarkInsets(mark as GeneralImageMethodReplacementMark);
  const edge = Math.min(target.width, target.height);
  const padX = Math.round(edge * insets.insetX);
  const padY = Math.round(edge * insets.insetY);

  const viewWidth = Math.max(1, Math.min(target.width, Math.max(260, Math.min(480, box.width + padX + 36))));
  const viewHeight = Math.max(1, Math.min(target.height, Math.max(130, Math.min(260, box.height + padY + 36))));
  const viewX = mark.corner.endsWith('right') ? target.width - viewWidth : 0;
  const viewY = mark.corner.startsWith('bottom') ? target.height - viewHeight : 0;

  const rgba = new Uint8Array(viewWidth * viewHeight * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = bg[0];
    rgba[i + 1] = bg[1];
    rgba[i + 2] = bg[2];
    rgba[i + 3] = 255;
  }

  if (sample) {
    const { pixels: sp, oldMarkBox } = sample;
    const innerW = Math.max(1, target.width * (1 - 2 * margin));
    const innerH = Math.max(1, target.height * (1 - 2 * margin));
    const scale = Math.min(innerW / sp.width, innerH / sp.height);
    const drawW = sp.width * scale;
    const drawH = sp.height * scale;
    const ox = (target.width - drawW) / 2;
    const oy = (target.height - drawH) / 2;
    const maskPad = 2;
    for (let vy = 0; vy < viewHeight; vy++) {
      const sy = Math.floor((viewY + vy - oy) / scale);
      if (sy < 0 || sy >= sp.height) continue;
      for (let vx = 0; vx < viewWidth; vx++) {
        const sx = Math.floor((viewX + vx - ox) / scale);
        if (sx < 0 || sx >= sp.width) continue;
        if (oldMarkBox
          && sx >= oldMarkBox.x - maskPad && sx < oldMarkBox.x + oldMarkBox.width + maskPad
          && sy >= oldMarkBox.y - maskPad && sy < oldMarkBox.y + oldMarkBox.height + maskPad) {
          continue;
        }
        const sOffset = (sy * sp.width + sx) * 4;
        const dOffset = (vy * viewWidth + vx) * 4;
        blendOverLinear(rgba, dOffset, sp.rgba[sOffset]!, sp.rgba[sOffset + 1]!, sp.rgba[sOffset + 2]!, sp.rgba[sOffset + 3]!);
      }
    }
  }

  const placedRgba = resampleLinearStraightRgba(logoPixels.rgba, logoPixels.width, logoPixels.height, box.width, box.height);
  for (let ly = 0; ly < box.height; ly++) {
    const vy = box.y + ly - viewY;
    if (vy < 0 || vy >= viewHeight) continue;
    for (let lx = 0; lx < box.width; lx++) {
      const vx = box.x + lx - viewX;
      if (vx < 0 || vx >= viewWidth) continue;
      const sOffset = (ly * box.width + lx) * 4;
      const dOffset = (vy * viewWidth + vx) * 4;
      blendOverLinear(rgba, dOffset, placedRgba[sOffset]!, placedRgba[sOffset + 1]!, placedRgba[sOffset + 2]!, placedRgba[sOffset + 3]!);
    }
  }

  return { width: viewWidth, height: viewHeight, rgba };
}
