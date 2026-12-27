/**
 * Calendar focal-point & EXIF slot assignment, bounded photo decode (via
 * `createImageBitmap` + `openImageFile` + `resizeExportPixels`), live-layer
 * `Document` builder, and multi-page print-shop PDF assembly (`encodePhotoPdf` / `encodePdfPages`).
 */

import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { encodePdfPages, encodePhotoPdf, type PdfImage, type PdfPhotoPage } from '@/lib/export/pdf';
import { pdfProductionGeometryV1 } from '@/lib/export/pdfProductionGeometry';
import { MM_PER_INCH } from '@/lib/export/printLayout';
import { resizeExportPixels } from '@/lib/export/resize';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import type { MaskProperties } from '@/lib/layer/maskProperties';
import { coveringPlacement, isPhotoFrame, newPhotoFrameShapeId, photoFrameBox, photoInFrame } from '@/lib/layer/photoFrame';
import { calendarBackgroundShapeId } from '@/lib/shell/calendarState';
import { planPointTextSourceV1 } from '@/lib/text/pointTextSourcePlan';
import { measureTextInkBounds, renderTextToPixels } from '@/lib/text/text';
import { drawnOnPhoto, planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, layerSourceSize, type BlendIf, type Layer, type LayerStyle, type TextContent } from '@/model/Layer';
import type { BlendMode, Point, Size } from '@/model/types';
import { createVectorFill, createVectorStroke, shapePathFromRect, validateVectorContent, type VectorShape } from '@/model/VectorContent';

import { calendarMonthsForRange } from './calendarDates';
import { computeCalendarPageLayout, type CalendarPageLayout, type CalendarSpec, type CalendarTextSpec } from './calendarLayout';

export const CENTER_FOCUS: Point = { x: 0.5, y: 0.5 };
export const CALENDAR_PHOTO_MIN_LONG_EDGE = 3000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface PreservedCalendarPhotoStyle {
  readonly effects: readonly AdjustmentNode[]; readonly opacity: number; readonly blendMode: BlendMode;
  readonly styles?: readonly LayerStyle[]; readonly blendIf?: BlendIf;
  readonly hasMask?: boolean; readonly maskEnabled?: boolean; readonly maskLinked?: boolean;
  readonly maskProperties?: MaskProperties; readonly maskPixels?: PixelBuffer;
}
export interface CalendarPagePhotoSource { readonly name: string; readonly pixels: PixelBuffer; readonly focus: Point; readonly preservedStyle?: PreservedCalendarPhotoStyle }
export interface BuiltCalendarPage { readonly layout: CalendarPageLayout; readonly document: Document; readonly composite: PixelBuffer; readonly layerPixels: ReadonlyMap<string, PixelBuffer>; readonly maskPixels: ReadonlyMap<string, PixelBuffer> }
export type CalendarCompositeRenderer = (p: { readonly document: Document; readonly layerPixels: ReadonlyMap<string, PixelBuffer>; readonly maskPixels: ReadonlyMap<string, PixelBuffer>; readonly signal?: AbortSignal }) => Promise<PixelBuffer | null>;

