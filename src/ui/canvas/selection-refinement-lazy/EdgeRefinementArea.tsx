import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Brush, SquareDashedMousePointer } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { SelectionBounds } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { SelectionRefinementPanelProps } from './SelectionRefinementPanel';

type Point = { x: number; y: number };

const MARK_AREA_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex items-center justify-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary ` +
  'transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.98] ' +
  'hover:bg-control-fill-hover ' +
  'aria-pressed:bg-accent-surface-strong aria-pressed:font-semibold aria-pressed:text-primary ' +
  'disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)] disabled:active:scale-100';

export function EdgeRefinementArea({ workflow, view }: SelectionRefinementPanelProps) {
  const host = globalThis.document.getElementById('canvas-workspace');
  const viewport = useEditorStore(state => state.viewport);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<SelectionBounds | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const armButton = useRef<HTMLButtonElement>(null);
  const start = useRef<Point | null>(null);
  /** The strokes come back when the brush is put down only to look at the whole edge. */
  const strokes = useRef<{ readonly of: unknown; readonly kept: readonly HairStroke[] }>({ of: null, kept: [] });
  if (view.hair) strokes.current = { of: view.source, kept: view.hair };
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
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.edgeArea}</span>
        <span className="numeric text-[11px] text-muted">
          {view.hair ? COPY.hairPainted : area ? dimensionText(area.w, area.h) : COPY.entireEdge}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          ref={armButton}
          disabled={!view.ready}
          aria-pressed={drawing}
          className={MARK_AREA_BUTTON_CLASS}
          onClick={() => {
            if (drawing) { complete(null); return; }
            if (view.hair) workflow.setHair(view.token, null);
            const seed = view.bounds ?? { x: 0, y: 0, w: width, h: height };
            const w = Math.max(1, Math.round(seed.w / 3)), h = Math.max(1, Math.round(seed.h / 3));
            setDraft(view.area ?? { x: Math.round(seed.x + (seed.w - w) / 2), y: Math.round(seed.y + (seed.h - h) / 2), w, h });
            setDrawing(true);
          }}
        >
          <SquareDashedMousePointer
            aria-hidden="true"
            className={`h-3.5 w-3.5 shrink-0 ${drawing ? 'text-accent' : 'text-secondary'}`}
            strokeWidth={2}
          />
          <span>{COPY.markArea}</span>
        </button>
        <button
          type="button"
          disabled={!view.ready}
          aria-pressed={!!view.hair}
          className={MARK_AREA_BUTTON_CLASS}
          onClick={() => {
            start.current = null;
            setDrawing(false);
            setDraft(null);
            workflow.setHair(view.token, view.hair ? null : strokes.current.of === view.source ? strokes.current.kept : []);
          }}
        >
          <Brush aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${view.hair ? 'text-accent' : 'text-secondary'}`} strokeWidth={2} />
          <span>{COPY.hairBrush}</span>
        </button>
        {view.area && (
          <button
            type="button"
            disabled={!view.ready}
            className={`${DIALOG_CANCEL_BUTTON_CLASS} whitespace-nowrap px-2.5`}
            onClick={() => { workflow.setArea(view.token, null); complete(null); }}
          >
            {COPY.clearArea}
          </button>
        )}
      </div>
      {drawing && (
        <p className="rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary">
          {COPY.areaInstructions}
        </p>
      )}
      {host && view.ready && area && createPortal(
        <div aria-hidden="true" className="pointer-events-none absolute z-[8] border border-dashed border-canvas-ink shadow-[0_0_0_1px_var(--canvas-ink-casing)]"
          style={{ left: viewport.panX + area.x * viewport.zoom, top: viewport.panY + area.y * viewport.zoom, width: area.w * viewport.zoom, height: area.h * viewport.zoom }} />,
        host,
      )}
      {host && drawing && view.ready && createPortal(
        <div
          aria-label={COPY.areaInstructions}
          className="absolute inset-0 z-[9] cursor-crosshair touch-none outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
          data-refine-edge-area
          ref={overlay}
          role="group"
          style={{ cursor: canvasCursor('cursor-crosshair', { tool: 'marquee' }) }}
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
