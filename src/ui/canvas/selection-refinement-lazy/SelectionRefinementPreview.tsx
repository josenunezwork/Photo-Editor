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

let sharedRefinementWorker: Worker | null = null;
let sharedWorkerSourceId: string | null = null;

function getSharedRefinementWorker(): Worker {
  if (!sharedRefinementWorker) {
    sharedRefinementWorker = new Worker(new URL('./refinement.worker.ts', import.meta.url), { type: 'module' });
    sharedWorkerSourceId = null;
  }
  return sharedRefinementWorker;
}

export function SelectionRefinementPreview({ workflow, view }: SelectionRefinementPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const initialSourceIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const screenCacheRef = useRef<{ source: Selection; maxSide: number; screen: Selection } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const { preview: publish, refineEdge } = workflow;
  const { source, kind, radii, token, decision, ready, area } = view;
  const radius = radii[kind];
  const hasPreview = Boolean(view.preview);

  useEffect(() => () => {
    sharedWorkerSourceId = null;
    sharedRefinementWorker?.postMessage({ type: 'release' } satisfies RefinementWorkerRequest);
  }, []);

  useEffect(() => {
    if (!source || !ready) return;
    let active = true;
    let raf = 0;
    let timer = 0;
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

    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    const isInitialForSource = initialSourceIdRef.current !== source.id;
    initialSourceIdRef.current = source.id;

    const dispatchWorker = () => {
      if (!active) return;
      try {
        const worker = getSharedRefinementWorker();
        worker.onmessage = (event: MessageEvent<RefinementWorkerResponse>) => {
          if (!active || event.data.requestId !== requestId) return;
          const result = event.data.result;
          if (result && event.data.summary) {
            attachSelectionBlockSummary(result, event.data.summary);
          }
          if (kind === 'edge' && result) {
            void refineEdge(source, radius, result, area)
              .then((mask) => { if (active && requestIdRef.current === requestId) publish(token, decision, mask); })
              .catch(() => { if (active && requestIdRef.current === requestId) publish(token, decision, null); });
          } else {
            publish(token, decision, result);
          }
        };
        worker.onerror = () => {
          sharedRefinementWorker?.terminate();
          sharedRefinementWorker = null;
          sharedWorkerSourceId = null;
          if (active) publish(token, decision, null);
        };

        const needsSourceTransfer = sharedWorkerSourceId !== source.id;
        sharedWorkerSourceId = source.id;
        const message: RefinementWorkerRequest = needsSourceTransfer
          ? { requestId, sourceId: source.id, source, kind: workerKind, radius }
          : { requestId, sourceId: source.id, kind: workerKind, radius };
        worker.postMessage(message);
      } catch {
        if (active) publish(token, decision, null);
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
      active = false;
      if (raf) window.cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
    };
  }, [source, kind, radius, token, decision, ready, publish, refineEdge, area]);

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
      frame = window.requestAnimationFrame(draw);
    };
    draw();
    return () => { window.cancelAnimationFrame(frame); renderer.dispose(); };
  }, [hasPreview, ready, publish]);

  const host = globalThis.document.getElementById('canvas-workspace');
  return host && view.ready && view.preview ? createPortal(<canvas aria-hidden="true" data-refinement-preview={view.mode} data-refinement-preview-stage={view.previewBusy ? 'screen' : 'exact'}
    ref={canvasRef} className="pointer-events-none absolute inset-0 z-[6] h-full w-full" />, host) : null;
}