/** Estimates subject focal point `(x, y)` in `[0, 1]` on a small RGBA thumbnail (<2 ms). */
export function detectPhotoFocalPointFromRgba(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Point {
  if (w < 4 || h < 4 || rgba.length < w * h * 4) return CENTER_FOCUS;
  const luma = new Float32Array(w * h);
  let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 4, r = rgba[i] ?? 0, g = rgba[i + 1] ?? 0, b = rgba[i + 2] ?? 0;
    luma[y * w + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (x === 0 || x === w - 1 || y === 0 || y === h - 1) { bgR += r; bgG += g; bgB += b; bgN += 1; }
  }
  if (bgN > 0) { bgR /= bgN; bgG /= bgN; bgB /= bgN; }
  const sal = new Float32Array(w * h);
  let maxS = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const p = y * w + x, nx = x / (w - 1), ny = y / (h - 1), i = p * 4;
    const gx = -luma[p - w - 1]! + luma[p - w + 1]! - 2 * luma[p - 1]! + 2 * luma[p + 1]! - luma[p + w - 1]! + luma[p + w + 1]!;
    const gy = -luma[p - w - 1]! - 2 * luma[p - w]! - luma[p - w + 1]! + luma[p + w - 1]! + 2 * luma[p + w]! + luma[p + w + 1]!;
    const r = rgba[i] ?? 0, g = rgba[i + 1] ?? 0, b = rgba[i + 2] ?? 0;
    const diff = Math.hypot((r - bgR) * 0.55, (g - bgG) * 0.77, (b - bgB) * 0.33) / 255;
    const skin = ny < 0.72 && r > 85 && g > 40 && b > 20 && r - g > 12 && r - b > 20 ? 0.35 : 0;
    const s = ((Math.hypot(gx, gy) / 1020) * 0.62 + diff * 0.38 + skin) * (0.45 + 0.55 * Math.exp(-0.55 * (((nx - 0.5) * 2) ** 2 + ((ny - 0.44) * 2) ** 2)));
    sal[p] = s; if (s > maxS) maxS = s;
  }
  if (maxS <= 1e-4) return CENTER_FOCUS;
  let sw = 0, sx = 0, sy = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const s = sal[y * w + x]!; if (s < maxS * 0.42) continue;
    const wt = s * s; sw += wt; sx += ((x + 0.5) / w) * wt; sy += ((y + 0.5) / h) * wt;
  }
  return sw <= 1e-6 ? CENTER_FOCUS : { x: Math.round(clamp(sx / sw, 0.14, 0.86) * 1000) / 1000, y: Math.round(clamp(sy / sw, 0.12, 0.84) * 1000) / 1000 };
}

export function assignPhotosToCalendarSlots<T extends { readonly key: string; readonly capturedAt?: number }>(
  photos: readonly T[], startYear: number, startMonth: number, mode: 'date-taken' | 'chosen',
): readonly (T | null)[] {
  const slots: (T | null)[] = new Array<T | null>(13).fill(null);
  if (!photos.length) return slots;
  if (mode === 'chosen') {
    if (photos.length >= 13) return photos.slice(0, 13);
    slots[0] = photos[0]!; photos.forEach((p, i) => { slots[i + 1] = p; }); return slots;
  }
  const slotByMonth = new Map(calendarMonthsForRange(startYear, startMonth).map((m, i) => [m.month, i + 1]));
  const dated = photos.map((photo, order) => ({ photo, order, at: photo.capturedAt })).filter((e): e is { photo: T; order: number; at: number } => typeof e.at === 'number' && Number.isFinite(e.at)).sort((a, b) => a.at - b.at || a.order - b.order);
  const overflow: T[] = [];
  for (const e of dated) { const s = slotByMonth.get(new Date(e.at).getMonth() + 1); if (s !== undefined && slots[s] === null) slots[s] = e.photo; else overflow.push(e.photo); }
  const pool = [...overflow, ...photos.filter((p) => typeof p.capturedAt !== 'number' || !Number.isFinite(p.capturedAt))];
  let pi = 0;
  for (let s = 1; s <= 12 && pi < pool.length; s += 1) if (slots[s] === null) slots[s] = pool[pi++]!;
  slots[0] = pool[pi] ?? slots.slice(1).find((p): p is T => p !== null) ?? photos[0] ?? null;
  return slots;
}

export function calendarPhotoTargetDimensions(natW: number, natH: number, frame: Size, minLongEdge = CALENDAR_PHOTO_MIN_LONG_EDGE): Size {
  const sw = Math.max(1, natW), sh = Math.max(1, natH), s = Math.min(1, Math.max(1.15 * Math.max(frame.w / sw, frame.h / sh), minLongEdge / Math.max(sw, sh)));
  return { w: Math.max(1, Math.round(sw * s)), h: Math.max(1, Math.round(sh * s)) };
}

