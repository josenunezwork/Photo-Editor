import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { useCanvasDraftPresent, useSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useEditorStore } from '@/state/editorStore';
import { useChangeWordsOpen } from '@/ui/canvas/changeWordsState';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { ASK_AREA_COPY } from './askAreaCopy';
import { ASK_AREA_LIVE_COPY } from './askAreaLiveCopy';
import { ASK_AREA_POINT_CURSOR_CLASS, AskAreaCursor } from './AskAreaCursor';
import {
  ASK_LIVE_HOVER_REST_MS,
  beginAskLivePointerPress,
  combineAskAreaMasks,
  finishAskLivePointerPress,
  moveAskLivePointerPress,
  type AskLiveClickCombine,
  type AskLivePointerPress,
} from './askAreaPointer';
import { useAskAreaBrushScreenRadius } from './askAreaBrushSize';
import {
  markEdgeDistance,
  resampleAreaMaskNearest,
} from '@/lib/selection/areaMaskFeather';
import { createLatestAreaMaskGeometry } from '@/lib/selection/areaMaskOffMain';
import type { Selection } from '@/model/Selection';
import { textLayerAtDocumentPoint } from '@/ui/canvas/hooks/gestureGeometry';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import { forgetAskAreaPickPhoto, isAskAreaPhotoOpen, readAskAreaPhoto, readAskAreaPickPhoto, type AskAreaPhotoRevision } from './askAreaPhotoRead';
import {
  askAreaPickSampleKey,
  eraseRoughBrushStroke,
  pickObjectAtPoint,
  prefetchAskAreaSelector,
  provideAskAreaQuickPickPhoto,
  refinePickedObject,
  warmAskAreaQuickPick,
  rasterizeRoughBrushStroke,
  askAreaWarningMark,
  setAskAreaPickWarning,
  type AskAreaPickWarning,
  type AskAreaPoint,
  type PickObjectAtPointOptions,
} from './askAreaSegmentation';
import {
  cancelAskAreaPendingRequest,
  clearAskMarkedArea,
  completeAskAreaGroundingPoint,
  completeAskAreaMarkedGesture,
  getAskAreaRawState,
  refineAskMarkedArea,
  refuseAskAreaPointConfirm,
  resolveActiveAskArea,
  resolveAskAreaMode,
  setAskAreaFinding,
  setAskAreaSurfaceFocused,
  setAskAreaToolMode,
  setAskMarkedArea,
  useActiveAskArea,
  type AskAreaWashMask,
  type AskMarkedAreaBinding,
} from './askAreaState';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { useAskAreaPanPassThrough } from './useAskAreaPanPassThrough';
import { cancelAskAreaRefinement, startAskAreaRefinement } from './askAreaMarkRefinement';
import { askAreaPersonPiece, isAskAreaPersonPiece } from './askAreaPersonPiece';
import { askAreaPickPoints, isAskAreaPointPick, noteAskAreaPointPick, useAskAreaShownMask } from './askAreaHideCover';
import { AskAreaVectorEdge, RASTER_EDGE_CLIPPED, useAskAreaContourRings } from './AskAreaVectorEdge';
import { bindAskAreaLinkSection } from './askAreaLink';
import { provideAskAreaContextMarker } from './askAreaMenu';
import { useTapIsAsked, useTapLooks } from '@/ui/automation/agentRun/creative/partner/askTapHears';
import { askAreaPartAt, askAreaThingAt, askAreaThingMask, askAreaThingsInMark, askAreaThingWash, getAskAreaThings, provideAskAreaThingMarker, setAskAreaLitThing, useAskAreaLitThing, type AskAreaThing } from './askAreaThings';
import { useAskAreaThingsLook } from './useAskAreaThingsLook';
import { noteAskAreaClickPick, readAskAreaFinderQuestion, useAskAreaFinderQuestion } from './askAreaFinderQuestion';
import {
  cancelAskAreaBrushObjectResolution,
  isAskAreaBrushStroke,
  isAskAreaModelObject,
  noteAskAreaBrushStroke,
  resolveAskAreaBrushObject,
  useAskAreaBrushUse,
} from './askAreaBrushObject';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Mark geometry and washes — Mark rows, cached geometry and selection washes.
//   2. Mark painting — Packed-pixel outline, lift and dim painted onto the mark canvases.
//   3. Mark motion — The traced outline and its one shimmer after a mark lands.
//   4. Keyboard area box — The arrow-key box and its mask.
//   5. The overlay — Live hover, clicks, brush and the drawn mark on the photo.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Mark geometry and washes ─────────────────────────────────────
const MAX_WASH_EDGE = 1536;
/** The brushed stroke's own edge while the resolved object's outline is shown around it, before any request. */
const QUIET_STROKE_OPACITY = 0.4;
/** A selection's wash is feathered at this size; the canvas scales it to the photo frame. */
const SELECTION_WASH_EDGE = 1024;
/** The outline's outer tone. */
const MARK_HALO_RGB_VALUES: readonly [number, number, number] = [18, 18, 24];

export interface PaintAskMarkOptions {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly zoom: number;
}

/** The rows a mark's weights touch, measured from `of` itself; first > last when no weight is set. */
export interface MarkRows {
  readonly of: Float32Array;
  readonly first: number;
  readonly last: number;
}

/** A mark's wash-size weights and edge distances, which every layer of that mark (wash, edge) paints from. */
export interface MarkGeometry {
  readonly washW: number;
  readonly washH: number;
  readonly weights: Float32Array;
  readonly dist: Float32Array;
  /** Rows with any weight; a paint skips the rows beyond them (plus the edge's width). Absent: every row is read. */
  readonly rows?: MarkRows;
}

const markGeometryCache = new WeakMap<Float32Array, MarkGeometry>();
/** Marks made by brushing onto a Point pick (or onto such a mark): the pick's outline is part of them as picked. */
const strokesOnPointPick = new WeakSet<Float32Array>();

/** The first and last rows holding any non-zero weight; stops at the first hit from each end. */
export function markRows(weights: Float32Array, width: number, height: number): MarkRows {
  let first = height;
  let last = -1;
  for (let y = 0; y < height && first === height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) if (weights[row + x] !== 0) { first = y; break; }
  }
  for (let y = height - 1; y >= first && last === -1; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) if (weights[row + x] !== 0) { last = y; break; }
  }
  return { of: weights, first, last };
}

/** A geometry with its row bounds, measured once per mark. */
function withMarkRows(geometry: Omit<MarkGeometry, 'rows'>): MarkGeometry {
  return { ...geometry, rows: markRows(geometry.weights, geometry.washW, geometry.washH) };
}

/** Resamples the mark to the wash and measures its edge once per mark, not once per canvas or zoom step. */
function markGeometry(displayedMask: AskAreaWashMask, washW: number, washH: number): MarkGeometry {
  const cached = markGeometryCache.get(displayedMask.data);
  if (cached && cached.washW === washW && cached.washH === washH) return cached;
  const weights = resampleAreaMaskNearest(displayedMask.data, displayedMask.width, displayedMask.height, washW, washH);
  const geometry = withMarkRows({ washW, washH, weights, dist: markEdgeDistance(weights, washW, washH) });
  markGeometryCache.set(displayedMask.data, geometry);
  return geometry;
}

/** The size of the canvas a mark paints into: the photo frame, at most MAX_WASH_EDGE on its longest edge. */
function markWashSize(width: number, height: number): { scale: number; washW: number; washH: number } {
  const longest = Math.max(width, height);
  const scale = longest > MAX_WASH_EDGE ? MAX_WASH_EDGE / longest : 1;
  return { scale, washW: Math.max(1, Math.round(width * scale)), washH: Math.max(1, Math.round(height * scale)) };
}

/** A selection's feathered wash, once the area-mask worker has made it: kept per selection, as the old wash was. */
const featheredSelectionWashCache = new WeakMap<Selection, AskAreaWashMask>();
/** Each released selection supersedes the last one still being feathered. */
const latestSelectionGeometry = createLatestAreaMaskGeometry();

/**
 * The release frame's wash: the selection resampled to the display wash, not yet feathered, with a 1 px outline
 * (the edge seeds without the chamfer). The feathered wash and the full outline replace it once the worker answers.
 */
export function hardSelectionWash(selection: Selection, documentWidth: number, documentHeight: number): AskAreaWashMask {
  const { washW, washH } = selectionWashSize(documentWidth, documentHeight);
  const data = resampleAreaMaskNearest(selection.data, documentWidth, documentHeight, washW, washH);
  const wash = Object.freeze({ data, width: washW, height: washH });
  const geom = markWashSize(documentWidth, documentHeight);
  markGeometryCache.set(data, hardWashGeometry(data, washW, washH, geom.washW, geom.washH));
  return wash;
}

/**
 * `resampleAreaMaskNearest` of the hard wash to the outline canvas and `markEdgeSeeds` of that, with its row bounds,
 * reading only the rows the selection touches: rows with no weight stay zero and, a row beyond the bounds, hold no
 * edge pixel (the seeds' large number).
 */
export function hardWashGeometry(small: Float32Array, smallW: number, smallH: number, outW: number, outH: number): MarkGeometry {
  const smallRows = markRows(small, smallW, smallH);
  const weights = new Float32Array(outW * outH);
  const columns = new Int32Array(outW);
  for (let x = 0; x < outW; x += 1) columns[x] = Math.min(smallW - 1, Math.floor(((x + 0.5) * smallW) / outW));
  let first = outH;
  let last = -1;
  if (smallRows.first <= smallRows.last) {
    for (let y = 0; y < outH; y += 1) {
      const srcY = Math.min(smallH - 1, Math.floor(((y + 0.5) * smallH) / outH));
      if (srcY < smallRows.first || srcY > smallRows.last) continue;
      const srcRow = srcY * smallW;
      const dstRow = y * outW;
      let any = false;
      for (let x = 0; x < outW; x += 1) {
        const v = small[srcRow + columns[x]!]!;
        weights[dstRow + x] = v;
        if (v !== 0) any = true;
      }
      if (any) { if (first === outH) first = y; last = y; }
    }
  }
  const dist = new Float32Array(outW * outH).fill(1e6);
  // A pixel is an edge pixel when one of its four neighbours is on the other side of the half-weight edge; only rows
  // inside the bounds or touching them can have an inside neighbour.
  const lo = Math.max(0, first - 1);
  const hi = Math.min(outH - 1, last + 1);
  for (let y = lo; y <= hi; y += 1) {
    const row = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const i = row + x;
      const here = weights[i]! > 0.5;
      if ((x > 0 && (weights[i - 1]! > 0.5) !== here) || (x < outW - 1 && (weights[i + 1]! > 0.5) !== here)
        || (y > 0 && (weights[i - outW]! > 0.5) !== here) || (y < outH - 1 && (weights[i + outW]! > 0.5) !== here)) {
        dist[i] = 0;
      }
    }
  }
  return { washW: outW, washH: outH, weights, dist, rows: { of: weights, first, last } };
}

