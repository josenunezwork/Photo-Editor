import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createSelectionRefinementPreview } from '@/engine/gl/selectionRefinementPreview';
import { refinementMask } from '@/lib/selection/refinementMask';
import { screenRefinementSource } from '@/lib/selection/edgeRefinementMask';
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
/** The photo the worker holds for the hair brush: its source, and the document's revision when it was read. */
let sharedWorkerPhotoId: string | null = null;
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
  const painterRef = useRef(null as { now: () => void; soon: () => void } | null);
  const shownRef = useRef(false);
  // A canvas whose context was lost or whose draw failed cannot be reused; a new key replaces the element.
  const [canvasKey, setCanvasKey] = useState(0);

  const { preview: publish, refineEdge } = workflow;
  const { source, kind, radii, token, decision, ready, area, applied, hair } = view;
  const radius = radii[kind];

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

    // Strokes add up: what the ones before brought out stays on screen while the next is worked out.
    const keepShown = kind === 'edge' && hair && viewRef.current.preview;
    if (screenCache.screen !== source && !keepShown) {
      try {
        // Refine Edge drafts the selection itself: a feathered draft would flash soft before the edge comes back
        // hard wherever the photo is flat.
        const shown = kind === 'edge' ? screenCache.screen : refinementMask(
          screenCache.screen,
          workerKind,
          radius * screenCache.screen.width / source.width,
        );
        publish(token, decision, shown, true);
      } catch {
        // Fall through to the full-resolution worker refinement if the reduced grid fails.
      }
    }

    const requestId = ++nextRequestId;
    const isInitialForSource = initialSourceIdRef.current !== source.id;
    initialSourceIdRef.current = source.id;

    const dispatchWorker = async () => {
      if (signal.aborted) return;
      try {
        const { document, resourceBridge } = useEditorStore.getState();
        const photoId = `${source.id}@${document?.revision}`;
        const readsPhoto = kind === 'edge' && !!hair?.length && !(sharedWorkerSourceId === source.id && sharedWorkerPhotoId === photoId);
        const photo = readsPhoto ? await resourceBridge?.captureCompositeSampleAsync?.(Math.max(source.width, source.height), signal) : undefined;
        if (signal.aborted) return;
        if (readsPhoto && photo?.width !== source.width) { publish(token, decision, null); return; }
        const worker = getSharedRefinementWorker();
        const onmessage = ({ data }: MessageEvent<RefinementWorkerResponse>) => {
          if (signal.aborted || data.requestId !== requestId) return;
          if (data.type === 'edge-seed') {
            void refineEdge(source, radius, data.seed, signal, data.hard).then((alpha) => {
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

        const sent = photo ? { photo: { width: photo.width, height: photo.height, data: photo.data } } : {};
        const needsSourceTransfer = sharedWorkerSourceId !== source.id;
        const message: RefinementWorkerRequest = needsSourceTransfer
          ? { requestId, sourceId: source.id, source, kind, radius, hair, ...sent }
          : { requestId, sourceId: source.id, kind, radius, hair, ...sent };
        worker.postMessage(message);
        sharedWorkerSourceId = source.id;
        if (photo) sharedWorkerPhotoId = photoId;
        else if (needsSourceTransfer) sharedWorkerPhotoId = null;
      } catch {
        if (!signal.aborted) publish(token, decision, null);
      }
    };

    if (isInitialForSource) {
      // Yield one paint frame so the reduced-resolution draft renders immediately
      // before cloning a multi-megapixel mask to the worker.
      raf = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => { void dispatchWorker(); }, 0);
      });
    } else {
      timer = window.setTimeout(() => { void dispatchWorker(); }, REFINEMENT_SLIDER_DEBOUNCE_MS);
    }

    return () => {
      requestLifetime.abort();
      detachWorker();
      if (raf) window.cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
    };
  }, [source, kind, radius, token, decision, ready, publish, refineEdge, area, applied, hair]);

  // One canvas and program serve every radius step of a visit: linking the program again on each step stalls the slider.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const host = globalThis.document.getElementById('canvas-workspace');
    if (!canvas || !host || !ready) return;
    let renderer = null as ReturnType<typeof createSelectionRefinementPreview> | null;
    let frame = 0;
    let failed = false;
    const replaceCanvas = () => setCanvasKey((key) => key + 1);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = () => {
      frame = 0;
      const current = viewRef.current;
      if (failed || !current.preview || !current.ready) return;
      if (renderer?.lost()) { replaceCanvas(); return; }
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
        renderer ??= createSelectionRefinementPreview(canvas);
        renderer.draw(
          current.preview,
          current.mode,
          { panX: vp.panX * scaleX, panY: vp.panY * scaleY, zoom: vp.zoom * scaleX, zoomY: vp.zoom * scaleY, dpr },
          reduced ? 0 : performance.now() / 80,
          current.source ?? current.preview,
        );
      } catch {
        failed = true;
        publish(current.token, current.decision, null);
        return;
      }
      // Only marching ants move. Every other view (and ants under reduced motion) holds its last paint until something changes.
      if (current.mode === 'ants' && !reduced) frame = window.requestAnimationFrame(draw);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(draw); };
    painterRef.current = { now: () => { window.cancelAnimationFrame(frame); if (failed) replaceCanvas(); else draw(); }, soon: schedule };
    shownRef.current = false;
    canvas.addEventListener('webglcontextlost', replaceCanvas);
    const unsubscribe = useEditorStore.subscribe((state, previous) => { if (state.viewport !== previous.viewport) schedule(); });
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    resize?.observe(host);
    return () => {
      painterRef.current = null;
      canvas.removeEventListener('webglcontextlost', replaceCanvas);
      window.cancelAnimationFrame(frame);
      unsubscribe();
      resize?.disconnect();
      renderer?.dispose();
    };
  }, [canvasKey, ready, publish]);

  // The hidden canvas still holds the previous step's picture, so it is redrawn before the browser can paint it again.
  // While it stays visible, a new mask, view mode or source redraws once (the ants loop picks it up on its own).
  useLayoutEffect(() => {
    if (!view.preview) { shownRef.current = false; return; }
    if (shownRef.current) painterRef.current?.soon();
    else { shownRef.current = true; painterRef.current?.now(); }
  }, [view.preview, view.mode, view.source, canvasKey, ready]);

  const host = globalThis.document.getElementById('canvas-workspace');
  return host && view.ready ? createPortal(<canvas key={canvasKey} aria-hidden="true" data-refinement-preview={view.preview ? view.mode : undefined}
    data-refinement-preview-stage={view.preview ? (view.previewBusy ? 'screen' : 'exact') : undefined} style={{ visibility: view.preview ? undefined : 'hidden' }}
    ref={canvasRef} className="pointer-events-none absolute inset-0 z-[6] h-full w-full" />, host) : null;
}