function rasterize(source: CanvasImageSource, w: number, h: number): PixelBuffer | null {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null;
  const ctx = c?.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

async function decodeImage(blob: Blob, maxEdge: number, targetFor?: (nat: Size) => Size, signal?: AbortSignal): Promise<{ readonly natural: Size; readonly pixels: PixelBuffer | null }> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (typeof createImageBitmap === 'function') {
    let probe: ImageBitmap | null = null, resized: ImageBitmap | null = null;
    try {
      probe = await createImageBitmap(blob);
      const natural = { w: Math.max(1, probe.width), h: Math.max(1, probe.height) };
      const t = targetFor ? targetFor(natural) : { w: Math.max(1, Math.round(natural.w * Math.min(1, maxEdge / Math.max(natural.w, natural.h)))), h: Math.max(1, Math.round(natural.h * Math.min(1, maxEdge / Math.max(natural.w, natural.h)))) };
      resized = Math.max(t.w / natural.w, t.h / natural.h) < 0.96 ? await createImageBitmap(probe, { resizeWidth: t.w, resizeHeight: t.h, resizeQuality: 'high' }) : probe;
      const pixels = rasterize(resized, t.w, t.h);
      if (pixels) return { natural, pixels };
    } catch (e) { if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw e; }
    finally { if (resized && resized !== probe) resized.close(); probe?.close(); }
  }
  const file = blob instanceof File ? blob : new File([blob], 'photo', { type: blob.type || 'application/octet-stream' });
  if (typeof ImageData === 'undefined') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const tiff = bytes.byteLength >= 4 && ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 0x2a));
    if (!tiff) return { natural: { w: 1, h: 1 }, pixels: null };
    const { decodeTiff } = await import('@/lib/image/tiffDecoder');
    const d = decodeTiff(bytes), natural = { w: d.width, h: d.height }, t = targetFor ? targetFor(natural) : natural;
    return { natural, pixels: resizeExportPixels({ width: d.width, height: d.height, data: d.data }, t.w, t.h) };
  }
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(file, { maxTextureSize: maxEdge }, 'place');
  try {
    const natural = { w: Math.max(1, opened.originalWidth), h: Math.max(1, opened.originalHeight) };
    const raw = opened.pixels ?? (opened.bitmap instanceof ImageData ? { width: opened.bitmap.width, height: opened.bitmap.height, data: new Uint8Array(opened.bitmap.data.buffer, opened.bitmap.data.byteOffset, opened.bitmap.data.byteLength) } : opened.bitmap ? rasterize(opened.bitmap as CanvasImageSource, Math.max(1, opened.width), Math.max(1, opened.height)) : null);
    if (!raw) return { natural, pixels: null };
    const t = targetFor ? targetFor(natural) : { w: Math.max(1, Math.round(raw.width * Math.min(1, maxEdge / Math.max(raw.width, raw.height)))), h: Math.max(1, Math.round(raw.height * Math.min(1, maxEdge / Math.max(raw.width, raw.height)))) };
    return { natural, pixels: resizeExportPixels(raw, t.w, t.h) };
  } finally { if (opened.bitmap && typeof (opened.bitmap as ImageBitmap).close === 'function') (opened.bitmap as ImageBitmap).close(); }
}

export const decodeFittedCalendarPhoto = async (file: Blob, frame: Size, signal?: AbortSignal, minLongEdge = CALENDAR_PHOTO_MIN_LONG_EDGE) =>
  (await decodeImage(file, Math.max(minLongEdge, frame.w, frame.h, 4096), (n) => calendarPhotoTargetDimensions(n.w, n.h, frame, minLongEdge), signal)).pixels;

