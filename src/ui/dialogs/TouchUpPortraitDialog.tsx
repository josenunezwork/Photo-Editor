/**
 * Filter ▸ Touch Up Portrait…
 *
 * One calm window with the photo and five small retouch controls, each starting low:
 * Spots, Skin, Under the eyes, Teeth, and Eyes. No face finder, no shape changes.
 * Commits every active adjustment on its own layer inside one group right above the
 * active layer in a single Undo step.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { Eye, Minus, Plus, SlidersHorizontal } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  defaultUnderEyeBrushRadius,
  MAX_MANUAL_SPOT_RADIUS,
  MAX_UNDER_EYE_RADIUS,
  MIN_MANUAL_SPOT_RADIUS,
  MIN_UNDER_EYE_RADIUS,
  planPortraitFullResRegions,
  PORTRAIT_EYES_DEFAULT_STRENGTH,
  PORTRAIT_MANUAL_SPOT_RADIUS,
  PORTRAIT_SKIN_DEFAULT_STRENGTH,
  PORTRAIT_SPOTS_DEFAULT_STRENGTH,
  PORTRAIT_TEETH_DEFAULT_STRENGTH,
  PORTRAIT_UNDER_EYE_BRUSH_RADIUS,
  PORTRAIT_UNDER_EYES_DEFAULT_STRENGTH,
  type MeasuredEye,
  type PortraitClickMark,
  type PortraitFullResRegionsInput,
  type PortraitPixelRect,
  type PortraitPoint,
  type PortraitSourceRegion,
  type PortraitSpotMark,
  type PortraitTouchUpStateInput,
  type PortraitTouchUpStrengths,
  type UnderEyeStroke,
} from '@/tools/portrait/touchUpPortraitProtocol';
import {
  TouchUpPortraitWorkerClient,
  type PortraitProgress,
} from '@/tools/portrait/touchUpPortraitWorkerClient';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readSeenUpTo } from '@/ui/canvas/pixelOps/seenPixels';
import { Dialog, Slider } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { commitPortraitTouchUp, resolvePortraitPlacement } from './touchUpPortraitCommit';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';
import { useDialogVisit } from './useDialogVisit';

type PhotoTool = 'spots' | 'underEyes' | 'teeth' | 'eyes';
type SliderKey = PhotoTool | 'skin';

const PREVIEW_MAX_EDGE = 1280;
const ACTUAL_TILE_MARGIN = 96;
const ACTUAL_TILE_MAX_W = 1280;
const ACTUAL_TILE_MAX_H = 960;
const UNION_READBACK_MAX_PIXELS = 4_000_000;
const DIALOG_WIDTH_CLASS = 'w-[min(1040px,calc(100vw-32px))]';

const DEFAULT_STRENGTHS: PortraitTouchUpStrengths = {
  spots: PORTRAIT_SPOTS_DEFAULT_STRENGTH,
  skin: PORTRAIT_SKIN_DEFAULT_STRENGTH,
  underEyes: PORTRAIT_UNDER_EYES_DEFAULT_STRENGTH,
  teeth: PORTRAIT_TEETH_DEFAULT_STRENGTH,
  eyes: PORTRAIT_EYES_DEFAULT_STRENGTH,
};

function drawRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => { window.setTimeout(resolve, 0); });
}

function yieldPaintFrame(): Promise<void> {
  return new Promise((resolve) => { window.requestAnimationFrame(() => resolve()); });
}

function ownedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

function sliceRegion(
  union: { readonly x: number; readonly y: number; readonly width: number; readonly data: Uint8Array },
  rect: PortraitPixelRect,
): PortraitSourceRegion {
  const out = new Uint8Array(rect.w * rect.h * 4);
  const ox = rect.x - union.x;
  const oy = rect.y - union.y;
  for (let y = 0; y < rect.h; y += 1) {
    const srcOff = ((oy + y) * union.width + ox) * 4;
    out.set(union.data.subarray(srcOff, srcOff + rect.w * 4), y * rect.w * 4);
  }
  return { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rgba: out.buffer };
}

/**
 * Reads the visual stack up to `anchorLayerId` downsampled to `maxEdge`, strip-by-strip
 * so overlays above the portrait layer are never baked into the preview and large photos
 * never block the main thread.
 */
