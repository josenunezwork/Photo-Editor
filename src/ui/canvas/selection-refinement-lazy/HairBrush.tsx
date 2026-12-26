import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';

import type { HairStroke } from '@/lib/selection/hairBand';
import { noteCanvasDraft, registerCanvasDraftUndo } from '@/lib/shell/canvasDraftUndo';
import { altKeyLabel } from '@/lib/shell/cloneSourceRoutes';
import { brushKeyAdjustment, brushKeyPatch } from '@/lib/shell/keymap';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN } from '@/lib/shell/toolSizeLimits';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { inkAlpha, inkCasing, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Slider } from '@/ui/primitives/Slider';
import type { SelectionRefinementPanelProps } from './SelectionRefinementPanel';

/** The first brush as a share of the photo's longer side, about a lock of hair in a portrait, and the least and most of it on the screen. */
const FIRST_BRUSH = 0.06, LEAST_SEEN_PX = 24, MOST_SEEN_PX = 160;
const UNDO_OWNER = 'hair-brush';
/** The last brush, for the next visit to a photo of about the same size at about the same zoom. */
let lastSize = 0;

/** Refine Edge's hair brush: strands come out where it paints, and the rest of the edge stays. */
export function HairBrush({ onSubmit, strokes, view, workflow }: SelectionRefinementPanelProps & {
  readonly onSubmit: () => void;
  readonly strokes: readonly HairStroke[];
}) {
  const host = globalThis.document.getElementById('canvas-workspace');
  const viewport = useEditorStore((state) => state.viewport);
  const [size, setSize] = useState(() => {
    const { document } = useEditorStore.getState(), zoom = Math.max(0.001, viewport.zoom);
    const seen = Math.max(LEAST_SEEN_PX / zoom, Math.min(MOST_SEEN_PX / zoom, Math.max(document?.width ?? 0, document?.height ?? 0) * FIRST_BRUSH));
    return Math.round(Math.max(BRUSH_SIZE_MIN, Math.min(BRUSH_SIZE_MAX, lastSize > seen / 4 && lastSize < seen * 4 ? lastSize : seen)));
  });
  const [altHeld, setAltHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ readonly pointerId: number; readonly points: number[]; readonly size: number; readonly take: boolean } | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const { token } = view;
  const { close, setHair } = workflow;

  const instructions = COPY.hairInstructions(altKeyLabel());
  const resize = (next: number) => { lastSize = next; setSize(next); };

  useLayoutEffect(() => { surface.current?.focus({ preventScroll: true }); }, []);

  // Every stroke is one step of Undo, before the edits of the photo.
  useLayoutEffect(() => {
    noteCanvasDraft(strokes.length ? { kind: UNDO_OWNER, label: COPY.hairStep, points: strokes } : null, UNDO_OWNER);
  }, [strokes]);
  useEffect(() => {
    const release = registerCanvasDraftUndo({
      read: () => (strokesRef.current.length ? { kind: UNDO_OWNER, label: COPY.hairStep, points: strokesRef.current } : null),
      stepBack: () => {
        const before = strokesRef.current, after = before.slice(0, -1);
        strokesRef.current = after;
        setHair(token, after);
        return {
          canRestore: () => (strokesRef.current === after ? true : 'never'),
          restore: () => { strokesRef.current = before; setHair(token, before); return true; },
        };
      },
    }, UNDO_OWNER);
    return () => { release(); noteCanvasDraft(null, UNDO_OWNER); };
  }, [setHair, token]);

  const paint = useRef(() => {});
  const frame = useRef(0);
  const repaint = () => { frame.current ||= requestAnimationFrame(() => { frame.current = 0; paint.current(); }); };
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; }, []);
  useLayoutEffect(() => {
    paint.current = () => {
      const sheet = canvas.current, context = sheet?.getContext('2d');
      if (!sheet || !context) return;
      const width = sheet.clientWidth, height = sheet.clientHeight, dpr = window.devicePixelRatio || 1;
      if (sheet.width !== Math.round(width * dpr) || sheet.height !== Math.round(height * dpr)) {
        sheet.width = Math.round(width * dpr);
        sheet.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      const ink = readCanvasInk(), stroke = live.current;
      // The painted stroke stays in sight until its strands are there.
      const track = stroke ?? (view.previewBusy ? strokes.at(-1) : undefined);
      if (track) {
        context.beginPath();
        for (let at = 0; at < track.points.length; at += 2) {
          context.lineTo(viewport.panX + track.points[at]! * viewport.zoom, viewport.panY + track.points[at + 1]! * viewport.zoom);
        }
        if (track.points.length === 2) context.lineTo(viewport.panX + track.points[0]! * viewport.zoom + 0.01, viewport.panY + track.points[1]! * viewport.zoom);
        context.lineCap = 'round';
        context.lineJoin = 'round';
        const strokeWidth = track.size * viewport.zoom;
        context.lineWidth = strokeWidth + 2;
        context.strokeStyle = inkCasing(ink, stroke ? 0.38 : 0.22);
        context.stroke();
        context.lineWidth = strokeWidth;
        context.strokeStyle = inkAlpha(ink.ink, stroke ? 0.26 : 0.15);
        context.stroke();
      }
      const at = pointer.current;
      if (!at) return;
      const mark = () => {
        context.beginPath();
        context.arc(at.x, at.y, Math.max(2, size * viewport.zoom / 2), 0, Math.PI * 2);
        context.moveTo(at.x - 4, at.y);
        context.lineTo(at.x + 4, at.y);
        if (!(stroke ? stroke.take : altHeld)) { context.moveTo(at.x, at.y - 4); context.lineTo(at.x, at.y + 4); }
        context.stroke();
      };
      context.lineWidth = 3;
      context.strokeStyle = inkCasing(ink, 0.6);
      mark();
      context.lineWidth = 1.25;
      context.strokeStyle = ink.ink;
      mark();
    };
    repaint();
  }, [altHeld, size, strokes, view.previewBusy, viewport]);

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = surface.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const drop = () => {
    if (!live.current) return false;
    live.current = null;
    repaint();
    return true;
  };

  const onKey = useRef((_event: KeyboardEvent) => {});
  useLayoutEffect(() => {
    onKey.current = (event) => {
      if (event.key === 'Alt') { setAltHeld(event.type === 'keydown'); return; }
      const onPhoto = event.target instanceof Element && surface.current !== null && surface.current.contains(event.target);
      // The canvas beneath pans while Space is held, so the surface lets its presses through.
      if (event.code === 'Space') { if (event.type === 'keyup' || (onPhoto && !live.current)) setPanning(event.type === 'keydown'); return; }
      if (event.type !== 'keydown' || event.isComposing || !onPhoto) return;
      const take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
      if (event.key === 'Escape') { take(); if (!drop()) close(token); return; }
      if (event.key === 'Enter') { take(); if (!event.repeat && !live.current) onSubmit(); return; }
      const adjustment = event.metaKey || event.ctrlKey ? null : brushKeyAdjustment(event);
      if (!adjustment) return;
      take();
      const next = adjustment.kind === 'size' ? brushKeyPatch('brush', { ...useEditorStore.getState().toolOptions, brushSize: size, brushTipId: null }, adjustment)?.brushSize : undefined;
      if (next !== undefined) resize(next);
    };
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => { onKey.current(event); };
    const release = () => { setAltHeld(false); setPanning(false); };
    const removals = [addCanvasKeyListener(window, 'keydown', listen, { capture: true }), addCanvasKeyListener(window, 'keyup', listen, { capture: true })];
    window.addEventListener('blur', release);
    return () => { removals.forEach((remove) => { remove(); }); window.removeEventListener('blur', release); };
  }, []);

  // The canvas zooms only for wheel turns on its own surface.
  useEffect(() => {
    const element = surface.current;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      host?.querySelector(':scope > [data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => element?.removeEventListener('wheel', wheel);
  }, [host, view.ready]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !view.ready) return;
    event.preventDefault();
    event.stopPropagation();
    if (live.current) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = local(event);
    pointer.current = at;
    live.current = { pointerId: event.pointerId, size, take: event.altKey, points: [(at.x - viewport.panX) / viewport.zoom, (at.y - viewport.panY) / viewport.zoom] };
    repaint();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    pointer.current = local(event);
    const held = live.current;
    if (held || event.buttons === 0) event.stopPropagation();
    if (held?.pointerId === event.pointerId) {
      const moves = event.nativeEvent.getCoalescedEvents();
      for (const move of moves.length ? moves : [event.nativeEvent]) {
        const at = local(move), x = (at.x - viewport.panX) / viewport.zoom, y = (at.y - viewport.panY) / viewport.zoom;
        if (Math.hypot(x - held.points.at(-2)!, y - held.points.at(-1)!) >= Math.max(1, held.size / 24)) held.points.push(x, y);
      }
    }
    repaint();
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const held = live.current;
    if (held?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    live.current = null;
    setHair(token, [...strokesRef.current, { points: held.points, size: held.size, take: held.take }]);
    repaint();
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.hairSize}</span>
        <span aria-hidden="true" className="numeric text-[11px] text-secondary">{size} px</span>
      </div>
      <Slider ariaLabel={COPY.hairSize} eased fineDrag kind="size" label={COPY.hairSize} max={BRUSH_SIZE_MAX} min={BRUSH_SIZE_MIN}
        onChange={resize} step={1} value={size} valueText={`${size} px`} />
      <p className="rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary">{instructions}</p>
      {host && view.ready ? createPortal(
        <div
          aria-label={instructions}
          className={`absolute inset-0 z-[9] touch-none overflow-hidden outline-none ${panning ? 'pointer-events-none' : ''}`}
          data-refine-edge-hair
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onDoubleClick={(event) => event.stopPropagation()}
          onLostPointerCapture={drop}
          onPointerCancel={drop}
          onPointerDown={onPointerDown}
          onPointerLeave={() => { if (!live.current) { pointer.current = null; repaint(); } }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          ref={surface}
          role="group"
          style={{ cursor: canvasCursor('cursor-crosshair', { tool: 'brush' }) ?? 'crosshair' }}
          tabIndex={0}
        >
          <canvas aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" ref={canvas} />
        </div>,
        host,
      ) : null}
    </div>
  );
}