export async function prepareCalendarPhotoPreview(file: File, signal?: AbortSignal): Promise<{ readonly url: string | null; readonly size?: Size; readonly focus: Point }> {
  try {
    const { natural, pixels } = await decodeImage(file, 512, undefined, signal);
    if (!pixels || signal?.aborted) return { url: null, size: natural, focus: CENTER_FOCUS };
    const fs = Math.min(1, 80 / Math.max(pixels.width, pixels.height));
    const focalBuf = fs < 1 ? resizeExportPixels(pixels, Math.max(4, Math.round(pixels.width * fs)), Math.max(4, Math.round(pixels.height * fs))) : pixels;
    const blob = await encodePixelsToBlob(pixels, { format: 'jpeg', quality: 0.84 }, false, signal).catch(() => null);
    return { url: blob && !signal?.aborted ? URL.createObjectURL(blob) : null, size: natural, focus: detectPhotoFocalPointFromRgba(focalBuf.data, focalBuf.width, focalBuf.height) };
  } catch { return { url: null, focus: CENTER_FOCUS }; }
}

export const findCalendarPhotoLayer = (doc: Document): Layer | null => {
  const frame = doc.layers.find(isPhotoFrame);
  return (frame && photoInFrame(doc.layers, frame)) || doc.layers.find((l) => l.type === 'raster' && !l.vector && !l.text) || null;
};

export function extractCalendarPhotoFocus(doc: Document, fallback: Point = CENTER_FOCUS): Point {
  const frame = doc.layers.find(isPhotoFrame), photo = findCalendarPhotoLayer(doc);
  if (!frame || !photo) return fallback;
  const box = photoFrameBox(frame), sx = photo.size.w - box.w, sy = photo.size.h - box.h;
  return { x: sx > 0.5 ? clamp((box.x - photo.offset.x) / sx, 0, 1) : fallback.x, y: sy > 0.5 ? clamp((box.y - photo.offset.y) / sy, 0, 1) : fallback.y };
}

function buildVector(w: number, h: number, name: string, parentId: string | null, shapes: readonly VectorShape[], full = false) {
  const vector = validateVectorContent({ shapes: [...shapes] })!, base = createRasterLayer({ name, width: w, height: h, parentId });
  const layer = full ? { ...base, vector } : planNewShapeLayer(base, vector, 8192), sz = layerSourceSize(layer);
  const raw = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, sz.w, sz.h);
  return { layer, pixels: { width: sz.w, height: sz.h, data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) } };
}

function buildText(w: number, h: number, s: CalendarTextSpec, parentId: string | null) {
  const text: TextContent = {
    content: s.content, fontFamily: s.fontFamily, fontSize: s.fontSize, color: s.color, align: s.align, bold: s.fontWeight >= 600, italic: false,
    fontWeight: s.fontWeight, letterSpacing: s.letterSpacing, lineHeight: s.lineHeight, x: s.x, y: s.y,
    ...(s.boxWidth !== undefined ? { boxWidth: s.boxWidth } : {}), ...(s.boxHeight !== undefined ? { boxHeight: s.boxHeight } : {}),
    ...(s.overflow ? { overflow: s.overflow } : {}), ...(s.caps && s.caps !== 'none' ? { caps: s.caps } : {}), ...(s.runs?.length ? { runs: s.runs } : {}),
  };
  const base = createRasterLayer({ name: s.name, width: w, height: h, parentId, rotation: 0 });
  let layer: Layer = { ...base, text };
  if (typeof document !== 'undefined') { const plan = planPointTextSourceV1(base, text, measureTextInkBounds(text)); if (plan.kind === 'resize' || plan.kind === 'fit') layer = plan.layer; }
  if (s.rotation) layer = { ...layer, rotation: s.rotation };
  const sz = layerSourceSize(layer), raw = typeof document !== 'undefined' && layer.text ? renderTextToPixels(layer.text, sz.w, sz.h) : new Uint8Array(sz.w * sz.h * 4);
  return { layer, pixels: { width: sz.w, height: sz.h, data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) } };
}