/** The display wash's size for a selection: longest edge SELECTION_WASH_EDGE, rounded per axis. */
function selectionWashSize(width: number, height: number): { washW: number; washH: number } {
  const scale = Math.min(1, SELECTION_WASH_EDGE / Math.max(width, height));
  return { washW: Math.max(1, Math.round(width * scale)), washH: Math.max(1, Math.round(height * scale)) };
}

/** One canvas layer of a mark: its wash (`fill`), its edge (`contour`), or both. */
export interface AskMarkLayer {
  /** Marks with light: the photo outside the area dims a little, the inside keeps its own colour. */
  readonly fill: boolean;
  /** The two-tone edge: light core inside, dark halo outside. */
  readonly contour: boolean;
  /** The edge in dashes: an intermediate answer (the quick pick) while the object finder still works. */
  readonly dashed?: boolean;
}

// ── 2. Mark painting ────────────────────────────────────────────────
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** An RGBA pixel as one 32-bit word of an ImageData's Uint32Array view. */
function packRgba(r: number, g: number, b: number, a: number): number {
  return LITTLE_ENDIAN ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

const WHITE_RGB = packRgba(255, 255, 255, 0);
const BLACK_RGB = packRgba(0, 0, 0, 0);
const HALO_RGB = packRgba(MARK_HALO_RGB_VALUES[0], MARK_HALO_RGB_VALUES[1], MARK_HALO_RGB_VALUES[2], 0);
/** A pixel's colour word with alpha `a` added (alpha sits in its own byte, so this is an or). */
function withAlpha(rgb: number, a: number): number {
  return (rgb | (LITTLE_ENDIAN ? a << 24 : a)) >>> 0;
}

/** One layer's pixel for weight `w` and edge distance `d` at (x, y). */
function markPixel(layer: AskMarkLayer, w: number, d: number, x: number, y: number, line: number, dashCell: number): number {
  // Two-tone contour: a light core inside the area's half-weight edge and a dark halo just outside it, and each tone's
  // outer half pixel fades with its distance, so the line is smooth at screen scale rather than stepped.
  const cover = layer.contour ? Math.min(1, Math.max(0, line + 0.5 - d)) : 0;
  const gap = layer.dashed === true && cover > 0 && ((Math.floor(x / dashCell) + Math.floor(y / dashCell)) & 1) === 1;
  if (cover > 0 && !gap) {
    return w > 0.5 ? withAlpha(WHITE_RGB, Math.round(240 * cover)) : withAlpha(HALO_RGB, Math.round(215 * cover));
  }
  if (!layer.fill) return 0;
  // Light, not paint: a faint lift inside (a black or white object keeps its own colour) and the rest of the photo
  // dimmed, so the marked part is the brightest thing on the canvas.
  const lift = w * MARK_LIFT_ALPHA_MAX;
  const dim = (1 - w) * MARK_DIM_ALPHA_MAX;
  const alpha = lift >= dim ? Math.round(lift) : Math.round(dim);
  if (alpha <= 0) return 0;
  return withAlpha(lift >= dim ? WHITE_RGB : BLACK_RGB, alpha);
}

let askMarkPixelPasses = 0;
/** How many times a mark's pixels have been walked (one walk paints every layer of the mark); tests read it. */
export function askMarkPixelPassCount(): number {
  return askMarkPixelPasses;
}

/**
 * Writes every pixel of each layer into its target (a Uint32Array over that layer's ImageData) in one walk. Rows
 * beyond the mark's row bounds, widened by the edge's width, are the same in every column and are filled whole;
 * without bounds measured from these very weights, every row is walked.
 */
export function paintAskMarkPixels(
  targets: readonly Uint32Array[],
  layers: readonly AskMarkLayer[],
  geometry: MarkGeometry,
  line: number,
  dashCell: number,
): void {
  askMarkPixelPasses += 1;
  const { washW, washH, weights, dist, rows } = geometry;
  let lo = 0;
  let hi = washH - 1;
  if (rows && rows.of === weights) {
    // Beyond the last weighted row there is no edge; the edge's distance grows at least a row per row, so a margin of
    // the line's width plus its fading half pixel (and the edge pixel's own row) leaves nothing out.
    const margin = Math.ceil(line + 0.5) + 1;
    lo = Math.max(0, rows.first - margin);
    hi = Math.min(washH - 1, rows.last + margin);
  }
  const count = layers.length;
  for (let k = 0; k < count; k += 1) {
    // A row with no weight and no edge: the dim of the fill, or nothing.
    const empty = layers[k]!.fill ? withAlpha(BLACK_RGB, MARK_DIM_ALPHA_MAX) : 0;
    const target = targets[k]!;
    if (lo > hi) { target.fill(empty); continue; }
    target.fill(empty, 0, lo * washW);
    target.fill(empty, (hi + 1) * washW);
  }
  const first = layers[0];
  const second = count > 1 ? layers[1] : undefined;
  const firstTarget = targets[0];
  const secondTarget = targets[1];
  if (!first || !firstTarget) return;
  for (let y = lo; y <= hi; y += 1) {
    const row = y * washW;
    for (let x = 0; x < washW; x += 1) {
      const i = row + x;
      const w = weights[i]!;
      const d = dist[i]!;
      firstTarget[i] = markPixel(first, w, d, x, y, line, dashCell);
      if (second && secondTarget) secondTarget[i] = markPixel(second, w, d, x, y, line, dashCell);
    }
  }
}

/** Each canvas's ImageData and its 32-bit view, reused while the canvas keeps its size. */
const markImageCache = new WeakMap<HTMLCanvasElement, { readonly image: ImageData; readonly words: Uint32Array }>();

function markImage(element: HTMLCanvasElement, context: CanvasRenderingContext2D, width: number, height: number) {
  const cached = markImageCache.get(element);
  if (cached && cached.image.width === width && cached.image.height === height) return cached;
  const image = context.createImageData(width, height);
  const entry = { image, words: new Uint32Array(image.data.buffer, image.data.byteOffset, width * height) };
  markImageCache.set(element, entry);
  return entry;
}

export interface PaintAskMarkTarget {
  readonly element: HTMLCanvasElement;
  readonly layer: AskMarkLayer;
}

/** Paints the layers of one mark (at most two: its wash and its edge) into canvases the size of the photo frame. */
export function paintAskMark(targets: readonly PaintAskMarkTarget[], displayedMask: AskAreaWashMask, options: PaintAskMarkOptions): void {
  const { scale, washW, washH } = markWashSize(options.documentWidth, options.documentHeight);
  const ready: Array<{ readonly context: CanvasRenderingContext2D; readonly image: ImageData; readonly words: Uint32Array; readonly layer: AskMarkLayer }> = [];
  for (const { element, layer } of targets.slice(0, 2)) {
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = element.getContext('2d');
    } catch {
      context = null;
    }
    if (!context) continue;
    if (element.width !== washW) element.width = washW;
    if (element.height !== washH) element.height = washH;
    ready.push({ context, ...markImage(element, context, washW, washH), layer });
  }
  if (ready.length === 0) return;
  const geometry = markGeometry(displayedMask, washW, washH);
  // Widths are held near MARK_LINE_SCREEN_PX on screen whatever the zoom, so a zoomed-out photo keeps a visible edge.
  const washPerScreenPx = scale / Math.max(0.05, options.zoom);
  const line = Math.max(0.75, MARK_LINE_SCREEN_PX * washPerScreenPx);
  const dashCell = Math.max(2, Math.round(MARK_DASH_SCREEN_PX * washPerScreenPx));
  paintAskMarkPixels(ready.map((entry) => entry.words), ready.map((entry) => entry.layer), geometry, line, dashCell);
  for (const { context, image } of ready) context.putImageData(image, 0, 0);
}

// ── 3. Mark motion ──────────────────────────────────────────────────
/** Mark line width on screen, in CSS pixels, for each tone of the contour. */
const MARK_LINE_SCREEN_PX = 1.75;
/** The dashed (intermediate) edge's dash and gap length on screen, in CSS pixels. */
const MARK_DASH_SCREEN_PX = 5;
/** Inside the mark: at most a 5 % white lift. Outside it: a 25 % dim. */
const MARK_LIFT_ALPHA_MAX = 12;
const MARK_DIM_ALPHA_MAX = 64;
/** The outline traces itself on along the real contour this long after a Point mark lands, then light runs round it once. */
const TRACE_MS = 350;
const SHIMMER_MS = 650;

/** Kept here for its callers; the function lives with the area-mask worker that also runs it. */
export { markEdgeDistance };

/** The mark's centre of weight, as fractions of the photo frame; null for an empty mark. */
function markCentre(mask: AskAreaWashMask): { x: number; y: number } | null {
  const { data, width, height } = mask;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 250_000)));
  let sx = 0;
  let sy = 0;
  let sw = 0;
  for (let y = 0; y < height; y += step) {
    const row = y * width;
    for (let x = 0; x < width; x += step) {
      const w = data[row + x]!;
      if (w > 0.5) { sx += x * w; sy += y * w; sw += w; }
    }
  }
  return sw > 0 ? { x: sx / sw / width, y: sy / sw / height } : null;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function setCssMask(element: HTMLElement, value: string): void {
  element.style.maskImage = value;
  element.style.setProperty('-webkit-mask-image', value);
}

/**
 * Traces a newly landed outline on along its own contour: a sweep round the mark's centre that starts on the side the
 * person clicked, so the line appears to draw itself round the object. Then one short band of light runs round it on
 * `shimmer` (a brightened copy of the outline). Returns a stop that leaves the outline whole.
 */
