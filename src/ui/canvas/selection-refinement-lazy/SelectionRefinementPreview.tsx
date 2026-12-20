import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createSelectionRefinementPreview } from '@/engine/gl/selectionRefinementPreview';
import { limitEdgeRefinement, refinementMask, screenRefinementSource } from '@/lib/selection/refinementMask';
import type { Selection } from '@/model/Selection';
import { attachSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import type { SelectionRefinementPanelProps } from './SelectionRefinementPanel';
import type { RefinementWorkerRequest, RefinementWorkerResponse } from './refinement.worker';

const REFINEMENT_DRAFT_MAX_SIDE = 576;
const REFINEMENT_SLIDER_DEBOUNCE_MS = 24;
/** Idle refinement worker retires 15 s after the panel closes so reopening immediately reuses it while leaving it closed frees the heap. */
export const REFINEMENT_WORKER_IDLE_MS = 15_000;

let sharedRefinementWorker: Worker | null = null;
let sharedWorkerSourceId: string | null = null;
let mountedRefinementPreviews = 0;
let refinementWorkerIdleTimer: ReturnType<typeof setTimeout> | null = null;
let refinementLifecycleAttached = false;
// Replies can outlive a panel visit because the worker is reused on reopen.
let nextRequestId = 0;

function clearRefinementWorkerIdleTimer(): void {
  if (refinementWorkerIdleTimer !== null) {
    clearTimeout(refinementWorkerIdleTimer);
    refinementWorkerIdleTimer = null;
  }
}

function detachRefinementPageHide(): void {
  if (!refinementLifecycleAttached) return;
  refinementLifecycleAttached = false;
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', onRefinementPageHide);
}

function disposeSharedRefinementWorker(): void {
  clearRefinementWorkerIdleTimer();
  detachRefinementPageHide();
  const worker = sharedRefinementWorker;
  sharedRefinementWorker = null;
  sharedWorkerSourceId = null;
  if (worker && typeof worker.terminate === 'function') worker.terminate();
}

function onRefinementPageHide(): void {
  if (mountedRefinementPreviews === 0 && sharedRefinementWorker) {
    disposeSharedRefinementWorker();
  }
}

function attachRefinementPageHide(): void {
  if (refinementLifecycleAttached || typeof window === 'undefined') return;
  refinementLifecycleAttached = true;
  window.addEventListener('pagehide', onRefinementPageHide);
}

function getSharedRefinementWorker(): Worker {
  clearRefinementWorkerIdleTimer();
  if (!sharedRefinementWorker) {
    sharedRefinementWorker = new Worker(new URL('./refinement.worker.ts', import.meta.url), { type: 'module' });
    sharedWorkerSourceId = null;
    attachRefinementPageHide();
  }
  return sharedRefinementWorker;
}

export function SelectionRefinementPreview({ workflow, view }: SelectionRefinementPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const initialSourceIdRef = useRef<string | null>(null);
  const screenCacheRef = useRef<{ source: Selection; maxSide: number; screen: Selection } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const scheduleDrawRef = useRef(null as (() => void) | null);
  const drawnRef = useRef(null as { preview: Selection | null; mode: string; source: Selection | null } | null);

  const { preview: publish, refineEdge } = workflow;
  const { source, kind, radii, token, decision, ready, area, applied } = view;
  const radius = radii[kind];
  const hasPreview = Boolean(view.preview);

  useEffect(() => {
    mountedRefinementPreviews += 1;
    clearRefinementWorkerIdleTimer();
    return () => {
      sharedWorkerSourceId = null;
      sharedRefinementWorker?.postMessage({ type: 'release' } satisfies RefinementWorkerRequest);
      mountedRefinementPreviews = Math.max(0, mountedRefinementPreviews - 1);
      if (mountedRefinementPreviews === 0 && sharedRefinementWorker) {
        clearRefinementWorkerIdleTimer();
        const target = sharedRefinementWorker;
        refinementWorkerIdleTimer = setTimeout(() => {
          refinementWorkerIdleTimer = null;
          if (mountedRefinementPreviews === 0 && sharedRefinementWorker === target) {
            disposeSharedRefinementWorker();
          }
        }, REFINEMENT_WORKER_IDLE_MS);
      }
    };
  }, []);

  useEffect(() => {
    if (!source || !ready || applied) return;
    const requestLifetime = new AbortController();
    const { signal } = requestLifetime;
    let raf = 0;
    let timer = 0;
    let detachWorker = () => {};
    const workerKind = kind === 'edge' ? 'feather' : kind;
    const host = globalThis.document.getElementById('canvas-workspace');
    const viewportSide = Math.max(host?.clientWidth ?? 1024, host?.clientHeight ?? 768);
    const maxSide = Math.min(REFINEMENT_DRAFT_MAX_SIDE, Math.max(256, Math.round(viewportSide * 0.55)));

    let screenCache = screenCacheRef.current;
    if (!screenCache || screenCache.source !== source || screenCache.maxSide !== maxSide) {
      screenCache = {
        source,
        maxSide,
        screen: screenRefinementSource(source, maxSide),
      };
      screenCacheRef.current = screenCache;
    }

    if (screenCache.screen !== source) {
      try {
        const draft = refinementMask(
          screenCache.screen,
          workerKind,
          radius * screenCache.screen.width / source.width,
        );
        const scaleX = draft.width / source.width;
        const scaleY = draft.height / source.height;
        const shown = kind === 'edge' && area ? limitEdgeRefinement(screenCache.screen, index => draft.data[index]!, {
          x: area.x * scaleX, y: area.y * scaleY, w: area.w * scaleX, h: area.h * scaleY,
        }) : draft;
        publish(token, decision, shown, true);
      } catch {
        // Fall through to the full-resolution worker refinement if the reduced grid fails.
      }
    }

    const requestId = ++nextRequestId;
    const isInitialForSource = initialSourceIdRef.current !== source.id;
    initialSourceIdRef.current = source.id;

    const dispatchWorker = () => {
      if (signal.aborted) return;
      try {
        const worker = getSharedRefinementWorker();
        const onmessage = ({ data }: MessageEvent<RefinementWorkerResponse>) => {
          if (signal.aborted || data.requestId !== requestId) return;
          if (data.type === 'edge-seed') {
            void refineEdge(source, radius, data.seed, signal).then((alpha) => {
              if (signal.aborted) return;
              if (!alpha) { publish(token, decision, null); return; }
              worker.postMessage({
                type: 'finish-edge', requestId, sourceId: source.id, alpha, area,
              } satisfies RefinementWorkerRequest, [alpha.buffer]);
            }).catch(() => { if (!signal.aborted) publish(token, decision, null); });
            return;
          }
          if (data.result) attachSelectionBlockSummary(data.result, data.summary);
          publish(token, decision, data.result);
        };
        const onerror = () => {
          if (sharedRefinementWorker === worker) disposeSharedRefinementWorker();
          else if (typeof worker.terminate === 'function') worker.terminate();
          if (!signal.aborted) publish(token, decision, null);
          requestLifetime.abort();
        };
        worker.onmessage = onmessage;
        worker.onerror = onerror;
        detachWorker = () => {
          if (worker.onmessage === onmessage) worker.onmessage = null;
          if (worker.onerror === onerror) worker.onerror = null;
        };

        const needsSourceTransfer = sharedWorkerSourceId !== source.id;
        const message: RefinementWorkerRequest = needsSourceTransfer
          ? { requestId, sourceId: source.id, source, kind, radius }
          : { requestId, sourceId: source.id, kind, radius };
        worker.postMessage(message);
        sharedWorkerSourceId = source.id;
      } catch {
        if (!signal.aborted) publish(token, decision, null);
      }
    };

    if (isInitialForSource) {
      // Yield one paint frame so the reduced-resolution draft renders immediately
      // before cloning a multi-megapixel mask to the worker.
      raf = window.requestAnimationFrame(() => {
        timer = window.setTimeout(dispatchWorker, 0);
      });
    } else {
      timer = window.setTimeout(dispatchWorker, REFINEMENT_SLIDER_DEBOUNCE_MS);
    }

    return () => {
      requestLifetime.abort();
      detachWorker();
      if (raf) window.cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
    };
  }, [source, kind, radius, token, decision, ready, publish, refineEdge, area, applied]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = globalThis.document.getElementById('canvas-workspace');
    if (!canvas || !host || !hasPreview || !ready) return;
    let renderer: ReturnType<typeof createSelectionRefinementPreview>;
    try { renderer = createSelectionRefinementPreview(canvas); }
    catch { publish(viewRef.current.token, viewRef.current.decision, null); return; }
    let frame = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = () => {
      frame = 0;
      const current = viewRef.current;
      if (!current.preview || !current.ready) return;
      const rect = host.getBoundingClientRect();
      const cssWidth = Math.max(1, rect.width || host.clientWidth || 1);
      const cssHeight = Math.max(1, rect.height || host.clientHeight || 1);
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(cssWidth * dpr));
      const height = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const vp = useEditorStore.getState().viewport;
      const scaleX = width / cssWidth;
      const scaleY = height / cssHeight;
      try {
        renderer.draw(
          current.preview,
          current.mode,
          { panX: vp.panX * scaleX, panY: vp.panY * scaleY, zoom: vp.zoom * scaleX, zoomY: vp.zoom * scaleY, dpr },
          reduced ? 0 : performance.now() / 80,
          current.source ?? current.preview,
        );
      } catch {
        publish(current.token, current.decision, null);
        return;
      }
      drawnRef.current = { preview: current.preview, mode: current.mode, source: current.source };
      // Only marching ants move. Every other view (and ants under reduced motion) holds its last paint until something changes.
      if (current.mode === 'ants' && !reduced) frame = window.requestAnimationFrame(draw);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(draw); };
    scheduleDrawRef.current = schedule;
    draw();
    const unsubscribe = useEditorStore.subscribe((state, previous) => { if (state.viewport !== previous.viewport) schedule(); });
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    resize?.observe(host);
    return () => {
      scheduleDrawRef.current = null;
      window.cancelAnimationFrame(frame);
      unsubscribe();
      resize?.disconnect();
      renderer.dispose();
    };
  }, [hasPreview, ready, publish]);

  // A new mask, view mode or source redraws a still preview once (the ants loop picks it up on its own).
  useEffect(() => {
    const drawn = drawnRef.current;
    if (drawn && (drawn.preview !== view.preview || drawn.mode !== view.mode || drawn.source !== view.source)) scheduleDrawRef.current?.();
  }, [view.preview, view.mode, view.source]);

  const host = globalThis.document.getElementById('canvas-workspace');
  return host && view.ready && view.preview ? createPortal(<canvas aria-hidden="true" data-refinement-preview={view.mode} data-refinement-preview-stage={view.previewBusy ? 'screen' : 'exact'}
    ref={canvasRef} className="pointer-events-none absolute inset-0 z-[6] h-full w-full" />, host) : null;
}