function fillPaper(w: number, h: number, hex: string): PixelBuffer {
  const c = hex.replace('#', ''), r = parseInt(c.slice(0, 2), 16) || 255, g = parseInt(c.slice(2, 4), 16) || 255, b = parseInt(c.slice(4, 6), 16) || 255;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { width: w, height: h, data };
}

export async function buildCalendarPageDocument(params: {
  readonly calendarId: string; readonly spec: CalendarSpec; readonly pageIndex: number; readonly photo: CalendarPagePhotoSource | null;
  readonly dpiOverride?: number; readonly signal?: AbortSignal; readonly renderComposite?: CalendarCompositeRenderer;
}): Promise<BuiltCalendarPage> {
  const { calendarId, spec, pageIndex, photo, dpiOverride, signal, renderComposite } = params;
  const layout = computeCalendarPageLayout(spec, pageIndex, dpiOverride), { width, height, dpi, photoFrame } = layout;
  const layers: Layer[] = [], layerPixels = new Map<string, PixelBuffer>(), maskPixels = new Map<string, PixelBuffer>();
  const add = (b: { readonly layer: Layer; readonly pixels: PixelBuffer }) => { layers.push(b.layer); layerPixels.set(b.layer.id, b.pixels); return b.layer; };

  add(buildVector(width, height, 'Paper', null, [{ id: calendarBackgroundShapeId(calendarId, pageIndex), path: shapePathFromRect('rect', { x: 0, y: 0, w: width, h: height }), fill: createVectorFill({ color: layout.paperColor }), stroke: createVectorStroke() }], true));
  const frameLayer = add(buildVector(width, height, 'Photo Frame', null, [{ id: newPhotoFrameShapeId(), path: shapePathFromRect('rect', photoFrame), fill: createVectorFill({ color: photo ? layout.paperColor : spec.colors.rule }), stroke: createVectorStroke() }]));

  let activeLayerId = frameLayer.id;
  if (photo) {
    const placed = coveringPlacement({ w: photo.pixels.width, h: photo.pixels.height }, photoFrame, photo.focus), st = photo.preservedStyle;
    const keepMask = Boolean(st?.hasMask && st.maskPixels && st.maskPixels.width === photo.pixels.width && st.maskPixels.height === photo.pixels.height);
    const base = createRasterLayer({
      name: photo.name.replace(/\.[^.]+$/u, '') || 'Photo', width: placed.size.w, height: placed.size.h, clipToBelow: true, offset: placed.offset,
      sourceSize: { w: photo.pixels.width, h: photo.pixels.height },
      ...(st ? { opacity: st.opacity, blendMode: st.blendMode, ...(st.blendIf ? { blendIf: st.blendIf } : {}), ...(keepMask ? { hasMask: true, maskEnabled: st.maskEnabled ?? true, maskLinked: st.maskLinked ?? true } : {}) } : {}),
    });
    const photoLayer: Layer = st ? { ...base, effects: st.effects.map((e) => ({ ...e, id: createId('effect') })), ...(st.styles?.length ? { styles: st.styles.map((s) => ({ ...s })) } : {}), ...(keepMask && st.maskProperties ? { maskProperties: { ...st.maskProperties } } : {}) } : base;
    layers.push(photoLayer); layerPixels.set(photoLayer.id, photo.pixels);
    if (keepMask && st?.maskPixels) maskPixels.set(photoLayer.id, st.maskPixels);
    activeLayerId = photoLayer.id;
  }

  const ruleShapes = (list: typeof layout.rules, pfx: string): VectorShape[] => list.map((r) => ({ id: createId(pfx), path: shapePathFromRect('line', { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 }), fill: createVectorFill({ enabled: false }), stroke: createVectorStroke({ enabled: true, color: r.color, width: r.width, cap: 'butt', ...(r.dash ? { dash: { pattern: [...r.dash], offset: 0 } } : {}) }) }));
  const stdRules = layout.rules.filter((r) => !r.isFoldGuide), foldRules = layout.rules.filter((r) => r.isFoldGuide), groups = new Map<CalendarTextSpec['group'], string>();
  if (stdRules.length) add(buildVector(width, height, 'Grid Rules', null, ruleShapes(stdRules, 'cal-rule')));
  if (foldRules.length) { const fg = createGroupLayer({ name: 'Fold Guide', width, height, collapsed: true }); layers.push(fg); groups.set('fold', fg.id); add(buildVector(width, height, 'Fold Line', fg.id, ruleShapes(foldRules, 'cal-fold'))); }
  if (layout.dots.length) add(buildVector(width, height, 'Day Markers', null, layout.dots.map((d) => ({ id: createId('cal-dot'), path: shapePathFromRect('ellipse', { x: d.cx - d.radius, y: d.cy - d.radius, w: d.radius * 2, h: d.radius * 2 }), fill: createVectorFill({ enabled: true, color: d.color }), stroke: createVectorStroke() }))));

  const gNames: Record<Exclude<CalendarTextSpec['group'], 'header'>, string> = { days: 'Dates', annotations: 'Own Days & Holidays', back: 'Back Face', fold: 'Fold Guide' };
  for (let i = 0; i < layout.texts.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (i > 0 && i % 10 === 0) await new Promise((r) => setTimeout(r, 0));
    const t = layout.texts[i]!;
    let pid: string | null = null;
    if (t.group !== 'header') { pid = groups.get(t.group) ?? null; if (!pid) { const g = createGroupLayer({ name: gNames[t.group], width, height, collapsed: true }); layers.push(g); groups.set(t.group, g.id); pid = g.id; } }
    add(buildText(width, height, t, pid));
  }
  const doc = createDocument({ name: layout.title, width, height, dpi, layers, activeLayerId });
  const composite = (renderComposite ? await renderComposite({ document: doc, layerPixels, maskPixels, signal }) : null) ?? fillPaper(width, height, layout.paperColor);
  return { layout, document: doc, composite, layerPixels, maskPixels };
}

