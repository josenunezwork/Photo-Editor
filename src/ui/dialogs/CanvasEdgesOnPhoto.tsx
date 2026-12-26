import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import type { FrameSides, FrameSize } from '@/lib/document/canvasFrame';
import type { TrimRect } from '@/lib/document/trimScan';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { cropGripPaths } from '@/ui/canvas/overlay/cropFramePainters';
import { PhotoPlate } from '@/ui/canvas/overlay/PhotoPlate';

import { anchorForGrip, dragCanvasEdge, edgeCanMove, gripUnder, type EdgeDragRules, type EdgeDragStart, type EdgeGrip } from './canvasEdgeDrag';
import { FrameOnPhoto, OnPhoto } from './PhotoFramePreview';
import { isOverCanvas, isPhotoSheetBackdrop } from './photoSheet';

/** How near the photo's own edge a dragged one is caught, in screen pixels. Alt lets go. */
const SNAP_PX = 6;
const PLATE_GAP = 16;
/** Room the plate needs before it flips to the pointer's other side. */
const PLATE_ROOM = { height: 40, width: 230 };

const GRIP_WAYS: Record<ReturnType<typeof cropGripPaths>[number]['grip'], EdgeGrip> = {
  e: { x: 1, y: 0 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, nw: { x: -1, y: -1 },
  s: { x: 0, y: 1 }, se: { x: 1, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
};

function gripCursor({ x, y }: EdgeGrip): string {
  const name = x && y ? (x === y ? 'nwse' : 'nesw') : x ? 'ew' : 'ns';
  return canvasCursor('cursor-crop-' + name, { tool: 'crop' }) ?? name + '-resize';
}

/** "+150 px on each side", for the edge in the hand. */
function sideText(grip: EdgeGrip, changes: FrameSides): string {
  const one = (px: number, pair: boolean) => `${px > 0 ? '+' : px < 0 ? '−' : ''}${Math.abs(px).toString()} px${pair ? ' each side' : ''}`;
  const across = grip.x ? one(grip.x > 0 ? changes.right : changes.left, changes.left !== 0 && changes.right !== 0) : null;
  const down = grip.y ? one(grip.y > 0 ? changes.bottom : changes.top, changes.top !== 0 && changes.bottom !== 0) : null;
  return across === down ? across ?? '' : [across, down].filter(Boolean).join(' · ');
}

interface CanvasEdgesProps {
  anchor: CanvasAnchor;
  changes: FrameSides;
  cuts: boolean;
  fill?: string;
  frame: TrimRect;
  photo: FrameSize;
  rules: Omit<EdgeDragRules, 'snap'>;
  /** The edge is where the hand put it. */
  onDrag: (next: { anchor: CanvasAnchor; size: FrameSize }) => void;
  /** An edge was let go; false when Escape put it back. */
  onDrop: (kept: boolean) => void;
  onGrab: () => void;
}

/**
 * The new canvas on the photo itself, with edges that can be pulled. The marks are drawn in the workspace, under the
 * dialog's clear backdrop, so the pointer is read off that backdrop and nothing here can reach the tool below.
 */
export function CanvasEdgesOnPhoto(props: CanvasEdgesProps) {
  const { anchor, changes, cuts, fill, frame, photo } = props;
  const live = useRef(props);
  useLayoutEffect(() => { live.current = props; });
  const [hovered, setHovered] = useState<EdgeGrip | null>(null);
  const [held, setHeld] = useState<{ at: { x: number; y: number }; grip: EdgeGrip } | null>(null);

  useEffect(() => {
    let drag: { from: { x: number; y: number }; grip: EdgeGrip; pointerId: number; start: EdgeDragStart } | null = null;
    let shown: EdgeGrip | null = null;
    const onCanvas = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
    const inWorkspace = (event: MouseEvent) => {
      const box = globalThis.document.getElementById('canvas-workspace')!.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    /** A point of the photo, which stays true if the view moves under the drag. */
    const onPhoto = (at: { x: number; y: number }) => {
      const { panX, panY, zoom } = useEditorStore.getState().viewport;
      return { x: (at.x - panX) / zoom, y: (at.y - panY) / zoom };
    };
    const gripAt = (event: MouseEvent) => {
      const { anchor: held, changes: sides, frame: rect } = live.current;
      const { panX, panY, zoom } = useEditorStore.getState().viewport;
      return gripUnder(inWorkspace(event),
        { height: rect.height * zoom, left: panX + rect.x * zoom, top: panY + rect.y * zoom, width: rect.width * zoom },
        ({ x, y }) => (!x || edgeCanMove('x', x, held, sides)) && (!y || edgeCanMove('y', y, held, sides)));
    };
    const hover = (grip: EdgeGrip | null) => {
      if (grip?.x === shown?.x && grip?.y === shown?.y) return;
      shown = grip;
      setHovered(grip);
    };
    const press = (event: PointerEvent) => {
      if (!onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const grip = event.button === 0 && event.isPrimary && !drag ? gripAt(event) : null;
      if (!grip) return;
      // A figure still being typed is taken first, so the edge starts from the size on screen.
      const field = globalThis.document.activeElement;
      if (field instanceof HTMLInputElement) flushSync(() => field.blur());
      const { anchor: from, frame: rect, photo: source } = live.current;
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
      drag = {
        from: onPhoto(inWorkspace(event)), grip, pointerId: event.pointerId,
        start: { anchor: from, photo: source, size: { height: rect.height, width: rect.width } },
      };
      live.current.onGrab();
      setHeld({ at: inWorkspace(event), grip });
    };
    const move = (event: PointerEvent) => {
      if (!drag) {
        const grip = onCanvas(event) ? gripAt(event) : null;
        hover(grip);
        if (isPhotoSheetBackdrop(event.target)) event.target.style.cursor = grip ? gripCursor(grip) : '';
        return;
      }
      if (event.pointerId !== drag.pointerId) return;
      const at = inWorkspace(event);
      const now = onPhoto(at);
      const { rules } = live.current;
      const next = dragCanvasEdge(drag.start, drag.grip,
        { x: (now.x - drag.from.x) * drag.grip.x, y: (now.y - drag.from.y) * drag.grip.y },
        { ...rules, keepShape: rules.keepShape || event.shiftKey, snap: event.altKey ? 0 : SNAP_PX / useEditorStore.getState().viewport.zoom });
      live.current.onDrag(next);
      setHeld({ at, grip: drag.grip });
    };
    const drop = (kept: boolean) => {
      if (!drag) return;
      drag = null;
      setHeld(null);
      live.current.onDrop(kept);
    };
    const release = (event: PointerEvent) => { if (event.pointerId === drag?.pointerId) drop(true); };
    const cancel = (event: PointerEvent) => { if (event.pointerId === drag?.pointerId) drop(false); };
    // Ahead of the dialog, whose own Escape would close it and lose every other setting.
    const escape = (event: KeyboardEvent) => {
      if (!drag || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      drop(false);
    };
    // Keeps focus, and any number being typed, in the sheet.
    const keepFocus = (event: MouseEvent) => { if (onCanvas(event)) event.preventDefault(); };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);

  const active = held?.grip ?? hovered;
  // Sides that move together light together.
  const moves = active && anchorForGrip(anchor, active);
  const pairedX = moves === 'center' || moves === 'top' || moves === 'bottom';
  const pairedY = moves === 'center' || moves === 'left' || moves === 'right';
  const isLit = (way: EdgeGrip) => active !== null
    && Boolean(way.x) === Boolean(active.x) && Boolean(way.y) === Boolean(active.y)
    && (way.x === active.x || pairedX) && (way.y === active.y || pairedY);
  const ink = cuts ? 'var(--warn)' : 'var(--canvas-ink)';

  return (
    <>
      <FrameOnPhoto cuts={cuts} fill={fill} frame={frame} photo={photo} />
      <OnPhoto>
        {(place) => {
          const { height, left, top, width } = place(frame) as { height: number; left: number; top: number; width: number };
          return (
            <>
              <svg className="absolute inset-0 h-full w-full animate-fade-in" data-canvas-edge-grips fill="none" strokeLinecap="square">
                {cropGripPaths({ h: height, w: width, x: left, y: top }).map(({ grip, points }) => {
                  const way = GRIP_WAYS[grip];
                  if ((way.x && !edgeCanMove('x', way.x, anchor, changes)) || (way.y && !edgeCanMove('y', way.y, anchor, changes))) return null;
                  const weight = isLit(way) ? (held ? 7 : 6) : 3;
                  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
                  return (
                    <g key={grip}>
                      <polyline points={line} style={{ stroke: 'var(--canvas-ink-casing)', strokeWidth: weight + 2, transition: 'stroke-width var(--mo-hover) var(--ease-out)' }} />
                      <polyline points={line} style={{ stroke: ink, strokeWidth: weight, transition: 'stroke-width var(--mo-hover) var(--ease-out)' }} />
                    </g>
                  );
                })}
              </svg>
              {held ? <DragPlate at={held.at} hint={sideText(held.grip, changes)} text={dimensionText(frame.width, frame.height)} /> : null}
            </>
          );
        }}
      </OnPhoto>
    </>
  );
}

function DragPlate({ at, hint, text }: { at: { x: number; y: number }; hint: string; text: string }) {
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const flipX = at.x + PLATE_ROOM.width > canvasSize.width;
  const flipY = at.y + PLATE_ROOM.height > canvasSize.height;
  return (
    <PhotoPlate
      className="absolute left-0 top-0"
      hint={hint}
      style={{ transform: `translate(${Math.round(at.x + (flipX ? -PLATE_GAP : PLATE_GAP)).toString()}px, ${Math.round(at.y + (flipY ? -PLATE_GAP : PLATE_GAP)).toString()}px)${flipX ? ' translateX(-100%)' : ''}${flipY ? ' translateY(-100%)' : ''}` }}
      text={text}
    />
  );
}
