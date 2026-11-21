import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';

import type { SelectionBounds } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import type { SelectionRefinementPanelProps } from './SelectionRefinementPanel';

type Point = { x: number; y: number };

export function EdgeRefinementArea({ workflow, view }: SelectionRefinementPanelProps) {
  const host = globalThis.document.getElementById('canvas-workspace');
  const viewport = useEditorStore(state => state.viewport);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<SelectionBounds | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const armButton = useRef<HTMLButtonElement>(null);
  const start = useRef<Point | null>(null);
  const width = view.width ?? 1;
  const height = view.height ?? 1;

  useLayoutEffect(() => {
    if (drawing) overlay.current?.focus({ preventScroll: true });
  }, [drawing]);

  function complete(area: SelectionBounds | null) {
    start.current = null;
    setDrawing(false);
    setDraft(null);
    if (area) workflow.setArea(view.token, area);
    armButton.current?.focus({ preventScroll: true });
  }

  function point(event: PointerEvent<HTMLDivElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(Math.max(0, Math.min(width, (event.clientX - rect.left - viewport.panX) / viewport.zoom))),
      y: Math.round(Math.max(0, Math.min(height, (event.clientY - rect.top - viewport.panY) / viewport.zoom))),
    };
  }

  function fromDrag(a: Point, b: Point): SelectionBounds {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  const area = drawing ? draft : view.area;
  return (
    <div className="my-3 space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" ref={armButton} disabled={!view.ready} aria-pressed={drawing}
          className="focus-ring min-h-8 rounded border border-border bg-input px-2 hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
          onClick={() => {
            if (drawing) { complete(null); return; }
            const seed = view.bounds ?? { x: 0, y: 0, w: width, h: height };
            const w = Math.max(1, Math.round(seed.w / 3)), h = Math.max(1, Math.round(seed.h / 3));
            setDraft(view.area ?? { x: Math.round(seed.x + (seed.w - w) / 2), y: Math.round(seed.y + (seed.h - h) / 2), w, h });
            setDrawing(true);
          }}>{COPY.markArea}</button>
        {view.area && <button type="button" disabled={!view.ready}
          className="focus-ring min-h-8 rounded border border-border px-2 hover:bg-hover [@media(pointer:coarse)]:min-h-11"
          onClick={() => { workflow.setArea(view.token, null); complete(null); }}>{COPY.clearArea}</button>}
      </div>
      {drawing && <p className="text-secondary">{COPY.areaInstructions}</p>}
      {host && view.ready && area && createPortal(
        <div aria-hidden="true" className="pointer-events-none absolute z-[8] border-2 border-dashed border-accent"
          style={{ left: viewport.panX + area.x * viewport.zoom, top: viewport.panY + area.y * viewport.zoom, width: area.w * viewport.zoom, height: area.h * viewport.zoom }} />,
        host,
      )}
      {host && drawing && view.ready && createPortal(
        <div
          aria-label={COPY.areaInstructions}
          className="absolute inset-0 z-[9] cursor-crosshair touch-none outline-none"
          data-refine-edge-area
          ref={overlay}
          role="group"
          tabIndex={0}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault(); event.stopPropagation();
            start.current = point(event);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            event.stopPropagation();
            if (start.current) setDraft(fromDrag(start.current, point(event)));
          }}
          onPointerUp={event => {
            event.stopPropagation();
            if (!start.current) return;
            const marked = fromDrag(start.current, point(event));
            if (marked.w && marked.h) complete(marked);
            else start.current = null;
          }}
          onPointerCancel={event => { event.stopPropagation(); complete(null); }}
          onKeyDown={event => {
            if (!draft) return;
            const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
            const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
            if (event.key !== 'Escape' && event.key !== 'Enter' && !dx && !dy) return;
            event.preventDefault(); event.stopPropagation();
            if (event.key === 'Escape') { complete(null); return; }
            if (event.key === 'Enter') { complete(draft); return; }
            const step = Math.max(1, Math.round(8 / viewport.zoom));
            if (event.shiftKey) {
              setDraft({ ...draft, w: Math.max(1, Math.min(width - draft.x, draft.w + dx * step)),
                h: Math.max(1, Math.min(height - draft.y, draft.h + dy * step)) });
            } else {
              setDraft({ ...draft, x: Math.max(0, Math.min(width - draft.w, draft.x + dx * step)),
                y: Math.max(0, Math.min(height - draft.h, draft.y + dy * step)) });
            }
          }}
        />,
        host,
      )}
    </div>
  );
}