export function addBleedToPixelBuffer(page: PixelBuffer, bleedPx: number): PixelBuffer {
  if (bleedPx <= 0) return page;
  const sw = page.width, sh = page.height, dw = sw + bleedPx * 2, dh = sh + bleedPx * 2, out = new Uint8Array(dw * dh * 4), src = page.data;
  for (let y = 0; y < dh; y += 1) {
    const sr = clamp(y - bleedPx, 0, sh - 1) * sw * 4, dr = y * dw * 4;
    out.set(src.subarray(sr, sr + sw * 4), dr + bleedPx * 4);
    for (let x = 0; x < bleedPx; x += 1) { out.set(src.subarray(sr, sr + 4), dr + x * 4); out.set(src.subarray(sr + (sw - 1) * 4, sr + sw * 4), dr + (bleedPx + sw + x) * 4); }
  }
  return { width: dw, height: dh, data: out };
}

function isWholeArrayBuffer(pixels: PixelBuffer): boolean {
  return pixels.data.buffer instanceof ArrayBuffer && pixels.data.byteOffset === 0 && pixels.data.byteLength === pixels.data.buffer.byteLength;
}

/** Detaches a freshly owned scratch buffer as soon as its pixels have been copied so V8 does not retain pages until GC. */
function releaseOwnedPixels(pixels: PixelBuffer): void {
  if (!isWholeArrayBuffer(pixels)) return;
  (pixels.data.buffer as ArrayBuffer & { transfer?: (newByteLength?: number) => ArrayBuffer }).transfer?.(0);
}