function traceMarkOutline(contour: HTMLCanvasElement, shimmer: HTMLCanvasElement | null, centre: { x: number; y: number }, startDeg: number): () => void {
  const at = `at ${String(centre.x * 100)}% ${String(centre.y * 100)}%`;
  const started = performance.now();
  let frame = 0;
  let copied = false;
  const finish = () => {
    setCssMask(contour, '');
    if (shimmer) { shimmer.style.opacity = '0'; setCssMask(shimmer, ''); }
  };
  const step = (now: number) => {
    const t = now - started;
    if (t < TRACE_MS) {
      const swept = (1 - (1 - t / TRACE_MS) ** 3) * 360;
      setCssMask(contour, `conic-gradient(from ${String(startDeg)}deg ${at}, #000 ${String(swept)}deg, transparent ${String(swept)}deg)`);
    } else if (shimmer && t < TRACE_MS + SHIMMER_MS) {
      setCssMask(contour, '');
      if (!copied) {
        copied = true;
        let context: CanvasRenderingContext2D | null = null;
        try { context = shimmer.getContext('2d'); } catch { context = null; }
        if (!context) { finish(); return; }
        if (shimmer.width !== contour.width) shimmer.width = contour.width;
        if (shimmer.height !== contour.height) shimmer.height = contour.height;
        context.clearRect(0, 0, shimmer.width, shimmer.height);
        context.drawImage(contour, 0, 0);
      }
      const u = (t - TRACE_MS) / SHIMMER_MS;
      const head = startDeg + u * 360;
      shimmer.style.opacity = String(Math.sin(Math.PI * u));
      setCssMask(shimmer, `conic-gradient(from ${String(head - 40)}deg ${at}, transparent 0deg, #000 30deg, #000 34deg, transparent 40deg)`);
    } else {
      finish();
      return;
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => { cancelAnimationFrame(frame); finish(); };
}

// ── 4. Keyboard area box ────────────────────────────────────────────
export interface AskAreaKeyboardRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** The keyboard box's first place: a centred third of the photo. */
export function askAreaKeyboardStartRect(width: number, height: number): AskAreaKeyboardRect {
  return { x: Math.round(width / 3), y: Math.round(height / 3), width: Math.max(1, Math.round(width / 3)), height: Math.max(1, Math.round(height / 3)) };
}

/**
 * One arrow-key step on the keyboard box: arrows move it by 2 % of the photo's longer edge, Shift+arrows grow or shrink
 * its right and bottom edges. It never leaves the photo and never shrinks below one step.
 */
export function stepAskAreaKeyboardRect(rect: AskAreaKeyboardRect, key: string, resize: boolean, width: number, height: number): AskAreaKeyboardRect {
  const step = Math.max(1, Math.round(Math.max(width, height) * 0.02));
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
  if (resize) {
    const w = Math.min(width - rect.x, Math.max(step, rect.width + dx));
    const h = Math.min(height - rect.y, Math.max(step, rect.height + dy));
    return { ...rect, width: w, height: h };
  }
  return { ...rect, x: Math.min(width - rect.width, Math.max(0, rect.x + dx)), y: Math.min(height - rect.height, Math.max(0, rect.y + dy)) };
}

/** The keyboard box as an area weight, added to any area already marked. */
export function askAreaKeyboardRectMask(rect: AskAreaKeyboardRect, width: number, height: number, base: Float32Array | null): Float32Array {
  const mask = base && base.length === width * height ? Float32Array.from(base) : new Float32Array(width * height);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  for (let y = Math.max(0, rect.y); y < y1; y += 1) mask.fill(1, y * width + Math.max(0, rect.x), y * width + x1);
  return mask;
}

// ── 5. The overlay ──────────────────────────────────────────────────
export interface AskAreaCanvasOverlayProps {
  readonly active: boolean;
  readonly suppressed?: boolean;
  readonly sampleMergedPixels?: ((maxEdge?: number) => PixelBuffer | null) | undefined;
  readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
  readonly returnManualMarkingFocusToCanvas?: boolean;
  readonly computeCutout?: PickObjectAtPointOptions['computeCutout'];
}

const FINDING_ENERGY = energyView('reading');
const LIVE_UI_EXCLUDE_SELECTOR = '[data-automation-workspace-host="true"], [data-ask-area-tag], [data-agent-canvas-reply-controls], [data-shop-ready-card], [data-find-cables], [data-find-specks], [data-ask-numbers], button, a, input, textarea, select, [role="button"], [role="menu"], [role="dialog"]';
const LIVE_ESC_OWNED_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="combobox"]';
/** Faint hover outline opacity in live mode before a click commits the mark. */
const HOVER_OUTLINE_OPACITY = 0.45;

function isLiveCanvasTarget(target: EventTarget | null): boolean {
  return !(target instanceof Element && target.closest(LIVE_UI_EXCLUDE_SELECTOR) !== null);
}

function isLiveEscapeTargetEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(target.type)) return true;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null)) return true;
  return target.closest(LIVE_ESC_OWNED_SELECTOR) !== null;
}

/**
 * Portals Ask's soft `--ask` feathered wash and pointer marking gestures (`Point at Object` and
 * `Brush Area`) over `#canvas-workspace` without writing History or altering `CanvasView`.
 */
