import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { ASK_AREA_COPY } from './askAreaCopy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import {
  ASK_AREA_PICK_SAMPLE_EDGE,
  askAreaPickSampleKey,
  eraseRoughBrushStroke,
  pickObjectAtPoint,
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
  setAskAreaToolMode,
  selectionWashMask,
  setAskMarkedArea,
  useActiveAskArea,
  type AskAreaWashMask,
} from './askAreaState';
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
  /** The soft accent wash inside the area. */
  readonly fill: boolean;
  /** The two-tone edge: light core inside, dark halo outside. */
  readonly contour: boolean;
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
  const docW = displayedMask.width;
  const docH = displayedMask.height;
  const maskData = displayedMask.data;
  const weights = new Float32Array(washW * washH);
  for (let y = 0; y < washH; y += 1) {
    const sy = Math.min(docH - 1, Math.floor(((y + 0.5) * docH) / washH));
    const srcRow = sy * docW;
    const dstRow = y * washW;
    for (let x = 0; x < washW; x += 1) {
      const sx = Math.min(docW - 1, Math.floor(((x + 0.5) * docW) / washW));
      weights[dstRow + x] = maskData[srcRow + sx]!;
    }
  }
  const geometry = { washW, washH, weights, dist: markEdgeDistance(weights, washW, washH) };
  markGeometryCache.set(displayedMask.data, geometry);
  return geometry;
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

  const longest = Math.max(openDocument.width, openDocument.height);
  const scale = longest > MAX_WASH_EDGE ? MAX_WASH_EDGE / longest : 1;
  const washW = Math.max(1, Math.round(openDocument.width * scale));
  const washH = Math.max(1, Math.round(openDocument.height * scale));
  if (element.width !== washW) element.width = washW;
  if (element.height !== washH) element.height = washH;

  const [askR, askG, askB] = readAskSignatureRgb();
  const image = context.createImageData(washW, washH);
  const pixels = image.data;
  const { weights, dist } = markGeometry(displayedMask, washW, washH);
  // Two-tone contour: a light core inside the area's half-weight edge and a dark halo just outside it, so the mark
  // reads on light, dark, warm and saturated photo content alike. Widths are held near MARK_LINE_SCREEN_PX on
  // screen whatever the zoom, so a zoomed-out photo keeps a visible edge.
  const washPerScreenPx = scale / Math.max(0.05, zoom);
  const core = Math.max(1, Math.round(MARK_LINE_SCREEN_PX * washPerScreenPx));
  const halo = Math.max(1, Math.round(MARK_LINE_SCREEN_PX * washPerScreenPx));
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    const isIn = w > 0.5;
    const d = dist[i]!;
    let r: number;
    let g: number;
    let b: number;
    let alpha: number;
    if (options.contour && isIn && d <= core) {
      r = 255; g = 255; b = 255; alpha = 240;
    } else if (options.contour && !isIn && d <= halo) {
      r = MARK_HALO_RGB[0]; g = MARK_HALO_RGB[1]; b = MARK_HALO_RGB[2]; alpha = 215;
    } else if (!options.fill || w <= 0.002) {
      continue;
    } else {
      // The fill is the accent lightened toward white: it lifts dark and warm content and still tints white objects.
      r = Math.round(askR * 0.55 + 255 * 0.45);
      g = Math.round(askG * 0.55 + 255 * 0.45);
      b = Math.round(askB * 0.55 + 255 * 0.45);
      alpha = Math.min(MARK_FILL_ALPHA_MAX, Math.max(1, Math.round(w * MARK_FILL_ALPHA_MAX)));
    }
    const idx = i * 4;
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = alpha;
  }
  context.putImageData(image, 0, 0);
}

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

function readAskSignatureRgb(): readonly [number, number, number] {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return DEFAULT_ASK_RGB;
  }
  const token = getComputedStyle(document.documentElement).getPropertyValue('--ask');
  return token ? parseCssColorRgb(token) : DEFAULT_ASK_RGB;
}

/** Mark line width on screen, in CSS pixels, for each tone of the contour. */
const MARK_LINE_SCREEN_PX = 1.75;
const MARK_FILL_ALPHA_MAX = 128;
const MARK_HALO_RGB: readonly [number, number, number] = [18, 18, 24];

/**
 * Distance, in wash pixels, from every pixel to the area's half-weight edge (0 on the pixels touching it), by a
 * two-pass chamfer transform. Pixels with no edge in the picture read as a large number.
 */
