/**
 * Builds native, 100% live-layered editor `Document`s for each calendar page:
 *   - Vector paper background carrying the calendar page identity shape id
 *   - Native `photo-frame-*` vector clipping shape + clipped raster photo layer
 *   - Vector hairlines, own-day coral dots, and grouped desk fold guide
 *   - Live `TextContent` layers organized into clean layer groups
 *
 * Also handles bounded-resolution photo decoding (with HEIC/TIFF fallback via
 * the editor's image decoder), off-main-thread preview thumbnail & focal-point
 * preparation, live crop-focus extraction, and custom-edit detection.
 */

import type { PixelBuffer } from '@/lib/export/exportFormats';
import {
  coveringPlacement,
  isPhotoFrame,
  newPhotoFrameShapeId,
  photoFrameBox,
  photoInFrame,
} from '@/lib/layer/photoFrame';
import { calendarBackgroundShapeId } from '@/lib/shell/calendarState';
import { measureTextInkBounds, renderTextToPixels } from '@/lib/text/text';
import { planPointTextSourceV1 } from '@/lib/text/pointTextSourcePlan';
import { drawnOnPhoto, planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import {
  createGroupLayer,
  createId,
  createRasterLayer,
  layerSourceSize,
  type BlendIf,
  type Layer,
  type LayerStyle,
  type TextContent,
} from '@/model/Layer';
import type { MaskProperties } from '@/lib/layer/maskProperties';
import type { BlendMode, Point, Size } from '@/model/types';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  validateVectorContent,
  type VectorShape,
} from '@/model/VectorContent';

import {
  compositeCalendarLayersAsync,
  detectPhotoFocalPointAsync,
} from './calendarWorkerClient';
import {
  computeCalendarPageLayout,
  type CalendarPageLayout,
  type CalendarTextSpec,
} from './calendarLayout';
import type { CalendarSpec } from './calendarTypes';
import { CENTER_FOCUS } from './photoFocalPoint';

export interface PreservedCalendarPhotoStyle {
  readonly effects: readonly AdjustmentNode[];
  readonly opacity: number;
  readonly blendMode: BlendMode;
  readonly styles?: readonly LayerStyle[];
  readonly blendIf?: BlendIf;
  readonly hasMask?: boolean;
  readonly maskEnabled?: boolean;
  readonly maskLinked?: boolean;
  readonly maskProperties?: MaskProperties;
  readonly maskPixels?: PixelBuffer;
}

export interface CalendarPagePhotoSource {
  readonly name: string;
  readonly pixels: PixelBuffer;
  readonly focus: Point;
  /** Optional preserved photo adjustments/blend/opacity/styles/mask when re-applying a design across pages. */
  readonly preservedStyle?: PreservedCalendarPhotoStyle;
}

export interface BuiltCalendarPage {
  readonly layout: CalendarPageLayout;
  readonly document: Document;
  readonly composite: PixelBuffer;
  readonly layerPixels: ReadonlyMap<string, PixelBuffer>;
  readonly maskPixels: ReadonlyMap<string, PixelBuffer>;
}

export type CalendarCompositeRenderer = (params: {
  readonly document: Document;
  readonly layerPixels: ReadonlyMap<string, PixelBuffer>;
  readonly maskPixels: ReadonlyMap<string, PixelBuffer>;
  readonly signal?: AbortSignal;
}) => Promise<PixelBuffer | null>;

const MAX_SHAPE_TEXTURE = 8192;
const PREVIEW_MAX_EDGE = 640;
const FOCAL_MAX_EDGE = 96;
/** Minimum long-edge decode floor (capped at source size) so switching from Desk/Poster to Strip or A3 stays sharp. */
export const CALENDAR_PHOTO_MIN_LONG_EDGE = 3000;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** True when any visible layer requires the real WebGL2 Compositor (adjustments, blend modes, styles, or masks). */
export function documentNeedsRealCompositor(document: Document): boolean {
  return document.layers.some((layer) => {
    if (!layer.visible || layer.opacity <= 0) return false;
    if (layer.type === 'adjustment') return true;
    if (layer.effects.length > 0) return true;
    if (layer.blendMode !== 'normal' && layer.blendMode !== 'pass-through') return true;
    if (layer.styles && layer.styles.length > 0) return true;
    if (layer.hasMask && layer.maskEnabled) return true;
    if (layer.blendIf) return true;
    return false;
  });
}

