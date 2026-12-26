import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { textPathNearestStart, textPathStartHandle } from '@/lib/text/textBend';
import { flattenVectorPath } from '@/lib/vector/vector';
import { findLayerById, type TextBend, type TextBendStyle } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { createOneStepLayerEdit } from '@/ui/layout/oneStepLayerEdit';

import { HANDLE_ACTIVE_FILL, HANDLE_EDGE, HANDLE_FILL } from './canvasInk';

/** How far a pull goes from straight to the most bend. This and the next three are pixels of the screen. */
const WHOLE_PULL = 160;
/** How far above the words the grip stands. */
const GAP = 22;
/** How far from a path, on the side without letters. */
const BELOW = 12;
/** How near the grip may come to the canvas's edge when the words stand at the top. */
const INSET = 14;

/** A piece of the line the words follow, which tells this grip from the round ones that turn a layer. */
const LINES: Readonly<Record<TextBendStyle, string>> = { arc: 'M-11 5Q0 -5 11 5', circle: 'M-11 5Q0 -5 11 5', wave: 'M-13 0Q-6.5 -8 0 0T13 0' };

const within = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

/**
 * The grip on the photo while the Text tool is on a text layer. Above straight or bent words it is pulled up or down to
 * bend them. Words on a path have it on the path, and it moves them along it. One pull is one step of History, and
 * Escape during it gives back what was there before.
 */
