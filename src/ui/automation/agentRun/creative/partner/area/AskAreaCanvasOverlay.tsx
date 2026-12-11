import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { ASK_AREA_COPY } from './askAreaCopy';
import {
  markEdgeDistance,
  markEdgeSeeds,
  resampleAreaMaskNearest,
} from '@/lib/selection/areaMaskFeather';
import { createLatestAreaMaskGeometry } from '@/lib/selection/areaMaskOffMain';
import type { Selection } from '@/model/Selection';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import {
  ASK_AREA_PICK_SAMPLE_EDGE,
  askAreaPickSampleKey,
  eraseRoughBrushStroke,
  pickObjectAtPoint,
  prefetchAskAreaSelector,
  provideAskAreaQuickPickPhoto,
  warmAskAreaQuickPick,
  rasterizeRoughBrushStroke,
  type AskAreaPoint,
  type PickObjectAtPointOptions,
} from './askAreaSegmentation';
import {
  cancelAskAreaPendingRequest,
  clearAskMarkedArea,
  completeAskAreaGroundingPoint,
  completeAskAreaMarkedGesture,
  getAskAreaRawState,
  refuseAskAreaPointConfirm,
  setAskAreaFinding,
  setAskAreaSurfaceFocused,
  setAskAreaToolMode,
  setAskMarkedArea,
  useActiveAskArea,
  type AskAreaWashMask,
  type AskMarkedAreaBinding,
} from './askAreaState';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { noteAskAreaPointPick, useAskAreaShownMask } from './askAreaHideCover';
import {
  cancelAskAreaBrushObjectResolution,
  isAskAreaBrushStroke,
  noteAskAreaBrushStroke,
  resolveAskAreaBrushObject,
  useAskAreaBrushUse,
} from './askAreaBrushObject';

const MAX_WASH_EDGE = 1536;
/** The brushed stroke's own edge while the resolved object's outline is shown around it, before any request. */
const QUIET_STROKE_OPACITY = 0.4;
/** A selection's wash is feathered at this size; the canvas scales it to the photo frame. */
const SELECTION_WASH_EDGE = 1024;
const DEFAULT_ASK_RGB: readonly [number, number, number] = [255, 122, 80];

interface PaintAskMarkOptions {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly zoom: number;
  /** Marks with light: the photo outside the area dims a little, the inside keeps its own colour. */
  readonly fill: boolean;
  /** The two-tone edge: light core inside, dark halo outside. */
  readonly contour: boolean;
  /** The edge in dashes: an intermediate answer (the quick pick) while the object finder still works. */
  readonly dashed?: boolean;
}

/** A mark's wash-size weights and edge distances, which every layer of that mark (wash, edge) paints from. */
interface MarkGeometry {
  readonly washW: number;
  readonly washH: number;
  readonly weights: Float32Array;
  readonly dist: Float32Array;
}

const markGeometryCache = new WeakMap<Float32Array, MarkGeometry>();