function buildVectorLayer(
  documentWidth: number,
  documentHeight: number,
  name: string,
  parentId: string | null,
  shapes: readonly VectorShape[],
  fullCanvas = false,
): { readonly layer: Layer; readonly pixels: PixelBuffer } {
  const vector = validateVectorContent({ shapes: [...shapes] })!;
  const base = createRasterLayer({ name, width: documentWidth, height: documentHeight, parentId });
  const layer = fullCanvas
    ? { ...base, vector }
    : planNewShapeLayer(base, vector, MAX_SHAPE_TEXTURE);
  const { w, h } = layerSourceSize(layer);
  const rendered = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, w, h);
  return {
    layer,
    pixels: { width: w, height: h, data: new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength) },
  };
}

function buildTextLayer(
  documentWidth: number,
  documentHeight: number,
  spec: CalendarTextSpec,
  parentId: string | null,
): { readonly layer: Layer; readonly pixels: PixelBuffer } {
  const text: TextContent = {
    content: spec.content,
    fontFamily: spec.fontFamily,
    fontSize: spec.fontSize,
    color: spec.color,
    align: spec.align,
    bold: spec.fontWeight >= 600,
    italic: Boolean(spec.italic),
    fontWeight: spec.fontWeight,
    letterSpacing: spec.letterSpacing,
    lineHeight: spec.lineHeight,
    x: spec.x,
    y: spec.y,
    ...(spec.boxWidth !== undefined ? { boxWidth: spec.boxWidth } : {}),
    ...(spec.boxHeight !== undefined ? { boxHeight: spec.boxHeight } : {}),
    ...(spec.overflow ? { overflow: spec.overflow } : {}),
    ...(spec.caps && spec.caps !== 'none' ? { caps: spec.caps } : {}),
    ...(spec.runs && spec.runs.length > 0 ? { runs: spec.runs } : {}),
  };

  // Plan tight ink bounds at rotation 0 first so `planPointTextSourceV1` keeps
  // the exact (x, y) position, then apply any 180° rotation around the text box's own center.
  const base = createRasterLayer({
    name: spec.name,
    width: documentWidth,
    height: documentHeight,
    parentId,
    rotation: 0,
  });

  let layer: Layer = { ...base, text };
  if (typeof document !== 'undefined') {
    const ink = measureTextInkBounds(text);
    const plan = planPointTextSourceV1(base, text, ink);
    if (plan.kind === 'resize' || plan.kind === 'fit') {
      layer = plan.layer;
    }
  }
  if (spec.rotation) {
    layer = { ...layer, rotation: spec.rotation };
  }

  const { w, h } = layerSourceSize(layer);
  const rendered = typeof document !== 'undefined' && layer.text
    ? renderTextToPixels(layer.text, w, h)
    : new Uint8Array(w * h * 4);
  return {
    layer,
    pixels: { width: w, height: h, data: new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength) },
  };
}

/**
 * Computes the decode target dimensions for a calendar photo. Keeps at least
 * `minLongEdge` (default 3000 px, never upscaling beyond natural size) so
 * photos created on compact layouts (Desk tent, Year poster) stay sharp when
 * switched later to Photo & strip or A3.
 */
export function calendarPhotoTargetDimensions(
  naturalW: number,
  naturalH: number,
  frame: { readonly w: number; readonly h: number },
  minLongEdge = CALENDAR_PHOTO_MIN_LONG_EDGE,
): Size {
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);
  const coverScale = 1.15 * Math.max(frame.w / safeW, frame.h / safeH);
  const floorScale = minLongEdge / Math.max(safeW, safeH);
  const scale = Math.min(1, Math.max(coverScale, floorScale));
  return {
    w: Math.max(1, Math.round(safeW * scale)),
    h: Math.max(1, Math.round(safeH * scale)),
  };
}