export function TextBendHandle({ layerId, runEdit }: {
  layerId: string;
  /** Refuses the edit, with a word why, while words are being typed on the photo. */
  runEdit: (edit: () => void) => void;
}) {
  const layer = useEditorStore((state) => findLayerById(state.document?.layers, layerId));
  const viewport = useEditorStore((state) => state.viewport);
  /** `up` is how far the pointer has gone up since the press. */
  const [pull, setPull] = useState<{ readonly pointerId: number; readonly y: number; readonly amount: number; readonly up: number } | null>(null);
  const [, setLayoutTick] = useState(0);
  const edit = useRef<ReturnType<typeof createOneStepLayerEdit> | null>(null);
  const isHeld = pull !== null;
  const workspace = globalThis.document.getElementById('canvas-workspace');
  const canvas = workspace?.querySelector('canvas');
  useEffect(() => () => edit.current?.end(), []);
  useEffect(() => (isHeld ? addCanvasKeyListener(window, 'keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    edit.current?.cancel();
    setPull(null);
  }, { capture: true }) : undefined), [isHeld]);
  useEffect(() => {
    if (!workspace || !canvas || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setLayoutTick((tick) => tick + 1));
    observer.observe(workspace);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvas, workspace]);
  if (!layer?.text || !layer.visible || !workspace || !canvas) return null;

  const { text } = layer, { bend } = text;
  const path = bend?.style === 'path' ? bend : null;
  // Straight words pulled from here follow an arc; the Bend menu has the other ways.
  const curve = bend && bend.style !== 'path' ? bend : { amount: 0, style: 'arc' as const };
  const workspaceBox = workspace.getBoundingClientRect(), canvasBox = canvas.getBoundingClientRect();
  const onScreen = ({ x, y }: Point): Point => ({
    x: canvasBox.left - workspaceBox.left + viewport.panX + x * viewport.zoom,
    y: canvasBox.top - workspaceBox.top + viewport.panY + y * viewport.zoom,
  });
  const spot = (): Point | null => {
    if (!path) {
      const box = layerContentBounds(layer), top = onScreen({ x: box.x + box.w / 2, y: box.y });
      return { x: top.x, y: Math.max(INSET, top.y - GAP) - (pull?.up ?? 0) };
    }
    const place = textPathStartHandle(path, text);
    const on = place && trySourceToDocumentPoint(layer, place);
    const under = place && trySourceToDocumentPoint(layer, { x: place.x - Math.sin(place.angle), y: place.y + Math.cos(place.angle) });
    if (!on || !under) return null;
    const from = onScreen(on), to = onScreen(under), far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: from.x + (to.x - from.x) / far * BELOW, y: from.y + (to.y - from.y) / far * BELOW };
  };
  const at = spot();
  if (!at) return null;
  const line = path ? flattenVectorPath(path.path, 0.5).map(({ closed, points }) => {
    const seen = points.flatMap(({ x, y }) => trySourceToDocumentPoint(layer, { x: text.x + x, y: text.y + y }) ?? []).map(onScreen);
    return seen.length > 1 ? `M${seen.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}${closed ? 'Z' : ''}` : '';
  }).join('') : '';

  const set = (next: TextBend) => runEdit(() => (edit.current ??= createOneStepLayerEdit()).text(layerId, 'bend', { bend: next }));
  const setAmount = (value: number) => {
    const amount = Math.round(within(value, -100, 100));
    if (amount !== curve.amount) set({ style: curve.style, amount });
  };
  const setStart = (value: number) => {
    const start = Math.round(within(value, 0, 1) * 1000) / 1000;
    if (path && start !== path.start) set({ ...path, start });
  };
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setPull({ amount: curve.amount, pointerId: event.pointerId, up: 0, y: event.clientY });
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (pull?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    if (path) {
      const under = tryDocumentToSourcePoint(layer, { x: (event.clientX - canvasBox.left - viewport.panX) / viewport.zoom, y: (event.clientY - canvasBox.top - viewport.panY) / viewport.zoom });
      if (under) setStart(textPathNearestStart(path, text, under));
      return;
    }
    const up = pull.y - event.clientY;
    setPull({ ...pull, up });
    setAmount(pull.amount + (up / WHOLE_PULL) * 100);
  };
  const onLetGo = (event: PointerEvent<HTMLButtonElement>) => {
    if (pull?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    setPull(null);
    edit.current?.end();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const way = { ArrowDown: -1, ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? way * 10 : way;
    if (path) setStart(path.start + step / 100); else setAmount(curve.amount + step);
    edit.current?.end();
  };

  return createPortal(
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {line ? (
        <svg aria-hidden="true" className="absolute inset-0 h-full w-full" fill="none" strokeDasharray="4 4" style={{ opacity: isHeld ? 0.85 : 0.45 }}>
          <path d={line} stroke="var(--canvas-ink-casing)" strokeWidth={2.5} />
          <path d={line} stroke="var(--canvas-ink)" />
        </svg>
      ) : null}
      <button
        aria-label={path ? 'Place on path' : 'Bend'}
        aria-orientation={path ? 'horizontal' : 'vertical'}
        aria-valuemax={100}
        aria-valuemin={path ? 0 : -100}
        aria-valuenow={Math.round(path ? path.start * 100 : curve.amount)}
        className={`focus-ring pointer-events-auto absolute h-6 w-8 -translate-x-1/2 -translate-y-1/2 touch-none rounded ${path ? 'cursor-grab active:cursor-grabbing' : 'cursor-ns-resize'}`}
        onDoubleClick={() => { if (!path) { setAmount(0); edit.current?.end(); } }}
        onKeyDown={onKeyDown}
        onLostPointerCapture={onLetGo}
        onPointerCancel={onLetGo}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onLetGo}
        role="slider"
        style={{ left: at.x, top: at.y }}
        title={path ? 'Drag to move the words along the path' : 'Drag up or down to bend the words. Double-click for straight'}
        type="button"
      >
        <svg aria-hidden="true" className="h-full w-full overflow-visible" fill="none" strokeLinecap="round" viewBox="-16 -12 32 24">
          {path ? null : (
            <g transform={curve.amount < 0 ? 'scale(1 -1)' : undefined}>
              <path d={LINES[curve.style]} stroke={HANDLE_EDGE} strokeWidth={4} />
              <path d={LINES[curve.style]} stroke={HANDLE_FILL} strokeWidth={2} />
            </g>
          )}
          <circle fill={isHeld ? HANDLE_ACTIVE_FILL : HANDLE_FILL} r={5} stroke={isHeld ? HANDLE_FILL : HANDLE_EDGE} strokeWidth={isHeld ? 2 : 1} />
        </svg>
      </button>
    </div>,
    workspace,
  );
}