/** Resamples the mark to the wash and measures its edge once per mark, not once per canvas or zoom step. */
function markGeometry(displayedMask: AskAreaWashMask, washW: number, washH: number): MarkGeometry {
  const cached = markGeometryCache.get(displayedMask.data);
  if (cached && cached.washW === washW && cached.washH === washH) return cached;
  const weights = resampleAreaMaskNearest(displayedMask.data, displayedMask.width, displayedMask.height, washW, washH);
  const geometry = { washW, washH, weights, dist: markEdgeDistance(weights, washW, washH) };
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
function hardSelectionWash(selection: Selection, documentWidth: number, documentHeight: number): AskAreaWashMask {
  const { washW, washH } = selectionWashSize(documentWidth, documentHeight);
  const data = resampleAreaMaskNearest(selection.data, documentWidth, documentHeight, washW, washH);
  const wash = Object.freeze({ data, width: washW, height: washH });
  const geom = markWashSize(documentWidth, documentHeight);
  const weights = resampleAreaMaskNearest(data, washW, washH, geom.washW, geom.washH);
  markGeometryCache.set(data, { washW: geom.washW, washH: geom.washH, weights, dist: markEdgeSeeds(weights, geom.washW, geom.washH) });
  return wash;
}

/** The display wash's size for a selection: longest edge SELECTION_WASH_EDGE, as `selectionWashMask` sizes it. */
function selectionWashSize(width: number, height: number): { washW: number; washH: number } {
  const scale = Math.min(1, SELECTION_WASH_EDGE / Math.max(width, height));
  return { washW: Math.max(1, Math.round(width * scale)), washH: Math.max(1, Math.round(height * scale)) };
}

/** Paints one layer of a mark (its wash, its edge, or both) into a canvas the size of the photo frame. */
function paintAskMark(element: HTMLCanvasElement, displayedMask: AskAreaWashMask, options: PaintAskMarkOptions): void {
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = element.getContext('2d');
  } catch {
    context = null;
  }
  if (!context) return;
  const openDocument = { width: options.documentWidth, height: options.documentHeight };
  const { zoom } = options;

  const { scale, washW, washH } = markWashSize(openDocument.width, openDocument.height);
  if (element.width !== washW) element.width = washW;
  if (element.height !== washH) element.height = washH;

  const image = context.createImageData(washW, washH);
  const pixels = image.data;
  const { weights, dist } = markGeometry(displayedMask, washW, washH);
  // Two-tone contour: a light core inside the area's half-weight edge and a dark halo just outside it, so the mark
  // reads on light, dark, warm and saturated photo content alike. Widths are held near MARK_LINE_SCREEN_PX on
  // screen whatever the zoom, so a zoomed-out photo keeps a visible edge, and each tone's outer half pixel fades
  // with its distance, so the line is smooth at screen scale rather than stepped.
  const washPerScreenPx = scale / Math.max(0.05, zoom);
  const line = Math.max(0.75, MARK_LINE_SCREEN_PX * washPerScreenPx);
  const dashCell = Math.max(2, Math.round(MARK_DASH_SCREEN_PX * washPerScreenPx));
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    const isIn = w > 0.5;
    const d = dist[i]!;
    let r: number;
    let g: number;
    let b: number;
    let alpha = 0;
    const cover = options.contour ? Math.min(1, Math.max(0, line + 0.5 - d)) : 0;
    const gap = options.dashed === true && cover > 0
      && ((Math.floor((i % washW) / dashCell) + Math.floor(Math.floor(i / washW) / dashCell)) & 1) === 1;
    if (cover > 0 && !gap) {
      if (isIn) { r = 255; g = 255; b = 255; alpha = Math.round(240 * cover); }
      else { r = MARK_HALO_RGB[0]; g = MARK_HALO_RGB[1]; b = MARK_HALO_RGB[2]; alpha = Math.round(215 * cover); }
    } else if (!options.fill) {
      continue;
    } else {
      // Light, not paint: a faint lift inside (a black or white object keeps its own colour) and the rest of the
      // photo dimmed, so the marked part is the brightest thing on the canvas.
      const lift = w * MARK_LIFT_ALPHA_MAX;
      const dim = (1 - w) * MARK_DIM_ALPHA_MAX;
      if (lift >= dim) { r = 255; g = 255; b = 255; alpha = Math.round(lift); }
      else { r = 0; g = 0; b = 0; alpha = Math.round(dim); }
      if (alpha <= 0) continue;
    }
    const idx = i * 4;
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = alpha;
  }
  context.putImageData(image, 0, 0);
}