function resizeRgbaPixelsBilinear(src: PixelBuffer, targetW: number, targetH: number): PixelBuffer {
  if (src.width === targetW && src.height === targetH) return src;
  const out = new Uint8Array(targetW * targetH * 4);
  const invX = src.width / targetW;
  const invY = src.height / targetH;
  const data = src.data;
  const sw = src.width;
  const sh = src.height;

  for (let y = 0; y < targetH; y += 1) {
    const sy = (y + 0.5) * invY - 0.5;
    const sy0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const sy1 = Math.min(sh - 1, sy0 + 1);
    const fy = Math.max(0, Math.min(1, sy - sy0));
    for (let x = 0; x < targetW; x += 1) {
      const sx = (x + 0.5) * invX - 0.5;
      const sx0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const sx1 = Math.min(sw - 1, sx0 + 1);
      const fx = Math.max(0, Math.min(1, sx - sx0));

      const i00 = (sy0 * sw + sx0) * 4;
      const i10 = (sy0 * sw + sx1) * 4;
      const i01 = (sy1 * sw + sx0) * 4;
      const i11 = (sy1 * sw + sx1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const di = (y * targetW + x) * 4;

      for (let c = 0; c < 4; c += 1) {
        out[di + c] = Math.round(
          (data[i00 + c] ?? 0) * w00
          + (data[i10 + c] ?? 0) * w10
          + (data[i01 + c] ?? 0) * w01
          + (data[i11 + c] ?? 0) * w11,
        );
      }
    }
  }
  return { width: targetW, height: targetH, data: out };
}

function drawBitmapToPixelBuffer(source: CanvasImageSource, targetW: number, targetH: number): PixelBuffer | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const { data } = ctx.getImageData(0, 0, targetW, targetH);
    return { width: targetW, height: targetH, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const { data } = ctx.getImageData(0, 0, targetW, targetH);
    canvas.width = 0;
    canvas.height = 0;
    return { width: targetW, height: targetH, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }
  return null;
}

function closeTexSource(source: TexImageSource | null | undefined): void {
  if (source && typeof (source as ImageBitmap).close === 'function') {
    try { (source as ImageBitmap).close(); } catch { /* Already closed. */ }
  }
}

function toNamedFile(blob: Blob, fallbackName = 'photo'): File {
  return blob instanceof File ? blob : new File([blob], fallbackName, { type: blob.type || 'application/octet-stream' });
}

async function decodeWithAppFallback(
  blob: Blob,
  maxEdge: number,
  signal?: AbortSignal,
): Promise<{ readonly natural: Size; readonly pixels: PixelBuffer | null; readonly bitmap: TexImageSource | null }> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const file = toNamedFile(blob);

  // In Node/non-DOM environments where `ImageData` is absent, decode TIFF directly without constructing ImageData.
  if (typeof ImageData === 'undefined') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const looksTiff = bytes.byteLength >= 4 && (
      (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00)
      || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
    );
    if (looksTiff) {
      const { decodeTiff } = await import('@/lib/image/tiffDecoder');
      const decoded = decodeTiff(bytes);
      return {
        natural: { w: decoded.width, h: decoded.height },
        pixels: { width: decoded.width, height: decoded.height, data: decoded.data },
        bitmap: null,
      };
    }
    return { natural: { w: 1, h: 1 }, pixels: null, bitmap: null };
  }

  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(file, { maxTextureSize: maxEdge }, 'place');
  if (signal?.aborted) {
    closeTexSource(opened.bitmap);
    throw new DOMException('Cancelled', 'AbortError');
  }
  const natural: Size = { w: Math.max(1, opened.originalWidth), h: Math.max(1, opened.originalHeight) };
  if (opened.pixels) {
    closeTexSource(opened.bitmap);
    return { natural, pixels: opened.pixels, bitmap: null };
  }
  if (opened.bitmap instanceof ImageData) {
    const { width, height, data } = opened.bitmap;
    return {
      natural,
      pixels: { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) },
      bitmap: null,
    };
  }
  return { natural, pixels: null, bitmap: opened.bitmap };
}

/**
 * Decodes an image `File` / `Blob` off the main thread into an RGBA8 `PixelBuffer`
 * fitted with ample headroom (`CALENDAR_PHOTO_MIN_LONG_EDGE` floor so switching
 * from Desk/Poster to Strip or A3 never blurs). Falls back to the app's own
 * image decoder (`openImageFile`) for HEIC/HEIF and TIFF files.
 */
