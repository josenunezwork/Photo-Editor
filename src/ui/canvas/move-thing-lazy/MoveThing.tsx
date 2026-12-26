import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { maskContourPaths } from '@/lib/selection/maskContourPath';
import { closeMoveThing } from '@/lib/shell/moveThingRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { PromptThing } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { PhotoPickSurface, photoPointAt, type PhotoPickEvent } from '@/ui/panels/adjust/PhotoPickSurface';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { commitMovedThing } from './moveThingCommit';
import { MOVE_THING_COPY as COPY } from './moveThingCopy';
import { depthScaleForMove, estimateGroundHorizon, placedBoxForScale, type DepthHorizon } from './moveThingDepth';
import {
  defaultHoleRimPx,
  maskContainsPoint,
  type FilledPatch,
  type PixelRect,
  type RgbaImage,
  type ThingSprite,
} from './moveThingExtraction';
import {
  documentWordBoxes,
  findRawThingMaskAtClick,
  holeFillMarginFor,
  lookForPhotoThings,
  maskFromLasso,
  MOVE_THING_WORK_EDGE,
  paintBrushSegment,
  readCompositePhoto,
  runDefringeOnCrop,
  runSelectionFillPayload,
  snapshotFromPromptThings,
  type PhotoThingsSnapshot,
} from './moveThingPipeline';
import { MoveThingWorkerClient } from './moveThingWorkerClient';

type InteractionMode = 'pick' | 'lasso' | 'brush';

type Stage =
  | { readonly kind: 'pick'; readonly finderFailed: boolean }
  | { readonly kind: 'finding' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'dragging'; readonly dx: number; readonly dy: number; readonly copy: boolean }
  | { readonly kind: 'finishing'; readonly dx: number; readonly dy: number; readonly copy: boolean; readonly fraction: number | null; readonly showProgress: boolean };

interface PickedThing {
  /** Token identifying this specific pick so stale async refinements ignore themselves. */
  readonly token: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly workMask: Float32Array;
  readonly workWidth: number;
  readonly workHeight: number;
  readonly outlinePath: string;
  readonly horizon: DepthHorizon;
  readonly hasShadow: boolean;
  /** Preview sprite in document coordinates (upgraded smoothly when shadow/refinement settles). */
  readonly previewSprite: ThingSprite;
}

interface GoodFillState {
  readonly patch: FilledPatch;
  readonly docRect: PixelRect;
  readonly visible: boolean;
  readonly settled: boolean;
}

const BUTTON_CLASS = 'btn focus-ring mo-press inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded border border-transparent px-2.5 text-[12px] font-medium transition-colors duration-150 ';
const OWN_ESCAPE = 'input, textarea, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [open]';
const BLOCKED_POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;

