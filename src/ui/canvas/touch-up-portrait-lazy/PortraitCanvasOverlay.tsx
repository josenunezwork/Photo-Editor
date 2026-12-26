import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { isOverCanvas, isPhotoSheetBackdrop, photoPointAt } from '@/ui/dialogs/photoSheet';

import type { Spot } from './portraitSpots';

interface PortraitCanvasOverlayProps {
  readonly spots: readonly Spot[];
  readonly leftOut: ReadonlySet<string>;
  /** Half the width of what a line under an eye covers, in the photo's pixels. */
  readonly lineReach: number;
  readonly onPress: (at: Point, spot: Spot | null) => void;
  readonly onLine: (line: readonly Point[]) => void;
}

/** A ring is never smaller than this on screen, and a press this far beside it still means it. */
const LEAST_RING_PX = 9, BESIDE_PX = 4;
/** A press that moves this far draws a line. */
const DRAWS_PX = 5;

const workspaceBox = (): DOMRect | undefined => globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect();
const ringOf = ({ radius }: Spot, zoom: number): number => Math.max(LEAST_RING_PX, radius * zoom + 2);

/**
 * The spots as rings on the photo, there while the pointer is over it, so that beside it the photo is seen as it will be.
 * A press on the photo is a click on a spot or, once it moves, a line under an eye.
 */
export function PortraitCanvasOverlay(props: PortraitCanvasOverlayProps) {
  const { leftOut, lineReach, spots } = props;
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const [box, setBox] = useState(workspaceBox);
  const [isOver, setIsOver] = useState(false);
  const [pointed, setPointed] = useState<string | null>(null);
  const [line, setLine] = useState<readonly Point[] | null>(null);
  const surface = useRef<HTMLDivElement>(null), live = useRef(props);
  useLayoutEffect(() => { live.current = props; });

  useEffect(() => {
    const update = () => setBox(workspaceBox());
    update();
    const workspace = globalThis.document.getElementById('canvas-workspace');
    const observer = workspace && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (workspace) observer?.observe(workspace);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    let press: { readonly pointerId: number; readonly x: number; readonly y: number; readonly line: Point[]; isLine: boolean } | null = null;

    const onCanvas = (event: MouseEvent) => (event.target === surface.current || isPhotoSheetBackdrop(event.target)) && isOverCanvas(event.clientX, event.clientY);
    const spotAt = (at: Point): Spot | null => {
      const { viewport: { zoom: scale } } = useEditorStore.getState();
      const [near] = live.current.spots.map((spot) => ({ away: Math.hypot(spot.x - at.x, spot.y - at.y) * scale - ringOf(spot, scale), spot }))
        .filter(({ away }) => away <= BESIDE_PX).sort((a, b) => a.away - b.away);
      return near?.spot ?? null;
    };
    const letGo = () => { press = null; setLine(null); };

    const down = (event: PointerEvent) => {
      if (!onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const at = photoPointAt(event.clientX, event.clientY);
      if (press || !at || event.button !== 0 || !event.isPrimary) return;
      press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, line: [at], isLine: false };
    };
    const move = (event: PointerEvent) => {
      const at = photoPointAt(event.clientX, event.clientY), isHere = press !== null || onCanvas(event);
      setIsOver(isHere);
      if (!press) { setPointed(isHere && at ? spotAt(at)?.id ?? null : null); return; }
      if (event.pointerId !== press.pointerId) return;
      if (event.buttons === 0) { letGo(); return; }
      event.preventDefault();
      if (!press.isLine && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAWS_PX) return;
      press.isLine = true;
      if (at) press.line.push(at);
      setLine([...press.line]);
    };
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      const { isLine, line: drawn } = press, [at] = drawn as [Point];
      letGo();
      if (!isLine) live.current.onPress(at, spotAt(at)); else if (drawn.length > 1) live.current.onLine(drawn);
    };
    const leave = () => { if (!press) { setIsOver(false); setPointed(null); } };
    // Ahead of the window, whose own Escape would close it: only the line is given up.
    const escape = (event: KeyboardEvent) => {
      if (!press || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      letGo();
    };
    const keepFocus = (event: MouseEvent) => { if (onCanvas(event)) event.preventDefault(); };
    const zoomPhoto = (event: WheelEvent) => {
      if (!onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', letGo, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('wheel', zoomPhoto, { capture: true, passive: false });
    globalThis.document.documentElement.addEventListener('pointerleave', leave);
    const stopEscape = addCanvasKeyListener(window, 'keydown', escape, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', letGo, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('wheel', zoomPhoto, true);
      globalThis.document.documentElement.removeEventListener('pointerleave', leave);
      stopEscape();
    };
  }, []);

  if (!box || box.width <= 0 || box.height <= 0) return null;
  return createPortal(
    <div
      aria-hidden="true"
      className={`pointer-events-auto fixed z-dialog touch-none select-none overflow-hidden ${pointed ? 'cursor-pointer' : 'cursor-crosshair'}`}
      data-touch-up-canvas=""
      ref={surface}
      style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
    >
      <svg className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
        {isOver && !line ? spots.map((spot) => {
          const isOut = leftOut.has(spot.id), isPointed = spot.id === pointed, ring = { cx: spot.x * zoom + panX, cy: spot.y * zoom + panY, r: ringOf(spot, zoom) };
          return <g data-touch-up-ring={isOut ? 'left-out' : 'kept'} key={spot.id} opacity={isOut ? 0.7 : 1}>
            <circle {...ring} stroke="var(--canvas-ink-casing)" strokeWidth={isPointed ? 3.5 : 2.5} />
            <circle {...ring} stroke="var(--canvas-ink)" strokeDasharray={isOut ? '2 3' : undefined} strokeWidth={isPointed ? 2 : 1.25} />
          </g>;
        }) : null}
        {line ? <polyline points={line.map(({ x, y }) => `${(x * zoom + panX).toFixed(1)},${(y * zoom + panY).toFixed(1)}`).join(' ')} stroke="var(--canvas-ink)"
          strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.4} strokeWidth={Math.max(6, 2 * lineReach * zoom)} /> : null}
      </svg>
    </div>,
    globalThis.document.body,
  );
}