export async function decodeFittedCalendarPhoto(
  file: Blob,
  frame: { readonly w: number; readonly h: number },
  signal?: AbortSignal,
  minLongEdge = CALENDAR_PHOTO_MIN_LONG_EDGE,
): Promise<PixelBuffer | null> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  // Fast path: native browser bitmap decode (JPEG, PNG, WebP, AVIF, Safari HEIC).
  if (typeof createImageBitmap === 'function') {
    let probe: ImageBitmap | null = null;
    let resized: ImageBitmap | null = null;
    try {
      probe = await createImageBitmap(file);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const target = calendarPhotoTargetDimensions(probe.width, probe.height, frame, minLongEdge);
      const shrinkRatio = Math.max(target.w / Math.max(1, probe.width), target.h / Math.max(1, probe.height));
      resized = shrinkRatio < 0.96
        ? await createImageBitmap(probe, { resizeWidth: target.w, resizeHeight: target.h, resizeQuality: 'high' })
        : probe;
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const result = drawBitmapToPixelBuffer(resized, target.w, target.h);
      if (result) return result;
    } catch (error) {
      if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      // Fall through to app's HEIC/TIFF decoder below.
    } finally {
      if (resized && resized !== probe) resized.close();
      probe?.close();
    }
  }

  // Fallback path: HEIC/HEIF/TIFF via the editor's own decoder (`open.ts`).
  const decoded = await decodeWithAppFallback(file, Math.max(minLongEdge, frame.w, frame.h, 4096), signal);
  try {
    const target = calendarPhotoTargetDimensions(decoded.natural.w, decoded.natural.h, frame, minLongEdge);
    if (decoded.pixels) {
      return resizeRgbaPixelsBilinear(decoded.pixels, target.w, target.h);
    }
    if (decoded.bitmap && !(typeof ImageData !== 'undefined' && decoded.bitmap instanceof ImageData)) {
      return drawBitmapToPixelBuffer(decoded.bitmap as CanvasImageSource, target.w, target.h);
    }
    return null;
  } finally {
    closeTexSource(decoded.bitmap);
  }
}

export interface PreparedCalendarPhotoPreview {
  readonly url: string | null;
  readonly size?: Size;
  readonly focus: Point;
}

async function encodePreviewUrlFromCanvasSource(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  signal?: AbortSignal,
): Promise<{ readonly url: string | null; readonly focalRgba: { readonly rgba: Uint8ClampedArray; readonly w: number; readonly h: number } | null }> {
  const previewScale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(1, naturalW, naturalH));
  const pw = Math.max(1, Math.round(naturalW * previewScale));
  const ph = Math.max(1, Math.round(naturalH * previewScale));

  const focalScale = Math.min(1, FOCAL_MAX_EDGE / Math.max(1, naturalW, naturalH));
  const fw = Math.max(4, Math.round(naturalW * focalScale));
  const fh = Math.max(4, Math.round(naturalH * focalScale));

  let url: string | null = null;
  let focalRgba: { readonly rgba: Uint8ClampedArray; readonly w: number; readonly h: number } | null = null;

  if (typeof OffscreenCanvas !== 'undefined') {
    const pCanvas = new OffscreenCanvas(pw, ph);
    const pCtx = pCanvas.getContext('2d');
    if (pCtx) {
      pCtx.drawImage(source, 0, 0, pw, ph);
      const blob = await pCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      if (!signal?.aborted) url = URL.createObjectURL(blob);
    }
    const fCanvas = new OffscreenCanvas(fw, fh);
    const fCtx = fCanvas.getContext('2d', { willReadFrequently: true });
    if (fCtx) {
      fCtx.drawImage(source, 0, 0, fw, fh);
      const { data } = fCtx.getImageData(0, 0, fw, fh);
      focalRgba = { rgba: data, w: fw, h: fh };
    }
    return { url, focalRgba };
  }

  if (typeof document !== 'undefined') {
    const pCanvas = document.createElement('canvas');
    pCanvas.width = pw;
    pCanvas.height = ph;
    const pCtx = pCanvas.getContext('2d');
    if (pCtx) {
      pCtx.drawImage(source, 0, 0, pw, ph);
      const blob = await new Promise<Blob | null>((resolve) => pCanvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (blob && !signal?.aborted) url = URL.createObjectURL(blob);
    }
    pCanvas.width = 0;
    pCanvas.height = 0;

    const fCanvas = document.createElement('canvas');
    fCanvas.width = fw;
    fCanvas.height = fh;
    const fCtx = fCanvas.getContext('2d');
    if (fCtx) {
      fCtx.drawImage(source, 0, 0, fw, fh);
      const { data } = fCtx.getImageData(0, 0, fw, fh);
      focalRgba = { rgba: data, w: fw, h: fh };
    }
    fCanvas.width = 0;
    fCanvas.height = 0;
  }

  return { url, focalRgba };
}