/** The Ask accent from a CSS colour string (hex or rgb), or the default accent. */
export function parseCssColorRgb(raw: string): readonly [number, number, number] {
  const trimmed = raw.trim();
  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(trimmed);
  if (hex6) {
    return [parseInt(hex6[1]!, 16), parseInt(hex6[2]!, 16), parseInt(hex6[3]!, 16)];
  }
  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed);
  if (hex3) {
    return [
      parseInt(hex3[1]! + hex3[1]!, 16),
      parseInt(hex3[2]! + hex3[2]!, 16),
      parseInt(hex3[3]! + hex3[3]!, 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }
  return DEFAULT_ASK_RGB;
}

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
const MARK_HALO_RGB: readonly [number, number, number] = [18, 18, 24];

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

export interface AskAreaCanvasOverlayProps {
  readonly active: boolean;
  readonly suppressed?: boolean;
  readonly sampleMergedPixels?: ((maxEdge?: number) => PixelBuffer | null) | undefined;
  readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
  readonly returnManualMarkingFocusToCanvas?: boolean;
  readonly computeCutout?: PickObjectAtPointOptions['computeCutout'];
}

const FINDING_ENERGY = energyView('reading');

/**
 * Portals Ask's soft `--ask` feathered wash and pointer marking gestures (`Point at Object` and
 * `Brush Area`) over `#canvas-workspace` without writing History or altering `CanvasView`.
 */
export function AskAreaCanvasOverlay({
  active,
  suppressed = false,
  sampleMergedPixels,
  composerRef,
  returnManualMarkingFocusToCanvas = false,
  computeCutout,
}: AskAreaCanvasOverlayProps) {
  const openDocument = useDocumentExceptEffectPreview();
  const viewport = useEditorStore((s) => s.viewport);
  const zoom = viewport.zoom;
  const draftPresent = useCanvasDraftPresent();
  const area = useActiveAskArea(openDocument);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [liveBrushMask, setLiveBrushMask] = useState<Float32Array | null>(null);
  const [cursorDoc, setCursorDoc] = useState<AskAreaPoint | null>(null);
  const [erasing, setErasing] = useState(false);
  /** Where a Point pick in flight was clicked: light travels round the mark there until the object's outline arrives. */
  const [findingAt, setFindingAt] = useState<AskAreaPoint | null>(null);
  /** The quick pick's answer for the pick in flight, shown dashed until the object finder's mask replaces it. */
  const [quickPick, setQuickPick] = useState<{ readonly pick: AbortController; readonly mask: Float32Array } | null>(null);
  /** A Point mark that just landed: its outline traces itself on from the side that was clicked. */
  const [trace, setTrace] = useState<{ readonly mask: Float32Array; readonly from: AskAreaPoint } | null>(null);
  const download = useAskAreaSelectorDownload();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const quickCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shimmerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fillCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
  /** The box arrow keys move while the marking surface has keyboard focus; null until the first arrow key. */
  const [keyboardRect, setKeyboardRect] = useState<AskAreaKeyboardRect | null>(null);

  useEffect(() => {
    setHost(document.getElementById('canvas-workspace'));
  }, []);

  useEffect(() => {
    return () => {
      pickAbortRef.current?.abort();
      setAskAreaFinding(false);
    };
  }, []);

  useEffect(() => {
    if ((!active || suppressed) && area.toolMode !== 'idle') {
      setAskAreaToolMode('idle');
    }
  }, [active, area.toolMode, suppressed]);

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
      cancelAskAreaPendingRequest();
      // A pending request returns to the composer so its words can be revised.
      const focusTarget = focusCanvas ? host : composerRef?.current;
      focusTarget?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [area.toolMode, composerRef, host, returnManualMarkingFocusToCanvas]);

  // Entering Point or Brush starts the object finder on its way (chunk and model, once per session; askAreaSegmentation.ts)
  // and, once it is on this device, encodes the photo ahead of the first mark.
  const warmKey = area.toolMode !== 'idle' && openDocument && sampleMergedPixels
    && typeof navigator !== 'undefined' && 'gpu' in navigator
    ? askAreaPickSampleKey({ documentId: openDocument.id, revision: openDocument.revision }) : null;
  const sampleRef = useRef(sampleMergedPixels);
  sampleRef.current = sampleMergedPixels;
  useEffect(() => {
    if (!warmKey) return undefined;
    const abort = new AbortController();
    void prefetchAskAreaSelector()
      .then(() => (abort.signal.aborted ? null : import('@/ui/canvas/segmentation-lazy/askObjectSelector')))
      .then((selector) => selector?.warmAskObjectSelector({
        sampleKey: warmKey,
        read: () => sampleRef.current?.(ASK_AREA_PICK_SAMPLE_EDGE) ?? null,
        signal: abort.signal,
      }))
      .catch(() => false);
    return () => abort.abort();
  }, [warmKey]);

  // The quick pick's worker loads its subject model (bundled, about a second, once per session) and starts this
  // photo's subject matte when Point or Brush is on, or hovered in the composer; never on a photo merely shown, so
  // photo open is not slowed by a second model load. The dashed outline of the first click then waits only for its
  // colour regions. Picks with a supplied cutout skip both.
  const quickPhotoKey = openDocument && sampleMergedPixels && !computeCutout
    ? askAreaPickSampleKey({ documentId: openDocument.id, revision: openDocument.revision }) : null;
  const quickPhotoDocument = openDocument?.id ?? null;
  const marking = area.toolMode !== 'idle';
  useEffect(() => {
    if (!quickPhotoKey || !quickPhotoDocument) return undefined;
    const photo = { sampleKey: quickPhotoKey, documentId: quickPhotoDocument, read: () => sampleRef.current?.(ASK_AREA_PICK_SAMPLE_EDGE) ?? null };
    if (marking) warmAskAreaQuickPick(photo);
    return provideAskAreaQuickPickPhoto(() => photo);
  }, [marking, quickPhotoDocument, quickPhotoKey]);

  const interactive = area.toolMode !== 'idle';
  // The photo revision the current mark was made on. Once an edit is kept there (a new layer from the area, a kept
  // adjustment), the photo has changed under the same mark.
  const markKey = area.source === 'selection' ? openDocument?.selection ?? null : area.featheredMask;
  const markMadeOn = useRef<Readonly<{ key: unknown; documentId: string; revision: number }> | null>(null);
  if (!markKey || !openDocument) markMadeOn.current = null;
  else if (markMadeOn.current?.key !== markKey || markMadeOn.current.documentId !== openDocument.id) {
    markMadeOn.current = { key: markKey, documentId: openDocument.id, revision: openDocument.revision };
  }
  const keptUnderMark = markMadeOn.current !== null && openDocument !== null && openDocument.revision !== markMadeOn.current.revision;
  // While a draft shows, and after an edit is kept on the area, the area stays on the photo as a thin edge, so the
  // wash never tints the draft or the kept result.
  const outline = (draftPresent || keptUnderMark) && !interactive;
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
      markGeometryCache.set(geometry.feathered, { washW: geom.washW, washH: geom.washH, weights: geometry.weights, dist: geometry.dist });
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
  const visible = active && !suppressed && host !== null && openDocument !== null
    && (interactive || displayedMask !== null);

  // A Brush stroke may point at an object (askAreaBrushObject.ts). Resolved as soon as the stroke ends, so the
  // object's outline is on the photo before the person types; the stroke's own outline eases out as it eases in.
  const [resolvedObject, setResolvedObject] = useState<{ mark: Float32Array; object: Float32Array } | null>(null);
  /** The stroke whose object is still being found: its mark pulses until then. */
  const [resolvingMark, setResolvingMark] = useState<Float32Array | null>(null);
  const brushMark = showsArea && area.source === 'ask' && !liveBrushMask && isAskAreaBrushStroke(area.featheredMask)
    ? area.featheredMask : null;
  useEffect(() => {
    if (!brushMark) return undefined;
    const abort = new AbortController();
    setResolvingMark(brushMark);
    void resolveAskAreaBrushObject(brushMark, abort.signal).then((object) => {
      if (abort.signal.aborted) return;
      setResolvingMark(null);
      if (object) setResolvedObject({ mark: brushMark, object });
    });
    return () => abort.abort();
  }, [brushMark]);
  const findingObject = brushMark !== null && resolvingMark === brushMark;
  const objectMask = brushMark && resolvedObject?.mark === brushMark ? resolvedObject.object : null;
  // The outline is the area the edit uses. Before a request: the object Ask thinks the stroke means, with the stroke
  // itself quieter inside it. Once a request is understood: only the area it acted on, object or exact stroke.
  const brushUse = useAskAreaBrushUse(brushMark);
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

  useEffect(() => {
    if (!visible || !openDocument || !displayedMask) return;
    if (displayedMask.data.length !== displayedMask.width * displayedMask.height) return;
    const paint = { documentWidth: openDocument.width, documentHeight: openDocument.height, zoom };
    if (fillCanvasRef.current) paintAskMark(fillCanvasRef.current, displayedMask, { ...paint, fill: !outline, contour: false });
    if (canvasRef.current) paintAskMark(canvasRef.current, displayedMask, { ...paint, fill: false, contour: true });
    if (objectCanvasRef.current && objectMask) {
      paintAskMark(objectCanvasRef.current, { data: objectMask, width: openDocument.width, height: openDocument.height },
        { ...paint, fill: false, contour: true });
    }
  }, [displayedMask, objectMask, openDocument, outline, visible, zoom]);

  // The quick pick, dashed, while the object finder is still working on the same click.
  const quickMask = quickPick !== null && findingAt !== null && pickAbortRef.current === quickPick.pick ? quickPick.mask : null;
  useEffect(() => {
    if (!visible || !openDocument || !quickMask || !quickCanvasRef.current) return;
    if (quickMask.length !== openDocument.width * openDocument.height) return;
    paintAskMark(quickCanvasRef.current, { data: quickMask, width: openDocument.width, height: openDocument.height },
      { documentWidth: openDocument.width, documentHeight: openDocument.height, zoom, fill: false, contour: true, dashed: true });
  }, [openDocument, quickMask, visible, zoom]);

  // A Point mark that just landed traces its outline on, then light runs round it once; at once under reduced motion.
  const traceMask = trace !== null && displayedMask !== null && !outline && area.featheredMask === trace.mask ? displayedMask : null;
  const tracedRef = useRef<typeof trace>(null);
  useEffect(() => {
    if (!trace || !traceMask || tracedRef.current === trace) return undefined;
    tracedRef.current = trace;
    const contour = canvasRef.current;
    if (!contour || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return undefined;
    const centre = markCentre(traceMask);
    if (!centre) return undefined;
    const dx = trace.from.x / traceMask.width - centre.x;
    const dy = trace.from.y / traceMask.height - centre.y;
    const startDeg = (Math.atan2(dx * traceMask.width, -dy * traceMask.height) * 180) / Math.PI;
    return traceMarkOutline(contour, shimmerCanvasRef.current, centre, startDeg);
  }, [trace, traceMask]);

  if (!visible || !host || !openDocument) return null;

  const frame = {
    left: viewport.panX,
    top: viewport.panY,
    width: openDocument.width * viewport.zoom,
    height: openDocument.height * viewport.zoom,
  };
  const screenRadiusPx = area.pendingRequest !== null ? 15 : 22;
  const brushRadiusDocPx = Math.max(6, Math.round(screenRadiusPx / Math.max(0.05, viewport.zoom)));
  const downloadArcRadius = brushRadiusDocPx + 7 / Math.max(0.05, viewport.zoom);
  const downloadPercent = download ? Math.max(1, Math.floor((100 * download.loaded) / Math.max(1, download.total))) : 0;

  const clientToDocument = (event: Readonly<{ clientX: number; clientY: number }>, clamp = true): AskAreaPoint => {
    const rect = host.getBoundingClientRect();
    const zoom = viewport.zoom > 0 && Number.isFinite(viewport.zoom) ? viewport.zoom : 1;
    const x = (event.clientX - rect.left - viewport.panX) / zoom;
    const y = (event.clientY - rect.top - viewport.panY) / zoom;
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
   * A Point mark at `pt`, from a click or from the keyboard box's centre. `boxFallback` (keyboard only) is the box the
   * person placed: it is the mark whenever no object is found there, where a click would use a rough disc or nothing.
   */
  const markPointAt = (pt: AskAreaPoint, grounding: boolean, boxFallback: Float32Array | null = null) => {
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
        applyMark(binding, rasterizeRoughBrushStroke(
          [pt],
          Math.max(8, Math.round(Math.min(docSize.width, docSize.height) * 0.08)),
          docSize.width,
          docSize.height,
        ));
      }
      composerRef?.current?.focus({ preventScroll: true });
    };
    if (!sampleMergedPixels) {
      withoutPixels();
      return;
    }
    // A newer click replaces any pick still in flight, and any Brush stroke's object still being found.
    pickAbortRef.current?.abort();
    cancelAskAreaBrushObjectResolution();
    const abort = new AbortController();
    pickAbortRef.current = abort;
    setFindingAt(pt);
    setQuickPick(null);
    setAskAreaFinding(true);
    let refused = false;
    let noPixels = false;
    void pickObjectAtPoint({
      // Read only when the worker does not already hold this revision's pixels.
      sample: () => sampleMergedPixels(ASK_AREA_PICK_SAMPLE_EDGE),
      // Read only for a zoom window, and only while the photo is still the revision this click was made on.
      sampleAt: (edge) => {
        const doc = useEditorStore.getState().document;
        return doc?.id === binding.documentId && doc.revision === binding.revision ? sampleMergedPixels(edge) : null;
      },
      sampleKey: askAreaPickSampleKey(binding),
      onNoSample: () => { noPixels = true; },
      docWidth: openDocument.width,
      docHeight: openDocument.height,
      docX: pt.x,
      docY: pt.y,
      documentId: openDocument.id,
      signal: abort.signal,
      ...(computeCutout ? { computeCutout } : {}),
      ...(confirmingSubject ? { onFallbackRefused: () => { refused = true; } } : {
        selector: { mode: 'click' as const, points: [pt] },
        // The quick pick is on the photo at once, dashed, while the object finder works (or downloads).
        onQuickPick: (mask: Float32Array) => { if (pickAbortRef.current === abort) setQuickPick({ pick: abort, mask }); },
      }),
      ...(excludePeople ? { excludePeople } : {}),
    })
      .then((mask) => {
        if (abort.signal.aborted || getAskAreaRawState().pendingRequest !== pendingConfirm) return;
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
          noteAskAreaPointPick(mask);
          setTrace({ mask, from: pt });
          applyMark(binding, mask);
        } else if (boxFallback) {
          applyMark(binding, boxFallback);
        } else if (refused) {
          refuseAskAreaPointConfirm(ASK_AREA_COPY.subjectNotSeparated);
        } else {
          setAskAreaToolMode('idle');
        }
        composerRef?.current?.focus({ preventScroll: true });
      })
      .finally(() => {
        if (pickAbortRef.current === abort) {
          pickAbortRef.current = null;
          setFindingAt(null);
          setQuickPick(null);
          setAskAreaFinding(false);
        }
      });
  };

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
    const base = area.source === 'ask' ? area.featheredMask : null;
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
    if (!interactive || event.button !== 0) return;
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
    if (!stroke.erase && sampleMergedPixels) {
      // An object-level request may later ask which object this rough stroke points at (askAreaBrushObject.ts).
      noteAskAreaBrushStroke(committed, stroke.width, stroke.height, async (seed, signal) => {
        const current = () => {
          const doc = useEditorStore.getState().document;
          return doc?.id === stroke.docId && doc.revision === stroke.revision;
        };
        if (!current()) return null;
        return pickObjectAtPoint({
          // Read only when the worker does not already hold this revision's pixels.
          sample: () => (current() ? sampleMergedPixels(ASK_AREA_PICK_SAMPLE_EDGE) : null),
          sampleAt: (edge) => (current() ? sampleMergedPixels(edge) : null),
          sampleKey: askAreaPickSampleKey({ documentId: stroke.docId, revision: stroke.revision }),
          docWidth: stroke.width, docHeight: stroke.height, docX: seed.x, docY: seed.y,
          documentId: stroke.docId, signal,
          ...(computeCutout ? { computeCutout } : {}),
          // A stroke that finds no object keeps its own outline rather than a rough disc.
          onFallbackRefused: () => undefined,
          selector: { mode: 'stroke', points: stroke.points },
        });
      }, stroke.points);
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

  return createPortal(
    <section
      aria-label={ASK_AREA_COPY.canvasOverlayRegion}
      data-ask-area-overlay={area.toolMode}
      className="pointer-events-none absolute inset-0 z-[7] overflow-hidden"
    >
      <div
        data-ask-area-surface={interactive ? area.toolMode : undefined}
        // Keyboard marking: the surface takes focus, arrows place a box, Shift+arrows size it, Enter marks it.
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? 'application' : undefined}
        aria-label={interactive ? (area.toolMode === 'point' ? ASK_AREA_COPY.keyboardPoint : ASK_AREA_COPY.keyboardMark) : undefined}
        className={`absolute ${interactive ? 'pointer-events-auto cursor-crosshair touch-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ask)] focus-visible:ring-offset-0' : 'pointer-events-none'}`}
        style={frame}
        onKeyDown={handleKeyDown}
        onFocus={() => { if (interactive) setAskAreaSurfaceFocused(true); }}
        onBlur={() => { setKeyboardRect(null); setAskAreaSurfaceFocused(false); }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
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
              style={{ opacity: !objectShown || brushUse === 'stroke' ? 1 : brushUse === 'object' ? 0 : QUIET_STROKE_OPACITY }}
              className={`pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-200 ease-out motion-reduce:transition-none`}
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
            className="pointer-events-none absolute inset-0 h-full w-full select-none animate-fade-in motion-reduce:animate-none"
          />
        ) : null}
        {displayedMask && objectMask ? (
          <canvas
            ref={objectCanvasRef}
            aria-hidden="true"
            data-ask-area-object="true"
            style={{ opacity: objectShown && brushUse !== 'stroke' ? 1 : 0 }}
            className="pointer-events-none absolute inset-0 h-full w-full select-none transition-opacity duration-200 ease-out motion-reduce:transition-none"
          />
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
                  className="transition-[stroke-dasharray] duration-200 motion-reduce:transition-none" />
              </g>
            ) : null}
          </svg>
          <EnergyEdge view={FINDING_ENERGY} on="area" shape="round" style={{ inset: 'auto', borderRadius: '9999px',
            left: `${String((findingAt.x - brushRadiusDocPx) / openDocument.width * 100)}%`, top: `${String((findingAt.y - brushRadiusDocPx) / openDocument.height * 100)}%`,
            width: `${String(brushRadiusDocPx * 2 / openDocument.width * 100)}%`, height: `${String(brushRadiusDocPx * 2 / openDocument.height * 100)}%` }} /></>
        ) : null}
        {area.toolMode === 'brush' && cursorDoc ? (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox={`0 0 ${openDocument.width} ${openDocument.height}`}
          >
            <circle
              cx={cursorDoc.x}
              cy={cursorDoc.y}
              r={brushRadiusDocPx}
              fill="none"
              stroke="rgb(18 18 24 / 0.85)"
              strokeWidth="4"
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx={cursorDoc.x}
              cy={cursorDoc.y}
              r={brushRadiusDocPx}
              fill="none"
              stroke="#ffffff"
              strokeWidth="2"
              strokeDasharray={erasing ? '4 3' : undefined}
              data-ask-area-brush-erasing={erasing ? 'true' : undefined}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
      </div>
    </section>,
    host,
  );
}
