/**
 * Live preview overlay, draggable on-canvas ground line, and floating controls for Background Blur.
 *
 * Keeps the document untouched throughout preview (zero History writes, active-edit guard armed,
 * pointer/tool/Undo events intercepted on the canvas overlay so Cancel always leaves nothing behind),
 * runs lens blur off the main thread in `backgroundBlur.worker.ts` (WebGL2 RGBA16F with async
 * cancellable CPU fallback), shows progress after 1 second on large full-size renders, and commits
 * one non-destructive `Background Blur` layer above the source photo in one History step.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { ArrowUpDown, X } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { quadTransform } from '@/lib/layer/layerQuad';
import { tryDocumentToLayerPoint, tryLayerToDocumentPoint } from '@/lib/layer/layerTransform';
import {
  closeBackgroundBlur,
  registerBackgroundBlurCloseSync,
  setBackgroundBlurEditActive,
  useBackgroundBlurOpen,
  useBackgroundBlurRequestCount,
} from '@/lib/shell/backgroundBlurRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/canvasCornerSeats';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { Slider } from '@/ui/primitives/Slider';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { SwitchFace } from '@/ui/primitives/Switch';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import {
  DEFAULT_APERTURE,
  SUBJECT_FOCUS_DEFAULT,
  detectSceneGround,
  formatApertureReadout,
  formatFocusReadout,
  type BackgroundBlurParams,
} from './backgroundBlurDepth';
import {
  commitBackgroundBlurLayer,
  extractLayerMatteBytes,
  extractLayerMatteBytesAsync,
  findCachedBackgroundBlurMatte,
  resampleMatteToBytes,
  resolveBackgroundBlurTarget,
} from './backgroundBlurSession';
import { BackgroundBlurWorkerClient } from './backgroundBlurWorkerClient';

const PREVIEW_MAX_EDGE = 1280;
const PROGRESS_SHOW_DELAY_MS = 1000;
const SEAT_CLASS = 'pointer-events-auto absolute right-[calc(var(--editor-right-gutter,0px)+0.75rem)] bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] z-page';
const BLOCKED_POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'dblclick', 'contextmenu'] as const;

interface ActiveSession {
  readonly documentId: string;
  readonly sourceLayerId: string;
  readonly existingBlurLayerId: string | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly previewSourceRgba: Uint8Array;
  readonly previewMaskAlpha8: Uint8Array | null;
  readonly previewOpacity: number;
  readonly sourceSelection: Selection | null;
  readonly cachedFullMatte: Uint8Array | null;
  readonly hasSubject: boolean;
  readonly backend: 'webgl2' | 'cpu';
}

type Stage = 'loading' | 'ready' | 'applying';

function clampGroundY(y: number): number {
  return Math.max(0.15, Math.min(0.96, y));
}

/**
 * Computes CSS `matrix3d(...)` mapping a `(0..layer.size.w, 0..layer.size.h)` canvas directly onto
 * a perspective-quad layer's four screen-space corners inside `#canvas-workspace`.
 */
function buildCanvasTransformStyle(
  layer: Layer,
  zoom: number,
  panX: number,
  panY: number,
  opacity: number,
): CSSProperties {
  const quad = quadTransform(layer);
  if (quad) {
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = quad.forward;
    const a = zoom * h0 + panX * h6;
    const b = zoom * h1 + panX * h7;
    const c = zoom * h2 + panX * h8;
    const d = zoom * h3 + panY * h6;
    const e = zoom * h4 + panY * h7;
    const f = zoom * h5 + panY * h8;
    return {
      left: '0px',
      top: '0px',
      width: `${layer.size.w.toFixed(2)}px`,
      height: `${layer.size.h.toFixed(2)}px`,
      opacity,
      transformOrigin: '0 0',
      transform: `matrix3d(${a},${d},0,${h6},${b},${e},0,${h7},0,0,1,0,${c},${f},0,${h8})`,
    };
  }
  return {
    left: `${(layer.offset.x * zoom + panX).toFixed(2)}px`,
    top: `${(layer.offset.y * zoom + panY).toFixed(2)}px`,
    width: `${(layer.size.w * zoom).toFixed(2)}px`,
    height: `${(layer.size.h * zoom).toFixed(2)}px`,
    opacity,
    transform: layer.rotation ? `rotate(${layer.rotation.toFixed(6)}rad)` : undefined,
    transformOrigin: 'center center',
  };
}

/**
 * Clips the ground line segment `(x0,y0)->(x1,y1)` against the visible workspace box and returns
 * the parameter `t in [0, 1]` along the segment where the `"Ground"` pill stays clearly on screen
 * even when zoomed in far on one edge of the photo.
 */