/**
 * Generates a downsampled <= 640 px preview URL (so 13 × 24 MP photos never sit
 * full-size in DOM memory), reads natural dimensions, and runs perceptual focal-point
 * analysis inside `calendarRender.worker.ts`. Supports HEIC and TIFF via `open.ts`.
 */
export async function prepareCalendarPhotoPreview(
  file: File,
  signal?: AbortSignal,
): Promise<PreparedCalendarPhotoPreview> {
  if (signal?.aborted) return { url: null, focus: CENTER_FOCUS };

  // Fast path: native browser ImageBitmap.
  if (typeof createImageBitmap === 'function') {
    let probe: ImageBitmap | null = null;
    try {
      probe = await createImageBitmap(file);
      if (signal?.aborted) return { url: null, focus: CENTER_FOCUS };
      const size: Size = { w: Math.max(1, probe.width), h: Math.max(1, probe.height) };
      const { url, focalRgba } = await encodePreviewUrlFromCanvasSource(probe, size.w, size.h, signal);
      probe.close();
      probe = null;
      const focus = focalRgba && !signal?.aborted
        ? await detectPhotoFocalPointAsync(focalRgba.rgba, focalRgba.w, focalRgba.h, signal).catch(() => CENTER_FOCUS)
        : CENTER_FOCUS;
      return { url, size, focus };
    } catch {
      probe?.close();
      probe = null;
      // Fall through to HEIC/TIFF decoder.
    }
  }

  // Fallback path: HEIC/HEIF/TIFF via the editor's own decoder.
  try {
    const decoded = await decodeWithAppFallback(file, 2048, signal);
    try {
      if (signal?.aborted) return { url: null, focus: CENTER_FOCUS };
      if (decoded.pixels) {
        const focalScale = Math.min(1, FOCAL_MAX_EDGE / Math.max(1, decoded.pixels.width, decoded.pixels.height));
        const fw = Math.max(4, Math.round(decoded.pixels.width * focalScale));
        const fh = Math.max(4, Math.round(decoded.pixels.height * focalScale));
        const small = resizeRgbaPixelsBilinear(decoded.pixels, fw, fh);
        const focus = await detectPhotoFocalPointAsync(
          new Uint8ClampedArray(small.data.buffer, small.data.byteOffset, small.data.byteLength),
          fw,
          fh,
          signal,
        ).catch(() => CENTER_FOCUS);

        // Render downsampled 640 px preview blob URL when canvas is available.
        let url: string | null = null;
        if (typeof ImageData !== 'undefined') {
          const previewScale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(1, decoded.pixels.width, decoded.pixels.height));
          const pw = Math.max(1, Math.round(decoded.pixels.width * previewScale));
          const ph = Math.max(1, Math.round(decoded.pixels.height * previewScale));
          const prevPixels = resizeRgbaPixelsBilinear(decoded.pixels, pw, ph);
          const imgData = new ImageData(new Uint8ClampedArray(prevPixels.data), pw, ph);
          if (typeof OffscreenCanvas !== 'undefined') {
            const canvas = new OffscreenCanvas(pw, ph);
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.putImageData(imgData, 0, 0);
              const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
              if (!signal?.aborted) url = URL.createObjectURL(blob);
            }
          } else if (typeof document !== 'undefined') {
            const canvas = document.createElement('canvas');
            canvas.width = pw;
            canvas.height = ph;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.putImageData(imgData, 0, 0);
              const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
              if (blob && !signal?.aborted) url = URL.createObjectURL(blob);
            }
            canvas.width = 0;
            canvas.height = 0;
          }
        }
        return { url, size: decoded.natural, focus };
      }
      if (decoded.bitmap && !(typeof ImageData !== 'undefined' && decoded.bitmap instanceof ImageData)) {
        const { url, focalRgba } = await encodePreviewUrlFromCanvasSource(
          decoded.bitmap as CanvasImageSource,
          decoded.natural.w,
          decoded.natural.h,
          signal,
        );
        const focus = focalRgba && !signal?.aborted
          ? await detectPhotoFocalPointAsync(focalRgba.rgba, focalRgba.w, focalRgba.h, signal).catch(() => CENTER_FOCUS)
          : CENTER_FOCUS;
        return { url, size: decoded.natural, focus };
      }
    } finally {
      closeTexSource(decoded.bitmap);
    }
  } catch {
    // Corrupt or unsupported image — leave preview empty rather than throwing.
  }

  return { url: null, focus: CENTER_FOCUS };
}

