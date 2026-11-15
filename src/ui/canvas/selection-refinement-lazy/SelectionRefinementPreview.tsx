import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createSelectionRefinementPreview } from '@/engine/gl/selectionRefinementPreview';
import { useEditorStore } from '@/state/editorStore';
import type { SelectionRefinementPanelProps } from './SelectionRefinementPanel';

export function SelectionRefinementPreview({ workflow, view }: SelectionRefinementPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { preview: publish, refineEdge } = workflow;
  const { source, kind, radii, token, decision, ready } = view;
  const radius = radii[kind];
  useEffect(() => {
    if (!source || !ready) return;
    let active = true;
    let worker: Worker | null = null;
    const timer = window.setTimeout(() => {
      try {
        worker = new Worker(new URL('./refinement.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<{ result: typeof source | null; draft?: boolean }>) => {
          if (!active) return;
          if (event.data.draft) { publish(token, decision, event.data.result, true); return; }
          worker?.terminate();
          const result = event.data.result;
          if (kind === 'edge' && result) {
            void refineEdge(source, radius, result).then((mask) => { if (active) publish(token, decision, mask); })
              .catch(() => { if (active) publish(token, decision, null); });
          } else publish(token, decision, result);
        };
        worker.onerror = () => { if (active) publish(token, decision, null); worker?.terminate(); };
        const host = globalThis.document.getElementById('canvas-workspace');
        worker.postMessage({ source, kind: kind === 'edge' ? 'feather' : kind, radius, maxSide: Math.max(host?.clientWidth ?? 1024, host?.clientHeight ?? 768) });
      } catch { if (active) publish(token, decision, null); worker?.terminate(); }
    }, 80);
    return () => { active = false; window.clearTimeout(timer); worker?.terminate(); };
  }, [source, kind, radius, token, decision, ready, publish, refineEdge]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = globalThis.document.getElementById('canvas-workspace');
    if (!canvas || !host || !view.preview || !view.ready) return;
    let renderer: ReturnType<typeof createSelectionRefinementPreview>;
    try { renderer = createSelectionRefinementPreview(canvas); }
    catch { publish(view.token, view.decision, null); return; }
    let frame = 0;
    const mask = view.preview;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = () => {
      const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      try { renderer.draw(mask, view.mode, useEditorStore.getState().viewport, reduced ? 0 : performance.now() / 80, view.source ?? mask); }
      catch { publish(view.token, view.decision, null); return; }
      frame = window.requestAnimationFrame(draw);
    };
    draw();
    return () => { window.cancelAnimationFrame(frame); renderer.dispose(); };
  }, [view.preview, view.ready, view.mode, view.source, view.token, view.decision, publish]);
  const host = globalThis.document.getElementById('canvas-workspace');
  return host && view.ready && view.preview ? createPortal(<canvas aria-hidden="true" data-refinement-preview={view.mode} data-refinement-preview-stage={view.previewBusy ? 'screen' : 'exact'}
    ref={canvasRef} className="pointer-events-none absolute inset-0 z-[6] h-full w-full" />, host) : null;
}