export function markEdgeDistance(weights: Float32Array, width: number, height: number): Float32Array {
  const far = 1e6;
  const dist = new Float32Array(width * height).fill(far);
  const inside = new Uint8Array(width * height);
  for (let i = 0; i < inside.length; i += 1) inside[i] = weights[i]! > 0.5 ? 1 : 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const here = inside[i]!;
      if ((x > 0 && inside[i - 1] !== here) || (x < width - 1 && inside[i + 1] !== here)
        || (y > 0 && inside[i - width] !== here) || (y < height - 1 && inside[i + width] !== here)) {
        dist[i] = 0;
      }
    }
  }
  const D = 1;
  const DD = 1.4142;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x > 0) d = Math.min(d, dist[i - 1]! + D);
      if (y > 0) {
        d = Math.min(d, dist[i - width]! + D);
        if (x > 0) d = Math.min(d, dist[i - width - 1]! + DD);
        if (x < width - 1) d = Math.min(d, dist[i - width + 1]! + DD);
      }
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x < width - 1) d = Math.min(d, dist[i + 1]! + D);
      if (y < height - 1) {
        d = Math.min(d, dist[i + width]! + D);
        if (x < width - 1) d = Math.min(d, dist[i + width + 1]! + DD);
        if (x > 0) d = Math.min(d, dist[i + width - 1]! + DD);
      }
      dist[i] = d;
    }
  }
  return dist;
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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

  // Entering Point or Brush encodes the photo ahead of the first mark, but only when the object selector's model is
  // already on this device: choosing a tool never starts a download (askObjectSelector.ts).
  const warmKey = area.toolMode !== 'idle' && openDocument && sampleMergedPixels
    && typeof navigator !== 'undefined' && 'gpu' in navigator
    ? askAreaPickSampleKey({ documentId: openDocument.id, revision: openDocument.revision }) : null;
  const sampleRef = useRef(sampleMergedPixels);
  sampleRef.current = sampleMergedPixels;
  useEffect(() => {
    if (!warmKey) return undefined;
    const abort = new AbortController();
    void import('@/ui/canvas/segmentation-lazy/askObjectSelector')
      .then(({ warmAskObjectSelector }) => warmAskObjectSelector({
        sampleKey: warmKey,
        read: () => sampleRef.current?.(ASK_AREA_PICK_SAMPLE_EDGE) ?? null,
        signal: abort.signal,
      }))
      .catch(() => false);
    return () => abort.abort();
  }, [warmKey]);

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
  // A selection's wash is built at display size so releasing a marquee or lasso never feathers the full photo.
  const selectionWash = useMemo<AskAreaWashMask | null>(() => {
    if (!showsArea || liveBrushMask || area.source !== 'selection' || !openDocument?.selection) return null;
    return selectionWashMask(openDocument.selection, openDocument.width, openDocument.height, SELECTION_WASH_EDGE);
  }, [area.source, liveBrushMask, openDocument, showsArea]);
  const documentWidth = openDocument?.width ?? 0;
  const documentHeight = openDocument?.height ?? 0;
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

  if (!visible || !host || !openDocument) return null;

  const frame = {
    left: viewport.panX,
    top: viewport.panY,
    width: openDocument.width * viewport.zoom,
    height: openDocument.height * viewport.zoom,
  };
  const screenRadiusPx = area.pendingRequest !== null ? 15 : 22;
  const brushRadiusDocPx = Math.max(6, Math.round(screenRadiusPx / Math.max(0.05, viewport.zoom)));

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
    const binding = { documentId: openDocument.id, revision: openDocument.revision, width, height };
    const base = area.source === 'ask' ? area.featheredMask : null;
    const mask = askAreaKeyboardRectMask(keyboardRect, width, height, base);
    setKeyboardRect(null);
    if (getAskAreaRawState().pendingRequest !== null) {
      completeAskAreaMarkedGesture(binding, mask);
    } else {
      setAskMarkedArea(binding, mask);
      setAskAreaToolMode('idle');
    }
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
      // Lighting is spatial and can cross objects. Use a compact feathered area around the click.
      if (area.pendingRequest?.pointTarget === 'area') {
        const radius = Math.max(8, Math.round(Math.min(openDocument.width, openDocument.height) * 0.16));
        completeAskAreaMarkedGesture(binding, rasterizeRoughBrushStroke([pt], radius, binding.width, binding.height));
        composerRef?.current?.focus({ preventScroll: true });
        return;
      }
      // A one-click subject confirmation (subject or background replacement) never applies the rough disc.
      const pendingConfirm = getAskAreaRawState().pendingRequest;
      const confirmingSubject = pendingConfirm?.mode === 'point';
      const excludePeople = confirmingSubject && readSubjectCorrectionV1(pendingConfirm.text)?.excludesPerson === true;
      const docSize = { width: openDocument.width, height: openDocument.height };
      const withoutPixels = () => {
        if (confirmingSubject) {
          refuseAskAreaPointConfirm(ASK_AREA_COPY.subjectNotSeparated);
          return;
        }
        const fallbackSpot = rasterizeRoughBrushStroke(
          [pt],
          Math.max(8, Math.round(Math.min(docSize.width, docSize.height) * 0.08)),
          docSize.width,
          docSize.height,
        );
        if (getAskAreaRawState().pendingRequest !== null) {
          completeAskAreaMarkedGesture(binding, fallbackSpot);
        } else {
          setAskMarkedArea(binding, fallbackSpot);
          setAskAreaToolMode('idle');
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
        ...(confirmingSubject ? { onFallbackRefused: () => { refused = true; } } : { selector: { mode: 'click' as const, points: [pt] } }),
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
            if (getAskAreaRawState().pendingRequest !== null) {
              completeAskAreaMarkedGesture(binding, mask);
            } else {
              setAskMarkedArea(binding, mask);
              setAskAreaToolMode('idle');
            }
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
            setAskAreaFinding(false);
          }
        });
      return;
    }

    // A new stroke replaces a Point pick still in flight.
    if (pickAbortRef.current) {
      pickAbortRef.current.abort();
      pickAbortRef.current = null;
      setFindingAt(null);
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
        aria-label={interactive ? ASK_AREA_COPY.keyboardMark : undefined}
        className={`absolute ${interactive ? 'pointer-events-auto cursor-crosshair touch-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ask)] focus-visible:ring-offset-0' : 'pointer-events-none'}`}
        style={frame}
        onKeyDown={handleKeyDown}
        onBlur={() => setKeyboardRect(null)}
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
          </>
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
            {ASK_AREA_COPY.keyboardMark}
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