/**
 * Extracts the clipped photo layer (if any) from an existing calendar page so a
 * design change across all pages preserves the person's photo pixels & adjustments.
 */
export function findCalendarPhotoLayer(document: Document): Layer | null {
  const frame = document.layers.find(isPhotoFrame);
  if (frame) {
    const inside = photoInFrame(document.layers, frame);
    if (inside) return inside;
  }
  return document.layers.find((layer) => layer.type === 'raster' && !layer.vector && !layer.text) ?? null;
}

/**
 * Derives the normalized crop focus `(x, y)` in `[0, 1]` directly from the photo
 * layer's live placement inside its `Photo Frame`, so in-canvas reframing survives
 * "Apply to all pages" instead of reverting to stale localStorage coordinates.
 */
export function extractCalendarPhotoFocus(document: Document, fallbackFocus: Point = CENTER_FOCUS): Point {
  const frame = document.layers.find(isPhotoFrame);
  const photo = findCalendarPhotoLayer(document);
  if (!frame || !photo) return fallbackFocus;
  const frameBox = photoFrameBox(frame);
  const spareX = photo.size.w - frameBox.w;
  const spareY = photo.size.h - frameBox.h;
  return {
    x: spareX > 0.5 ? clamp01((frameBox.x - photo.offset.x) / spareX) : fallbackFocus.x,
    y: spareY > 0.5 ? clamp01((frameBox.y - photo.offset.y) / spareY) : fallbackFocus.y,
  };
}

/**
 * Detects whether a saved calendar page has custom edits beyond the photo itself
 * (edited text, added layers, paint layers, adjustment layers, or non-photo masks)
 * that rebuilding the page for a new design would overwrite.
 */
export function detectCalendarPageCustomEdits(
  document: Document,
  spec: CalendarSpec,
  pageIndex: number,
): boolean {
  const expected = computeCalendarPageLayout(spec, pageIndex);
  const photoLayer = findCalendarPhotoLayer(document);
  const frameLayer = document.layers.find(isPhotoFrame) ?? null;

  // Any adjustment layer or extra raster layer beyond Paper / Frame / Photo / Rules / Fold / Dots / Texts.
  const expectedTextContents = new Map<string, number>();
  for (const t of expected.texts) {
    expectedTextContents.set(t.content, (expectedTextContents.get(t.content) ?? 0) + 1);
  }

  let textCount = 0;
  for (const layer of document.layers) {
    if (layer.type === 'adjustment') return true;
    if (layer.type === 'group') continue;
    if (layer.id === photoLayer?.id) continue;
    if (layer.id === frameLayer?.id) {
      if (layer.hasMask) return true;
      continue;
    }
    if (layer.hasMask) return true;
    if (layer.text) {
      textCount += 1;
      const remaining = expectedTextContents.get(layer.text.content) ?? 0;
      if (remaining <= 0) return true;
      expectedTextContents.set(layer.text.content, remaining - 1);
      continue;
    }
    if (layer.vector) {
      const firstId = layer.vector.shapes[0]?.id ?? '';
      const isGenerated = firstId.startsWith('calendar-bg-')
        || firstId.startsWith('cal-rule-')
        || firstId.startsWith('cal-fold-')
        || firstId.startsWith('cal-dot-');
      if (!isGenerated) return true;
      continue;
    }
    // Any other plain raster layer (e.g. painted layer or placed graphic).
    return true;
  }

  return textCount !== expected.texts.length;
}

/**
 * Builds one complete, live-layered calendar page `Document` along with every
 * layer's raster buffer, optional masks, and its linear-light flattened composite.
 */