async function readPreviewUpToAnchor(
  document: EditorDocument,
  anchorLayerId: string,
  maxEdge: number,
  signal: AbortSignal,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null> {
  const longest = Math.max(document.width, document.height);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const pw = Math.max(1, Math.round(document.width * scale));
  const ph = Math.max(1, Math.round(document.height * scale));
  const out = new Uint8Array(pw * ph * 4);
  const stripRows = Math.max(64, Math.min(document.height, Math.floor(2_000_000 / Math.max(4, document.width * 4))));

  for (let sy0 = 0; sy0 < document.height; sy0 += stripRows) {
    if (signal.aborted) return null;
    const sh = Math.min(stripRows, document.height - sy0);
    const strip = readSeenUpTo(document, anchorLayerId, { x: 0, y: sy0, w: document.width, h: sh });
    if (!strip) return null;
    const pyStart = Math.max(0, Math.floor((sy0 * ph) / document.height));
    const pyEnd = Math.min(ph, Math.ceil(((sy0 + sh) * ph) / document.height));
    for (let py = pyStart; py < pyEnd; py += 1) {
      const srcY = Math.min(sh - 1, Math.max(0, Math.floor(((py + 0.5) * document.height) / ph) - sy0));
      const dstRow = py * pw * 4;
      const srcRow = srcY * strip.width * 4;
      for (let px = 0; px < pw; px += 1) {
        const srcX = Math.min(strip.width - 1, Math.floor(((px + 0.5) * document.width) / pw));
        const si = srcRow + srcX * 4;
        const di = dstRow + px * 4;
        out[di] = strip.data[si]!;
        out[di + 1] = strip.data[si + 1]!;
        out[di + 2] = strip.data[si + 2]!;
        out[di + 3] = strip.data[si + 3]!;
      }
    }
    if (sy0 + sh < document.height) await yieldMacrotask();
  }
  return { width: pw, height: ph, data: out };
}

interface TouchUpPortraitBodyProps {
  readonly firstToolRef: RefObject<HTMLButtonElement>;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onDrawingChange: (drawing: boolean) => void;
  readonly onSubtitle: (text: string) => void;
  readonly registerFooter: (node: React.ReactNode) => void;
}

function TouchUpPortraitBody({
  firstToolRef,
  open,
  onClose,
  onDrawingChange,
  onSubtitle,
  registerFooter,
}: TouchUpPortraitBodyProps) {
  const actions = useCanvasActions();
  const applyReasonId = useId();
  const [sourceDocument] = useState(() => useEditorStore.getState().document);
  const placement = useMemo(
    () => (sourceDocument ? resolvePortraitPlacement(sourceDocument) : null),
    [sourceDocument],
  );

  const [phase, setPhase] = useState<'loading' | 'ready' | 'applying' | 'error'>('loading');
  const [progress, setProgress] = useState<PortraitProgress | null>(null);
  const [showProgressBar, setShowProgressBar] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<PhotoTool>('spots');
  const [strengths, setStrengths] = useState<PortraitTouchUpStrengths>(DEFAULT_STRENGTHS);
  const [initialAutoSpots, setInitialAutoSpots] = useState<readonly PortraitSpotMark[]>([]);
  const [spots, setSpots] = useState<readonly PortraitSpotMark[]>([]);
  const [underEyeStrokes, setUnderEyeStrokes] = useState<readonly UnderEyeStroke[]>([]);
  const [teethClicks, setTeethClicks] = useState<readonly PortraitClickMark[]>([]);
  const [eyeClicks, setEyeClicks] = useState<readonly PortraitClickMark[]>([]);
  const [skinFraction, setSkinFraction] = useState(0);
  const [measuredEyes, setMeasuredEyes] = useState<readonly MeasuredEye[]>([]);
  const [teethFoundPixels, setTeethFoundPixels] = useState(0);

  const [underEyeRadius, setUnderEyeRadius] = useState(PORTRAIT_UNDER_EYE_BRUSH_RADIUS);
  const [underEyeSizeCustom, setUnderEyeSizeCustom] = useState(false);
  const [spotRadius, setSpotRadius] = useState(PORTRAIT_MANUAL_SPOT_RADIUS);

  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [showingBefore, setShowingBefore] = useState(false);
  const [showingMarks, setShowingMarks] = useState(true);
  const [hoveredSpotId, setHoveredSpotId] = useState<string | null>(null);
  const [pointerNorm, setPointerNorm] = useState<PortraitPoint | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [previewDims, setPreviewDims] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const [actualTileBox, setActualTileBox] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const clientRef = useRef<TouchUpPortraitWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const actualTileCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const beforeRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const afterRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const actualTileBeforeRef = useRef<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const actualTileAfterRef = useRef<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const actualTileStateKeyRef = useRef('');
  const showingBeforeRef = useRef(false);
  showingBeforeRef.current = showingBefore;
  const zoomModeRef = useRef<'fit' | 'actual'>(zoomMode);
  zoomModeRef.current = zoomMode;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const spaceHeldRef = useRef(false);
  spaceHeldRef.current = spaceHeld;
  const panDragRef = useRef<{ pointerId: number; x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  const activeStrokeRef = useRef<{ readonly id: string; readonly radius: number; points: PortraitPoint[] } | null>(null);
  const [draftStroke, setDraftStroke] = useState<UnderEyeStroke | null>(null);
  const markSeqRef = useRef(1);
  const renderInFlightRef = useRef(false);
  const pendingRenderRef = useRef<PortraitTouchUpStateInput | null>(null);
  const tileInFlightRef = useRef(false);
  const pendingTileRef = useRef<{ readonly stateKey: string; readonly state: PortraitTouchUpStateInput; readonly rect: PortraitPixelRect } | null>(null);
  const tileTimerRef = useRef<number | null>(null);

  const isBusy = phase === 'loading' || phase === 'applying';
  const isDrawingStroke = draftStroke !== null;

  useEffect(() => {
    onDrawingChange(isDrawingStroke);
  }, [isDrawingStroke, onDrawingChange]);

  const allStrokes = useMemo(
    () => (draftStroke ? [...underEyeStrokes, draftStroke] : underEyeStrokes),
    [draftStroke, underEyeStrokes],
  );

  const currentRenderState = useMemo<PortraitTouchUpStateInput>(() => ({
    spots,
    underEyeStrokes: allStrokes,
    teethClicks,
    eyeClicks,
    strengths,
  }), [allStrokes, eyeClicks, spots, strengths, teethClicks]);
  const currentRenderStateRef = useRef(currentRenderState);
  currentRenderStateRef.current = currentRenderState;

  const currentStateKey = useMemo(() => JSON.stringify(currentRenderState), [currentRenderState]);
  const currentStateKeyRef = useRef(currentStateKey);
  currentStateKeyRef.current = currentStateKey;

  useEffect(() => {
    if (!sourceDocument) {
      onSubtitle(COPY.noDocument);
    } else if (phase === 'applying') {
      onSubtitle(COPY.applying);
    } else {
      onSubtitle(`${sourceDocument.name} · ${sourceDocument.width} × ${sourceDocument.height}`);
    }
  }, [onSubtitle, phase, sourceDocument]);

  // Show progress bar only if an operation runs longer than 1 second (keeps short waits calm).
  useEffect(() => {
    if (!isBusy) {
      setShowProgressBar(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowProgressBar(true), 1000);
    return () => window.clearTimeout(timer);
  }, [isBusy]);

  useEffect(() => () => {
    if (tileTimerRef.current !== null) window.clearTimeout(tileTimerRef.current);
    abortRef.current?.abort();
    clientRef.current?.dispose();
  }, []);

  useEffect(() => {
    if (!open) {
      if (tileTimerRef.current !== null) {
        window.clearTimeout(tileTimerRef.current);
        tileTimerRef.current = null;
      }
      abortRef.current?.abort();
      clientRef.current?.dispose();
      clientRef.current = null;
    }
  }, [open]);

  // Refine default under-eye brush size once eyes are measured unless the person manually resized it.
  useEffect(() => {
    if (underEyeSizeCustom || !sourceDocument || measuredEyes.length === 0) return;
    const meanIris = measuredEyes.reduce((sum, e) => sum + e.irisRadius, 0) / measuredEyes.length;
    setUnderEyeRadius(defaultUnderEyeBrushRadius(skinFraction, sourceDocument.width, sourceDocument.height, meanIris));
  }, [measuredEyes, skinFraction, sourceDocument, underEyeSizeCustom]);

  // Keyboard shortcuts: `[` / `]` resize brush/spot, Space pans in 100%, Escape cancels an in-progress stroke first.
  const stepActiveRadius = useCallback((factor: number) => {
    if (activeTool === 'underEyes') {
      setUnderEyeSizeCustom(true);
      setUnderEyeRadius((prev) => Math.min(MAX_UNDER_EYE_RADIUS, Math.max(MIN_UNDER_EYE_RADIUS, prev * factor)));
    } else if (activeTool === 'spots') {
      setSpotRadius((prev) => Math.min(MAX_MANUAL_SPOT_RADIUS, Math.max(MIN_MANUAL_SPOT_RADIUS, prev * factor)));
    }
  }, [activeTool]);

  useEffect(() => {
    if (!open || phase !== 'ready') return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && activeStrokeRef.current) {
        event.preventDefault();
        event.stopPropagation();
        activeStrokeRef.current = null;
        setDraftStroke(null);
        return;
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === '[') {
        event.preventDefault();
        stepActiveRadius(0.84);
      } else if (event.key === ']') {
        event.preventDefault();
        stepActiveRadius(1 / 0.84);
      } else if (event.code === 'Space' && zoomModeRef.current === 'actual' && !event.repeat) {
        event.preventDefault();
        setSpaceHeld(true);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
      setSpaceHeld(false);
    };
  }, [open, phase, stepActiveRadius]);

  const paintCanvas = useCallback((showBefore: boolean) => {
    const canvas = canvasRef.current;
    const frame = showBefore ? beforeRgbaRef.current : (afterRgbaRef.current ?? beforeRgbaRef.current);
    if (canvas && frame) drawRgbaToCanvas(canvas, frame.rgba, frame.width, frame.height);
    const tileCanvas = actualTileCanvasRef.current;
    const tileFrame = showBefore ? actualTileBeforeRef.current : (actualTileAfterRef.current ?? actualTileBeforeRef.current);
    if (tileCanvas && tileFrame) drawRgbaToCanvas(tileCanvas, tileFrame.rgba, tileFrame.width, tileFrame.height);
  }, []);

  useLayoutEffect(() => {
    if (phase === 'ready') paintCanvas(showingBefore);
  }, [actualTileBox, paintCanvas, phase, previewDims, showingBefore, zoomMode]);

  // Coalesced latest-wins preview render so slider drags stay fluid.
  const drainPreviewQueue = useCallback(() => {
    if (renderInFlightRef.current) return;
    const next = pendingRenderRef.current;
    const client = clientRef.current;
    if (!next || !client) return;
    pendingRenderRef.current = null;
    renderInFlightRef.current = true;
    void client.renderPreview(next).then((rendered) => {
      if (clientRef.current !== client) return;
      afterRgbaRef.current = { width: rendered.width, height: rendered.height, rgba: rendered.rgba };
      setMeasuredEyes(rendered.measuredEyes);
      setTeethFoundPixels(rendered.teethFoundPixels);
      paintCanvas(showingBeforeRef.current);
    }, () => undefined).finally(() => {
      renderInFlightRef.current = false;
      if (pendingRenderRef.current) drainPreviewQueue();
    });
  }, [paintCanvas]);

  // Coalesced native 1:1 viewport tile renderer for 100% zoom mode.
  const drainTileQueue = useCallback(() => {
    if (tileInFlightRef.current) return;
    const req = pendingTileRef.current;
    const client = clientRef.current;
    if (!req || !client || !sourceDocument || !placement?.anchorLayerId) return;
    pendingTileRef.current = null;
    tileInFlightRef.current = true;
    const raw = readSeenUpTo(sourceDocument, placement.anchorLayerId, req.rect);
    if (!raw) {
      tileInFlightRef.current = false;
      return;
    }
    const beforeCopy = new Uint8Array(raw.data);
    const tileRegion: PortraitSourceRegion = {
      x: req.rect.x,
      y: req.rect.y,
      width: raw.width,
      height: raw.height,
      rgba: ownedArrayBuffer(raw.data),
    };
    void client.renderTile(sourceDocument.width, sourceDocument.height, tileRegion, req.state).then((rendered) => {
      if (
        clientRef.current !== client
        || zoomModeRef.current !== 'actual'
        || currentStateKeyRef.current !== req.stateKey
      ) return;
      actualTileBeforeRef.current = { x: rendered.x, y: rendered.y, width: rendered.width, height: rendered.height, rgba: beforeCopy };
      actualTileAfterRef.current = { x: rendered.x, y: rendered.y, width: rendered.width, height: rendered.height, rgba: rendered.rgba };
      actualTileStateKeyRef.current = req.stateKey;
      setActualTileBox({ x: rendered.x, y: rendered.y, width: rendered.width, height: rendered.height });
      paintCanvas(showingBeforeRef.current);
    }, () => undefined).finally(() => {
      tileInFlightRef.current = false;
      if (pendingTileRef.current) drainTileQueue();
    });
  }, [paintCanvas, placement, sourceDocument]);

  const requestActualTileNow = useCallback(() => {
    const stage = stageRef.current;
    if (
      phaseRef.current !== 'ready'
      || zoomModeRef.current !== 'actual'
      || !stage
      || !sourceDocument
      || !previewDims
    ) return;
    if (sourceDocument.width <= previewDims.width && sourceDocument.height <= previewDims.height) return;

    const viewW = Math.max(1, stage.clientWidth);
    const viewH = Math.max(1, stage.clientHeight);
    const scrollL = stage.scrollLeft;
    const scrollT = stage.scrollTop;
    const stateKey = currentStateKeyRef.current;

    const existing = actualTileAfterRef.current;
    if (
      existing
      && actualTileStateKeyRef.current === stateKey
      && existing.x <= scrollL
      && existing.y <= scrollT
      && existing.x + existing.width >= Math.min(sourceDocument.width, scrollL + viewW)
      && existing.y + existing.height >= Math.min(sourceDocument.height, scrollT + viewH)
    ) {
      return;
    }

    const x0 = Math.max(0, Math.floor(scrollL) - ACTUAL_TILE_MARGIN);
    const y0 = Math.max(0, Math.floor(scrollT) - ACTUAL_TILE_MARGIN);
    const x1 = Math.min(sourceDocument.width, Math.ceil(scrollL + viewW) + ACTUAL_TILE_MARGIN);
    const y1 = Math.min(sourceDocument.height, Math.ceil(scrollT + viewH) + ACTUAL_TILE_MARGIN);
    const w = Math.min(ACTUAL_TILE_MAX_W, Math.max(0, x1 - x0));
    const h = Math.min(ACTUAL_TILE_MAX_H, Math.max(0, y1 - y0));
    if (w < 1 || h < 1) return;

    pendingTileRef.current = {
      stateKey,
      state: currentRenderStateRef.current,
      rect: { x: x0, y: y0, w, h },
    };
    drainTileQueue();
  }, [drainTileQueue, previewDims, sourceDocument]);

  const scheduleActualTile = useCallback((delayMs = 120) => {
    if (tileTimerRef.current !== null) {
      window.clearTimeout(tileTimerRef.current);
      tileTimerRef.current = null;
    }
    if (delayMs <= 0) {
      requestActualTileNow();
      return;
    }
    tileTimerRef.current = window.setTimeout(() => {
      tileTimerRef.current = null;
      requestActualTileNow();
    }, delayMs);
  }, [requestActualTileNow]);

  // Initialize session on open: read preview up to active layer, detect skin & isolated spots in worker.
  useEffect(() => {
    if (!open) return undefined;
    if (!sourceDocument || !placement) {
      setErrorText(COPY.noDocument);
      setPhase('error');
      return undefined;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('loading');
    setErrorText(null);
    setProgress({ fraction: 0.1, step: COPY.reading });

    const run = async () => {
      await awaitPendingFullResolutionUpgrade(sourceDocument.id);
      if (controller.signal.aborted) return;
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge) {
        setErrorText(COPY.unavailable);
        setPhase('error');
        return;
      }

      let sample: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null = null;
      if (placement.hasVisibleLayersAbove && placement.anchorLayerId) {
        sample = await readPreviewUpToAnchor(sourceDocument, placement.anchorLayerId, PREVIEW_MAX_EDGE, controller.signal);
        if (controller.signal.aborted) return;
      }
      if (!sample) {
        sample = bridge.captureCompositeSampleAsync
          ? await bridge.captureCompositeSampleAsync(PREVIEW_MAX_EDGE, controller.signal)
          : bridge.captureCompositeSample(PREVIEW_MAX_EDGE);
      }
      if (controller.signal.aborted) return;
      if (!sample) {
        setErrorText(COPY.unavailable);
        setPhase('error');
        return;
      }

      const baseBytes = new Uint8Array(sample.data);
      beforeRgbaRef.current = { width: sample.width, height: sample.height, rgba: baseBytes };
      afterRgbaRef.current = { width: sample.width, height: sample.height, rgba: baseBytes };
      setPreviewDims({ width: sample.width, height: sample.height });

      clientRef.current?.dispose();
      const client = new TouchUpPortraitWorkerClient();
      clientRef.current = client;

      const initRes = await client.init(sample.width, sample.height, baseBytes, controller.signal, (p) => {
        if (!controller.signal.aborted) setProgress(p);
      });
      if (controller.signal.aborted) return;

      setInitialAutoSpots(initRes.autoSpots);
      setSpots(initRes.autoSpots);
      setSkinFraction(initRes.skinFraction);
      setUnderEyeRadius(initRes.defaultUnderEyeRadius);
      setSpotRadius(initRes.defaultSpotRadius);
      setPhase('ready');
    };

    void run().catch((error) => {
      if (controller.signal.aborted || isAbortError(error)) return;
      setErrorText(error instanceof Error ? error.message : COPY.unavailable);
      setPhase('error');
    });

    return () => controller.abort();
  }, [open, placement, sourceDocument]);

  // Queue preview (and 100% tile when zoomed in) whenever sliders or marks change.
  useEffect(() => {
    if (phase !== 'ready') return;
    pendingRenderRef.current = currentRenderState;
    drainPreviewQueue();
    if (zoomMode === 'actual') {
      if (actualTileStateKeyRef.current !== currentStateKey) {
        actualTileAfterRef.current = null;
        setActualTileBox(null);
      }
      scheduleActualTile(120);
    } else {
      actualTileBeforeRef.current = null;
      actualTileAfterRef.current = null;
      actualTileStateKeyRef.current = '';
      setActualTileBox(null);
    }
  }, [currentRenderState, currentStateKey, drainPreviewQueue, phase, scheduleActualTile, zoomMode]);

  const enterActualZoom = useCallback(() => {
    if (!sourceDocument) return;
    setZoomMode('actual');
    window.requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const focusNorm = eyeClicks[0] ?? teethClicks[0] ?? spots[0] ?? { x: 0.5, y: 0.45 };
      const fx = focusNorm.x * sourceDocument.width;
      const fy = focusNorm.y * sourceDocument.height;
      stage.scrollLeft = Math.max(0, Math.round(fx - stage.clientWidth * 0.5));
      stage.scrollTop = Math.max(0, Math.round(fy - stage.clientHeight * 0.5));
      scheduleActualTile(0);
    });
  }, [eyeClicks, scheduleActualTile, sourceDocument, spots, teethClicks]);

  const setSlider = useCallback((section: SliderKey, value: number) => {
    if (section !== 'skin') setActiveTool(section);
    setStrengths((prev) => ({ ...prev, [section]: value }));
  }, []);

  const isAtDefault = useMemo(() => (
    strengths.spots === DEFAULT_STRENGTHS.spots
    && strengths.skin === DEFAULT_STRENGTHS.skin
    && strengths.underEyes === DEFAULT_STRENGTHS.underEyes
    && strengths.teeth === DEFAULT_STRENGTHS.teeth
    && strengths.eyes === DEFAULT_STRENGTHS.eyes
    && spots.length === initialAutoSpots.length
    && spots.every((s, idx) => s.id === initialAutoSpots[idx]?.id)
    && underEyeStrokes.length === 0
    && teethClicks.length === 0
    && eyeClicks.length === 0
  ), [eyeClicks.length, initialAutoSpots, spots, strengths, teethClicks.length, underEyeStrokes.length]);

  const resetAll = useCallback(() => {
    if (isBusy || isAtDefault) return;
    setStrengths(DEFAULT_STRENGTHS);
    setSpots(initialAutoSpots);
    setUnderEyeStrokes([]);
    setDraftStroke(null);
    setTeethClicks([]);
    setEyeClicks([]);
    setMeasuredEyes([]);
    setTeethFoundPixels(0);
    setUnderEyeSizeCustom(false);
    setShowingBefore(false);
    setErrorText(null);
  }, [initialAutoSpots, isAtDefault, isBusy]);

  const cancelAndClose = useCallback(() => {
    abortRef.current?.abort();
    clientRef.current?.dispose();
    clientRef.current = null;
    onClose();
  }, [onClose]);

  const hasAnyMarks = spots.length > 0 || underEyeStrokes.length > 0 || teethClicks.length > 0 || eyeClicks.length > 0;

  const hasActiveEdits = useMemo(() => (
    (spots.length > 0 && strengths.spots > 0)
    || (skinFraction > 0.005 && strengths.skin > 0)
    || (underEyeStrokes.length > 0 && strengths.underEyes > 0)
    || (teethClicks.length > 0 && teethFoundPixels > 0 && strengths.teeth > 0)
    || (eyeClicks.length > 0 && strengths.eyes > 0)
  ), [eyeClicks.length, skinFraction, spots.length, strengths, teethClicks.length, teethFoundPixels, underEyeStrokes.length]);

  // If edits become inactive (e.g., user cleared the last spot on a no-skin photo), exit Before cleanly.
  useEffect(() => {
    if (!hasActiveEdits && showingBefore) setShowingBefore(false);
  }, [hasActiveEdits, showingBefore]);

  const applyTouchUp = useCallback(async () => {
    if (!sourceDocument || !placement || phase !== 'ready' || !hasActiveEdits) return;
    const client = clientRef.current;
    const bridge = useEditorStore.getState().resourceBridge;
    if (!client || !bridge) {
      setErrorText(COPY.unavailable);
      return;
    }
    if (useEditorStore.getState().document !== sourceDocument) {
      setErrorText(COPY.changed);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setErrorText(null);
    setPhase('applying');
    setProgress({ fraction: 0.06, step: COPY.reading });

    await yieldPaintFrame();
    if (controller.signal.aborted) return;

    try {
      const stateInput: PortraitTouchUpStateInput = {
        spots,
        underEyeStrokes,
        teethClicks,
        eyeClicks,
        strengths,
      };
      const fullW = sourceDocument.width;
      const fullH = sourceDocument.height;
      const planned = planPortraitFullResRegions(fullW, fullH, stateInput);
      const allRects: PortraitPixelRect[] = [
        ...planned.spots,
        ...(planned.underEyes ? [planned.underEyes] : []),
        ...planned.eyes,
        ...(planned.teeth ? [planned.teeth] : []),
      ];

      let built;
      if (allRects.length === 0) {
        built = await client.buildFullResRegions(
          fullW,
          fullH,
          {},
          stateInput,
          controller.signal,
          (p) => { if (!controller.signal.aborted) setProgress({ fraction: 0.15 + p.fraction * 0.65, step: p.step }); },
        );
      } else {
        const anchorId = placement.anchorLayerId;
        let regionReadOk = Boolean(anchorId);
        let spotRegions: PortraitSourceRegion[] = [];
        let underEyesRegion: PortraitSourceRegion | undefined;
        let eyeRegions: PortraitSourceRegion[] = [];
        let teethRegion: PortraitSourceRegion | undefined;

        // When all active regions lie inside one compact face box (<= 4M px), perform ONE GPU readback
        // instead of flushing WebGL2 readPixels 4-6 separate times.
        if (regionReadOk && anchorId) {
          let ux0 = fullW;
          let uy0 = fullH;
          let ux1 = 0;
          let uy1 = 0;
          for (const r of allRects) {
            ux0 = Math.min(ux0, r.x);
            uy0 = Math.min(uy0, r.y);
            ux1 = Math.max(ux1, r.x + r.w);
            uy1 = Math.max(uy1, r.y + r.h);
          }
          const unionW = ux1 - ux0;
          const unionH = uy1 - uy0;
          if (allRects.length > 1 && unionW * unionH <= UNION_READBACK_MAX_PIXELS) {
            const unionPixels = readSeenUpTo(sourceDocument, anchorId, { x: ux0, y: uy0, w: unionW, h: unionH });
            await yieldMacrotask();
            if (controller.signal.aborted) return;
            if (unionPixels) {
              const union = { x: ux0, y: uy0, width: unionPixels.width, data: unionPixels.data };
              spotRegions = planned.spots.map((r) => sliceRegion(union, r));
              if (planned.underEyes) underEyesRegion = sliceRegion(union, planned.underEyes);
              eyeRegions = planned.eyes.map((r) => sliceRegion(union, r));
              if (planned.teeth) teethRegion = sliceRegion(union, planned.teeth);
            } else {
              regionReadOk = false;
            }
          } else {
            const readOne = async (rect: PortraitPixelRect): Promise<PortraitSourceRegion | null> => {
              if (controller.signal.aborted) return null;
              const pixels = readSeenUpTo(sourceDocument, anchorId, rect);
              await yieldMacrotask();
              if (!pixels || controller.signal.aborted) return null;
              return { x: rect.x, y: rect.y, width: pixels.width, height: pixels.height, rgba: ownedArrayBuffer(pixels.data) };
            };
            for (const rect of planned.spots) {
              const reg = await readOne(rect);
              if (!reg) { regionReadOk = false; break; }
              spotRegions.push(reg);
            }
            if (regionReadOk && planned.underEyes) {
              const reg = await readOne(planned.underEyes);
              if (!reg) regionReadOk = false;
              else underEyesRegion = reg;
            }
            if (regionReadOk) {
              for (const rect of planned.eyes) {
                const reg = await readOne(rect);
                if (!reg) { regionReadOk = false; break; }
                eyeRegions.push(reg);
              }
            }
            if (regionReadOk && planned.teeth) {
              const reg = await readOne(planned.teeth);
              if (!reg) regionReadOk = false;
              else teethRegion = reg;
            }
          }
        }
        if (controller.signal.aborted) return;

        if (regionReadOk) {
          const regions: PortraitFullResRegionsInput = {
            ...(spotRegions.length > 0 ? { spots: spotRegions } : {}),
            ...(underEyesRegion ? { underEyes: underEyesRegion } : {}),
            ...(eyeRegions.length > 0 ? { eyes: eyeRegions } : {}),
            ...(teethRegion ? { teeth: teethRegion } : {}),
          };
          built = await client.buildFullResRegions(
            fullW,
            fullH,
            regions,
            stateInput,
            controller.signal,
            (p) => { if (!controller.signal.aborted) setProgress({ fraction: 0.2 + p.fraction * 0.6, step: p.step }); },
          );
        } else {
          const fullEdge = Math.max(fullW, fullH);
          const fullSample = bridge.captureCompositeSampleAsync
            ? await bridge.captureCompositeSampleAsync(fullEdge, controller.signal)
            : bridge.captureCompositeSample(fullEdge);
          if (controller.signal.aborted) return;
          if (!fullSample) {
            setErrorText(COPY.unavailable);
            setPhase('ready');
            return;
          }
          built = await client.buildFullResBuffer(
            fullSample.width,
            fullSample.height,
            ownedArrayBuffer(fullSample.data),
            stateInput,
            controller.signal,
            (p) => { if (!controller.signal.aborted) setProgress({ fraction: 0.15 + p.fraction * 0.65, step: p.step }); },
          );
        }
      }
      if (controller.signal.aborted) return;

      const committed = await commitPortraitTouchUp(
        sourceDocument,
        built,
        controller.signal,
        (fraction, step) => {
          if (!controller.signal.aborted) setProgress({ fraction: 0.8 + fraction * 0.2, step });
        },
      );
      if (controller.signal.aborted) return;

      if (!committed.committed) {
        setErrorText(committed.reason ?? COPY.unavailable);
        setPhase('ready');
        return;
      }

      actions?.showToast(COPY.applied(committed.layerCount), 'info');
      onClose();
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      setErrorText(error instanceof Error ? error.message : COPY.unavailable);
      setPhase('ready');
    }
  }, [actions, eyeClicks, hasActiveEdits, onClose, phase, placement, sourceDocument, spots, strengths, teethClicks, underEyeStrokes]);

  const canvasPoint = useCallback((clientX: number, clientY: number): PortraitPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }, []);

  const findSpotNear = useCallback((pt: PortraitPoint): PortraitSpotMark | null => {
    if (!previewDims) return null;
    const shortEdge = Math.min(previewDims.width, previewDims.height);
    const px = pt.x * previewDims.width;
    const py = pt.y * previewDims.height;
    let best: PortraitSpotMark | null = null;
    let bestDist = Infinity;
    for (const spot of spots) {
      const sx = spot.x * previewDims.width;
      const sy = spot.y * previewDims.height;
      const hitR = Math.max(12, spot.radius * shortEdge * 1.45);
      const d = Math.hypot(px - sx, py - sy);
      if (d <= hitR && d < bestDist) {
        best = spot;
        bestDist = d;
      }
    }
    return best;
  }, [previewDims, spots]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (phase !== 'ready') return;
    if (zoomMode === 'actual' && (event.button === 1 || (event.button === 0 && spaceHeldRef.current))) {
      const stage = stageRef.current;
      if (!stage) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      panDragRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scrollLeft: stage.scrollLeft,
        scrollTop: stage.scrollTop,
      };
      return;
    }
    if (event.button !== 0) return;

    if (showingBefore) setShowingBefore(false);

    const pt = canvasPoint(event.clientX, event.clientY);
    if (!pt) return;

    if (activeTool === 'spots') {
      const hit = findSpotNear(pt);
      if (hit) {
        setSpots((prev) => prev.filter((s) => s.id !== hit.id));
        setHoveredSpotId(null);
      } else {
        const id = `spot-user-${markSeqRef.current++}`;
        setSpots((prev) => [...prev, { id, x: pt.x, y: pt.y, radius: spotRadius, auto: false }]);
      }
      return;
    }

    if (activeTool === 'underEyes') {
      event.currentTarget.setPointerCapture(event.pointerId);
      const stroke = {
        id: `under-eye-${markSeqRef.current++}`,
        radius: underEyeRadius,
        points: [pt],
      };
      activeStrokeRef.current = stroke;
      setDraftStroke({ ...stroke, points: [...stroke.points] });
      return;
    }

    if (activeTool === 'teeth') {
      const hitIdx = teethClicks.findIndex((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < 0.025);
      if (hitIdx >= 0) {
        setTeethClicks((prev) => prev.filter((_, idx) => idx !== hitIdx));
      } else {
        setTeethClicks((prev) => [...prev, { id: `tooth-${markSeqRef.current++}`, x: pt.x, y: pt.y }]);
      }
      return;
    }

    if (activeTool === 'eyes') {
      const hitIdx = eyeClicks.findIndex((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < 0.032);
      if (hitIdx >= 0) {
        setEyeClicks((prev) => prev.filter((_, idx) => idx !== hitIdx));
      } else {
        setEyeClicks((prev) => [...prev, { id: `eye-${markSeqRef.current++}`, x: pt.x, y: pt.y }]);
      }
    }
  }, [activeTool, canvasPoint, eyeClicks, findSpotNear, phase, showingBefore, spotRadius, teethClicks, underEyeRadius, zoomMode]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panDragRef.current;
    if (pan) {
      const stage = stageRef.current;
      if (stage) {
        stage.scrollLeft = pan.scrollLeft - (event.clientX - pan.x);
        stage.scrollTop = pan.scrollTop - (event.clientY - pan.y);
      }
      return;
    }
    const pt = canvasPoint(event.clientX, event.clientY);
    setPointerNorm(pt);
    if (!pt || phase !== 'ready') {
      setHoveredSpotId(null);
      return;
    }
    if (activeTool === 'spots') {
      setHoveredSpotId(findSpotNear(pt)?.id ?? null);
    } else if (hoveredSpotId !== null) {
      setHoveredSpotId(null);
    }
    if (activeStrokeRef.current) {
      const pts = activeStrokeRef.current.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.004) {
        pts.push(pt);
        setDraftStroke({ ...activeStrokeRef.current, points: [...pts] });
      }
    }
  }, [activeTool, canvasPoint, findSpotNear, hoveredSpotId, phase]);

  const finishInteraction = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panDragRef.current;
    if (pan) {
      panDragRef.current = null;
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture?.(pan.pointerId)) {
        try { event.currentTarget.releasePointerCapture(pan.pointerId); } catch { /* Already released. */ }
      }
      scheduleActualTile(0);
    }
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    activeStrokeRef.current = null;
    setDraftStroke(null);
    if (stroke.points.length > 0) {
      setUnderEyeStrokes((prev) => [...prev, { id: stroke.id, radius: stroke.radius, points: [...stroke.points] }]);
    }
  }, [scheduleActualTile]);

  // Register pinned dialog footer matching dialogLayout.tsx contracts (Reset uses aria-disabled, Apply keeps reason reachable).
  useEffect(() => {
    const applyRefused = phase === 'ready' && !hasActiveEdits;
    registerFooter(
      <>
        <button
          aria-disabled={isBusy || isAtDefault ? 'true' : undefined}
          className={DIALOG_RESET_BUTTON_CLASS}
          onClick={resetAll}
          type="button"
        >
          {COPY.reset}
        </button>
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={cancelAndClose}
          type="button"
        >
          {COPY.cancel}
        </button>
        <button
          aria-describedby={applyRefused ? applyReasonId : undefined}
          aria-disabled={applyRefused ? 'true' : undefined}
          className={applyRefused ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
          data-dialog-form-submit=""
          disabled={phase !== 'ready'}
          onClick={() => void applyTouchUp()}
          title={applyRefused ? COPY.nothingActive : undefined}
          type="button"
        >
          {COPY.apply}
        </button>
        {applyRefused ? (
          <span className="sr-only" id={applyReasonId}>{COPY.nothingActive}</span>
        ) : null}
      </>,
    );
  }, [applyReasonId, applyTouchUp, cancelAndClose, hasActiveEdits, isAtDefault, isBusy, phase, registerFooter, resetAll]);

  const canvasCursorClass = useMemo(() => {
    if (phase !== 'ready') return 'cursor-default';
    if (isPanning) return 'cursor-grabbing';
    if (zoomMode === 'actual' && spaceHeld) return 'cursor-grab';
    if (activeTool === 'spots') return hoveredSpotId ? 'cursor-pointer' : 'cursor-crosshair';
    return 'cursor-crosshair';
  }, [activeTool, hoveredSpotId, isPanning, phase, spaceHeld, zoomMode]);

  const docW = sourceDocument?.width ?? previewDims?.width ?? 1000;
  const docH = sourceDocument?.height ?? previewDims?.height ?? 1000;
  const docShort = Math.min(docW, docH);
  const viewBoxW = zoomMode === 'actual' ? docW : (previewDims?.width ?? 1000);
  const viewBoxH = zoomMode === 'actual' ? docH : (previewDims?.height ?? 1000);
  const viewShort = Math.min(viewBoxW, viewBoxH);

  const activeHint = zoomMode === 'actual'
    ? `${COPY.sections[activeTool].hint} ${COPY.panHint}`
    : COPY.sections[activeTool].hint;
  const resizableTool = activeTool === 'underEyes' || activeTool === 'spots';
  const activeDiameterPx = Math.max(
    6,
    Math.round((activeTool === 'underEyes' ? underEyeRadius : spotRadius) * docShort * 2),
  );

  // Flush-left steady-height cards: interactive tools use a 2 px coral accent strip; Skin never steals the active photo tool.
  const renderToolCard = (
    id: PhotoTool,
    label: string,
    status: string,
    value: number,
    defaultValue: number,
    onClear?: () => void,
    buttonRef?: RefObject<HTMLButtonElement>,
  ) => {
    const selected = activeTool === id;
    return (
      <div
        className={
          'rounded-floating border px-3 py-2 transition-colors duration-[var(--mo-swap)] '
          + (selected
            ? 'border-strong bg-control-fill-hover shadow-[inset_2px_0_0_var(--door)]'
            : 'border-transparent bg-transparent hover:bg-control-fill')
        }
        data-portrait-section={id}
        data-selected={selected ? 'true' : undefined}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <button
            aria-pressed={selected}
            className="focus-ring flex-1 rounded-sm text-left text-[13px] font-medium leading-4 text-primary"
            onClick={() => setActiveTool(id)}
            ref={buttonRef}
            type="button"
          >
            {label}
          </button>
          <span className="numeric shrink-0 text-[12px] leading-4 text-secondary">{value}%</span>
        </div>
        <div onPointerDown={() => setActiveTool(id)}>
          <Slider
            aria-label={label}
            defaultValue={defaultValue}
            disabled={phase !== 'ready'}
            label={label}
            max={100}
            min={0}
            onChange={(next) => setSlider(id, next)}
            onThumbDoubleClick={() => setSlider(id, defaultValue)}
            value={value}
            valueText={`${value}%`}
          />
        </div>
        <div className="mt-1.5 flex h-5 items-center justify-between gap-2 text-[11px] leading-4 text-secondary">
          <span className="truncate">{status}</span>
          {onClear ? (
            <button
              className="focus-ring shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium leading-3 text-secondary transition-colors hover:bg-button-fill-hover hover:text-primary"
              onClick={onClear}
              type="button"
            >
              {COPY.clear}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const teethStatus = teethClicks.length === 0
    ? COPY.sections.teeth.empty
    : teethFoundPixels > 0
      ? COPY.sections.teeth.ready
      : COPY.sections.teeth.missed;

  return (
    <div className="flex min-h-[min(520px,64vh)] flex-col gap-3 lg:flex-row">
      {/* Left: Photo stage */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-0.5 rounded bg-control-fill p-0.5" role="group" aria-label="Zoom">
            <button
              aria-pressed={zoomMode === 'fit'}
              className={
                'focus-ring h-6 rounded px-2.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
                + (zoomMode === 'fit' ? 'bg-elevated text-primary shadow-sm' : 'text-secondary hover:text-primary')
              }
              onClick={() => setZoomMode('fit')}
              type="button"
            >
              {COPY.fit}
            </button>
            <button
              aria-pressed={zoomMode === 'actual'}
              className={
                'focus-ring h-6 rounded px-2.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
                + (zoomMode === 'actual' ? 'bg-elevated text-primary shadow-sm' : 'text-secondary hover:text-primary')
              }
              onClick={enterActualZoom}
              type="button"
            >
              {COPY.actual}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              aria-pressed={showingMarks}
              className={
                'focus-ring inline-flex h-7 items-center rounded px-2.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro disabled:opacity-45 '
                + (showingMarks
                  ? 'bg-control-fill text-primary hover:bg-control-fill-hover'
                  : 'text-secondary hover:bg-control-fill hover:text-primary')
              }
              disabled={!hasAnyMarks}
              onClick={() => setShowingMarks((v) => !v)}
              type="button"
            >
              {COPY.showMarks}
            </button>
            <button
              aria-pressed={showingBefore}
              className={
                'focus-ring inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro disabled:opacity-45 '
                + (showingBefore
                  ? 'bg-control-fill-hover text-primary ring-1 ring-inset ring-strong'
                  : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              disabled={!hasActiveEdits}
              onClick={() => setShowingBefore((v) => !v)}
              type="button"
            >
              <Eye aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
              {COPY.before}
            </button>
          </div>
        </div>

        {/* Stage viewport: uses m-auto inside flex overflow-auto at 100% so (0, 0) never clips top/left. */}
        <div
          className={
            'relative flex h-[min(532px,58vh)] rounded-floating bg-canvas '
            + (zoomMode === 'actual' ? 'overflow-auto' : 'items-center justify-center overflow-hidden p-2')
          }
          data-portrait-stage=""
          onScroll={() => {
            if (zoomMode === 'actual' && !panDragRef.current) scheduleActualTile(120);
          }}
          ref={stageRef}
        >
          {previewDims ? (
            <div
              className={
                'relative shrink-0 select-none '
                + canvasCursorClass
                + (zoomMode === 'actual'
                  ? ' m-auto'
                  : ' flex max-h-full max-w-full items-center justify-center')
              }
              onPointerCancel={finishInteraction}
              onPointerDown={handlePointerDown}
              onPointerLeave={() => { setPointerNorm(null); setHoveredSpotId(null); }}
              onPointerMove={handlePointerMove}
              onPointerUp={finishInteraction}
              style={zoomMode === 'actual'
                ? { width: `${docW}px`, height: `${docH}px` }
                : undefined}
            >
              <canvas
                className={
                  'block select-none rounded-[2px] shadow-[0_0_0_1px_var(--control-hairline)] '
                  + (zoomMode === 'fit' ? 'max-h-[min(516px,56vh)] max-w-full h-auto w-auto' : 'h-full w-full')
                }
                data-portrait-canvas=""
                ref={canvasRef}
              />

              {/* Crisp native 1:1 viewport tile in 100% mode over the scaled preview. */}
              {zoomMode === 'actual' && actualTileBox ? (
                <canvas
                  className="pointer-events-none absolute block"
                  data-portrait-actual-tile=""
                  ref={actualTileCanvasRef}
                  style={{
                    left: `${actualTileBox.x}px`,
                    top: `${actualTileBox.y}px`,
                    width: `${actualTileBox.width}px`,
                    height: `${actualTileBox.height}px`,
                  }}
                />
              ) : null}

              {/* Subtle marks overlay in canvas-ink / canvas-ink-casing */}
              {showingMarks && !showingBefore && phase === 'ready' ? (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                  fill="none"
                  viewBox={`0 0 ${viewBoxW} ${viewBoxH}`}
                >
                  {spots.map((spot) => {
                    const cx = spot.x * viewBoxW;
                    const cy = spot.y * viewBoxH;
                    const r = Math.max(4, spot.radius * viewShort);
                    const hovered = hoveredSpotId === spot.id;
                    const dim = activeTool !== 'spots';
                    return (
                      <g key={spot.id} opacity={dim ? 0.35 : 0.95} data-portrait-spot-ring={spot.id}>
                        <circle cx={cx} cy={cy} r={r} stroke="var(--canvas-ink-casing)" strokeWidth={hovered ? 3.5 : 2.5} vectorEffect="non-scaling-stroke" />
                        <circle cx={cx} cy={cy} r={r} stroke="var(--canvas-ink)" strokeWidth={hovered ? 2 : 1.25} vectorEffect="non-scaling-stroke" />
                      </g>
                    );
                  })}

                  {allStrokes.map((stroke) => {
                    const d = stroke.points
                      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${(p.x * viewBoxW).toFixed(1)},${(p.y * viewBoxH).toFixed(1)}`)
                      .join(' ');
                    const dim = activeTool !== 'underEyes';
                    return (
                      <g key={stroke.id}>
                        <path
                          d={d}
                          opacity={dim ? 0.12 : 0.24}
                          stroke="var(--canvas-ink-casing)"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={Math.max(4, stroke.radius * viewShort * 1.1)}
                        />
                        <path
                          d={d}
                          opacity={dim ? 0.25 : 0.78}
                          stroke="var(--canvas-ink)"
                          strokeDasharray="4 4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={1.25}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}

                  {teethClicks.map((click) => {
                    const cx = click.x * viewBoxW;
                    const cy = click.y * viewBoxH;
                    const dim = activeTool !== 'teeth';
                    return (
                      <g key={click.id} opacity={dim ? 0.35 : 0.95}>
                        <circle cx={cx} cy={cy} r={4} stroke="var(--canvas-ink-casing)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                        <circle cx={cx} cy={cy} r={4} fill="var(--canvas-ink)" stroke="var(--canvas-ink)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
                      </g>
                    );
                  })}

                  {eyeClicks.map((click) => {
                    const measured = measuredEyes.find((m) => m.id === click.id);
                    const cx = (measured?.x ?? click.x) * viewBoxW;
                    const cy = (measured?.y ?? click.y) * viewBoxH;
                    const r = Math.max(6, (measured?.irisRadius ?? 0.016) * viewShort);
                    const dim = activeTool !== 'eyes';
                    return (
                      <g key={click.id} opacity={dim ? 0.35 : 0.95}>
                        <circle cx={cx} cy={cy} r={r} stroke="var(--canvas-ink-casing)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                        <circle cx={cx} cy={cy} r={r} stroke="var(--canvas-ink)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
                      </g>
                    );
                  })}

                  {pointerNorm && !spaceHeld && !isPanning && ((activeTool === 'underEyes') || (activeTool === 'spots' && !hoveredSpotId)) ? (
                    <g opacity={0.85}>
                      <circle
                        cx={pointerNorm.x * viewBoxW}
                        cy={pointerNorm.y * viewBoxH}
                        r={(activeTool === 'underEyes' ? underEyeRadius : spotRadius) * viewShort}
                        stroke="var(--canvas-ink-casing)"
                        strokeWidth={2.5}
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={pointerNorm.x * viewBoxW}
                        cy={pointerNorm.y * viewBoxH}
                        r={(activeTool === 'underEyes' ? underEyeRadius : spotRadius) * viewShort}
                        stroke="var(--canvas-ink)"
                        strokeDasharray="3 3"
                        strokeWidth={1.25}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  ) : null}
                </svg>
              ) : null}
            </div>
          ) : null}

          {/* Calm loading / applying overlay */}
          {isBusy ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[color-mix(in_srgb,var(--bg-panel)_75%,transparent)] px-6">
              <div className="flex items-center gap-2 text-[13px] text-primary">
                <BusyMark progress={showProgressBar ? (progress?.fraction ?? null) : null} />
                <span>{progress?.step ?? (phase === 'applying' ? COPY.applying : COPY.reading)}</span>
              </div>
              {showProgressBar && progress ? (
                <div className="h-1 w-48 overflow-hidden rounded-full bg-control-fill" role="progressbar" aria-valuenow={Math.round(progress.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-[var(--mo-swap)]"
                    style={{ width: `${Math.max(5, Math.round(progress.fraction * 100))}%` }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Calm stage prompt bar + quiet brush/spot size stepper */}
        <div className="flex h-6 items-center justify-between gap-2 px-0.5 text-[11px] leading-4 text-secondary">
          <span className="truncate">{activeHint}</span>
          {resizableTool && phase === 'ready' ? (
            <div className="inline-flex shrink-0 items-center gap-1" data-portrait-size-control="">
              <button
                aria-label={COPY.smaller}
                className="focus-ring grid h-5 w-5 place-items-center rounded bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary"
                onClick={() => stepActiveRadius(0.84)}
                title={COPY.smaller}
                type="button"
              >
                <Minus aria-hidden="true" className="h-3 w-3" />
              </button>
              <span className="numeric min-w-[66px] text-center text-[11px] text-secondary">
                {activeTool === 'underEyes' ? COPY.brushSize(activeDiameterPx) : COPY.spotSize(activeDiameterPx)}
              </span>
              <button
                aria-label={COPY.larger}
                className="focus-ring grid h-5 w-5 place-items-center rounded bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary"
                onClick={() => stepActiveRadius(1 / 0.84)}
                title={COPY.larger}
                type="button"
              >
                <Plus aria-hidden="true" className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: Five small things */}
      <div className="flex w-full shrink-0 flex-col justify-between gap-2 lg:w-[292px]">
        <div className="flex flex-col gap-1.5">
          {renderToolCard(
            'spots',
            COPY.sections.spots.label,
            COPY.sections.spots.count(spots.length),
            strengths.spots,
            DEFAULT_STRENGTHS.spots,
            spots.length > 0 ? () => setSpots([]) : undefined,
            firstToolRef,
          )}

          {/* Skin is whole-photo and never steals the active click/draw tool on the photo. */}
          <div className="rounded-floating border border-transparent px-3 py-2" data-portrait-section="skin">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium leading-4 text-primary">{COPY.sections.skin.label}</span>
              <span className="numeric shrink-0 text-[12px] leading-4 text-secondary">{strengths.skin}%</span>
            </div>
            <Slider
              aria-label={COPY.sections.skin.label}
              defaultValue={DEFAULT_STRENGTHS.skin}
              disabled={phase !== 'ready'}
              label={COPY.sections.skin.label}
              max={100}
              min={0}
              onChange={(next) => setSlider('skin', next)}
              onThumbDoubleClick={() => setSlider('skin', DEFAULT_STRENGTHS.skin)}
              value={strengths.skin}
              valueText={`${strengths.skin}%`}
            />
            <div className="mt-1.5 flex h-5 items-center text-[11px] leading-4 text-secondary">
              <span className="truncate">
                {skinFraction > 0.005 ? COPY.sections.skin.ready : COPY.sections.skin.noneFound}
              </span>
            </div>
          </div>

          {renderToolCard(
            'underEyes',
            COPY.sections.underEyes.label,
            COPY.sections.underEyes.count(underEyeStrokes.length),
            strengths.underEyes,
            DEFAULT_STRENGTHS.underEyes,
            underEyeStrokes.length > 0 ? () => setUnderEyeStrokes([]) : undefined,
          )}

          {renderToolCard(
            'teeth',
            COPY.sections.teeth.label,
            teethStatus,
            strengths.teeth,
            DEFAULT_STRENGTHS.teeth,
            teethClicks.length > 0 ? () => { setTeethClicks([]); setTeethFoundPixels(0); } : undefined,
          )}

          {renderToolCard(
            'eyes',
            COPY.sections.eyes.label,
            COPY.sections.eyes.count(eyeClicks.length),
            strengths.eyes,
            DEFAULT_STRENGTHS.eyes,
            eyeClicks.length > 0 ? () => { setEyeClicks([]); setMeasuredEyes([]); } : undefined,
          )}
        </div>

        <div className="space-y-2 pt-1">
          {errorText ? (
            <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
              {errorText}
            </p>
          ) : null}
          <p className="px-1 text-[11px] leading-4 text-muted">{COPY.footerNote}</p>
        </div>
      </div>
    </div>
  );
}

export function TouchUpPortraitDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const visit = useDialogVisit(open);
  const firstToolRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState<string>('');
  const [footer, setFooter] = useState<React.ReactNode>(null);
  const [drawingStroke, setDrawingStroke] = useState(false);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) onOpenChange(false);
  }, [onOpenChange]);

  return (
    <Dialog
      escapeDismissable={!drawingStroke}
      footer={footer}
      icon={SlidersHorizontal}
      initialFocusRef={firstToolRef as RefObject<HTMLElement>}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <TouchUpPortraitBody
        firstToolRef={firstToolRef}
        key={visit}
        onClose={() => onOpenChange(false)}
        onDrawingChange={setDrawingStroke}
        onSubtitle={setSubtitle}
        open={open}
        registerFooter={setFooter}
      />
    </Dialog>
  );
}