export async function buildCalendarPrintPdf(params: {
  readonly pages: readonly { readonly foldLineY?: number }[];
  readonly load: (index: number) => Promise<{ readonly dpi: number; readonly pixels: PixelBuffer }>;
  readonly options: { readonly bleedMm: number; readonly cropMarks: boolean; readonly targetWidth?: number; readonly targetHeight?: number; readonly paperColor?: string };
  readonly onProgress?: (p: { readonly completed: number; readonly total: number; readonly label: string }) => void; readonly signal?: AbortSignal;
  readonly ownedPixels?: boolean;
}): Promise<Blob> {
  const { pages, load, options, onProgress, signal, ownedPixels } = params;
  if (!pages.length) throw new Error('Calendar has no pages to export.');
  const foldLineY = pages.every((p) => p.foldLineY !== undefined && p.foldLineY === pages[0]!.foldLineY) ? pages[0]!.foldLineY : undefined;
  const canJpeg = typeof OffscreenCanvas === 'function' || (typeof document !== 'undefined' && Boolean(document.createElement('canvas').getContext('2d')));
  const jpegPages: PdfPhotoPage[] = [], rgbaPages: PdfImage[] = [];
  let dpi = 0, trimW = 0, trimH = 0, bleedPx = 0, production: ReturnType<typeof pdfProductionGeometryV1> | null = null;
  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    onProgress?.({ completed: i, total: pages.length, label: `Preparing page ${i + 1} of ${pages.length}` });
    let width = 0, height = 0, transfer = false;
    let buf: PixelBuffer | null;
    {
      const loaded = await load(i);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (i === 0) {
        dpi = loaded.dpi; trimW = options.targetWidth ?? loaded.pixels.width; trimH = options.targetHeight ?? loaded.pixels.height;
        bleedPx = options.bleedMm > 0 ? Math.round((options.bleedMm / MM_PER_INCH) * dpi) : 0;
        production = pdfProductionGeometryV1({ mediaWidthPx: trimW + bleedPx * 2, mediaHeightPx: trimH + bleedPx * 2, bleedPx, dpi, cropMarks: options.cropMarks, ...(foldLineY && foldLineY > 0 && foldLineY < trimH ? { foldLineY } : {}) });
      }
      buf = loaded.pixels;
      let own = Boolean(ownedPixels);
      if (buf.width !== trimW || buf.height !== trimH) {
        const s = Math.min(trimW / Math.max(1, buf.width), trimH / Math.max(1, buf.height));
        const res = resizeExportPixels(buf, Math.max(1, Math.round(buf.width * s)), Math.max(1, Math.round(buf.height * s)));
        if (own && res !== buf) releaseOwnedPixels(buf);
        const pad = fillPaper(trimW, trimH, options.paperColor ?? '#ffffff'), ox = Math.floor((trimW - res.width) / 2), oy = Math.floor((trimH - res.height) / 2);
        for (let y = 0; y < res.height; y += 1) pad.data.set(res.data.subarray(y * res.width * 4, (y + 1) * res.width * 4), ((oy + y) * trimW + ox) * 4);
        if (res !== buf || own) releaseOwnedPixels(res);
        buf = pad; own = true;
      }
      if (bleedPx > 0) {
        const withBleed = addBleedToPixelBuffer(buf, bleedPx);
        if (own && withBleed !== buf) releaseOwnedPixels(buf);
        buf = withBleed; own = true;
      }
      width = buf.width; height = buf.height;
      transfer = own && isWholeArrayBuffer(buf);
    }
    if (!canJpeg) { rgbaPages.push({ kind: 'rgba', pixels: buf }); continue; }
    const encodePromise = encodePixelsToBlob(buf, { format: 'jpeg', quality: 0.94, resolution: dpi }, transfer, signal);
    buf = null;
    const blob = await encodePromise.catch((e) => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); throw e; });
    jpegPages.push({ kind: 'jpeg', data: blob, width, height });
  }
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  onProgress?.({ completed: pages.length, total: pages.length, label: 'Writing PDF' });
  const pdfOptions = { colorProfile: srgbIccProfile(), production: production! };
  const pdfBlob = canJpeg ? await encodePhotoPdf(jpegPages, pdfOptions) : new Blob([new Uint8Array(await encodePdfPages(rgbaPages, pdfOptions))], { type: 'application/pdf' });
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  return pdfBlob;
}