export async function buildCalendarPageDocument(params: {
  readonly calendarId: string;
  readonly spec: CalendarSpec;
  readonly pageIndex: number;
  readonly photo: CalendarPagePhotoSource | null;
  readonly dpiOverride?: number;
  readonly signal?: AbortSignal;
  readonly onLayerProgress?: (completed: number, total: number) => void;
  readonly renderComposite?: CalendarCompositeRenderer;
}): Promise<BuiltCalendarPage> {
  const { calendarId, spec, pageIndex, photo, dpiOverride, signal, onLayerProgress, renderComposite } = params;
  const layout = computeCalendarPageLayout(spec, pageIndex, dpiOverride);
  const { width, height, dpi, photoFrame } = layout;

  const layers: Layer[] = [];
  const layerPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  // 1. Paper background layer — carries the calendar page identity shape id.
  const paperShape: VectorShape = {
    id: calendarBackgroundShapeId(calendarId, pageIndex),
    path: shapePathFromRect('rect', { x: 0, y: 0, w: width, h: height }),
    fill: createVectorFill({ color: layout.paperColor }),
    stroke: createVectorStroke(),
  };
  const paperLayer = buildVectorLayer(width, height, 'Paper', null, [paperShape], true);
  layers.push(paperLayer.layer);
  layerPixels.set(paperLayer.layer.id, paperLayer.pixels);

  // 2. Native photo frame (shape layer) + clipped raster photo layer.
  // Use `layout.paperColor` under photos so antialiased frame edges never bleed a white halo on dark paper.
  const frameShape: VectorShape = {
    id: newPhotoFrameShapeId(),
    path: shapePathFromRect('rect', photoFrame),
    fill: createVectorFill({ color: photo ? layout.paperColor : spec.colors.rule }),
    stroke: createVectorStroke(),
  };
  const frameLayer = buildVectorLayer(width, height, 'Photo Frame', null, [frameShape], false);
  layers.push(frameLayer.layer);
  layerPixels.set(frameLayer.layer.id, frameLayer.pixels);

  let activeLayerId = frameLayer.layer.id;
  if (photo) {
    const placement = coveringPlacement(
      { w: photo.pixels.width, h: photo.pixels.height },
      photoFrame,
      photo.focus,
    );
    const style = photo.preservedStyle;
    const keepMask = Boolean(
      style?.hasMask
      && style.maskPixels
      && style.maskPixels.width === photo.pixels.width
      && style.maskPixels.height === photo.pixels.height,
    );
    const basePhotoLayer = createRasterLayer({
      name: photo.name.replace(/\.[^.]+$/u, '') || 'Photo',
      width: placement.size.w,
      height: placement.size.h,
      clipToBelow: true,
      offset: placement.offset,
      sourceSize: { w: photo.pixels.width, h: photo.pixels.height },
      ...(style
        ? {
            opacity: style.opacity,
            blendMode: style.blendMode,
            ...(style.blendIf ? { blendIf: style.blendIf } : {}),
            ...(keepMask
              ? {
                  hasMask: true,
                  maskEnabled: style.maskEnabled ?? true,
                  maskLinked: style.maskLinked ?? true,
                }
              : {}),
          }
        : {}),
    });
    // `createRasterLayer` initializes `effects: []` and `styles: []`; attach preserved adjustments, styles, and mask properties explicitly.
    const photoLayer: Layer = style
      ? {
          ...basePhotoLayer,
          effects: style.effects.map((effect) => ({ ...effect, id: createId('effect') })),
          ...(style.styles && style.styles.length > 0 ? { styles: style.styles.map((s) => ({ ...s })) } : {}),
          ...(keepMask && style.maskProperties ? { maskProperties: { ...style.maskProperties } } : {}),
        }
      : basePhotoLayer;
    layers.push(photoLayer);
    layerPixels.set(photoLayer.id, photo.pixels);
    if (keepMask && style?.maskPixels) {
      maskPixels.set(photoLayer.id, style.maskPixels);
    }
    activeLayerId = photoLayer.id;
  }

  // 3. Vector rules (hairlines & grouped desk fold guide) and own-day coral dots.
  const standardRules = layout.rules.filter((r) => !r.isFoldGuide);
  const foldRules = layout.rules.filter((r) => r.isFoldGuide);

  if (standardRules.length > 0) {
    const shapes: VectorShape[] = standardRules.map((rule) => ({
      id: createId('cal-rule'),
      path: shapePathFromRect('line', { x: rule.x1, y: rule.y1, w: rule.x2 - rule.x1, h: rule.y2 - rule.y1 }),
      fill: createVectorFill({ enabled: false }),
      stroke: createVectorStroke({
        enabled: true,
        color: rule.color,
        width: rule.width,
        cap: 'butt',
        ...(rule.dash ? { dash: { pattern: [...rule.dash], offset: 0 } } : {}),
      }),
    }));
    const ruleLayer = buildVectorLayer(width, height, 'Grid Rules', null, shapes, false);
    layers.push(ruleLayer.layer);
    layerPixels.set(ruleLayer.layer.id, ruleLayer.pixels);
  }

  let foldGroupId: string | null = null;
  if (foldRules.length > 0) {
    const foldGroup = createGroupLayer({ name: 'Fold Guide', width, height, collapsed: true });
    layers.push(foldGroup);
    foldGroupId = foldGroup.id;

    const shapes: VectorShape[] = foldRules.map((rule) => ({
      id: createId('cal-fold'),
      path: shapePathFromRect('line', { x: rule.x1, y: rule.y1, w: rule.x2 - rule.x1, h: rule.y2 - rule.y1 }),
      fill: createVectorFill({ enabled: false }),
      stroke: createVectorStroke({
        enabled: true,
        color: rule.color,
        width: rule.width,
        cap: 'butt',
        ...(rule.dash ? { dash: { pattern: [...rule.dash], offset: 0 } } : {}),
      }),
    }));
    const foldLayer = buildVectorLayer(width, height, 'Fold Line', foldGroupId, shapes, false);
    layers.push(foldLayer.layer);
    layerPixels.set(foldLayer.layer.id, foldLayer.pixels);
  }

  if (layout.dots.length > 0) {
    const shapes: VectorShape[] = layout.dots.map((dot) => ({
      id: createId('cal-dot'),
      path: shapePathFromRect('ellipse', {
        x: dot.cx - dot.radius,
        y: dot.cy - dot.radius,
        w: dot.radius * 2,
        h: dot.radius * 2,
      }),
      fill: createVectorFill({ enabled: true, color: dot.color }),
      stroke: createVectorStroke(),
    }));
    const dotLayer = buildVectorLayer(width, height, 'Day Markers', null, shapes, false);
    layers.push(dotLayer.layer);
    layerPixels.set(dotLayer.layer.id, dotLayer.pixels);
  }

  // 4. Live editable text layers, cleanly grouped so the Layers panel stays calm.
  const groupNames: Record<Exclude<CalendarTextSpec['group'], 'header' | 'fold'>, string> = {
    days: 'Dates',
    annotations: 'Own Days & Holidays',
    back: 'Back Face',
  };
  const groupIds = new Map<CalendarTextSpec['group'], string | null>();
  if (foldGroupId) groupIds.set('fold', foldGroupId);

  const ensureGroup = (group: CalendarTextSpec['group']): string | null => {
    if (group === 'header') return null; // Keep Month & Year at top level for effortless selection.
    if (groupIds.has(group)) return groupIds.get(group)!;
    const name = group === 'fold' ? 'Fold Guide' : groupNames[group];
    const groupLayer = createGroupLayer({ name, width, height, collapsed: true });
    layers.push(groupLayer);
    groupIds.set(group, groupLayer.id);
    return groupLayer.id;
  };

  const totalTexts = layout.texts.length;
  for (let i = 0; i < totalTexts; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (i > 0 && i % 8 === 0) {
      onLayerProgress?.(i, totalTexts);
      await yieldToMain();
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    }
    const textSpec = layout.texts[i]!;
    const parentId = ensureGroup(textSpec.group);
    const built = buildTextLayer(width, height, textSpec, parentId);
    layers.push(built.layer);
    layerPixels.set(built.layer.id, built.pixels);
  }

  const document = createDocument({
    name: layout.title,
    width,
    height,
    dpi,
    layers,
    activeLayerId,
  });

  // Use the real WebGL2 Compositor when any layer carries adjustments, blend modes, styles, or masks.
  let composite: PixelBuffer | null = null;
  if (renderComposite && documentNeedsRealCompositor(document)) {
    composite = await renderComposite({ document, layerPixels, maskPixels, signal });
  }
  if (!composite) {
    // Omit the full-canvas solid Paper layer from worker postMessage: the compositor already fills `paperColor`.
    const omitPaper = new Set([paperLayer.layer.id]);
    composite = await compositeCalendarLayersAsync(
      width,
      height,
      layout.paperColor,
      document.layers,
      layerPixels,
      signal,
      omitPaper,
    );
  }

  return { layout, document, composite, layerPixels, maskPixels };
}
