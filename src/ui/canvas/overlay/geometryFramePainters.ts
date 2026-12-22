/**
 * Canvas-2D painters for the Crop frame and the shared dark casing under tool outlines.
 * Everything takes screen-space geometry, so nothing here reads the viewport or the store.
 */

import type { LocalPoint, RectDragKind } from '@/ui/canvas/geometry/rectTransform';
import { inkCasing, type CanvasInk } from './canvasInk';

export interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Drawn under every light or coloured outline, so it reads on a white product shot and on a dark one. */
const FRAME_CASING = 'rgba(14,14,16,0.6)';
const FRAME_INK = '#ffffff';
const HORIZON_INK = '#ffd60a';
const GRIP_LENGTH = 18;
/** Below this side length the middle grips would touch the corner ones, so only the corners are drawn. */
const MIDDLE_GRIP_MIN_SIDE = 72;

/** What the crop drops: dark at rest so the result reads as finished, lighter in a drag so it can be recovered by eye. */
export function cropShadeFill(dragging: boolean): string {
  return dragging ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.62)';
}

type CropGridMode = 'rest' | 'dragging' | 'turning';

/** Thirds to place the subject by, barely there at rest; a finer grid while the photo turns, to level its edges against. */
export function drawCropGrid(context: CanvasRenderingContext2D, box: ScreenBox, mode: CropGridMode): void {
  const parts = mode === 'turning' ? 9 : 3;
  context.save();
  context.setLineDash([]);
  context.lineWidth = 1;
  context.strokeStyle = mode === 'rest' ? 'rgba(236,236,240,0.22)' : mode === 'dragging' ? 'rgba(236,236,240,0.55)' : 'rgba(236,236,240,0.4)';
  context.beginPath();
  for (let part = 1; part < parts; part += 1) {
    const x = box.x + (box.w * part) / parts;
    const y = box.y + (box.h * part) / parts;
    context.moveTo(x, box.y);
    context.lineTo(x, box.y + box.h);
    context.moveTo(box.x, y);
    context.lineTo(box.x + box.w, y);
  }
  context.stroke();
  context.restore();
}

type CropGrip = Exclude<RectDragKind, 'draw' | 'move'>;

/** The polylines that mark the crop handles: an L on each corner, a bar on the middle of each side. */
export function cropGripPaths(box: ScreenBox): { grip: CropGrip; points: LocalPoint[] }[] {
  const { x, y, w, h } = box;
  const right = x + w;
  const bottom = y + h;
  const across = Math.min(GRIP_LENGTH, w / 3);
  const down = Math.min(GRIP_LENGTH, h / 3);
  const paths: { grip: CropGrip; points: LocalPoint[] }[] = [
    { grip: 'nw', points: [{ x, y: y + down }, { x, y }, { x: x + across, y }] },
    { grip: 'ne', points: [{ x: right - across, y }, { x: right, y }, { x: right, y: y + down }] },
    { grip: 'se', points: [{ x: right, y: bottom - down }, { x: right, y: bottom }, { x: right - across, y: bottom }] },
    { grip: 'sw', points: [{ x: x + across, y: bottom }, { x, y: bottom }, { x, y: bottom - down }] },
  ];
  if (w >= MIDDLE_GRIP_MIN_SIDE) {
    const from = x + w / 2 - GRIP_LENGTH / 2;
    const to = from + GRIP_LENGTH;
    paths.push({ grip: 'n', points: [{ x: from, y }, { x: to, y }] }, { grip: 's', points: [{ x: from, y: bottom }, { x: to, y: bottom }] });
  }
  if (h >= MIDDLE_GRIP_MIN_SIDE) {
    const from = y + h / 2 - GRIP_LENGTH / 2;
    const to = from + GRIP_LENGTH;
    paths.push({ grip: 'e', points: [{ x: right, y: from }, { x: right, y: to }] }, { grip: 'w', points: [{ x, y: from }, { x, y: to }] });
  }
  return paths;
}

function tracePath(context: CanvasRenderingContext2D, points: readonly LocalPoint[]): void {
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
  });
}

/** The crop box: a white line in a dark casing with a grip on every handle. The held grip is heavier. */
export function drawCropFrame(context: CanvasRenderingContext2D, box: ScreenBox, held: RectDragKind | null): void {
  context.save();
  context.setLineDash([]);
  context.lineCap = 'butt';
  context.lineJoin = 'miter';
  context.strokeStyle = FRAME_CASING;
  context.lineWidth = 3;
  context.strokeRect(box.x, box.y, box.w, box.h);
  context.strokeStyle = FRAME_INK;
  context.lineWidth = 1;
  context.strokeRect(box.x, box.y, box.w, box.h);
  context.lineCap = 'square';
  for (const { grip, points } of cropGripPaths(box)) {
    const width = grip === held ? 5 : 3;
    tracePath(context, points);
    context.strokeStyle = FRAME_CASING;
    context.lineWidth = width + 2;
    context.stroke();
    context.strokeStyle = FRAME_INK;
    context.lineWidth = width;
    context.stroke();
  }
  context.restore();
}

/** The line drawn along a horizon, with a dot on each end so a short one is still easy to aim. */
export function drawHorizonLine(context: CanvasRenderingContext2D, start: LocalPoint, end: LocalPoint): void {
  context.save();
  context.setLineDash([]);
  tracePath(context, [start, end]);
  context.strokeStyle = FRAME_CASING;
  context.lineWidth = 4;
  context.stroke();
  context.strokeStyle = HORIZON_INK;
  context.lineWidth = 2;
  context.stroke();
  for (const point of [start, end]) {
    context.beginPath();
    context.arc(point.x, point.y, 4, 0, Math.PI * 2);
    context.fillStyle = HORIZON_INK;
    context.fill();
    context.strokeStyle = FRAME_CASING;
    context.lineWidth = 1;
    context.stroke();
  }
  context.restore();
}

/** The line a Gradient drag is drawing, with a ring at each end; the HTML handles take its place on release. */
export function drawGradientLine(context: CanvasRenderingContext2D, start: LocalPoint, end: LocalPoint, canvasInk: CanvasInk): void {
  const casing = inkCasing(canvasInk, 0.6);
  context.save();
  context.setLineDash([]);
  tracePath(context, [start, end]);
  context.strokeStyle = casing;
  context.lineWidth = 3;
  context.stroke();
  context.strokeStyle = canvasInk.ink;
  context.lineWidth = 1.25;
  context.stroke();
  for (const point of [start, end]) {
    context.beginPath();
    context.arc(point.x, point.y, 6, 0, Math.PI * 2);
    context.strokeStyle = casing;
    context.lineWidth = 4;
    context.stroke();
    context.strokeStyle = canvasInk.ink;
    context.lineWidth = 2;
    context.stroke();
  }
  context.restore();
}