function visiblePillFraction(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  workspaceWidth: number,
  workspaceHeight: number,
): number {
  if (workspaceWidth <= 120 || workspaceHeight <= 80) return 0.5;
  const minX = 56;
  const maxX = Math.max(minX + 1, workspaceWidth - 56);
  const minY = 24;
  const maxY = Math.max(minY + 1, workspaceHeight - 24);
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-6) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !clip(-dx, x0 - minX)
    || !clip(dx, maxX - x0)
    || !clip(-dy, y0 - minY)
    || !clip(dy, maxY - y0)
  ) {
    return 0.5;
  }
  const mid = (t0 + t1) * 0.5;
  return Math.max(0.06, Math.min(0.94, mid));
}

export function BackgroundBlurOverlay() {
  const open = useBackgroundBlurOpen();
  const requestCount = useBackgroundBlurRequestCount();
  const viewport = useEditorStore((state) => state.viewport);
  const document = useEditorStore((state) => state.document);
  const hubOpen = useEditorStore((state) => state.hubOpen);

  const [stage, setStage] = useState<Stage>('loading');
  const [statusLine, setStatusLine] = useState<string>('Finding subject…');
  const [errorLine, setErrorLine] = useState<string | null>(null);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [params, setParams] = useState<BackgroundBlurParams>({
    aperture: DEFAULT_APERTURE,
    focus: SUBJECT_FOCUS_DEFAULT,
    groundY: 0.75,
    hasGround: true,
  });
  const [showingBefore, setShowingBefore] = useState(false);
  const [draggingGround, setDraggingGround] = useState(false);
  const [panning, setPanning] = useState(false);
  const [applyProgress, setApplyProgress] = useState<number | null>(null);

  const workerRef = useRef<BackgroundBlurWorkerClient | null>(null);
  const setupAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const applyAbortRef = useRef<AbortController | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const apertureThumbRef = useRef<HTMLSpanElement | null>(null);
  const handleApplyRef = useRef<() => Promise<void>>(async () => undefined);
  const latestRenderedRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const paintCanvas = useCallback((width: number, height: number, rgba: Uint8Array, maskAlpha8: Uint8Array | null) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(rgba.byteLength);
    copy.set(rgba);
    if (maskAlpha8 && maskAlpha8.length === width * height) {
      for (let i = 0; i < maskAlpha8.length; i += 1) {
        const idx = i * 4 + 3;
        copy[idx] = Math.round((copy[idx]! * maskAlpha8[i]!) / 255);
      }
    }
    const image = new ImageData(copy, width, height);
    ctx.putImageData(image, 0, 0);
  }, []);

  const cancelAll = useCallback(() => {
    setupAbortRef.current?.abort();
    setupAbortRef.current = null;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    applyAbortRef.current?.abort();
    applyAbortRef.current = null;
    workerRef.current?.reset();
    latestRenderedRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    cancelAll();
    setBackgroundBlurEditActive(false);
    setSession(null);
    setApplyProgress(null);
    setErrorLine(null);
    setShowingBefore(false);
    setPanning(false);
    closeBackgroundBlur();
    const active = globalThis.document.activeElement;
    if (!active || active === globalThis.document.body || active.closest('[data-background-blur-card], [data-background-blur-overlay]')) {
      globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
    }
  }, [cancelAll]);

  // Register synchronous abort hook so switching tabs or opening Projects cancels work immediately.
  useEffect(() => {
    registerBackgroundBlurCloseSync(() => {
      cancelAll();
      setBackgroundBlurEditActive(false);
    });
    return () => {
      registerBackgroundBlurCloseSync(null);
      cancelAll();
      setBackgroundBlurEditActive(false);
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, [cancelAll]);

  // Place initial keyboard focus on the Aperture slider once ready.
  useEffect(() => {
    if (!open || stage !== 'ready' || !session) return undefined;
    const frame = window.requestAnimationFrame(() => {
      if (!globalThis.document.activeElement?.closest('[data-background-blur-card]')) {
        apertureThumbRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, session, stage]);

  // Close cleanly if the user switches tabs, opens the Hub, or deletes the source layer.
  useEffect(() => {
    if (!open) return;
    if (hubOpen || !document) {
      handleClose();
      return;
    }
    if (session && (document.id !== session.documentId || !findLayerById(document.layers, session.sourceLayerId))) {
      handleClose();
    }
  }, [document, handleClose, hubOpen, open, session]);

  // Native pointer & wheel interception on the workspace overlay so Move, Brush, Eraser, Crop,
  // and Ask canvas handlers underneath never run while Background Blur is open.
  useEffect(() => {
    const node = overlayRef.current;
    if (!open || !node) return undefined;

    const blockPointer = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-background-blur-ground-line="true"]')) return;
      event.stopPropagation();
      if (event.type === 'pointerdown' || event.type === 'dblclick' || event.type === 'contextmenu') {
        event.preventDefault();
      }
    };
    const forwardWheel = (event: WheelEvent) => {
      const canvas = node.closest('#canvas-workspace')?.querySelector(':scope > [data-canvas-tool-surface]');
      if (!canvas) return;
      event.preventDefault();
      event.stopPropagation();
      canvas.dispatchEvent(new WheelEvent('wheel', event));
    };

    for (const type of BLOCKED_POINTER_EVENTS) node.addEventListener(type, blockPointer);
    node.addEventListener('wheel', forwardWheel, { passive: false });
    return () => {
      for (const type of BLOCKED_POINTER_EVENTS) node.removeEventListener(type, blockPointer);
      node.removeEventListener('wheel', forwardWheel);
    };
  }, [open, document, hubOpen]);

  // Keyboard modal guard: Escape cancels, `\` peeks Before, Space lets the user pan, and
  // document-mutating shortcuts (Undo/Redo/Delete/tool switches) cannot act under the preview.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        handleClose();
        return;
      }
      if (event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest('button, input, textarea, [role="slider"]')) {
          setPanning(true);
        }
        return;
      }
      if (event.key === '\\' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        setShowingBefore(true);
        return;
      }
      if (event.key === 'Enter' && !event.repeat && !event.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest('button, [role="switch"]')) {
          event.preventDefault();
          event.stopPropagation();
          void handleApplyRef.current();
          return;
        }
      }
      const keyLower = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (keyLower === 'z' || keyLower === 'y')) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target instanceof Element ? event.target : null;
        const inControl = Boolean(target?.closest('[data-background-blur-card], [data-background-blur-ground-line="true"]'));
        if (!inControl && (event.key === 'Backspace' || event.key === 'Delete' || event.key.startsWith('Arrow'))) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === '\\') setShowingBefore(false);
      if (event.code === 'Space') setPanning(false);
    };
    const onBlur = () => {
      setPanning(false);
      setShowingBefore(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [handleClose, open]);

  // Initialize session whenever Background Blur is requested.
  useEffect(() => {
    if (!open || requestCount === 0) return;
    cancelAll();
    setBackgroundBlurEditActive(false);
    setSession(null);
    setErrorLine(null);
    setApplyProgress(null);
    setShowingBefore(false);
    setStage('loading');
    setStatusLine('Finding subject…');

    const controller = new AbortController();
    setupAbortRef.current = controller;
    const { signal } = controller;

    void (async () => {
      const port = shopReadyPort();
      const startDoc = useEditorStore.getState().document;
      if (!port || !startDoc) {
        handleClose();
        return;
      }
      if (port.editIsActive() || hasPendingRasterCommit()) {
        port.notify('Finish the current edit before using Background Blur.', 'refused');
        handleClose();
        return;
      }

      const target = resolveBackgroundBlurTarget(startDoc);
      if (!target) {
        port.notify('Select an unlocked photo layer to use Background Blur.', 'refused');
        handleClose();
        return;
      }

      await awaitPendingFullResolutionUpgrade(startDoc.id);
      if (signal.aborted) return;

      const liveDoc = useEditorStore.getState().document;
      const sourceLayer = liveDoc && liveDoc.id === startDoc.id
        ? findLayerById(liveDoc.layers, target.sourceLayer.id)
        : null;
      const existingBlurLayer = liveDoc && target.existingBlurLayer
        ? findLayerById(liveDoc.layers, target.existingBlurLayer.id)
        : null;
      const renderer = port.renderer();
      const bridge = useEditorStore.getState().resourceBridge;
      if (!liveDoc || !sourceLayer || sourceLayer.type !== 'raster' || !renderer) {
        port.notify('The photo is not ready yet.', 'refused');
        handleClose();
        return;
      }

      const displayLayer = existingBlurLayer && existingBlurLayer.visible ? existingBlurLayer : sourceLayer;
      const srcSize = layerSourceSize(sourceLayer);

      // Read preview sample WITH live adjustments when present so the preview matches Apply
      // (Apply still blurs raw source pixels so live effects on the Background Blur layer run once).
      let previewSourceRgba: Uint8Array;
      let previewWidth: number;
      let previewHeight: number;
      const hasLiveEffects = displayLayer.effects.some((effect) => effect.enabled);
      if (hasLiveEffects) {
        const previewDoc: Document = {
          ...liveDoc,
          width: srcSize.w,
          height: srcSize.h,
          selection: null,
          activeLayerId: sourceLayer.id,
          layers: [{
            ...sourceLayer,
            visible: true,
            opacity: 1,
            blendMode: 'normal',
            offset: { x: 0, y: 0 },
            rotation: 0,
            size: { w: srcSize.w, h: srcSize.h },
            hasMask: false,
            styles: [],
            clipToBelow: false,
            parentId: null,
            effects: displayLayer.effects,
            quad: undefined,
            blendIf: undefined,
          }],
        };
        const adjustedSample = typeof renderer.captureCompositeSampleAsync === 'function'
          ? await renderer.captureCompositeSampleAsync(previewDoc, PREVIEW_MAX_EDGE, signal)
          : renderer.captureCompositeSample(previewDoc, PREVIEW_MAX_EDGE);
        if (signal.aborted) return;
        if (!adjustedSample) {
          port.notify('The photo could not be read.', 'error');
          handleClose();
          return;
        }
        previewSourceRgba = new Uint8Array(adjustedSample.data);
        previewWidth = adjustedSample.width;
        previewHeight = adjustedSample.height;
      } else {
        const sample = renderer.readLayerSampleSrgb(sourceLayer, PREVIEW_MAX_EDGE);
        if (!sample) {
          port.notify('The photo could not be read.', 'error');
          handleClose();
          return;
        }
        previewSourceRgba = new Uint8Array(sample.pixels.data);
        previewWidth = sample.pixels.width;
        previewHeight = sample.pixels.height;
      }

      // Preview mask alpha if the displayed layer carries an enabled mask.
      let previewMaskAlpha8: Uint8Array | null = null;
      if (displayLayer.hasMask && displayLayer.maskEnabled) {
        const maskRead = bridge?.readEffectiveMaskPixelsAsync
          ? await bridge.readEffectiveMaskPixelsAsync(displayLayer, signal)
          : bridge?.readMaskPixels?.(displayLayer) ?? null;
        if (signal.aborted) return;
        if (maskRead) {
          const single = new Uint8Array(maskRead.width * maskRead.height);
          for (let i = 0; i < single.length; i += 1) single[i] = maskRead.data[i * 4]!;
          previewMaskAlpha8 = resampleMatteToBytes(single, maskRead.width, maskRead.height, previewWidth, previewHeight);
        }
      }

      // Resolve subject matte: reuse cached matte when re-editing, use active selection if present,
      // otherwise run the on-device subject finder with our AbortSignal and quiet mode (no duplicate bar).
      const sourceRev = bridge?.getLayerSourceRevision?.(sourceLayer.id) ?? null;
      const cachedFullMatte = findCachedBackgroundBlurMatte(liveDoc.id, sourceLayer.id, srcSize.w, srcSize.h, sourceRev);
      let sourceSelection: Selection | null = null;

      if (cachedFullMatte) {
        // Cached matte matches exact source dimensions & revision.
      } else if (liveDoc.selection?.bounds) {
        sourceSelection = liveDoc.selection;
      } else {
        const found = await port.find({ signal, quiet: true }).catch(() => null);
        if (signal.aborted) return;
        if (found?.selection?.bounds) {
          sourceSelection = found.selection;
        }
      }
      if (signal.aborted) return;

      // Arm the canvas active-edit guard now that subject finding has finished so no other tool,
      // dialog, save, or filter can mutate the document while Background Blur is open.
      setBackgroundBlurEditActive(true);

      // Extract only the preview-sized matte (~1 MP, < 4 ms) on open so 24 MP never drops frames.
      const previewMatte = cachedFullMatte
        ? resampleMatteToBytes(cachedFullMatte, srcSize.w, srcSize.h, previewWidth, previewHeight)
        : sourceSelection
          ? extractLayerMatteBytes(sourceSelection, sourceLayer, previewWidth, previewHeight)
          : null;

      // Determine ground line and ground/flat default (or restore saved settings from Layer.backgroundBlur).
      const estimate = detectSceneGround(previewSourceRgba, previewMatte, previewWidth, previewHeight);
      const initialParams: BackgroundBlurParams = target.savedParams
        ?? {
          aperture: DEFAULT_APERTURE,
          focus: SUBJECT_FOCUS_DEFAULT,
          groundY: estimate.groundY,
          hasGround: estimate.hasGround,
        };

      setStatusLine('Preparing lens…');
      if (!workerRef.current) workerRef.current = new BackgroundBlurWorkerClient();
      const backend = await workerRef.current.preparePreview(
        previewWidth,
        previewHeight,
        previewSourceRgba,
        previewMatte,
        signal,
      );
      if (signal.aborted) return;

      setParams(initialParams);
      setSession({
        documentId: liveDoc.id,
        sourceLayerId: sourceLayer.id,
        existingBlurLayerId: existingBlurLayer?.id ?? null,
        sourceWidth: srcSize.w,
        sourceHeight: srcSize.h,
        previewWidth,
        previewHeight,
        previewSourceRgba,
        previewMaskAlpha8,
        previewOpacity: displayLayer.opacity,
        sourceSelection,
        cachedFullMatte,
        hasSubject: previewMatte !== null,
        backend,
      });
      setStage('ready');
    })().catch((error) => {
      if (signal.aborted) return;
      setBackgroundBlurEditActive(false);
      const msg = error instanceof Error ? error.message : 'Background Blur could not start.';
      setErrorLine(msg);
      setStage('ready');
    });
  }, [cancelAll, handleClose, open, requestCount]);

  // Render live preview whenever parameters change. Latest-wins cancellation keeps slider drags crisp.
  useEffect(() => {
    if (!open || !session || stage !== 'ready') return;
    if (showingBefore) {
      paintCanvas(session.previewWidth, session.previewHeight, session.previewSourceRgba, session.previewMaskAlpha8);
      return;
    }

    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const worker = workerRef.current;
    if (!worker) return;

    void worker.renderPreview(params, controller.signal)
      .then((frame) => {
        if (!frame || controller.signal.aborted) return;
        latestRenderedRef.current = frame;
        paintCanvas(frame.width, frame.height, frame.rgba, session.previewMaskAlpha8);
      })
      .catch(() => {
        // Ignore superseded preview aborts.
      });

    return () => { controller.abort(); };
  }, [open, paintCanvas, params, session, showingBefore, stage]);

  // Repaint the cached preview frame immediately when releasing Before.
  useEffect(() => {
    if (!session || !open) return;
    if (showingBefore) {
      paintCanvas(session.previewWidth, session.previewHeight, session.previewSourceRgba, session.previewMaskAlpha8);
    } else if (latestRenderedRef.current) {
      paintCanvas(latestRenderedRef.current.width, latestRenderedRef.current.height, latestRenderedRef.current.rgba, session.previewMaskAlpha8);
    }
  }, [open, paintCanvas, session, showingBefore]);

  // Full-resolution Apply in the worker with progress shown after 1 second and instant Cancel.
  const handleApply = useCallback(async () => {
    if (!session || stage !== 'ready') return;
    const worker = workerRef.current;
    const state = useEditorStore.getState();
    const liveDoc = state.document;
    const bridge = state.resourceBridge;
    const port = shopReadyPort();
    if (!worker || !liveDoc || liveDoc.id !== session.documentId || !bridge || !port) return;

    const sourceLayer = findLayerById(liveDoc.layers, session.sourceLayerId);
    if (!sourceLayer || sourceLayer.type !== 'raster') {
      setErrorLine('The photo layer is no longer available.');
      return;
    }

    previewAbortRef.current?.abort();
    applyAbortRef.current?.abort();
    const controller = new AbortController();
    applyAbortRef.current = controller;
    const { signal } = controller;

    setStage('applying');
    setErrorLine(null);
    setApplyProgress(null);

    let latestFraction = 0;
    let progressVisible = false;
    const progressTimer = setTimeout(() => {
      if (!signal.aborted) {
        progressVisible = true;
        setApplyProgress(latestFraction);
      }
    }, PROGRESS_SHOW_DELAY_MS);

    const updateProgress = (fraction: number) => {
      latestFraction = Math.max(0, Math.min(1, fraction));
      if (progressVisible && !signal.aborted) setApplyProgress(latestFraction);
    };

    try {
      const read = bridge.readLayerPixelsAsync
        ? await bridge.readLayerPixelsAsync(sourceLayer)
        : bridge.readLayerPixels?.(sourceLayer) ?? null;
      if (signal.aborted) return;
      if (!read) throw new Error('The full-size photo could not be read.');

      updateProgress(0.06);
      let fullMatte: Uint8Array | null = null;
      let ownsMatteBuffer = false;
      if (session.cachedFullMatte && session.sourceWidth === read.width && session.sourceHeight === read.height) {
        fullMatte = session.cachedFullMatte;
      } else if (session.sourceSelection) {
        fullMatte = await extractLayerMatteBytesAsync(session.sourceSelection, sourceLayer, read.width, read.height, signal);
        ownsMatteBuffer = true;
      } else if (session.cachedFullMatte) {
        fullMatte = resampleMatteToBytes(session.cachedFullMatte, session.sourceWidth, session.sourceHeight, read.width, read.height);
        ownsMatteBuffer = true;
      }
      if (signal.aborted) return;

      updateProgress(0.10);
      const rendered = await worker.renderFull(
        read.width,
        read.height,
        read.data,
        fullMatte,
        paramsRef.current,
        signal,
        (f) => updateProgress(0.10 + f * 0.72),
        { transferRgba: true, transferMatte: ownsMatteBuffer },
      );
      if (signal.aborted || !rendered) return;

      const matteToCache = ownsMatteBuffer ? (rendered.returnedMatte ?? null) : fullMatte;
      const committed = await commitBackgroundBlurLayer({
        documentId: session.documentId,
        sourceLayerId: session.sourceLayerId,
        existingBlurLayerId: session.existingBlurLayerId,
        width: rendered.width,
        height: rendered.height,
        pixels: rendered.rgba,
        params: paramsRef.current,
        matteAlpha8: matteToCache,
        signal,
        onProgress: (f) => updateProgress(0.82 + f * 0.18),
      });
      if (signal.aborted) return;
      if (!committed) throw new Error('Background Blur could not be saved to the layer.');

      clearTimeout(progressTimer);
      handleClose();
    } catch (error) {
      clearTimeout(progressTimer);
      if (signal.aborted) return;
      const msg = error instanceof Error ? error.message : 'Background Blur failed.';
      setErrorLine(msg);
      setApplyProgress(null);
      setStage('ready');
    } finally {
      clearTimeout(progressTimer);
    }
  }, [handleClose, session, stage]);
  handleApplyRef.current = handleApply;

  if (!open || hubOpen || !document) return null;

  const sourceLayer: Layer | null = session
    ? findLayerById(document.layers, session.sourceLayerId) ?? null
    : null;

  const workspace = globalThis.document.getElementById('canvas-workspace');
  const cardPortal = globalThis.document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID);

  // Project the ground line through `tryLayerToDocumentPoint` so rotated and perspective-quad
  // layers render and drag accurately in layer space.
  const groundDocStart = sourceLayer
    ? tryLayerToDocumentPoint(sourceLayer, { x: 0, y: params.groundY * sourceLayer.size.h })
    : null;
  const groundDocEnd = sourceLayer
    ? tryLayerToDocumentPoint(sourceLayer, { x: sourceLayer.size.w, y: params.groundY * sourceLayer.size.h })
    : null;
  const gx0 = groundDocStart ? groundDocStart.x * viewport.zoom + viewport.panX : 0;
  const gy0 = groundDocStart ? groundDocStart.y * viewport.zoom + viewport.panY : 0;
  const gx1 = groundDocEnd ? groundDocEnd.x * viewport.zoom + viewport.panX : 0;
  const gy1 = groundDocEnd ? groundDocEnd.y * viewport.zoom + viewport.panY : 0;
  const groundSpanPx = Math.hypot(gx1 - gx0, gy1 - gy0);
  const groundAngleRad = Math.atan2(gy1 - gy0, gx1 - gx0);
  const workspaceRect = workspace?.getBoundingClientRect();
  const pillFraction = visiblePillFraction(
    gx0,
    gy0,
    gx1,
    gy1,
    workspaceRect?.width ?? 0,
    workspaceRect?.height ?? 0,
  );

  const updateGroundFromClient = (clientX: number, clientY: number) => {
    if (!workspace || !sourceLayer || sourceLayer.size.h <= 1) return;
    const rect = workspace.getBoundingClientRect();
    const docPoint = {
      x: (clientX - rect.left - viewport.panX) / viewport.zoom,
      y: (clientY - rect.top - viewport.panY) / viewport.zoom,
    };
    const localPoint = tryDocumentToLayerPoint(sourceLayer, docPoint);
    if (!localPoint) return;
    const nextY = clampGroundY(localPoint.y / sourceLayer.size.h);
    setParams((prev) => (Math.abs(prev.groundY - nextY) < 0.001 ? prev : { ...prev, groundY: nextY }));
  };

  const onGroundPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || stage !== 'ready' || !session) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDraggingGround(true);
    updateGroundFromClient(event.clientX, event.clientY);
  };

  const onGroundPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!draggingGround) return;
    event.stopPropagation();
    updateGroundFromClient(event.clientX, event.clientY);
  };

  const onGroundPointerUp = (event: PointerEvent<HTMLElement>) => {
    if (!draggingGround) return;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraggingGround(false);
  };

  const onGroundKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (stage !== 'ready' || !session) return;
    const step = event.shiftKey ? 0.005 : 0.02;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      setParams((prev) => ({ ...prev, groundY: clampGroundY(prev.groundY - step) }));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      setParams((prev) => ({ ...prev, groundY: clampGroundY(prev.groundY + step) }));
    }
  };

  const busy = stage !== 'ready';
  const controlsDisabled = busy || !session;

  // Always mount the workspace overlay while open (including `loading` & `applying`) to intercept
  // stray Move/Brush/Crop clicks on the hidden canvas underneath.
  const canvasOverlay = workspace ? createPortal(
    <div
      ref={overlayRef}
      aria-label="Background Blur preview"
      className={clsx(
        'absolute inset-0 z-[15] overflow-hidden select-none',
        panning ? 'pointer-events-none' : 'pointer-events-auto cursor-default',
      )}
      data-background-blur-overlay={stage}
      role="group"
    >
      {session && sourceLayer ? (
        <canvas
          ref={previewCanvasRef}
          className="pointer-events-none absolute"
          data-background-blur-canvas="true"
          style={buildCanvasTransformStyle(sourceLayer, viewport.zoom, viewport.panX, viewport.panY, session.previewOpacity)}
        />
      ) : null}
      {session && sourceLayer && params.hasGround && !showingBefore && stage === 'ready' && groundSpanPx > 40 ? (
        <div
          aria-label="Ground line"
          aria-orientation="vertical"
          aria-valuemax={96}
          aria-valuemin={15}
          aria-valuenow={Math.round(params.groundY * 100)}
          aria-valuetext={`${Math.round(params.groundY * 100)}% from top`}
          className="focus-ring pointer-events-auto absolute h-6 cursor-ns-resize touch-none outline-none"
          data-background-blur-ground-line="true"
          onKeyDown={onGroundKeyDown}
          onLostPointerCapture={() => setDraggingGround(false)}
          onPointerCancel={onGroundPointerUp}
          onPointerDown={onGroundPointerDown}
          onPointerMove={onGroundPointerMove}
          onPointerUp={onGroundPointerUp}
          role="slider"
          style={{
            left: `${gx0.toFixed(2)}px`,
            top: `${(gy0 - 12).toFixed(2)}px`,
            width: `${groundSpanPx.toFixed(2)}px`,
            transformOrigin: '0px 12px',
            transform: Math.abs(groundAngleRad) > 1e-4 ? `rotate(${groundAngleRad.toFixed(6)}rad)` : undefined,
          }}
          tabIndex={0}
        >
          {/* Double-cased hairline matches the app's canvas marks on bright sand and dark wet pavement alike. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-[3px] border-[var(--canvas-ink-casing)]"
          />
          <span
            aria-hidden="true"
            className={clsx(
              'pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 border-t border-canvas-ink',
              !draggingGround && 'border-dashed',
            )}
          />
          <span
            className={clsx(
              'absolute top-1/2 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4 shadow-raised transition-colors duration-150 motion-reduce:transition-none',
              draggingGround
                ? 'border-action-border bg-action text-on-action'
                : 'border-hairline bg-elevated text-primary hover:bg-button-fill',
            )}
            data-background-blur-ground-pill="true"
            style={{ left: `${(pillFraction * 100).toFixed(2)}%` }}
          >
            <ArrowUpDown aria-hidden="true" className={clsx('h-3 w-3', draggingGround ? 'text-on-action' : 'text-secondary')} strokeWidth={1.75} />
            Ground
          </span>
        </div>
      ) : null}
    </div>,
    workspace,
  ) : null;

  const toggleGround = () => {
    if (controlsDisabled) return;
    setParams((prev) => {
      const nextHasGround = !prev.hasGround;
      return {
        ...prev,
        hasGround: nextHasGround,
        focus: nextHasGround ? prev.focus : Math.max(SUBJECT_FOCUS_DEFAULT, prev.focus),
      };
    });
  };

  const card = cardPortal ? createPortal(
    <section
      aria-label="Background Blur"
      className={SEAT_CLASS + ' w-[264px] animate-pop-in rounded-floating border border-hairline bg-elevated p-3 text-[12px] text-primary shadow-floating motion-reduce:animate-none'}
      data-background-blur-backend={session?.backend ?? ''}
      data-background-blur-card={stage}
      data-background-blur-ground={params.hasGround ? 'ground' : 'flat'}
    >
      <header className="mb-2.5 flex h-6 items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">Background Blur</h2>
        {busy ? <BusyMark progress={stage === 'applying' ? applyProgress : null} size={14} /> : null}
        <TooltipIconButton label="Close" onClick={handleClose} side="left" size="sm" tooltip="Close">
          <X absoluteStrokeWidth size={14} strokeWidth={1.5} />
        </TooltipIconButton>
      </header>

      {stage === 'loading' ? (
        <div className="space-y-3 py-1">
          <p className="text-[12px] leading-4 text-secondary" role="status">{statusLine}</p>
          <div className="flex justify-end">
            <button className={BUTTON_GHOST} onClick={handleClose} type="button">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] leading-4 text-secondary">Aperture</span>
                <span className="numeric text-[11px] font-medium text-primary" data-background-blur-aperture="">
                  {formatApertureReadout(params.aperture)}
                </span>
              </div>
              <Slider
                ariaLabel="Aperture"
                defaultValue={DEFAULT_APERTURE}
                disabled={controlsDisabled}
                fineDrag
                kind="feather"
                label="Aperture"
                max={1}
                min={0}
                onChange={(value) => setParams((prev) => ({ ...prev, aperture: value }))}
                step={0.01}
                thumbRef={apertureThumbRef}
                value={params.aperture}
                valueText={formatApertureReadout(params.aperture)}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] leading-4 text-secondary">Focus</span>
                <span className="text-[11px] font-medium text-primary" data-background-blur-focus="">
                  {formatFocusReadout(params.focus, params.hasGround)}
                </span>
              </div>
              <Slider
                ariaLabel="Focus"
                defaultValue={SUBJECT_FOCUS_DEFAULT}
                disabled={controlsDisabled}
                fineDrag
                label="Focus"
                max={1}
                min={params.hasGround ? 0 : SUBJECT_FOCUS_DEFAULT}
                onChange={(value) => setParams((prev) => ({ ...prev, focus: value }))}
                step={0.01}
                value={params.hasGround ? params.focus : Math.max(SUBJECT_FOCUS_DEFAULT, params.focus)}
                valueText={formatFocusReadout(params.focus, params.hasGround)}
              />
            </div>
          </div>

          <div className="border-t border-hairline pt-2">
            <button
              aria-checked={params.hasGround}
              aria-disabled={controlsDisabled || undefined}
              className={clsx(
                'focus-ring flex h-7 w-full items-center justify-between gap-2 rounded px-1 text-left text-[12px] transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
                controlsDisabled ? 'text-secondary' : 'text-primary hover:bg-button-fill',
              )}
              data-background-blur-ground-toggle="true"
              onClick={toggleGround}
              role="switch"
              type="button"
            >
              <span className="truncate">Ground line</span>
              <span className={clsx('transition-opacity duration-150', controlsDisabled && 'opacity-dim')}>
                <SwitchFace on={params.hasGround} />
              </span>
            </button>
            {session && !session.hasSubject && params.hasGround ? (
              <p className="mt-1 px-1 text-[11px] leading-4 text-secondary" role="status">
                No subject found. Drag the ground line.
              </p>
            ) : null}
          </div>

          {applyProgress !== null ? (
            <div className="space-y-1" role="status">
              <div className="flex items-center justify-between text-[11px] text-secondary">
                <span>Rendering full size…</span>
                <span className="numeric">{Math.round(applyProgress * 100)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill">
                <div
                  className="h-full rounded-full bg-action transition-[width] duration-150 motion-reduce:transition-none"
                  style={{ width: `${Math.max(4, Math.round(applyProgress * 100))}%` }}
                />
              </div>
            </div>
          ) : null}

          {errorLine ? (
            <p className="rounded bg-danger-surface px-2.5 py-1.5 text-[11px] leading-4 text-primary" role="alert">
              {errorLine}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <Tooltip content="Hold to compare" detail="\\" side="top">
              <button
                aria-disabled={controlsDisabled || undefined}
                aria-pressed={showingBefore}
                className={BUTTON_TOGGLE}
                onBlur={() => setShowingBefore(false)}
                onClick={(event) => { if (!controlsDisabled && event.detail === 0) setShowingBefore((v) => !v); }}
                onPointerCancel={() => setShowingBefore(false)}
                onPointerDown={(event) => { if (event.button === 0 && !controlsDisabled) setShowingBefore(true); }}
                onPointerLeave={() => { if (showingBefore) setShowingBefore(false); }}
                onPointerUp={() => setShowingBefore(false)}
                type="button"
              >
                Before
              </button>
            </Tooltip>
            <div className="flex items-center gap-1.5">
              <button className={BUTTON_GHOST} onClick={handleClose} type="button">
                Cancel
              </button>
              <button
                className={BUTTON_PRIMARY}
                disabled={controlsDisabled}
                onClick={() => { void handleApply(); }}
                type="button"
              >
                <SteadyLabel busy={stage === 'applying'} rest="Apply" working="Applying…" />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>,
    cardPortal,
  ) : null;

  return (
    <>
      {canvasOverlay}
      {card}
    </>
  );
}