/** Draws RGBA pixels onto an offscreen/DOM canvas at exact source dimensions. */
function paintRgbaToCanvas(canvas: HTMLCanvasElement | null, width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): void {
  if (!canvas || !(width > 0 && height > 0)) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  ctx.putImageData(new ImageData(clamped as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
}

/** Reads the active theme's `--door` coral token RGB so brush strokes follow dark and light tokens. */
function readDoorRgb(): readonly [number, number, number] {
  const hex = typeof window !== 'undefined'
    ? window.getComputedStyle(window.document.documentElement).getPropertyValue('--door').trim()
    : '';
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(hex);
  if (!match) return [255, 106, 92];
  return [Number.parseInt(match[1]!, 16), Number.parseInt(match[2]!, 16), Number.parseInt(match[3]!, 16)];
}

/** Paints a dirty rectangle of the work-grid brush mask onto the live brush canvas overlay. */
function paintBrushRectToCanvas(
  canvas: HTMLCanvasElement | null,
  mask: Float32Array,
  width: number,
  height: number,
  rect: PixelRect,
): void {
  if (!canvas || rect.w <= 0 || rect.h <= 0) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [dr, dg, db] = readDoorRgb();
  const img = ctx.createImageData(rect.w, rect.h);
  const { data } = img;
  for (let y = 0; y < rect.h; y += 1) {
    const srcRow = (rect.y + y) * width + rect.x;
    const dstRow = y * rect.w;
    for (let x = 0; x < rect.w; x += 1) {
      const a = mask[srcRow + x]!;
      if (a <= 0.01) continue;
      const p = (dstRow + x) * 4;
      data[p] = dr;
      data[p + 1] = dg;
      data[p + 2] = db;
      data[p + 3] = Math.round(a * 72);
    }
  }
  ctx.putImageData(img, rect.x, rect.y);
}

/** Tiny thumbnail for a pre-found thing in the bottom bar. */
function ThingThumb({ thing, active, onHover, onPick }: {
  readonly thing: PromptThing;
  readonly active: boolean;
  readonly onHover: (next: PromptThing | null) => void;
  readonly onPick: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    paintRgbaToCanvas(ref.current, thing.picture.size, thing.picture.size, thing.picture.rgba);
  }, [thing.picture]);
  return (
    <button
      aria-label="Pick this thing"
      className={`btn focus-ring mo-press h-6 w-6 shrink-0 rounded border p-0.5 transition-colors duration-150 ${
        active ? 'border-[var(--door)] bg-button-fill-hover' : 'border-transparent bg-button-fill hover:border-strong'}`}
      data-move-thing-chip=""
      onClick={onPick}
      onPointerEnter={() => onHover(thing)}
      onPointerLeave={() => onHover(null)}
      type="button"
    >
      <canvas aria-hidden="true" className="pointer-events-none block h-full w-full" height={thing.picture.size} ref={ref} width={thing.picture.size} />
    </button>
  );
}

/** Edit ▸ Move a Thing…: click a thing, drag its own pixels elsewhere, and fill the hole behind on this device. */
export function MoveThing() {
  const [sourceDoc] = useState(() => useEditorStore.getState().document);
  const [openedTool] = useState(() => useEditorStore.getState().activeTool);
  const liveDoc = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const valid = sourceDoc !== null && !hubOpen && liveDoc === sourceDoc && activeTool === openedTool;

  useEffect(() => {
    if (!valid) closeMoveThing();
  }, [valid]);

  return valid ? <MoveThingWorkspace sourceDoc={sourceDoc} /> : null;
}

function MoveThingWorkspace({ sourceDoc }: { readonly sourceDoc: EditorDocument }) {
  const actions = useCanvasActions();
  const viewport = useEditorStore((state) => state.viewport);
  const reducedMotion = usePrefersReducedMotion();

  const [mode, setMode] = useState<InteractionMode>('pick');
  const [stage, setStage] = useState<Stage>({ kind: 'pick', finderFailed: false });
  const [depthEnabled, setDepthEnabled] = useState(false);
  const [picked, setPicked] = useState<PickedThing | null>(null);
  const [things, setThings] = useState<PhotoThingsSnapshot | null>(null);
  const [hoveredThing, setHoveredThing] = useState<PromptThing | null>(null);
  const [hoveringPicked, setHoveringPicked] = useState(false);
  const [lassoPoints, setLassoPoints] = useState<readonly { readonly x: number; readonly y: number }[]>([]);
  const [brushRadius, setBrushRadius] = useState(() => Math.max(16, Math.round(Math.min(sourceDoc.width, sourceDoc.height) * 0.03)));
  const [brushOutline, setBrushOutline] = useState<string>('');
  const [hasBrushPixels, setHasBrushPixels] = useState(false);
  const [quickFillPatch, setQuickFillPatch] = useState<{ readonly patch: FilledPatch; readonly docRect: PixelRect } | null>(null);
  const [goodFillPatch, setGoodFillPatch] = useState<GoodFillState | null>(null);

  const barRef = useRef<HTMLDivElement>(null);
  const quickCanvasRef = useRef<HTMLCanvasElement>(null);
  const goodCanvasRef = useRef<HTMLCanvasElement>(null);
  const spriteCanvasRef = useRef<HTMLCanvasElement>(null);
  const brushCanvasRef = useRef<HTMLCanvasElement>(null);
  const brushCursorGroupRef = useRef<SVGGElement>(null);
  const brushCursorCasingRef = useRef<SVGCircleElement>(null);
  const brushCursorInkRef = useRef<SVGCircleElement>(null);

  // Worker & independent abort scopes (mount-scoped photo readback never races with click or cancel).
  const workerRef = useRef<MoveThingWorkerClient | null>(null);
  const mountAbortRef = useRef<AbortController | null>(null);
  const thingsAbortRef = useRef<AbortController | null>(null);
  const pickAbortRef = useRef<AbortController | null>(null);
  const pickWorkAbortRef = useRef<AbortController | null>(null);
  const goodFillAbortRef = useRef<AbortController | null>(null);
  const commitAbortRef = useRef<AbortController | null>(null);
  const pickTokenRef = useRef(0);

  const workPhotoRef = useRef<RgbaImage | null>(null);
  const workReadyPromiseRef = useRef<Promise<RgbaImage | null> | null>(null);
  const fullPhotoReadyPromiseRef = useRef<Promise<boolean> | null>(null);

  // Per-pick background task promises (all heavy 24 MP work runs inside `moveThing.worker.ts`).
  const shadowDonePromiseRef = useRef<Promise<boolean> | null>(null);
  const refineDonePromiseRef = useRef<Promise<boolean> | null>(null);
  const fullSpritePromiseRef = useRef<Promise<ThingSprite | null> | null>(null);
  const fullSpriteRef = useRef<ThingSprite | null>(null);
  const goodFillPromiseRef = useRef<Promise<FilledPatch | null> | null>(null);
  const goodFillFullRef = useRef<FilledPatch | null>(null);

  // Live drag & stroke refs (never stall frames).
  const dragOriginRef = useRef<{ readonly startX: number; readonly startY: number; readonly moved: boolean; readonly pointerId: number } | null>(null);
  const lassoRef = useRef<{ x: number; y: number }[] | null>(null);
  const brushMaskRef = useRef<Float32Array | null>(null);
  const brushLastRef = useRef<{ x: number; y: number; erase: boolean } | null>(null);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const depthEnabledRef = useRef(depthEnabled);
  depthEnabledRef.current = depthEnabled;
  const showHoleFillRef = useRef(false);

  const sampleKey = `${sourceDoc.id}:${String(sourceDoc.revision)}:${String(MOVE_THING_WORK_EDGE)}`;

  const ensureWorker = useCallback((): MoveThingWorkerClient => {
    workerRef.current ??= new MoveThingWorkerClient();
    return workerRef.current;
  }, []);

  /** Mount-scoped work-resolution composite read + transfer to `moveThing.worker.ts`. */
  const ensureWorkPhoto = useCallback((): Promise<RgbaImage | null> => {
    if (workPhotoRef.current) return Promise.resolve(workPhotoRef.current);
    if (workReadyPromiseRef.current) return workReadyPromiseRef.current;
    const mountSignal = mountAbortRef.current?.signal;
    if (!mountSignal || mountSignal.aborted) return Promise.resolve(null);
    const renderer = shopReadyPort()?.renderer();
    if (!renderer) return Promise.resolve(null);
    let promise: Promise<RgbaImage | null> | null = null;
    promise = (async (): Promise<RgbaImage | null> => {
      const photo = await readCompositePhoto(sourceDoc, renderer, MOVE_THING_WORK_EDGE, mountSignal);
      if (!photo || mountSignal.aborted) {
        if (workReadyPromiseRef.current === promise) workReadyPromiseRef.current = null;
        return null;
      }
      workPhotoRef.current = photo;
      await ensureWorker().setWorkPhoto(photo, mountSignal).catch(() => undefined);
      return photo;
    })();
    workReadyPromiseRef.current = promise;
    return promise;
  }, [ensureWorker, sourceDoc]);

  /** Mount-scoped full-resolution composite readback, transferred once to `moveThing.worker.ts`. Never aborted by clicks. */
  const ensureFullPhotoInWorker = useCallback((): Promise<boolean> => {
    if (fullPhotoReadyPromiseRef.current) return fullPhotoReadyPromiseRef.current;
    const mountSignal = mountAbortRef.current?.signal;
    if (!mountSignal || mountSignal.aborted) return Promise.resolve(false);
    const renderer = shopReadyPort()?.renderer();
    if (!renderer) return Promise.resolve(false);
    let promise: Promise<boolean> | null = null;
    promise = (async (): Promise<boolean> => {
      const maxEdge = Math.max(sourceDoc.width, sourceDoc.height);
      if (maxEdge <= MOVE_THING_WORK_EDGE) {
        const work = await ensureWorkPhoto();
        if (!work || mountSignal.aborted) {
          if (fullPhotoReadyPromiseRef.current === promise) fullPhotoReadyPromiseRef.current = null;
          return false;
        }
        await ensureWorker().setFullPhoto(work, false, mountSignal).catch(() => undefined);
        return !mountSignal.aborted;
      }
      const full = await readCompositePhoto(sourceDoc, renderer, maxEdge, mountSignal);
      if (!full || mountSignal.aborted) {
        if (fullPhotoReadyPromiseRef.current === promise) fullPhotoReadyPromiseRef.current = null;
        return false;
      }
      await ensureWorker().setFullPhoto(full, true, mountSignal).catch(() => undefined);
      return !mountSignal.aborted;
    })();
    fullPhotoReadyPromiseRef.current = promise;
    return promise;
  }, [ensureWorkPhoto, ensureWorker, sourceDoc]);

  /** Cancels and clears every background task and state belonging to the currently picked thing. */
  const clearPickedWork = useCallback(() => {
    const nextToken = (pickTokenRef.current += 1);
    pickWorkAbortRef.current?.abort();
    pickWorkAbortRef.current = null;
    goodFillAbortRef.current?.abort();
    goodFillAbortRef.current = null;
    commitAbortRef.current?.abort();
    commitAbortRef.current = null;
    shadowDonePromiseRef.current = null;
    refineDonePromiseRef.current = null;
    fullSpritePromiseRef.current = null;
    fullSpriteRef.current = null;
    goodFillPromiseRef.current = null;
    goodFillFullRef.current = null;
    setQuickFillPatch(null);
    setGoodFillPatch(null);
    void workerRef.current?.clearPick(nextToken);
    return nextToken;
  }, []);

  // Mount lifecycle: start mount-scoped photo readbacks, subscribe to shared pre-found things, and dispose worker on unmount.
  useEffect(() => {
    const mountController = new AbortController();
    mountAbortRef.current = mountController;
    const thingsController = new AbortController();
    thingsAbortRef.current = thingsController;
    let unsubscribeThings: (() => void) | null = null;

    void (async () => {
      // Check Ask's shared pre-found things immediately (0 ms wait when Ask already finished).
      let alreadyCached = false;
      if (typeof navigator !== 'undefined' && 'gpu' in navigator && typeof Worker !== 'undefined') {
        try {
          const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
          if (mountController.signal.aborted) return;
          const client = promptSegmentationClient();
          const already = client.cachedThings(sampleKey);
          if (already) {
            alreadyCached = true;
            setThings(snapshotFromPromptThings(already));
          } else {
            unsubscribeThings = client.subscribeThings((key, found) => {
              if (key === sampleKey && !mountController.signal.aborted) {
                setThings(snapshotFromPromptThings(found));
              }
            });
          }
        } catch { /* fall through */ }
      }

      const work = await ensureWorkPhoto();
      if (!work || mountController.signal.aborted) return;
      // Full-res readback uses `mountController`, independent of `thingsController`, so clicking never cancels it.
      void ensureFullPhotoInWorker();

      if (alreadyCached || thingsController.signal.aborted) return;
      const found = await lookForPhotoThings(sampleKey, documentWordBoxes(sourceDoc), async () => work, thingsController.signal);
      if (found && !thingsController.signal.aborted && !mountController.signal.aborted) setThings(found);
    })();

    return () => {
      unsubscribeThings?.();
      thingsController.abort();
      thingsAbortRef.current = null;
      pickAbortRef.current?.abort();
      pickWorkAbortRef.current?.abort();
      goodFillAbortRef.current?.abort();
      commitAbortRef.current?.abort();
      mountController.abort();
      mountAbortRef.current = null;
      workPhotoRef.current = null;
      workReadyPromiseRef.current = null;
      fullPhotoReadyPromiseRef.current = null;
      workerRef.current?.dispose();
      workerRef.current = null;
      const active = window.document.activeElement;
      if (!active || active === window.document.body || active.closest('[data-move-thing]')) {
        window.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
    };
  }, [ensureFullPhotoInWorker, ensureWorkPhoto, sampleKey, sourceDoc]);

  // Block native pointer events on the floating bar so Ask's `#canvas-workspace` listener never sees bar clicks.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return undefined;
    const stop = (event: PointerEvent) => { event.stopPropagation(); };
    for (const type of BLOCKED_POINTER_EVENTS) bar.addEventListener(type, stop);
    return () => {
      for (const type of BLOCKED_POINTER_EVENTS) bar.removeEventListener(type, stop);
    };
  }, []);

  // Paint canvases whenever sprites or fill patches update.
  useLayoutEffect(() => {
    if (quickFillPatch) {
      paintRgbaToCanvas(quickCanvasRef.current, quickFillPatch.patch.rect.w, quickFillPatch.patch.rect.h, quickFillPatch.patch.rgba);
    }
  }, [quickFillPatch]);

  const goodPatchRef = goodFillPatch?.patch ?? null;
  useLayoutEffect(() => {
    if (goodPatchRef) {
      paintRgbaToCanvas(goodCanvasRef.current, goodPatchRef.rect.w, goodPatchRef.rect.h, goodPatchRef.rgba);
    }
  }, [goodPatchRef]);

  // Smooth fade-in of good fill over quick fill, then hide quick fill once good fill settles (no double-composited rim).
  const goodSettled = goodFillPatch?.settled ?? false;
  useEffect(() => {
    if (!goodPatchRef || goodSettled) return undefined;
    if (reducedMotion) {
      setGoodFillPatch((curr) => (curr && curr.patch === goodPatchRef ? { ...curr, visible: true, settled: true } : curr));
      return undefined;
    }
    let settleTimer: number | null = null;
    const frame = window.requestAnimationFrame(() => {
      setGoodFillPatch((curr) => (curr && curr.patch === goodPatchRef && !curr.visible ? { ...curr, visible: true } : curr));
      settleTimer = window.setTimeout(() => {
        setGoodFillPatch((curr) => (curr && curr.patch === goodPatchRef ? { ...curr, visible: true, settled: true } : curr));
      }, 200);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [goodPatchRef, goodSettled, reducedMotion]);

  useLayoutEffect(() => {
    if (picked) {
      paintRgbaToCanvas(spriteCanvasRef.current, picked.previewSprite.rect.w, picked.previewSprite.rect.h, picked.previewSprite.rgba);
    }
  }, [picked]);

  // Paint initial brush mask onto the live brush canvas overlay whenever entering brush mode.
  useLayoutEffect(() => {
    if (mode !== 'brush') return;
    const mask = brushMaskRef.current;
    const work = workPhotoRef.current;
    const canvas = brushCanvasRef.current;
    if (!canvas || !work) return;
    if (canvas.width !== work.width) canvas.width = work.width;
    if (canvas.height !== work.height) canvas.height = work.height;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, work.width, work.height);
    if (mask) {
      paintBrushRectToCanvas(canvas, mask, work.width, work.height, { x: 0, y: 0, w: work.width, h: work.height });
    }
  }, [mode]);

  /** Converts a work-grid rect to document coordinates. */
  const workRectToDoc = useCallback((rect: PixelRect, workW: number, workH: number): PixelRect => ({
    x: (rect.x * sourceDoc.width) / workW,
    y: (rect.y * sourceDoc.height) / workH,
    w: (rect.w * sourceDoc.width) / workW,
    h: (rect.h * sourceDoc.height) / workH,
  }), [sourceDoc.height, sourceDoc.width]);

  /** Starts the full-resolution good fill (`fillContentAware`) off the main thread with its own fresh AbortController. */
  const ensureGoodFillStarted = useCallback((token: number): Promise<FilledPatch | null> | null => {
    if (goodFillFullRef.current) return Promise.resolve(goodFillFullRef.current);
    if (goodFillPromiseRef.current && goodFillAbortRef.current && !goodFillAbortRef.current.signal.aborted) {
      return goodFillPromiseRef.current;
    }
    if (pickTokenRef.current !== token) return null;

    goodFillAbortRef.current?.abort();
    const controller = new AbortController();
    goodFillAbortRef.current = controller;
    const { signal } = controller;

    let promise: Promise<FilledPatch | null> | null = null;
    promise = (async (): Promise<FilledPatch | null> => {
      try {
        const [fullReady] = await Promise.all([
          ensureFullPhotoInWorker(),
          shadowDonePromiseRef.current ?? Promise.resolve(false),
          refineDonePromiseRef.current ?? Promise.resolve(false),
        ]);
        if (!fullReady || signal.aborted || pickTokenRef.current !== token) return null;

        const worker = ensureWorker();
        const active = pickedRef.current;
        const estW = active ? Math.round((active.previewSprite.rect.w * sourceDoc.width) / active.workWidth) : sourceDoc.width;
        const estH = active ? Math.round((active.previewSprite.rect.h * sourceDoc.height) / active.workHeight) : sourceDoc.height;
        const margin = holeFillMarginFor('texture', estW, estH);
        const payload = await worker.buildFullFill(token, 'texture', margin, signal);
        if (!payload || signal.aborted || pickTokenRef.current !== token) return null;

        const filled = await runSelectionFillPayload(payload, 'texture', signal, (fraction) => {
          if (pickTokenRef.current === token && stageRef.current.kind === 'finishing') {
            setStage((curr) => (curr.kind === 'finishing' ? { ...curr, fraction } : curr));
          }
        });
        if (!filled || signal.aborted || pickTokenRef.current !== token) return null;

        const patch = await worker.finishFullFill(token, 'texture', filled, signal);
        if (!patch || signal.aborted || pickTokenRef.current !== token) return null;

        goodFillFullRef.current = patch;
        const instant = reducedMotion || !showHoleFillRef.current;
        setGoodFillPatch({ patch, docRect: patch.rect, visible: instant, settled: instant });
        return patch;
      } catch {
        return null;
      } finally {
        if (goodFillPromiseRef.current === promise && !goodFillFullRef.current) {
          goodFillPromiseRef.current = null;
        }
      }
    })();
    goodFillPromiseRef.current = promise;
    return promise;
  }, [ensureFullPhotoInWorker, ensureWorker, reducedMotion, sourceDoc.height, sourceDoc.width]);

  /** Activates a found or manually drawn mask off the main thread and warms shadow, quick fill, and full-res edge. */
  const activateMask = useCallback(async (options: {
    readonly mask: Float32Array;
    readonly maskW: number;
    readonly maskH: number;
    readonly workPhoto: RgbaImage;
    readonly click: { readonly x: number; readonly y: number } | null;
    readonly checkBackgroundEdges: boolean;
    readonly checkPhoto: boolean;
    readonly refineEdge: boolean;
  }): Promise<boolean> => {
    const token = clearPickedWork();
    const pickWorkController = new AbortController();
    pickWorkAbortRef.current = pickWorkController;
    const { signal } = pickWorkController;

    const worker = ensureWorker();
    const prepared = await worker.preparePick({
      token,
      mask: options.mask,
      maskW: options.maskW,
      maskH: options.maskH,
      docW: sourceDoc.width,
      docH: sourceDoc.height,
      click: options.click,
      checkBackgroundEdges: options.checkBackgroundEdges,
      checkPhoto: options.checkPhoto,
      signal,
    }).catch(() => null);

    if (signal.aborted || pickTokenRef.current !== token) return false;
    if (!prepared) {
      setPicked(null);
      setStage({ kind: 'pick', finderFailed: true });
      return false;
    }

    const docFootY = (prepared.previewSprite.footY * sourceDoc.height) / prepared.workH;
    const horizon = estimateGroundHorizon(options.workPhoto, sourceDoc.width, sourceDoc.height, docFootY);

    setPicked({
      token,
      docWidth: sourceDoc.width,
      docHeight: sourceDoc.height,
      workMask: prepared.workMask,
      workWidth: prepared.workW,
      workHeight: prepared.workH,
      outlinePath: prepared.outlinePath,
      horizon,
      hasShadow: false,
      previewSprite: prepared.previewSprite,
    });
    setMode('pick');
    setHoveredThing(null);
    setStage({ kind: 'ready' });

    // Background stage 1a (~15-40 ms in worker): detect cast shadow (`localRemovalShadow.ts`) and attach immediately,
    // without waiting for smooth fill or `defringeThingEdge`.
    const shadowPromise = (async (): Promise<boolean> => {
      try {
        const res = await worker.detectShadow(token, signal);
        if (signal.aborted || pickTokenRef.current !== token) return false;
        if (res.hasShadow && res.previewSprite) {
          setPicked((curr) => (curr && curr.token === token
            ? { ...curr, hasShadow: true, previewSprite: res.previewSprite! }
            : curr));
        }
        return res.hasShadow;
      } catch {
        return false;
      }
    })();
    shadowDonePromiseRef.current = shadowPromise;

    // Background stage 1b: instant work-grid quick fill (`smooth`) once shadow mask is known.
    const fullRim = defaultHoleRimPx(sourceDoc.width, sourceDoc.height);
    const workRim = Math.max(1, Math.floor((fullRim * prepared.workW) / Math.max(1, sourceDoc.width)));
    const quickFillDone = (async (): Promise<void> => {
      try {
        await shadowPromise;
        if (signal.aborted || pickTokenRef.current !== token) return;
        const workMargin = holeFillMarginFor('smooth', prepared.workW, prepared.workH);
        const workJob = await worker.buildWorkFill(token, workRim, workMargin, signal);
        if (!workJob || signal.aborted || pickTokenRef.current !== token) return;
        const filled = await runSelectionFillPayload(workJob, 'smooth', signal);
        if (!filled || signal.aborted || pickTokenRef.current !== token) return;
        const done = await worker.finishWorkFill(token, filled, signal);
        if (signal.aborted || pickTokenRef.current !== token) return;
        if (done.patch) {
          setQuickFillPatch({ patch: done.patch, docRect: workRectToDoc(done.patch.rect, prepared.workW, prepared.workH) });
        }
        if (done.previewSprite) {
          setPicked((curr) => (curr && curr.token === token
            ? { ...curr, hasShadow: done.previewSprite!.hasShadow, previewSprite: done.previewSprite! }
            : curr));
        }
        if (stageRef.current.kind === 'dragging' && !stageRef.current.copy) {
          void ensureGoodFillStarted(token);
        }
      } catch { /* ignore cancelled/non-fatal preview upgrade */ }
    })();

    // Background stage 1c (non-blocking): defringe work preview edges after shadow/quick fill.
    void (async () => {
      try {
        await quickFillDone;
        if (signal.aborted || pickTokenRef.current !== token) return;
        const crop = await worker.prepareDefringeCrop(token, 'work', signal);
        if (!crop || signal.aborted || pickTokenRef.current !== token) return;
        const tiles = await runDefringeOnCrop(crop, signal);
        if (tiles.length === 0 || signal.aborted || pickTokenRef.current !== token) return;
        const upgraded = await worker.upgradePreviewSprite(token, tiles, signal);
        if (upgraded && !signal.aborted && pickTokenRef.current === token) {
          setPicked((curr) => (curr && curr.token === token
            ? { ...curr, hasShadow: upgraded.hasShadow, previewSprite: upgraded }
            : curr));
        }
      } catch { /* preview stays clean without defringe */ }
    })();

    // Background stage 2a: full-resolution edge matting (`edgeFromPhoto` + interior guard) inside `moveThing.worker.ts`.
    // Wait for shadow + work quick fill (~150 ms total) first so `finish-work-fill` never queues behind heavy 24 MP
    // edge matting and the quick hole fill is ready the instant the person starts dragging.
    const refinePromise = (async (): Promise<boolean> => {
      try {
        const [, fullReady] = await Promise.all([quickFillDone, ensureFullPhotoInWorker()]);
        if (!fullReady || signal.aborted || pickTokenRef.current !== token) return false;
        return await worker.refineEdge(token, options.refineEdge, signal);
      } catch {
        return false;
      }
    })();
    refineDonePromiseRef.current = refinePromise;

    // Background stage 2b: full-resolution defringed sprite (+ shadow) inside `moveThing.worker.ts`.
    fullSpritePromiseRef.current = (async (): Promise<ThingSprite | null> => {
      try {
        const [, fullReady] = await Promise.all([quickFillDone, ensureFullPhotoInWorker(), refinePromise]);
        if (!fullReady || signal.aborted || pickTokenRef.current !== token) return null;
        const crop = await worker.prepareDefringeCrop(token, 'full', signal);
        if (signal.aborted || pickTokenRef.current !== token) return null;
        const tiles = crop ? await runDefringeOnCrop(crop, signal) : [];
        if (signal.aborted || pickTokenRef.current !== token) return null;
        const sprite = await worker.buildFullSprite(token, tiles, signal);
        if (sprite && !signal.aborted && pickTokenRef.current === token) fullSpriteRef.current = sprite;
        return sprite;
      } catch {
        return null;
      }
    })();

    return true;
  }, [clearPickedWork, ensureFullPhotoInWorker, ensureGoodFillStarted, ensureWorker, sourceDoc.height, sourceDoc.width, workRectToDoc]);

  /** Click-to-find a thing at `(docX, docY)` or directly from a pre-found thing chip. */
  const runPick = useCallback(async (docX: number, docY: number, directThing?: PromptThing) => {
    if (!directThing && (docX < 0 || docY < 0 || docX >= sourceDoc.width || docY >= sourceDoc.height)) {
      actions?.showToast(COPY.outside, 'info');
      return;
    }
    thingsAbortRef.current?.abort();
    pickAbortRef.current?.abort();
    const controller = new AbortController();
    pickAbortRef.current = controller;
    setStage({ kind: 'finding' });

    const workPhoto = await ensureWorkPhoto();
    if (controller.signal.aborted) return;
    if (!workPhoto) {
      actions?.showToast(COPY.unreadable, 'error');
      setStage({ kind: 'pick', finderFailed: true });
      return;
    }
    const renderer = shopReadyPort()?.renderer();
    const readAt = async (maxEdge: number) => {
      if (!renderer || controller.signal.aborted) return null;
      const img = await readCompositePhoto(sourceDoc, renderer, maxEdge, controller.signal);
      return img ? { width: img.width, height: img.height, data: new Uint8Array(img.data) } : null;
    };

    // Clicking a pre-found chip uses its outline directly; clicking on the photo runs click-contact-seeds so multi-part
    // things (a lamp's shade + arm + base, a spoon's bowl + handle) stay whole instead of snapping to a partial chip.
    const outcome = await findRawThingMaskAtClick({
      documentId: sourceDoc.id,
      sampleKey,
      docWidth: sourceDoc.width,
      docHeight: sourceDoc.height,
      docX,
      docY,
      workPhoto,
      readAt,
      preFound: directThing ?? null,
      preFoundSize: directThing && things ? { width: things.width, height: things.height } : null,
      signal: controller.signal,
    });
    if (controller.signal.aborted || outcome.kind === 'cancelled') return;
    if (outcome.kind === 'not-found') {
      // Abort any previous pick's background work so stale patches never land after a failed second pick.
      clearPickedWork();
      setPicked(null);
      setStage({ kind: 'pick', finderFailed: true });
      return;
    }
    await activateMask({
      mask: outcome.mask,
      maskW: outcome.width,
      maskH: outcome.height,
      workPhoto,
      click: directThing ? null : { x: docX, y: docY },
      checkBackgroundEdges: outcome.checkBackgroundEdges,
      checkPhoto: outcome.checkPhoto,
      refineEdge: true,
    });
  }, [actions, activateMask, clearPickedWork, ensureWorkPhoto, sampleKey, sourceDoc, things]);

  /** Cancels an in-progress commit/fill cleanly and restores `ready` so the next drag starts fresh without deadlocking. */
  const cancelFinishing = useCallback(() => {
    commitAbortRef.current?.abort();
    commitAbortRef.current = null;
    goodFillAbortRef.current?.abort();
    goodFillAbortRef.current = null;
    if (!goodFillFullRef.current) goodFillPromiseRef.current = null;
    setStage({ kind: 'ready' });
  }, []);

  /** Finishes full-res sprite + fill (if needed) and commits the move or copy as one Undo step. */
  const finishAndCommit = useCallback(async (dx: number, dy: number, copy: boolean) => {
    const active = pickedRef.current;
    const token = active?.token;
    if (!active || token === undefined) return;
    const beforeState = useEditorStore.getState();
    const bridge = beforeState.resourceBridge;
    if (!bridge || beforeState.document !== sourceDoc) {
      actions?.showToast(COPY.changed, 'info');
      closeMoveThing();
      return;
    }

    commitAbortRef.current?.abort();
    const commitController = new AbortController();
    commitAbortRef.current = commitController;
    const { signal: commitSignal } = commitController;

    setStage({ kind: 'finishing', dx, dy, copy, fraction: null, showProgress: false });
    const progressTimer = window.setTimeout(() => {
      setStage((curr) => (curr.kind === 'finishing' ? { ...curr, showProgress: true } : curr));
    }, 1000);

    const restoreIfStillFinishing = () => {
      if (pickTokenRef.current === token && stageRef.current.kind === 'finishing') {
        setStage({ kind: 'ready' });
      }
    };

    try {
      const goodFillPromise = copy ? Promise.resolve(null) : (ensureGoodFillStarted(token) ?? Promise.resolve(null));
      const worker = ensureWorker();

      const [resolvedSprite, resolvedFill] = await Promise.all([
        (async (): Promise<ThingSprite | null> => {
          if (fullSpriteRef.current) return fullSpriteRef.current;
          if (fullSpritePromiseRef.current) {
            const awaited = await fullSpritePromiseRef.current;
            if (awaited) return awaited;
          }
          if (commitSignal.aborted || pickTokenRef.current !== token) return null;
          const fullReady = await ensureFullPhotoInWorker();
          if (!fullReady || commitSignal.aborted || pickTokenRef.current !== token) return null;
          return worker.buildFullSprite(token, [], commitSignal).catch(() => null);
        })(),
        goodFillPromise,
      ]);

      if (commitSignal.aborted || pickTokenRef.current !== token) {
        restoreIfStillFinishing();
        return;
      }

      if (!resolvedSprite) {
        actions?.showToast(COPY.commitFailed, 'error');
        restoreIfStillFinishing();
        return;
      }

      let finalFill = resolvedFill;
      if (!copy && !finalFill) {
        // Fallback: if texture fill returned null (e.g. narrow surround), run full-res smooth fill in worker.
        const fullReady = await ensureFullPhotoInWorker();
        if (fullReady && !commitSignal.aborted && pickTokenRef.current === token) {
          const margin = holeFillMarginFor('smooth', sourceDoc.width, sourceDoc.height);
          const payload = await worker.buildFullFill(token, 'smooth', margin, commitSignal).catch(() => null);
          if (payload && !commitSignal.aborted && pickTokenRef.current === token) {
            const filled = await runSelectionFillPayload(payload, 'smooth', commitSignal);
            if (filled && !commitSignal.aborted && pickTokenRef.current === token) {
              finalFill = await worker.finishFullFill(token, 'smooth', filled, commitSignal).catch(() => null);
            }
          }
        }
      }

      if (commitSignal.aborted || pickTokenRef.current !== token) {
        restoreIfStillFinishing();
        return;
      }

      // Never silently turn a Move into a Copy when the background fill could not complete.
      if (!copy && !finalFill) {
        actions?.showToast(COPY.fillFailed, 'error');
        restoreIfStillFinishing();
        return;
      }

      const scale = depthScaleForMove(resolvedSprite.footY, resolvedSprite.footY + dy, active.horizon, depthEnabledRef.current);
      const placement = placedBoxForScale(resolvedSprite.rect, resolvedSprite.footX, resolvedSprite.footY, dx, dy, scale);

      const liveBefore = useEditorStore.getState();
      const result = commitMovedThing({
        beforeDocument: sourceDoc,
        bridge,
        sprite: resolvedSprite,
        placement,
        filledPatch: copy ? null : finalFill,
        isCopy: copy,
      });

      if (!result.ok) {
        const message = result.reason === 'stale' ? COPY.changed : result.reason === 'memory' ? COPY.memoryRefused : COPY.commitFailed;
        actions?.showToast(message, result.reason === 'stale' ? 'info' : 'error');
        if (result.reason === 'stale') closeMoveThing(); else restoreIfStillFinishing();
        return;
      }

      shopReadyPort()?.markDirty();
      closeMoveThing();
      showDocumentEditSuccess(actions?.showToast, copy ? COPY.doneCopy : COPY.doneMove, liveBefore);
    } catch {
      if (!commitSignal.aborted) actions?.showToast(COPY.commitFailed, 'error');
      restoreIfStillFinishing();
    } finally {
      window.clearTimeout(progressTimer);
      if (commitAbortRef.current === commitController) commitAbortRef.current = null;
    }
  }, [actions, ensureFullPhotoInWorker, ensureGoodFillStarted, ensureWorker, sourceDoc]);

  const applyBrushMask = useCallback(() => {
    const mask = brushMaskRef.current;
    const work = workPhotoRef.current;
    if (!mask || !work) return;
    let any = false;
    for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 0.5) { any = true; break; }
    if (!any) return;
    brushMaskRef.current = null;
    setBrushOutline('');
    setHasBrushPixels(false);
    void activateMask({
      mask,
      maskW: work.width,
      maskH: work.height,
      workPhoto: work,
      click: null,
      checkBackgroundEdges: false,
      checkPhoto: false,
      refineEdge: true,
    });
  }, [activateMask]);

  const traceBrushOutlineOnce = useCallback((mask: Float32Array, work: RgbaImage) => {
    let any = false;
    for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 0.5) { any = true; break; }
    setHasBrushPixels(any);
    if (!any) {
      setBrushOutline('');
      return;
    }
    const paths = maskContourPaths(mask, work.width, work.height, undefined, { docWidth: sourceDoc.width, docHeight: sourceDoc.height });
    setBrushOutline(paths.map((p) => p.d).join(''));
  }, [sourceDoc.height, sourceDoc.width]);

  const switchToMode = useCallback((next: InteractionMode) => {
    setMode(next);
    setLassoPoints([]);
    lassoRef.current = null;
    if (brushCursorGroupRef.current) brushCursorGroupRef.current.style.display = 'none';
    if (next === 'brush') {
      const work = workPhotoRef.current;
      if (work) {
        const existing = pickedRef.current?.workMask;
        const startMask = existing && existing.length === work.width * work.height
          ? existing.slice()
          : new Float32Array(work.width * work.height);
        brushMaskRef.current = startMask;
        traceBrushOutlineOnce(startMask, work);
      } else {
        void ensureWorkPhoto().then((photo) => {
          if (!photo || modeRef.current !== 'brush') return;
          const empty = new Float32Array(photo.width * photo.height);
          brushMaskRef.current = empty;
          setHasBrushPixels(false);
          setBrushOutline('');
        });
      }
    } else {
      brushMaskRef.current = null;
      setBrushOutline('');
      setHasBrushPixels(false);
    }
  }, [ensureWorkPhoto, traceBrushOutlineOnce]);

  // Global keyboard shortcuts for Option-copy and Brush sizing/confirm (Space & Escape are handled by PhotoPickSurface).
  useEffect(() => {
    const isOwnControlTarget = (target: EventTarget | null) =>
      target instanceof Element && !target.closest('[data-move-thing="surface"]') && Boolean(target.closest(OWN_ESCAPE));

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || isOwnControlTarget(event.target)) return;
      if (event.key === 'Alt' && stageRef.current.kind === 'dragging') {
        const curr = stageRef.current;
        setStage({ ...curr, copy: true });
        return;
      }
      if (modeRef.current === 'brush' && (event.key === '[' || event.key === ']')) {
        event.preventDefault();
        setBrushRadius((r) => Math.max(6, Math.min(200, Math.round(r * (event.key === ']' ? 1.25 : 0.8)))));
        return;
      }
      if (event.key === 'Enter' && modeRef.current === 'brush') {
        event.preventDefault();
        applyBrushMask();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && stageRef.current.kind === 'dragging') {
        const curr = stageRef.current;
        setStage({ ...curr, copy: false });
        if (pickedRef.current) void ensureGoodFillStarted(pickedRef.current.token);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [applyBrushMask, ensureGoodFillStarted]);

  const handleEscape = useCallback((): boolean => {
    if (stageRef.current.kind === 'dragging') {
      dragOriginRef.current = null;
      setStage({ kind: 'ready' });
      return true;
    }
    if (stageRef.current.kind === 'finishing') {
      cancelFinishing();
      return true;
    }
    if (modeRef.current !== 'pick') {
      switchToMode('pick');
      setStage(pickedRef.current ? { kind: 'ready' } : { kind: 'pick', finderFailed: false });
      return true;
    }
    return false;
  }, [cancelFinishing, switchToMode]);

  const onPointerDown = (event: PhotoPickEvent, workspace: HTMLElement) => {
    if (stage.kind === 'finishing') return;
    event.currentTarget.focus({ preventScroll: true });
    const pt = photoPointAt(workspace, event);

    if (mode === 'lasso') {
      event.currentTarget.setPointerCapture(event.pointerId);
      lassoRef.current = [pt];
      setLassoPoints([pt]);
      return;
    }

    if (mode === 'brush') {
      const work = workPhotoRef.current;
      if (!work) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (!brushMaskRef.current) brushMaskRef.current = new Float32Array(work.width * work.height);
      const wx = (pt.x * work.width) / sourceDoc.width;
      const wy = (pt.y * work.height) / sourceDoc.height;
      const wr = (brushRadius * work.width) / sourceDoc.width;
      const erase = event.altKey;
      const dirty = paintBrushSegment(brushMaskRef.current, work.width, work.height, wx, wy, wx, wy, wr, erase);
      if (dirty) paintBrushRectToCanvas(brushCanvasRef.current, brushMaskRef.current, work.width, work.height, dirty);
      brushLastRef.current = { x: wx, y: wy, erase };
      if (!erase) setHasBrushPixels(true);
      return;
    }

    if (picked && maskContainsPoint(picked.workMask, picked.workWidth, picked.workHeight, sourceDoc.width, sourceDoc.height, pt.x, pt.y)) {
      event.currentTarget.setPointerCapture(event.pointerId);
      dragOriginRef.current = { startX: pt.x, startY: pt.y, moved: false, pointerId: event.pointerId };
      const copy = event.altKey;
      setStage({ kind: 'dragging', dx: 0, dy: 0, copy });
      if (!copy) void ensureGoodFillStarted(picked.token);
      return;
    }

    void runPick(pt.x, pt.y);
  };

  const onPointerMove = (event: PhotoPickEvent, workspace: HTMLElement) => {
    const pt = photoPointAt(workspace, event);

    if (mode === 'lasso' && lassoRef.current) {
      const last = lassoRef.current.at(-1)!;
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 2 / Math.max(0.25, viewport.zoom)) {
        lassoRef.current.push(pt);
        setLassoPoints([...lassoRef.current]);
      }
      return;
    }

    if (mode === 'brush') {
      // Update cursor ring DOM attributes directly so pointermove never re-renders React or re-traces the contour.
      const cx = pt.x.toFixed(1), cy = pt.y.toFixed(1);
      if (brushCursorGroupRef.current) brushCursorGroupRef.current.style.display = '';
      brushCursorCasingRef.current?.setAttribute('cx', cx);
      brushCursorCasingRef.current?.setAttribute('cy', cy);
      brushCursorInkRef.current?.setAttribute('cx', cx);
      brushCursorInkRef.current?.setAttribute('cy', cy);

      const work = workPhotoRef.current;
      if (brushLastRef.current && brushMaskRef.current && work) {
        const wx = (pt.x * work.width) / sourceDoc.width;
        const wy = (pt.y * work.height) / sourceDoc.height;
        const wr = (brushRadius * work.width) / sourceDoc.width;
        const dirty = paintBrushSegment(
          brushMaskRef.current,
          work.width,
          work.height,
          brushLastRef.current.x,
          brushLastRef.current.y,
          wx,
          wy,
          wr,
          brushLastRef.current.erase,
        );
        if (dirty) paintBrushRectToCanvas(brushCanvasRef.current, brushMaskRef.current, work.width, work.height, dirty);
        brushLastRef.current = { x: wx, y: wy, erase: brushLastRef.current.erase };
      }
      return;
    }

    if (dragOriginRef.current && stage.kind === 'dragging') {
      const dx = pt.x - dragOriginRef.current.startX;
      const dy = pt.y - dragOriginRef.current.startY;
      if (!dragOriginRef.current.moved && Math.hypot(dx, dy) >= 2) {
        dragOriginRef.current = { ...dragOriginRef.current, moved: true };
      }
      const copy = event.altKey;
      setStage({ kind: 'dragging', dx, dy, copy });
      if (!copy && picked) void ensureGoodFillStarted(picked.token);
      return;
    }

    if (event.buttons === 0 && mode === 'pick' && stage.kind !== 'finding' && stage.kind !== 'finishing') {
      if (picked) {
        setHoveredThing(null);
        setHoveringPicked(maskContainsPoint(picked.workMask, picked.workWidth, picked.workHeight, sourceDoc.width, sourceDoc.height, pt.x, pt.y));
      } else {
        setHoveringPicked(false);
      }
    }
  };

  const onPointerUp = (event: PointerEvent) => {
    if (mode === 'lasso' && lassoRef.current) {
      const pts = lassoRef.current;
      lassoRef.current = null;
      setLassoPoints([]);
      const work = workPhotoRef.current;
      if (work && pts.length >= 3) {
        const mask = maskFromLasso(pts, sourceDoc.width, sourceDoc.height, work.width, work.height);
        if (mask) {
          void activateMask({
            mask,
            maskW: work.width,
            maskH: work.height,
            workPhoto: work,
            click: null,
            checkBackgroundEdges: false,
            checkPhoto: false,
            refineEdge: true,
          });
          return;
        }
      }
      return;
    }

    if (mode === 'brush' && brushLastRef.current) {
      brushLastRef.current = null;
      const work = workPhotoRef.current;
      if (work && brushMaskRef.current) traceBrushOutlineOnce(brushMaskRef.current, work);
      return;
    }

    if (dragOriginRef.current && stage.kind === 'dragging') {
      const drag = dragOriginRef.current;
      dragOriginRef.current = null;
      if (!drag.moved) {
        setStage({ kind: 'ready' });
        return;
      }
      void finishAndCommit(stage.dx, stage.dy, event.altKey || stage.copy);
    }
  };

  const onPointerCancel = () => {
    dragOriginRef.current = null;
    lassoRef.current = null;
    brushLastRef.current = null;
    setLassoPoints([]);
    if (stage.kind === 'dragging') setStage({ kind: 'ready' });
  };

  const hoveredOutlinePath = useMemo(() => {
    if (!hoveredThing || !things || picked) return '';
    const weights = new Float32Array(hoveredThing.alpha.length);
    for (let i = 0; i < weights.length; i += 1) weights[i] = hoveredThing.alpha[i]! / 255;
    return maskContourPaths(weights, things.width, things.height, undefined, {
      docWidth: sourceDoc.width,
      docHeight: sourceDoc.height,
    }).map((p) => p.d).join('');
  }, [hoveredThing, picked, sourceDoc.height, sourceDoc.width, things]);

  // Live placement of the preview sprite during drag or finishing.
  const dragDelta = useMemo(
    () => (stage.kind === 'dragging' || stage.kind === 'finishing' ? { dx: stage.dx, dy: stage.dy, copy: stage.copy } : null),
    [stage],
  );
  const spritePlacement = useMemo(() => {
    if (!picked || !dragDelta) return null;
    const { previewSprite, workWidth, workHeight, horizon } = picked;
    const docRect = workRectToDoc(previewSprite.rect, workWidth, workHeight);
    const footX = (previewSprite.footX * sourceDoc.width) / workWidth;
    const footY = (previewSprite.footY * sourceDoc.height) / workHeight;
    const scale = depthScaleForMove(footY, footY + dragDelta.dy, horizon, depthEnabled);
    return placedBoxForScale(docRect, footX, footY, dragDelta.dx, dragDelta.dy, scale);
  }, [depthEnabled, dragDelta, picked, sourceDoc.height, sourceDoc.width, workRectToDoc]);

  const showHoleFill = dragDelta !== null && !dragDelta.copy && (Math.abs(dragDelta.dx) >= 1 || Math.abs(dragDelta.dy) >= 1);
  showHoleFillRef.current = showHoleFill;
  const quickVisible = showHoleFill && !goodFillPatch?.settled;

  const statusText = (() => {
    if (mode === 'lasso') return COPY.lassoHint;
    if (mode === 'brush') return COPY.brushHint;
    if (stage.kind === 'finding') return COPY.finding;
    if (stage.kind === 'finishing') return COPY.finishing;
    if (stage.kind === 'dragging') return stage.copy ? COPY.draggingCopy : COPY.draggingMove;
    if (stage.kind === 'ready') return picked?.hasShadow ? COPY.readyWithShadow : COPY.readyHint;
    return stage.finderFailed ? COPY.finderFailed : COPY.pickHint;
  })();

  const flatDepthNote = depthEnabled && picked && !picked.horizon.hasRecedingGround;
  const depthTooltip = flatDepthNote ? COPY.depthFlatNote : COPY.depthTooltip;

  const workspace = window.document.getElementById('canvas-workspace');
  if (!workspace) return null;

  const cursorStyle = mode === 'lasso' || mode === 'brush'
    ? 'crosshair'
    : stage.kind === 'dragging'
      ? (stage.copy ? 'copy' : 'grabbing')
      : picked && hoveringPicked
        ? 'grab'
        : 'crosshair';

  return (
    <>
      <PhotoPickSurface
        busy={() => stageRef.current.kind === 'dragging' || stageRef.current.kind === 'finishing'}
        cursor={cursorStyle}
        data-move-thing="surface"
        description={COPY.description}
        hint={null}
        label={COPY.label}
        onClose={closeMoveThing}
        onEscape={handleEscape}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerLeave={() => {
          setHoveredThing(null);
          setHoveringPicked(false);
          if (brushCursorGroupRef.current) brushCursorGroupRef.current.style.display = 'none';
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        {/* Document-space preview layer: quick fill -> seamless good fill fade -> dragged thing (+ shadow). */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0"
          style={{
            width: sourceDoc.width,
            height: sourceDoc.height,
            transformOrigin: '0 0',
            transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
          }}
        >
          {quickFillPatch ? (
            <canvas
              className="pointer-events-none absolute left-0 top-0"
              data-move-thing-fill="quick"
              ref={quickCanvasRef}
              style={{
                width: quickFillPatch.docRect.w,
                height: quickFillPatch.docRect.h,
                transform: `translate3d(${quickFillPatch.docRect.x}px, ${quickFillPatch.docRect.y}px, 0)`,
                opacity: quickVisible ? 1 : 0,
              }}
            />
          ) : null}
          {goodFillPatch ? (
            <canvas
              className="pointer-events-none absolute left-0 top-0"
              data-move-thing-fill="good"
              ref={goodCanvasRef}
              style={{
                width: goodFillPatch.docRect.w,
                height: goodFillPatch.docRect.h,
                transform: `translate3d(${goodFillPatch.docRect.x}px, ${goodFillPatch.docRect.y}px, 0)`,
                opacity: showHoleFill && goodFillPatch.visible ? 1 : 0,
                transition: reducedMotion || goodFillPatch.settled ? 'none' : 'opacity 180ms ease-out',
              }}
            />
          ) : null}
          {picked ? (
            <canvas
              className="pointer-events-none absolute left-0 top-0"
              data-move-thing-sprite=""
              ref={spriteCanvasRef}
              style={spritePlacement ? {
                width: spritePlacement.w,
                height: spritePlacement.h,
                transform: `translate3d(${spritePlacement.x}px, ${spritePlacement.y}px, 0)`,
                opacity: 1,
              } : {
                width: 1,
                height: 1,
                opacity: 0,
              }}
            />
          ) : null}
          {mode === 'brush' ? (
            <canvas
              className="pointer-events-none absolute left-0 top-0"
              data-move-thing-brush-canvas=""
              ref={brushCanvasRef}
              style={{ width: sourceDoc.width, height: sourceDoc.height }}
            />
          ) : null}

          <svg
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            fill="none"
            viewBox={`0 0 ${String(sourceDoc.width)} ${String(sourceDoc.height)}`}
          >
            {hoveredOutlinePath ? (
              <g opacity={0.65}>
                <path d={hoveredOutlinePath} stroke="var(--canvas-ink-casing)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                <path d={hoveredOutlinePath} stroke="var(--canvas-ink)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
            {picked && stage.kind === 'ready' && mode === 'pick' ? (
              <g data-move-thing-outline="picked">
                <path d={picked.outlinePath} stroke="var(--canvas-ink-casing)" strokeLinejoin="round" strokeWidth={3.5} vectorEffect="non-scaling-stroke" />
                <path d={picked.outlinePath} stroke="var(--canvas-ink)" strokeLinejoin="round" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
            {mode === 'lasso' && lassoPoints.length >= 2 ? (
              <g>
                <polyline
                  points={lassoPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                  stroke="var(--canvas-ink-casing)"
                  strokeLinejoin="round"
                  strokeWidth={3.5}
                  vectorEffect="non-scaling-stroke"
                />
                <polyline
                  points={lassoPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                  stroke="var(--canvas-ink)"
                  strokeDasharray="5 3"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ) : null}
            {mode === 'brush' && brushOutline ? (
              <g>
                <path d={brushOutline} stroke="var(--canvas-ink-casing)" strokeLinejoin="round" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                <path d={brushOutline} stroke="var(--canvas-ink)" strokeLinejoin="round" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
            {mode === 'brush' ? (
              <g ref={brushCursorGroupRef} style={{ display: 'none' }}>
                <circle cx={0} cy={0} r={brushRadius} ref={brushCursorCasingRef} stroke="var(--canvas-ink-casing)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                <circle cx={0} cy={0} r={brushRadius} ref={brushCursorInkRef} stroke="var(--canvas-ink)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
          </svg>
        </div>
      </PhotoPickSurface>

      {/* Calm single-row floating bar seated cleanly above CanvasViewBar */}
      {createPortal(
        <div
          className="absolute bottom-16 left-1/2 z-[17] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-nowrap items-center gap-1.5 rounded-floating border border-hairline bg-panel px-2.5 py-1.5 text-[12px] text-primary shadow-floating"
          data-move-thing="bar"
          onPointerDown={(event) => event.stopPropagation()}
          ref={barRef}
        >
          <div className="flex min-h-7 shrink items-center gap-2 overflow-hidden rounded bg-input px-2.5">
            {stage.kind === 'finding' || (stage.kind === 'finishing' && stage.showProgress) ? (
              <BusyMark progress={stage.kind === 'finishing' ? stage.fraction : null} />
            ) : null}
            <span className="truncate whitespace-nowrap text-primary" data-move-thing-status="" role="status">{statusText}</span>
          </div>

          {mode === 'pick' && !picked && stage.kind === 'pick' && things && things.list.length > 0 ? (
            <div aria-label={COPY.thingsRowLabel} className="flex shrink-0 items-center gap-1" data-move-thing-chips="" role="toolbar">
              {things.list.slice(0, 6).map((thing, index) => (
                <ThingThumb
                  active={hoveredThing === thing}
                  key={index}
                  onHover={setHoveredThing}
                  onPick={() => {
                    const cx = (thing.box.left + thing.box.width / 2) * sourceDoc.width;
                    const cy = (thing.box.top + thing.box.height / 2) * sourceDoc.height;
                    void runPick(cx, cy, thing);
                  }}
                  thing={thing}
                />
              ))}
            </div>
          ) : null}

          <div className="flex shrink-0 items-center gap-1" role="group">
            {mode !== 'pick' ? (
              <button
                className={BUTTON_CLASS + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'}
                data-move-thing-tool="pick"
                onClick={() => switchToMode('pick')}
                type="button"
              >
                {COPY.pickButton}
              </button>
            ) : null}
            <button
              aria-pressed={mode === 'lasso'}
              className={BUTTON_CLASS + (mode === 'lasso'
                ? 'btn-solid bg-action text-on-action hover:bg-action-hover'
                : 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover')}
              data-move-thing-tool="lasso"
              onClick={() => switchToMode(mode === 'lasso' ? 'pick' : 'lasso')}
              type="button"
            >
              {COPY.lassoButton}
            </button>
            <button
              aria-pressed={mode === 'brush'}
              className={BUTTON_CLASS + (mode === 'brush'
                ? 'btn-solid bg-action text-on-action hover:bg-action-hover'
                : 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover')}
              data-move-thing-tool="brush"
              onClick={() => switchToMode(mode === 'brush' ? 'pick' : 'brush')}
              type="button"
            >
              {COPY.brushButton}
            </button>
            {mode === 'brush' && hasBrushPixels ? (
              <button
                className={BUTTON_CLASS + 'btn-solid bg-action text-on-action hover:bg-action-hover'}
                data-move-thing-brush-done=""
                onClick={applyBrushMask}
                type="button"
              >
                {COPY.brushDone}
              </button>
            ) : null}
          </div>

          <Tooltip content={depthTooltip} side="top">
            <button
              aria-checked={depthEnabled}
              aria-description={flatDepthNote ? COPY.depthFlatNote : undefined}
              className="btn focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded px-2 text-[12px] text-primary hover:bg-button-fill"
              data-move-thing-depth-flat={flatDepthNote ? 'true' : undefined}
              data-move-thing-depth-switch=""
              onClick={() => setDepthEnabled((on) => !on)}
              role="switch"
              type="button"
            >
              <span>{COPY.depthSwitch}</span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors duration-150 ${
                  depthEnabled ? (flatDepthNote ? 'bg-strong' : 'bg-[var(--door)]') : 'bg-button-fill-hover'}`}
              >
                <span
                  className={`block h-3 w-3 rounded-full bg-white transition-transform duration-150 ${
                    depthEnabled ? 'translate-x-3.5' : 'translate-x-0.5'}`}
                />
              </span>
            </button>
          </Tooltip>

          <button
            className={BUTTON_CLASS + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'}
            data-move-thing-cancel=""
            onClick={() => {
              if (stage.kind === 'finishing') cancelFinishing();
              else closeMoveThing();
            }}
            type="button"
          >
            {COPY.cancel}
          </button>
        </div>,
        workspace,
      )}
    </>
  );
}