export function AskAreaCanvasOverlay({
  active,
  suppressed: suppressedProp = false,
  sampleMergedPixels,
  composerRef,
  returnManualMarkingFocusToCanvas = false,
  computeCutout,
}: AskAreaCanvasOverlayProps) {
  const changingWords = useChangeWordsOpen();
  const selectionOverlayBusy = useSelectionOverlayActive();
  const suppressed = suppressedProp || changingWords || selectionOverlayBusy;
  const openDocument = useDocumentExceptEffectPreview();
  const viewport = useEditorStore((s) => s.viewport);
  const activeTool = useEditorStore((s) => s.activeTool);
  const quickMaskActive = useEditorStore((s) => s.quickMaskActive);
  const zoom = viewport.zoom;
  const draftPresent = useCanvasDraftPresent();
  const area = useActiveAskArea(openDocument);
  const effectiveMode = resolveAskAreaMode(area.toolMode, { askOpen: active, activeTool, suppressed });
  const liveMode = effectiveMode === 'live' && !draftPresent && !quickMaskActive;
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [liveBrushMask, setLiveBrushMask] = useState<Float32Array | null>(null);
  const [cursorDoc, setCursorDoc] = useState<AskAreaPoint | null>(null);
  const [erasing, setErasing] = useState(false);
  /** Where a Point pick in flight was clicked: light travels round the mark there until the object's outline arrives. */
  const [findingAt, setFindingAt] = useState<AskAreaPoint | null>(null);
  const finderAsking = useAskAreaFinderQuestion() === 'ask';
  /** The quick pick's answer for the pick in flight, shown dashed until the object finder's mask replaces it. */
  const [quickPick, setQuickPick] = useState<{ readonly pick: AbortController; readonly mask: Float32Array } | null>(null);
  /** Faint quick-pick outline shown after resting the pointer 120 ms on the photo in live mode. */
  const [hoverMask, setHoverMask] = useState<Float32Array | null>(null);
  /** A Point mark that just landed: its outline traces itself on from the side that was clicked. */
  const [trace, setTrace] = useState<{ readonly mask: Float32Array; readonly from: AskAreaPoint } | null>(null);
  const download = useAskAreaSelectorDownload();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const quickCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shimmerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fillCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverAbortRef = useRef<AbortController | null>(null);
  const livePressRef = useRef<AskLivePointerPress | null>(null);
  const strokeRef = useRef<{
    pointerId: number;
    points: AskAreaPoint[];
    radiusDocPx: number;
    baseMask: Float32Array | null;
    /** Alt held at pointer down: this stroke takes away from the area instead of adding to it. */
    erase: boolean;
    docId: string;
    revision: number;
    width: number;
    height: number;
  } | null>(null);
  const pickAbortRef = useRef<AbortController | null>(null);
  /** The photo revision the running Point pick was clicked on, and whether Point was armed for it. */
  const pickForRef = useRef<{ readonly documentId: string; readonly revision: number; readonly armed: boolean } | null>(null);
  /** The box arrow keys move while the marking surface has keyboard focus; null until the first arrow key. */
  const [keyboardRect, setKeyboardRect] = useState<AskAreaKeyboardRect | null>(null);

  useEffect(() => {
    setHost(document.getElementById('canvas-workspace'));
  }, []);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      hoverAbortRef.current?.abort();
      pickAbortRef.current?.abort();
      setAskAreaFinding(false);
    };
  }, []);

  useEffect(() => {
    if ((!active || suppressed) && area.toolMode !== 'idle') {
      setAskAreaToolMode('idle');
    }
  }, [active, area.toolMode, suppressed]);

  // A click whose photo changed, or whose Point was turned off, can no longer mark anything. It must not keep the
  // download question open: Download there would fetch the model for a mark that never comes.
  const pickDocumentId = openDocument?.id ?? null;
  const pickRevision = openDocument?.revision ?? -1;
  useEffect(() => {
    const pick = pickForRef.current;
    if (!pick || !pickAbortRef.current || readAskAreaFinderQuestion() !== 'ask') return;
    if (pick.documentId !== pickDocumentId || pick.revision !== pickRevision || (pick.armed && area.toolMode === 'idle')) pickAbortRef.current.abort();
  }, [area.toolMode, pickDocumentId, pickRevision]);

  // The Brush ring's screen radius; `[` and `]` resize it while Brush is on (askAreaBrushSize.ts).
  const brushScreenRadiusPx = useAskAreaBrushScreenRadius(area.toolMode === 'brush', area.pendingRequest !== null);

  useEffect(() => {
    if (area.toolMode === 'idle') {
      setLiveBrushMask(null);
      setCursorDoc(null);
      setKeyboardRect(null);
      setAskAreaSurfaceFocused(false);
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.metaKey || event.ctrlKey || event.altKey) return;
      const focusCanvas = returnManualMarkingFocusToCanvas && getAskAreaRawState().pendingRequest === null;
      event.preventDefault();
      strokeRef.current = null;
      setLiveBrushMask(null);
      // Escape stops a Point find in flight: its late answer must not mark the area once the tool is off.
      pickAbortRef.current?.abort();
      pickAbortRef.current = null;
      setFindingAt(null);
      setQuickPick(null);
      cancelAskAreaPendingRequest();
      // A pending request returns to the composer so its words can be revised.
      const focusTarget = focusCanvas ? host : composerRef?.current;
      focusTarget?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [area.toolMode, composerRef, host, returnManualMarkingFocusToCanvas]);

  // In live mode, Escape clears the active mark or cancels an in-flight click pick (outside text fields and menus).
  useEffect(() => {
    if (!liveMode || (!area.hasArea && !area.finding)) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.metaKey || event.ctrlKey || event.altKey || isLiveEscapeTargetEditable(event.target)) return;
      event.preventDefault();
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      hoverAbortRef.current?.abort();
      hoverAbortRef.current = null;
      setHoverMask(null);
      pickAbortRef.current?.abort();
      pickAbortRef.current = null;
      setFindingAt(null);
      setQuickPick(null);
      setAskAreaFinding(false);
      clearAskMarkedArea(useEditorStore.getState().document);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [area.finding, area.hasArea, liveMode]);

  // Entering Point or Brush starts the object finder on its way (once per session, and with no download unless the person
  // has said yes to it; askAreaSegmentation.ts)
  // and, once it is on this device, encodes the photo ahead of the first mark. Hover in live mode never prefetches it.
  const warmKey = area.toolMode !== 'idle' && openDocument && sampleMergedPixels
    && typeof navigator !== 'undefined' && 'gpu' in navigator
    ? askAreaPickSampleKey({ documentId: openDocument.id, revision: openDocument.revision }) : null;
  const sampleRef = useRef(sampleMergedPixels);
  sampleRef.current = sampleMergedPixels;
  const tapIsAsked = useTapIsAsked(), tapLooks = useTapLooks(), readPick = useCallback((photo: AskAreaPhotoRevision) => readAskAreaPickPhoto(photo, (edge) => sampleRef.current?.(edge) ?? null), []);
  const openId = openDocument?.id ?? '', openRevision = openDocument?.revision ?? 0;
  useEffect(() => (active ? forgetAskAreaPickPhoto : undefined), [active]);
  useEffect(() => {
    if (!warmKey) return undefined;
    const abort = new AbortController();
    void prefetchAskAreaSelector()
      .then(() => (abort.signal.aborted ? null : import('@/ui/canvas/segmentation-lazy/askObjectSelector')))
      .then((selector) => selector?.warmAskObjectSelector({
        sampleKey: warmKey,
        read: () => readPick({ documentId: openId, revision: openRevision }),
        signal: abort.signal,
      }))
      .catch(() => false);
    return () => abort.abort();
  }, [openId, openRevision, readPick, warmKey]);

  // The quick pick's worker warms this photo's subject matte on the first pointer entry to the canvas while Ask is
  // open (never on photo open alone, and never downloading the object finder before a click), or when Brush/Point is armed.
  const quickPhotoKey = openDocument && sampleMergedPixels && !computeCutout
    ? askAreaPickSampleKey({ documentId: openDocument.id, revision: openDocument.revision }) : null;
  const quickPhotoDocument = openDocument?.id ?? null;
  const marking = area.toolMode !== 'idle';
  const [canvasEnteredKey, setCanvasEnteredKey] = useState<string | null>(null);
  useEffect(() => {
    if (!active || suppressed || !host || !quickPhotoKey) return undefined;
    const onEnter = () => setCanvasEnteredKey(quickPhotoKey);
    host.addEventListener('pointerenter', onEnter);
    host.addEventListener('pointermove', onEnter, { once: true });
    return () => {
      host.removeEventListener('pointerenter', onEnter);
      host.removeEventListener('pointermove', onEnter);
    };
  }, [active, host, quickPhotoKey, suppressed]);
  const warmMatte = marking || (active && !suppressed && canvasEnteredKey === quickPhotoKey);
  useEffect(() => {
    if (!quickPhotoKey || !quickPhotoDocument) return undefined;
    const photo = { sampleKey: quickPhotoKey, documentId: quickPhotoDocument, read: () => readPick({ documentId: quickPhotoDocument, revision: openRevision }) };
    if (warmMatte) warmAskAreaQuickPick(photo);
    return provideAskAreaQuickPickPhoto(() => photo);
  }, [openRevision, quickPhotoDocument, quickPhotoKey, readPick, warmMatte]);

  const interactive = area.toolMode !== 'idle';
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const panPassing = useAskAreaPanPassThrough(interactive || liveMode, surfaceRef);
  // The photo revision the current mark was made on. Once an edit is kept there (a new layer from the area, a kept
  // adjustment), the photo has changed under the same mark.
  const markKey = area.source === 'selection' ? openDocument?.selection ?? null : area.featheredMask;
  const markMadeOn = useRef<Readonly<{ key: unknown; documentId: string; revision: number }> | null>(null);
  if (!markKey || !openDocument) markMadeOn.current = null;
  else if (markMadeOn.current?.key !== markKey || markMadeOn.current.documentId !== openDocument.id) {
    markMadeOn.current = { key: markKey, documentId: openDocument.id, revision: openDocument.revision };
  }
  const keptUnderMark = markMadeOn.current !== null && openDocument !== null && openDocument.revision !== markMadeOn.current.revision;
  // While a draft shows, the area is not drawn at all: its edge over the draft read as a halo on the result
  // (2026-12-13). It comes back on Discard. After an edit is kept on the area nothing is drawn over the kept result; the
  // area still counts (its chip stays in the box), and its thin edge comes back while there are words that would use it.
  const composerOccupied = useAskWorkspaceDraftStore(state => state.composerOccupied);
  const underDraft = (draftPresent || keptUnderMark && !composerOccupied) && !interactive;
  const outline = keptUnderMark && !interactive;
  const showsArea = active && !suppressed && host !== null && openDocument !== null;
  const documentWidth = openDocument?.width ?? 0;
  const documentHeight = openDocument?.height ?? 0;
  // A selection's wash is built at display size so releasing a marquee or lasso never feathers the full photo, and
  // the feather and outline run in the area-mask worker: the release frame paints the hard-edged wash with a 1 px
  // outline, and the feathered wash with its full outline replaces it when the worker answers (a frame or two later).
  const washedSelection = showsArea && !liveBrushMask && area.source === 'selection' && openDocument?.selection
    && openDocument.selection.width === documentWidth && openDocument.selection.height === documentHeight
    && openDocument.selection.data.length === documentWidth * documentHeight ? openDocument.selection : null;
  const hardWash = useMemo<AskAreaWashMask | null>(
    () => (washedSelection && !featheredSelectionWashCache.has(washedSelection)
      ? hardSelectionWash(washedSelection, documentWidth, documentHeight) : null),
    [documentHeight, documentWidth, washedSelection],
  );
  const [featheredWash, setFeatheredWash] = useState<Readonly<{ selection: Selection; wash: AskAreaWashMask }> | null>(null);
  useEffect(() => {
    if (!washedSelection) return undefined;
    const cached = featheredSelectionWashCache.get(washedSelection);
    if (cached) { setFeatheredWash({ selection: washedSelection, wash: cached }); return undefined; }
    let current = true;
    const { washW, washH } = selectionWashSize(documentWidth, documentHeight);
    const geom = markWashSize(documentWidth, documentHeight);
    // The job's wash is a copy of the hard wash the release frame shows (the worker takes its buffer).
    void latestSelectionGeometry(() => ({
      small: hardWash && hardWash.width === washW && hardWash.height === washH ? hardWash.data.slice()
        : resampleAreaMaskNearest(washedSelection.data, documentWidth, documentHeight, washW, washH),
      washW, washH, alreadyFeathered: (washedSelection.feather ?? 0) > 0, geomW: geom.washW, geomH: geom.washH,
    })).then((geometry) => {
      if (!geometry) return;
      const wash = Object.freeze({ data: geometry.feathered, width: washW, height: washH });
      markGeometryCache.set(geometry.feathered, withMarkRows({ washW: geom.washW, washH: geom.washH, weights: geometry.weights, dist: geometry.dist }));
      featheredSelectionWashCache.set(washedSelection, wash);
      if (current) setFeatheredWash({ selection: washedSelection, wash });
    });
    return () => { current = false; };
  }, [documentHeight, documentWidth, hardWash, washedSelection]);
  const selectionWash = !washedSelection ? null
    : featheredWash?.selection === washedSelection ? featheredWash.wash
      : featheredSelectionWashCache.get(washedSelection) ?? hardWash;
  // After a hide request on a Point pick, the canvas shows the covered box that request edits, not the colour pick.
  const shownMask = useAskAreaShownMask(showsArea && area.source !== 'selection' ? area.featheredMask : null, documentWidth, documentHeight);
  const fullMask = liveBrushMask ?? shownMask;
  const fullWash = useMemo<AskAreaWashMask | null>(
    () => (fullMask ? { data: fullMask, width: documentWidth, height: documentHeight } : null),
    [documentHeight, documentWidth, fullMask],
  );
  const displayedMask = selectionWash ?? fullWash;
  const shownHoverMask = liveMode && area.liveHoverOutlines && !area.finding ? hoverMask : null;
  // The photo's things, looked for once Ask is open on it; the one under the pointer, here or in the row above the words.
  useAskAreaThingsLook(active && !suppressed && !tapLooks && (tapIsAsked || !draftPresent) && sampleMergedPixels && !computeCutout ? openDocument : null, readPick);
  const litThing = useAskAreaLitThing();
  const visible = active && !suppressed && host !== null && openDocument !== null && !underDraft
    && (interactive || displayedMask !== null || shownHoverMask !== null || findingAt !== null || litThing !== null);

  // A Brush stroke may point at an object (askAreaBrushObject.ts). Resolved as soon as the stroke ends, so the
  // object's outline is on the photo before the person types; the stroke's own outline eases out as it eases in.
  const [resolvedObject, setResolvedObject] = useState<{ mark: Float32Array; object: Float32Array } | null>(null);
  /** The stroke whose object is still being found: its mark pulses until then. */
  const [resolvingMark, setResolvingMark] = useState<Float32Array | null>(null);
  const brushMark = showsArea && area.source === 'ask' && !liveBrushMask && isAskAreaBrushStroke(area.featheredMask)
    ? area.featheredMask : null;
  // The outline is the area the edit uses. Before a request: the object Ask thinks the stroke means, with the stroke
  // itself quieter inside it. Once a request is understood: only the area it acted on, object or exact stroke.
  const brushUse = useAskAreaBrushUse(brushMark);
  // A stroke added to a Point pick keeps the pick's own outline: the object is not guessed again from the two
  // together (that guess is looser, and the outline the person saw would move). A request that used an object shows it.
  const previewsObject = brushMark !== null && (!strokesOnPointPick.has(brushMark) || brushUse === 'object');
  useEffect(() => {
    if (!brushMark || !previewsObject) return undefined;
    const abort = new AbortController();
    setResolvingMark(brushMark);
    const show = (object: Float32Array | null) => {
      if (abort.signal.aborted) return;
      setResolvingMark(null);
      if (object) setResolvedObject({ mark: brushMark, object });
    };
    // Shown as soon as it is found; its outline settles a moment later, once it was read again up close.
    void resolveAskAreaBrushObject(brushMark, abort.signal, show).then(show);
    return () => {
      abort.abort();
      // A stroke that is gone (cleared, or its photo closed) must not leave the download question behind it. A stroke
      // that is only covered keeps it: a request may be waiting on the same answer.
      const doc = useEditorStore.getState().document;
      if (!doc || resolveActiveAskArea(doc).featheredMask !== brushMark) cancelAskAreaBrushObjectResolution();
    };
  }, [brushMark, previewsObject]);
  const findingObject = brushMark !== null && previewsObject && resolvingMark === brushMark;
  const objectMask = brushMark && previewsObject && resolvedObject?.mark === brushMark ? resolvedObject.object : null;
  const [objectShown, setObjectShown] = useState(false);
  useEffect(() => {
    if (!objectMask) {
      setObjectShown(false);
      return undefined;
    }
    // One frame at opacity 0 first, so the outline change is a transition rather than a jump.
    const frame = requestAnimationFrame(() => setObjectShown(true));
    return () => cancelAnimationFrame(frame);
  }, [objectMask]);

  // Which raster edges a vector edge has replaced (set below, read by the paints): a clipped-away canvas is not
  // repainted on zoom. Read through a ref so the vector edge arriving does not repaint the wash.
  const rasterEdgeReplaced = useRef({ edge: false, quick: false, object: false, hover: false });
  useEffect(() => {
    if (!visible || !openDocument || !displayedMask) return;
    if (displayedMask.data.length !== displayedMask.width * displayedMask.height) return;
    const paint = { documentWidth: openDocument.width, documentHeight: openDocument.height, zoom };
    // The wash and the edge are painted in one walk over the mark's pixels.
    const layers: PaintAskMarkTarget[] = [];
    if (fillCanvasRef.current) layers.push({ element: fillCanvasRef.current, layer: { fill: !outline, contour: false } });
    if (canvasRef.current && !rasterEdgeReplaced.current.edge) layers.push({ element: canvasRef.current, layer: { fill: false, contour: true } });
    paintAskMark(layers, displayedMask, paint);
    if (objectCanvasRef.current && objectMask && !rasterEdgeReplaced.current.object) {
      paintAskMark([{ element: objectCanvasRef.current, layer: { fill: false, contour: true } }],
        { data: objectMask, width: openDocument.width, height: openDocument.height }, paint);
    }
  }, [displayedMask, objectMask, openDocument, outline, visible, zoom]);

  // The quick pick, dashed, while the object finder is still working on the same click.
  const quickMask = quickPick !== null && findingAt !== null && pickAbortRef.current === quickPick.pick ? quickPick.mask : null;
  useEffect(() => {
    if (!visible || !openDocument || !quickMask || !quickCanvasRef.current || rasterEdgeReplaced.current.quick) return;
    if (quickMask.length !== openDocument.width * openDocument.height) return;
    paintAskMark([{ element: quickCanvasRef.current, layer: { fill: false, contour: true, dashed: true } }],
      { data: quickMask, width: openDocument.width, height: openDocument.height },
      { documentWidth: openDocument.width, documentHeight: openDocument.height, zoom });
  }, [openDocument, quickMask, visible, zoom]);

  useEffect(() => {
    if (!visible || !openDocument || !shownHoverMask || !hoverCanvasRef.current || rasterEdgeReplaced.current.hover) return;
    if (shownHoverMask.length !== openDocument.width * openDocument.height) return;
    paintAskMark([{ element: hoverCanvasRef.current, layer: { fill: false, contour: true } }],
      { data: shownHoverMask, width: openDocument.width, height: openDocument.height },
      { documentWidth: openDocument.width, documentHeight: openDocument.height, zoom });
  }, [openDocument, shownHoverMask, visible, zoom]);

  // Each edge becomes a vector hairline (AskAreaVectorEdge.tsx) once its rings are traced, after the raster edge is
  // on screen. The raster edges stay underneath, clipped away: they are the first frame, and the fallback when
  // tracing finds no ring. A Brush stroke being drawn keeps the raster edge (a trace per pointer sample is waste).
  const edgeMask = liveBrushMask ? null : displayedMask;
  const edgeRings = useAskAreaContourRings(edgeMask, documentWidth, documentHeight);
  const quickWash = useMemo<AskAreaWashMask | null>(
    () => (quickMask ? { data: quickMask, width: documentWidth, height: documentHeight } : null),
    [documentHeight, documentWidth, quickMask],
  );
  const quickRings = useAskAreaContourRings(quickWash, documentWidth, documentHeight);
  const objectWash = useMemo<AskAreaWashMask | null>(
    () => (objectMask ? { data: objectMask, width: documentWidth, height: documentHeight } : null),
    [documentHeight, documentWidth, objectMask],
  );
  const objectRings = useAskAreaContourRings(objectWash, documentWidth, documentHeight);
  const hoverWash = useMemo<AskAreaWashMask | null>(
    () => (shownHoverMask ? { data: shownHoverMask, width: documentWidth, height: documentHeight } : null),
    [documentHeight, documentWidth, shownHoverMask],
  );
  const hoverRings = useAskAreaContourRings(hoverWash, documentWidth, documentHeight);
  const vectorEdge = edgeMask !== null && edgeRings !== null && edgeRings.length > 0;
  const vectorQuick = quickWash !== null && quickRings !== null && quickRings.length > 0;
  const vectorObject = objectWash !== null && objectRings !== null && objectRings.length > 0;
  const vectorHover = hoverWash !== null && hoverRings !== null && hoverRings.length > 0;
  // Layout effect, so the paints (passive effects) of the same commit already see it.
  useLayoutEffect(() => {
    rasterEdgeReplaced.current = { edge: vectorEdge, quick: vectorQuick, object: vectorObject, hover: vectorHover };
  }, [vectorEdge, vectorHover, vectorObject, vectorQuick]);
  const strokeEdgeOpacity = !objectShown || brushUse === 'stroke' ? 1 : brushUse === 'object' ? 0 : QUIET_STROKE_OPACITY;

  // A Point mark that just landed traces its outline on, then light runs round it once; at once under reduced motion.
  const traceMask = trace !== null && displayedMask !== null && !outline && area.featheredMask === trace.mask ? displayedMask : null;
  const tracedRef = useRef<typeof trace>(null);
  /** When the mark landed: a raster trace the vector edge takes over continues from there rather than restarting. */
  const [traceSince, setTraceSince] = useState<{ readonly trace: typeof trace; readonly at: number } | null>(null);
  useEffect(() => {
    if (!trace || !traceMask || tracedRef.current === trace) return undefined;
    tracedRef.current = trace;
    setTraceSince({ trace, at: performance.now() });
    // The vector edge draws the trace along the contour itself; the raster sweep below stops when it takes over.
    if (vectorEdge) return undefined;
    const contour = canvasRef.current;
    if (!contour || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return undefined;
    const centre = markCentre(traceMask);
    if (!centre) return undefined;
    const dx = trace.from.x / traceMask.width - centre.x;
    const dy = trace.from.y / traceMask.height - centre.y;
    const startDeg = (Math.atan2(dx * traceMask.width, -dy * traceMask.height) * 180) / Math.PI;
    return traceMarkOutline(contour, shimmerCanvasRef.current, centre, startDeg);
  }, [trace, traceMask, vectorEdge]);

  const clientToDocument = (event: Readonly<{ clientX: number; clientY: number }>, clamp = true): AskAreaPoint => {
    if (!host || !openDocument) return { x: 0, y: 0 };
    const rect = host.getBoundingClientRect();
    const scale = viewport.zoom > 0 && Number.isFinite(viewport.zoom) ? viewport.zoom : 1;
    const x = (event.clientX - rect.left - viewport.panX) / scale;
    const y = (event.clientY - rect.top - viewport.panY) / scale;
    if (!clamp) return { x, y };
    return {
      x: Math.min(openDocument.width - 0.001, Math.max(0, x)),
      y: Math.min(openDocument.height - 0.001, Math.max(0, y)),
    };
  };

  /** Marks `mask` as the area, or hands it to the request waiting for one. */
  const applyMark = (binding: AskMarkedAreaBinding, mask: Float32Array) => {
    if (getAskAreaRawState().pendingRequest !== null) {
      completeAskAreaMarkedGesture(binding, mask);
    } else {
      setAskMarkedArea(binding, mask);
      setAskAreaToolMode('idle');
    }
  };

  /**
   * A Point mark at `pt`, from a click (live or armed Point) or from the keyboard box's centre. `boxFallback`
   * (keyboard only) is the box the person placed: it is the mark whenever no object is found there. `known` answers
   * with a thing found before the click (askAreaThings.ts) in place of a pick.
   */
  const markPointAt = (
    pt: AskAreaPoint,
    grounding: boolean,
    boxFallback: Float32Array | null = null,
    combine: AskLiveClickCombine = 'replace',
    known?: typeof pickObjectAtPoint,
  ) => {
    if (!openDocument) return;
    const binding = {
      documentId: openDocument.id,
      revision: openDocument.revision,
      width: openDocument.width,
      height: openDocument.height,
    };
    if (grounding) {
      completeAskAreaGroundingPoint(binding, pt);
      return;
    }
    // Lighting is spatial and can cross objects. Use a compact feathered area around the click (or the placed box).
    if (area.pendingRequest?.pointTarget === 'area') {
      const radius = Math.max(8, Math.round(Math.min(openDocument.width, openDocument.height) * 0.16));
      completeAskAreaMarkedGesture(binding, boxFallback ?? rasterizeRoughBrushStroke([pt], radius, binding.width, binding.height));
      composerRef?.current?.focus({ preventScroll: true });
      return;
    }
    // A one-click subject confirmation (subject or background replacement) never applies the rough disc.
    const startedInToolMode = getAskAreaRawState().toolMode;
    const pendingConfirm = getAskAreaRawState().pendingRequest;
    const confirmingSubject = pendingConfirm?.mode === 'point';
    const excludePeople = confirmingSubject && readSubjectCorrectionV1(pendingConfirm.text)?.excludesPerson === true;
    const docSize = { width: openDocument.width, height: openDocument.height };
    const withoutPixels = () => {
      if (boxFallback) {
        applyMark(binding, boxFallback);
      } else if (confirmingSubject) {
        refuseAskAreaPointConfirm(ASK_AREA_COPY.subjectNotSeparated);
        return;
      } else {
        const disc = rasterizeRoughBrushStroke(
          [pt],
          Math.max(8, Math.round(Math.min(docSize.width, docSize.height) * 0.08)),
          docSize.width,
          docSize.height,
        );
        const liveDoc = useEditorStore.getState().document;
        const existing = combine === 'replace' || !liveDoc ? null : resolveActiveAskArea(liveDoc).featheredMask;
        const combined = combineAskAreaMasks(existing, disc, combine);
        if (combined) applyMark(binding, combined);
        else clearAskMarkedArea(liveDoc);
      }
      focusUnlessTyping(composerRef?.current);
    };
    if (!sampleMergedPixels) {
      withoutPixels();
      return;
    }
    // A newer click replaces any pick still in flight, and any Brush stroke's object still being found.
    pickAbortRef.current?.abort();
    cancelAskAreaBrushObjectResolution();
    cancelAskAreaRefinement();
    const abort = new AbortController();
    pickAbortRef.current = abort;
    pickForRef.current = { documentId: binding.documentId, revision: binding.revision, armed: startedInToolMode !== 'idle' };
    setFindingAt(known ? null : pt);
    setQuickPick(null);
    setAskAreaFinding(true);
    setAskAreaPickWarning(null);
    // A Send held for this click takes over from the request the click was answering: the mark then lands as a plain
    // mark, because landing for that request would send its words by itself.
    let detached = false;
    const usable = () => {
      const live = getAskAreaRawState();
      return !abort.signal.aborted && (detached || !(startedInToolMode !== 'idle' && live.toolMode === 'idle') && live.pendingRequest === pendingConfirm);
    };
    const pickEnded = noteAskAreaClickPick({
      lands: () => {
        const doc = useEditorStore.getState().document;
        return usable() && doc?.id === binding.documentId && (boxFallback !== null || doc.revision === binding.revision);
      },
      held: () => {
        if (pendingConfirm === null || detached) return;
        detached = true;
        pickForRef.current = { documentId: binding.documentId, revision: binding.revision, armed: false };
        cancelAskAreaPendingRequest();
        setAskAreaFinding(true);
      },
      cancel: () => {
        abort.abort();
        if (pickAbortRef.current === abort) {
          pickAbortRef.current = null;
          setFindingAt(null);
          setQuickPick(null);
          setAskAreaFinding(false);
        }
        clearAskMarkedArea(useEditorStore.getState().document);
      },
    });
    abort.signal.addEventListener('abort', pickEnded, { once: true });
    // The mark an earlier click made: a plain click that finds the same thing again asks for all of it.
    const marked = combine === 'replace' && pendingConfirm === null ? resolveActiveAskArea(openDocument).featheredMask : null;
    let refused = false;
    let noPixels = false;
    let warning = null as AskAreaPickWarning | null;
    const sampleKey = askAreaPickSampleKey(binding);
    const sampleAt = (edge: number) => readAskAreaPhoto(binding, edge, sampleMergedPixels, true);
    // Recolor has drawn the mark in to a garment: Shift adds the next garment, not the whole person again.
    const piece = combine === 'add' && isAskAreaPersonPiece(resolveActiveAskArea(openDocument).featheredMask);
    const pick = known ?? pickObjectAtPoint;
    void (piece ? async (options: Parameters<typeof pickObjectAtPoint>[0]) => await askAreaPersonPiece([pt], abort.signal) ?? pick(options) : pick)({
      // Read only when the worker does not already hold this revision's pixels.
      sample: () => readPick(binding),
      // Read only for a zoom window, and only while the photo is still the revision this click was made on.
      sampleAt,
      sampleKey,
      // A photo that changed while it was read is not one that cannot be read: the click was made on the other.
      onNoSample: () => { noPixels = isAskAreaPhotoOpen(binding); },
      docWidth: openDocument.width,
      docHeight: openDocument.height,
      docX: pt.x,
      docY: pt.y,
      documentId: openDocument.id,
      signal: abort.signal,
      ...(computeCutout ? { computeCutout } : {}),
      ...(confirmingSubject ? { onFallbackRefused: () => { refused = true; } } : {
        selector: { mode: 'click' as const, points: [pt] },
        again: isAskAreaPointPick(marked) ? marked : null,
        // The quick pick is on the photo at once, dashed, while the object finder works (or downloads).
        onQuickPick: (mask: Float32Array) => { if (pickAbortRef.current === abort) setQuickPick({ pick: abort, mask }); },
        onPickWarning: (kind: AskAreaPickWarning) => { warning = kind; },
      }),
      ...(excludePeople ? { excludePeople } : {}),
    })
      .then((mask) => {
        // Before the area is read below: a held Send had set it aside.
        pickEnded();
        if (!usable()) return;
        if (noPixels) {
          withoutPixels();
          return;
        }
        const liveDoc = useEditorStore.getState().document;
        if (
          mask
          && liveDoc
          && liveDoc.id === binding.documentId
          && liveDoc.revision === binding.revision
        ) {
          const existing = combine === 'replace' ? null : resolveActiveAskArea(liveDoc).featheredMask;
          const combined = combineAskAreaMasks(existing, mask, combine);
          if (combined) {
            const inMark = ({ x, y }: AskAreaPoint) => combined[Math.floor(y) * binding.width + Math.floor(x)]! >= 0.5;
            const points = [...askAreaPickPoints(existing), ...(combine === 'remove' ? [] : [pt])].filter(inMark);
            noteAskAreaPointPick(combined, points);
            // The outline is read again up close behind the mark, which is on the photo already. A backdrop keeps its
            // first outline: it is the photo's own edges.
            if (warning === null && isAskAreaModelObject(mask)) startAskAreaRefinement(combined, async (signal) => {
              const refined = await refinePickedObject({ mask, sampleKey, sampleAt, docWidth: binding.width, docHeight: binding.height, mode: 'click', points: [pt], signal });
              const better = refined && !signal.aborted ? combineAskAreaMasks(existing, refined, combine) : null;
              if (better) refineAskMarkedArea(binding, combined, noteAskAreaPointPick(better, points));
            });
            setTrace({ mask: combined, from: pt });
            applyMark(binding, combined);
            // The finder refused the click as background and the quick pick marked it anyway: say so before Send. A
            // model that could not start is said too: the mark came from this thread's fallback.
            if (warning === 'background' || warning === 'needs-connection') setAskAreaPickWarning(warning, combined, binding.documentId);
          } else {
            clearAskMarkedArea(liveDoc);
          }
        } else if (boxFallback) {
          applyMark(binding, boxFallback);
        } else if (refused) {
          refuseAskAreaPointConfirm(ASK_AREA_COPY.subjectNotSeparated);
        } else if (warning === 'unclear' || warning === 'needs-connection') {
          // Nothing is marked, and Point stays on for another click. Said only on the photo and revision clicked:
          // a pick that lands after a new selection or another photo says nothing.
          if (liveDoc && liveDoc.id === binding.documentId && liveDoc.revision === binding.revision) {
            setAskAreaPickWarning(warning, askAreaWarningMark(resolveActiveAskArea(liveDoc), liveDoc.selection), binding.documentId);
          }
        } else {
          setAskAreaToolMode('idle');
        }
        // The finder can take seconds, and a double-click that opens text for editing starts it too.
        focusUnlessTyping(composerRef?.current);
      })
      .finally(() => {
        pickEnded();
        if (pickAbortRef.current === abort) {
          pickAbortRef.current = null;
          setFindingAt(null);
          setQuickPick(null);
          setAskAreaFinding(false);
        }
      });
  };

  /**
   * Marks one of the photo's things from its little picture or from a click on it (`at`): the outline that was lit is
   * the outline that lands. After an edit the thing may have changed, so the photo is asked again at its place.
   */
  const markThing = (thing: AskAreaThing, combine: AskLiveClickCombine, at?: AskAreaPoint) => {
    const things = getAskAreaThings();
    if (!openDocument || !things) return;
    const mark = resolveActiveAskArea(openDocument);
    const marked = mark.source === 'ask' && mark.featheredMask ? askAreaThingsInMark(things, mark.featheredMask) : null;
    const known: typeof pickObjectAtPoint | undefined = things.revision !== openDocument.revision ? undefined
      : (options) => askAreaThingMask(things, thing, options, combine === 'remove' ? marked ?? new Set() : null);
    markPointAt(at ?? { x: thing.x * openDocument.width, y: thing.y * openDocument.height }, area.pendingRequest?.pointTarget === 'grounding', null, combine, known);
  };

  // Live-photo hover outlines and click-vs-drag marking on #canvas-workspace while Ask is open on Move.
  const liveRef = useRef({
    activeTool,
    computeCutout,
    liveHoverOutlines: area.liveHoverOutlines,
    openDocument,
    panPassing,
    clientToDocument,
    markPointAt,
    markThing,
  });
  liveRef.current = {
    activeTool,
    computeCutout,
    liveHoverOutlines: area.liveHoverOutlines,
    openDocument,
    panPassing,
    clientToDocument,
    markPointAt,
    markThing,
  };
  // A right-click off the mark marks the object under it only once this overlay says how; with no marker the
  // layer picker opens instead (askAreaMenu's gate). Reads liveRef so the marker never holds a stale document.
  useEffect(() => {
    if (!active || suppressed) return undefined;
    const undo = [provideAskAreaContextMarker((pt) => liveRef.current.markPointAt(pt, false)),
      provideAskAreaThingMarker((thing, combine) => liveRef.current.markThing(thing, combine))];
    return () => undo.forEach(run => run());
  }, [active, suppressed]);
  const liveDocId = openDocument?.id ?? null;
  const liveDocRevision = openDocument?.revision ?? -1;
  useEffect(() => {
    const clearHover = () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      hoverAbortRef.current?.abort();
      hoverAbortRef.current = null;
      setHoverMask(null);
      setAskAreaLitThing(null);
    };
    if (!liveMode || !host || !liveDocId) {
      livePressRef.current = null;
      clearHover();
      return undefined;
    }
    const onPointerDown = (event: PointerEvent) => {
      clearHover();
      const cur = liveRef.current;
      const doc = cur.openDocument;
      if (!doc || cur.panPassing || !isLiveCanvasTarget(event.target)) {
        livePressRef.current = null;
        return;
      }
      const pt = cur.clientToDocument(event, false);
      livePressRef.current = beginAskLivePointerPress(
        { askOpen: true, activeTool: cur.activeTool, blocked: false },
        {
          clientX: event.clientX,
          clientY: event.clientY,
          docX: pt.x,
          docY: pt.y,
          docWidth: doc.width,
          docHeight: doc.height,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          button: event.button,
        },
      );
    };
    const onPointerMove = (event: PointerEvent) => {
      if (livePressRef.current) {
        livePressRef.current = moveAskLivePointerPress(livePressRef.current, { clientX: event.clientX, clientY: event.clientY });
        return;
      }
      const cur = liveRef.current;
      const doc = cur.openDocument;
      if (
        !doc
        || event.buttons !== 0
        || cur.panPassing
        || !cur.liveHoverOutlines
        || getAskAreaRawState().finding
        || !sampleRef.current
        || !isLiveCanvasTarget(event.target)
      ) {
        clearHover();
        return;
      }
      const pt = cur.clientToDocument(event, false);
      if (pt.x < 0 || pt.y < 0 || pt.x >= doc.width || pt.y >= doc.height || textLayerAtDocumentPoint(doc, pt)) {
        clearHover();
        return;
      }
      // A thing found beforehand lights at once; anywhere else the quick pick looks once the pointer rests.
      const thing = askAreaThingAt(doc, pt.x, pt.y);
      if (thing) {
        if (hoverTimerRef.current !== null || hoverAbortRef.current) clearHover();
        setHoverMask(null);
        setAskAreaLitThing(thing);
        return;
      }
      setAskAreaLitThing(null);
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      hoverAbortRef.current?.abort();
      hoverAbortRef.current = null;
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        const latest = liveRef.current;
        const currentDoc = latest.openDocument;
        if (
          !currentDoc
          || currentDoc.id !== doc.id
          || currentDoc.revision !== doc.revision
          || !sampleRef.current
          || !latest.liveHoverOutlines
          || latest.panPassing
          || getAskAreaRawState().finding
          || getAskAreaRawState().toolMode !== 'idle'
        ) {
          return;
        }
        const abort = new AbortController();
        hoverAbortRef.current = abort;
        // Quick pick only: hover never touches `selector` or `prefetchAskAreaSelector`.
        void pickObjectAtPoint({
          sample: () => readPick({ documentId: currentDoc.id, revision: currentDoc.revision }),
          sampleKey: askAreaPickSampleKey({ documentId: currentDoc.id, revision: currentDoc.revision }),
          docWidth: currentDoc.width,
          docHeight: currentDoc.height,
          docX: pt.x,
          docY: pt.y,
          documentId: currentDoc.id,
          signal: abort.signal,
          ...(latest.computeCutout ? { computeCutout: latest.computeCutout } : {}),
          onFallbackRefused: () => undefined,
        }).then((mask) => {
          if (abort.signal.aborted || hoverAbortRef.current !== abort) return;
          setHoverMask(mask);
        }).catch(() => undefined);
      }, ASK_LIVE_HOVER_REST_MS);
    };
    const onPointerUp = (event: PointerEvent) => {
      const press = livePressRef.current;
      livePressRef.current = null;
      if (!press) return;
      const cur = liveRef.current;
      const doc = cur.openDocument;
      if (!doc) return;
      const outcome = finishAskLivePointerPress(
        { askOpen: true, activeTool: cur.activeTool, blocked: cur.panPassing },
        press,
        { clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey, altKey: event.altKey },
      );
      if (!outcome) return;
      if (outcome.kind === 'clear') {
        pickAbortRef.current?.abort();
        pickAbortRef.current = null;
        setFindingAt(null);
        setQuickPick(null);
        setAskAreaFinding(false);
        if (resolveActiveAskArea(doc).hasArea) clearAskMarkedArea(doc);
        return;
      }
      // Words are a layer: a click takes hold of them and a double-click edits them. There is no thing to outline in them.
      if (textLayerAtDocumentPoint(doc, outcome.point)) return;
      const mark = resolveActiveAskArea(doc);
      if (outcome.combine === 'remove' && !mark.hasArea) return;
      // The lit outline is what a click marks. On a thing that is marked already a click takes the part of it there; of
      // one that was found in one piece it asks for all.
      const things = getAskAreaThings();
      const thing = cur.liveHoverOutlines ? askAreaThingAt(doc, outcome.point.x, outcome.point.y) : null;
      const again = things && thing && outcome.combine !== 'remove' && mark.source === 'ask' && mark.featheredMask && askAreaThingsInMark(things, mark.featheredMask).has(thing);
      const next = again ? askAreaPartAt(things, thing, outcome.point.x, outcome.point.y) : thing;
      if (next) cur.markThing(next, outcome.combine, outcome.point);
      else cur.markPointAt(outcome.point, false, null, outcome.combine);
    };
    const onPointerCancel = () => {
      livePressRef.current = null;
      clearHover();
    };
    const onPointerLeave = () => {
      clearHover();
    };
    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerup', onPointerUp);
    host.addEventListener('pointercancel', onPointerCancel);
    host.addEventListener('pointerleave', onPointerLeave);
    return () => {
      livePressRef.current = null;
      clearHover();
      host.removeEventListener('pointerdown', onPointerDown);
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerup', onPointerUp);
      host.removeEventListener('pointercancel', onPointerCancel);
      host.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [host, liveDocId, liveDocRevision, liveMode, readPick]);

  // Any zoom or pan (wheel, keyboard, pinch, zoom bar, or hand drag) invalidates the live hover outline under the cursor.
  useEffect(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    hoverAbortRef.current?.abort();
    hoverAbortRef.current = null;
    setHoverMask(null);
    setAskAreaLitThing(null);
  }, [viewport.zoom, viewport.panX, viewport.panY]);

  if (!visible || !host || !openDocument) return null;

  // Position via transform rather than left/top so zooming and panning run on the compositor without layout shifts.
  const frame = {
    left: 0,
    top: 0,
    width: openDocument.width * viewport.zoom,
    height: openDocument.height * viewport.zoom,
    transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0)`,
  };
  const screenRadiusPx = brushScreenRadiusPx;
  const brushRadiusDocPx = Math.max(6, Math.round(screenRadiusPx / Math.max(0.05, viewport.zoom)));
  const downloadArcRadius = brushRadiusDocPx + 7 / Math.max(0.05, viewport.zoom);
  const downloadPercent = download ? Math.max(1, Math.floor((100 * download.loaded) / Math.max(1, download.total))) : 0;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!interactive || area.finding || event.metaKey || event.ctrlKey || event.altKey) return;
    const { width, height } = openDocument;
    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      event.stopPropagation();
      setKeyboardRect(current => current === null
        ? askAreaKeyboardStartRect(width, height)
        : stepAskAreaKeyboardRect(current, event.key, event.shiftKey, width, height));
      return;
    }
    if (event.key !== 'Enter' || keyboardRect === null) return;
    event.preventDefault();
    event.stopPropagation();
    // As with a stroke, a box drawn for a waiting request is that box alone, never added to the earlier mark.
    const base = area.pendingRequest === null && area.source === 'ask' ? area.featheredMask : null;
    const box = askAreaKeyboardRectMask(keyboardRect, width, height, base);
    setKeyboardRect(null);
    if (area.toolMode === 'point') {
      // Point from the keyboard asks the object finder about the box's centre, exactly as a click there would.
      const centre = {
        x: Math.min(width - 0.001, keyboardRect.x + keyboardRect.width / 2),
        y: Math.min(height - 0.001, keyboardRect.y + keyboardRect.height / 2),
      };
      markPointAt(centre, area.pendingRequest?.pointTarget === 'grounding', box);
      return;
    }
    applyMark({ documentId: openDocument.id, revision: openDocument.revision, width, height }, box);
    composerRef?.current?.focus({ preventScroll: true });
  };

  const strokeMask = (stroke: NonNullable<typeof strokeRef.current>): Float32Array => stroke.erase && stroke.baseMask
    ? eraseRoughBrushStroke(stroke.points, stroke.radiusDocPx, stroke.width, stroke.height, stroke.baseMask)
    : rasterizeRoughBrushStroke(stroke.points, stroke.radiusDocPx, stroke.width, stroke.height, stroke.baseMask);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || event.button !== 0 || panPassing) return;
    event.preventDefault();
    event.stopPropagation();
    const grounding = area.pendingRequest?.pointTarget === 'grounding';
    const pt = clientToDocument(event, !grounding);
    if (grounding && (pt.x < 0 || pt.y < 0 || pt.x >= openDocument.width || pt.y >= openDocument.height)) return;
    setCursorDoc(pt);

    if (area.toolMode === 'point') {
      markPointAt(pt, grounding);
      return;
    }

    setAskAreaPickWarning(null);
    // A new stroke replaces a Point pick still in flight.
    if (pickAbortRef.current) {
      pickAbortRef.current.abort();
      pickAbortRef.current = null;
      setFindingAt(null);
      setQuickPick(null);
      setAskAreaFinding(false);
    }
    const pointerId = event.pointerId ?? 0;
    event.currentTarget.setPointerCapture?.(pointerId);
    // A stroke refines the area that is already there, whether Ask marked it or the editor selection supplied it.
    const baseMask = area.pendingRequest === null && area.hasArea ? area.featheredMask : null;
    const erase = event.altKey && baseMask !== null;
    setErasing(erase);
    strokeRef.current = {
      pointerId,
      points: [pt],
      radiusDocPx: brushRadiusDocPx,
      baseMask,
      erase,
      docId: openDocument.id,
      revision: openDocument.revision,
      width: openDocument.width,
      height: openDocument.height,
    };
    setLiveBrushMask(strokeMask(strokeRef.current));
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const pt = clientToDocument(event);
    setCursorDoc(pt);
    const stroke = strokeRef.current;
    if (!stroke) setErasing(event.altKey && area.pendingRequest === null && area.hasArea);
    const pointerId = event.pointerId ?? 0;
    if (!stroke || stroke.pointerId !== pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    // A busy frame hands over several pointer moves as one event. Reading every one keeps the stroke's path, and so
    // the object it resolves to, the same however the frames fell (the last position alone cut the stroke's corners).
    const native = event.nativeEvent as Partial<Pick<PointerEvent, 'getCoalescedEvents'>>;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents.call(event.nativeEvent) : [];
    const samples = coalesced.length > 0 ? coalesced.map(sample => clientToDocument(sample)) : [pt];
    const step = Math.max(1, stroke.radiusDocPx * 0.2);
    let added = false;
    for (const sample of samples) {
      const prev = stroke.points[stroke.points.length - 1]!;
      if (Math.hypot(sample.x - prev.x, sample.y - prev.y) < step) continue;
      stroke.points.push(sample);
      added = true;
    }
    if (added) setLiveBrushMask(strokeMask(stroke));
  };

  const finishBrushStroke = (pointerId: number, target: HTMLDivElement) => {
    const stroke = strokeRef.current;
    if (!stroke || stroke.pointerId !== pointerId) return;
    strokeRef.current = null;
    target.releasePointerCapture?.(pointerId);
    const committed = strokeMask(stroke);
    setLiveBrushMask(null);
    if (stroke.baseMask && (isAskAreaPointPick(stroke.baseMask) || strokesOnPointPick.has(stroke.baseMask))) strokesOnPointPick.add(committed);
    if (!stroke.erase && sampleMergedPixels) {
      // An object-level request may later ask which object this rough stroke points at (askAreaBrushObject.ts).
      const photo = { documentId: stroke.docId, revision: stroke.revision };
      const sampleAt = (edge: number) => readAskAreaPhoto(photo, edge, sampleMergedPixels, true);
      noteAskAreaBrushStroke(committed, stroke.width, stroke.height, async (seed, signal) => {
        if (!isAskAreaPhotoOpen(photo)) return null;
        return pickObjectAtPoint({
          // Read only when the worker does not already hold this revision's pixels.
          sample: () => readPick(photo),
          sampleAt,
          sampleKey: askAreaPickSampleKey(photo),
          docWidth: stroke.width, docHeight: stroke.height, docX: seed.x, docY: seed.y,
          documentId: stroke.docId, signal,
          ...(computeCutout ? { computeCutout } : {}),
          // A stroke that finds no object keeps its own outline rather than a rough disc.
          onFallbackRefused: () => undefined,
          selector: { mode: 'stroke', points: stroke.points },
        });
      }, stroke.points, (object, signal) => refinePickedObject({
        mask: object, mode: 'stroke', points: stroke.points, docWidth: stroke.width, docHeight: stroke.height, signal,
        sampleKey: askAreaPickSampleKey(photo), sampleAt,
      }));
    }
    const liveDoc = useEditorStore.getState().document;
    if (liveDoc && liveDoc.id === stroke.docId && liveDoc.revision === stroke.revision) {
      const binding = {
        documentId: stroke.docId,
        revision: stroke.revision,
        width: stroke.width,
        height: stroke.height,
      };
      if (getAskAreaRawState().pendingRequest !== null) {
        completeAskAreaMarkedGesture(binding, committed);
        composerRef?.current?.focus({ preventScroll: true });
      } else if (stroke.erase && !committed.some(weight => weight > 0.001)) {
        // Brushed away entirely: there is no area left to keep.
        clearAskMarkedArea(liveDoc);
      } else {
        setAskMarkedArea(binding, committed);
      }
    }
  };

  // A stroke in progress holds pointer capture, so stepping aside never cuts it short.
  const passesToCanvas = panPassing && strokeRef.current === null;

  return createPortal(
    <section
      aria-label={ASK_AREA_COPY.canvasOverlayRegion}
      data-ask-area-overlay={liveMode ? 'live' : area.toolMode}
      // `askAreaLink` sets `data-ask-area-linked` here while the composer chip or the photo tag is hovered or focused.
      ref={bindAskAreaLinkSection}
      className="pointer-events-none absolute inset-0 z-[7] overflow-hidden [&_[data-ask-area-wash]]:[transition:opacity_var(--mo-swap)_var(--ease-out),filter_var(--mo-swap)_var(--ease-out)] [&_[data-ask-area-vector-edge]]:[transition:opacity_var(--mo-swap)_var(--ease-out),filter_var(--mo-swap)_var(--ease-out)] motion-reduce:[&_[data-ask-area-wash]]:[transition:none] motion-reduce:[&_[data-ask-area-vector-edge]]:[transition:none] [&[data-ask-area-linked]_[data-ask-area-wash]]:[filter:brightness(1.35)_drop-shadow(0_0_4px_rgb(255_255_255/.7))] [&[data-ask-area-linked]_[data-ask-area-vector-edge]]:[filter:brightness(1.35)_drop-shadow(0_0_4px_rgb(255_255_255/.7))]"
    >
      <div
        ref={surfaceRef}
        data-ask-area-surface={interactive ? area.toolMode : undefined}
        // Keyboard marking: the surface takes focus, arrows place a box, Shift+arrows size it, Enter marks it.
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? 'application' : undefined}
        aria-label={interactive ? (area.toolMode === 'point' ? ASK_AREA_COPY.keyboardPoint : ASK_AREA_COPY.keyboardMark) : undefined}
        className={`absolute ${interactive ? `${passesToCanvas ? 'pointer-events-none' : `pointer-events-auto ${area.toolMode === 'point' ? ASK_AREA_POINT_CURSOR_CLASS : 'cursor-crosshair'}`} touch-none focus-ring ask-focus-ring` : 'pointer-events-none'}`}
        style={frame}
        onKeyDown={handleKeyDown}
        onFocus={() => { if (interactive) setAskAreaSurfaceFocused(true); }}
        onBlur={() => { setKeyboardRect(null); setAskAreaSurfaceFocused(false); }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        // The drawn cursor leaves with the pointer; a stroke in progress keeps its ring.
        onPointerLeave={() => { if (!strokeRef.current) setCursorDoc(null); }}
        onPointerUp={(event) => {
          if (interactive) {
            event.stopPropagation();
            finishBrushStroke(event.pointerId ?? 0, event.currentTarget);
          }
        }}
        onPointerCancel={(event) => {
          if (strokeRef.current?.pointerId === (event.pointerId ?? 0)) {
            strokeRef.current = null;
            setLiveBrushMask(null);
          }
        }}
      >
        {displayedMask ? (
          <>
            <canvas
              ref={fillCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full select-none"
            />
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={ASK_AREA_COPY.canvasWashLabel}
              data-ask-area-wash={outline ? 'outline' : 'true'}
              data-ask-area-finding={findingObject ? 'true' : undefined}
              style={{ opacity: strokeEdgeOpacity, ...(vectorEdge ? RASTER_EDGE_CLIPPED : {}) }}
              className={`pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-[var(--mo-swap)] ease-out motion-reduce:transition-none`}
            />
            <canvas
              ref={shimmerCanvasRef}
              aria-hidden="true"
              data-ask-area-shimmer="true"
              style={{ opacity: 0, filter: 'brightness(1.8) drop-shadow(0 0 3px rgb(255 255 255 / 0.85))' }}
              className="pointer-events-none absolute inset-0 h-full w-full select-none"
            />
          </>
        ) : null}
        {quickMask ? (
          <canvas
            ref={quickCanvasRef}
            aria-hidden="true"
            data-ask-area-quick="true"
            style={vectorQuick ? RASTER_EDGE_CLIPPED : undefined}
            className="pointer-events-none absolute inset-0 h-full w-full select-none animate-fade-in motion-reduce:animate-none"
          />
        ) : null}
        {shownHoverMask ? (
          <canvas
            ref={hoverCanvasRef}
            aria-hidden="true"
            data-ask-area-hover="true"
            style={{ opacity: HOVER_OUTLINE_OPACITY, ...(vectorHover ? RASTER_EDGE_CLIPPED : {}) }}
            className="pointer-events-none absolute inset-0 h-full w-full select-none animate-fade-in motion-reduce:animate-none"
          />
        ) : null}
        {displayedMask && objectMask ? (
          <canvas
            ref={objectCanvasRef}
            aria-hidden="true"
            data-ask-area-object="true"
            style={{ opacity: objectShown && brushUse !== 'stroke' ? 1 : 0, ...(vectorObject ? RASTER_EDGE_CLIPPED : {}) }}
            className="pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-[var(--mo-swap)] ease-out motion-reduce:transition-none"
          />
        ) : null}
        {vectorEdge && edgeMask ? (
          <AskAreaVectorEdge mask={edgeMask} docWidth={documentWidth} docHeight={documentHeight}
            variant={strokeEdgeOpacity === QUIET_STROKE_OPACITY ? 'quiet' : 'solid'}
            traceFrom={trace && traceMask ? trace.from : null}
            {...(traceSince && traceSince.trace === trace ? { traceSince: traceSince.at } : {})}
            {...(strokeEdgeOpacity === 0 ? { style: { opacity: 0 } } : {})}
            className="transition-opacity duration-[var(--mo-swap)] ease-out motion-reduce:transition-none" />
        ) : null}
        {displayedMask && objectMask && vectorObject && objectWash ? (
          <AskAreaVectorEdge mask={objectWash} docWidth={documentWidth} docHeight={documentHeight} variant="solid" traceFrom={null}
            style={{ opacity: objectShown && brushUse !== 'stroke' ? 1 : 0 }}
            className="transition-opacity duration-[var(--mo-swap)] ease-out motion-reduce:transition-none" />
        ) : null}
        {vectorQuick && quickWash ? (
          <AskAreaVectorEdge mask={quickWash} docWidth={documentWidth} docHeight={documentHeight} variant="dashed" traceFrom={null}
            className="animate-fade-in motion-reduce:animate-none" />
        ) : null}
        {vectorHover && hoverWash ? (
          <AskAreaVectorEdge mask={hoverWash} docWidth={documentWidth} docHeight={documentHeight} variant="quiet" traceFrom={null}
            className="animate-fade-in motion-reduce:animate-none" />
        ) : null}
        {litThing ? (
          <AskAreaVectorEdge mask={askAreaThingWash(litThing)} docWidth={documentWidth} docHeight={documentHeight} variant="solid" traceFrom={null}
            className="animate-fade-in motion-reduce:animate-none" />
        ) : null}
        {interactive && keyboardRect ? (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox={`0 0 ${openDocument.width} ${openDocument.height}`} data-ask-area-keyboard-rect="true">
            <rect x={keyboardRect.x} y={keyboardRect.y} width={keyboardRect.width} height={keyboardRect.height}
              fill="#ffffff" fillOpacity="0.16" stroke="rgb(18 18 24 / 0.85)" strokeWidth="4" vectorEffect="non-scaling-stroke" />
            <rect x={keyboardRect.x} y={keyboardRect.y} width={keyboardRect.width} height={keyboardRect.height}
              fill="none" stroke="#ffffff" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : null}
        {interactive ? (
          <p aria-hidden="true" className="pointer-events-none absolute left-2 top-2 hidden rounded-full border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-secondary shadow-md [[data-ask-area-surface]:focus-visible_&]:block">
            {area.toolMode === 'point' ? ASK_AREA_COPY.keyboardPoint : ASK_AREA_COPY.keyboardMark}
          </p>
        ) : null}
        {findingAt ? (
          // The Point mark while its object is found: the brush ring's two-tone edge, still, with the light travelling round it.
          <><svg
            aria-hidden="true"
            data-ask-area-finding="point"
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox={`0 0 ${openDocument.width} ${openDocument.height}`}
          >
            <circle cx={findingAt.x} cy={findingAt.y} r={brushRadiusDocPx} fill="#ffffff" fillOpacity="0.16"
              stroke="rgb(18 18 24 / 0.85)" strokeWidth="4" vectorEffect="non-scaling-stroke" />
            <circle cx={findingAt.x} cy={findingAt.y} r={brushRadiusDocPx} fill="none"
              stroke="#ffffff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            {download ? (
              // The object finder's first download, as the real share of bytes so far, round the click.
              <g data-ask-area-download-arc={String(downloadPercent)}>
                <circle cx={findingAt.x} cy={findingAt.y} r={downloadArcRadius} fill="none"
                  stroke="rgb(18 18 24 / 0.55)" strokeWidth="5" vectorEffect="non-scaling-stroke" />
                <circle cx={findingAt.x} cy={findingAt.y} r={downloadArcRadius} fill="none" pathLength={100}
                  stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${String(downloadPercent)} 100`}
                  transform={`rotate(-90 ${String(findingAt.x)} ${String(findingAt.y)})`} vectorEffect="non-scaling-stroke"
                  className="transition-[stroke-dasharray] duration-[var(--mo-swap)] motion-reduce:transition-none" />
              </g>
            ) : null}
          </svg>
          {/* While the download question waits, nothing is being found: the ring stays, the light does not run. */}
          {finderAsking ? null : <EnergyEdge view={FINDING_ENERGY} on="area" shape="round" style={{ inset: 'auto', borderRadius: '9999px',
            left: `${String((findingAt.x - brushRadiusDocPx) / openDocument.width * 100)}%`, top: `${String((findingAt.y - brushRadiusDocPx) / openDocument.height * 100)}%`,
            width: `${String(brushRadiusDocPx * 2 / openDocument.width * 100)}%`, height: `${String(brushRadiusDocPx * 2 / openDocument.height * 100)}%` }} />}</>
        ) : null}
        {interactive && area.toolMode === 'point' && cursorDoc && !passesToCanvas ? (
          <AskAreaCursor mode="point" at={cursorDoc} radiusDocPx={brushRadiusDocPx} erasing={false} zoom={viewport.zoom}
            tag={area.pendingRequest?.mode === 'point' && area.pendingRequest.pointTarget !== 'area' ? ASK_AREA_LIVE_COPY.cursorTagKeepProduct : null} />
        ) : null}
        {area.toolMode === 'brush' && cursorDoc && !passesToCanvas ? (
          <AskAreaCursor mode="brush" at={cursorDoc} radiusDocPx={brushRadiusDocPx} erasing={erasing}
            pressed={liveBrushMask !== null} zoom={viewport.zoom} />
        ) : null}
      </div>
    </section>,
    host,
  );
}
