/**
 * Canvas-2D painters for the Crop frame: its shade, grid, grips and the line drawn along a horizon to straighten the photo.
 * Everything but the shade takes screen-space geometry, and nothing here reads the store.
 */

import type { CropOverlay } from '@/tools/cropSession';
import type { RectShape } from '@/model/Selection';
import { clampRectToDocument, rectHasArea, type LocalPoint, type RectDragKind } from '@/ui/canvas/geometry/rectTransform';
import { readCanvasInk } from './canvasInk';
import { crisp } from './markPainters';
import type { OverlayPaintFrame } from './overlayPaintFrame';

export interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Drawn under every light or coloured outline, so it reads on a white product shot and on a dark one. */
const FRAME_CASING = 'rgba(14,14,16,0.6)';
const FRAME_INK = '#ffffff';
const GRIP_LENGTH = 18;
/** Odd, so a grip covers whole pixels round the frame's centre line. */
const GRIP_WIDTH = { rest: 3, hover: 7, held: 9 } as const;
/** Below this side length the middle grips would touch the corner ones, so only the corners are drawn. */
const MIDDLE_GRIP_MIN_SIDE = 72;

/**
 * What the crop drops sinks into the ground round the photo, dark or light with the appearance: deep at rest so the result
 * reads as finished, thinner in a drag so it can be recovered by eye.
 */
function cropShadeFill(dragging: boolean): string {
  if (readCanvasInk().light) return dragging ? 'rgba(196,196,196,0.56)' : 'rgba(196,196,196,0.8)';
  return dragging ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.62)';
}

type CropGridMode = 'rest' | 'dragging' | 'turning';

/** Where the straight overlays cut the box, as shares of each side. */
const evenCuts = (parts: number): number[] => Array.from({ length: parts - 1 }, (_, index) => (index + 1) / parts);
const GOLDEN_CUT = (3 - Math.sqrt(5)) / 2;
const OVERLAY_CUTS: Record<Exclude<CropOverlay, 'diagonal'>, readonly number[]> = {
  golden: [GOLDEN_CUT, 1 - GOLDEN_CUT], grid: evenCuts(6), none: [], thirds: evenCuts(3),
};
const TURNING_CUTS = evenCuts(9);

/**
 * The chosen lines to place the subject by, barely there at rest. While the photo turns it is always a finer grid, even
 * with the lines off: that is what its edges are levelled against.
 */
export function drawCropGrid(context: CanvasRenderingContext2D, box: ScreenBox, mode: CropGridMode, overlay: CropOverlay = 'thirds'): void {
  context.save();
  context.setLineDash([]);
  context.beginPath();
  const diagonal = mode !== 'turning' && overlay === 'diagonal';
  if (diagonal) {
    // One line at 45 degrees into the box from each corner, as far as the short side lets it go.
    const reach = Math.min(box.w, box.h);
    for (const [x, across] of [[box.x, 1], [box.x + box.w, -1]] as const) {
      for (const [y, down] of [[box.y, 1], [box.y + box.h, -1]] as const) {
        context.moveTo(x, y);
        context.lineTo(x + across * reach, y + down * reach);
      }
    }
  }
  for (const cut of diagonal ? [] : mode === 'turning' ? TURNING_CUTS : OVERLAY_CUTS[overlay as Exclude<CropOverlay, 'diagonal'>]) {
    const x = crisp(box.x + box.w * cut);
    const y = crisp(box.y + box.h * cut);
    context.moveTo(x, box.y);
    context.lineTo(x, box.y + box.h);
    context.moveTo(box.x, y);
    context.lineTo(box.x + box.w, y);
  }
  const light = mode === 'rest' ? 0.24 : mode === 'dragging' ? 0.62 : 0.42;
  // A soft dark edge under the light line, so the lines read on a white product shot too.
  context.lineWidth = 3;
  context.strokeStyle = `rgba(14,14,16,${light * 0.2})`;
  context.stroke();
  context.lineWidth = 1;
  context.strokeStyle = `rgba(236,236,240,${light})`;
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

/** The crop box: a white line in a dark casing with a grip on every handle, heavier under the pointer and again when held. */
export function drawCropFrame(context: CanvasRenderingContext2D, crop: ScreenBox, held: RectDragKind | null, hovered: RectDragKind | null = null): void {
  // Whole pixels, so the hairline is one crisp row at 1x.
  const left = crisp(crop.x);
  const top = crisp(crop.y);
  const box = { x: left, y: top, w: crisp(crop.x + crop.w) - left, h: crisp(crop.y + crop.h) - top };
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
    const width = grip === held ? GRIP_WIDTH.held : grip === hovered ? GRIP_WIDTH.hover : GRIP_WIDTH.rest;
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
  context.strokeStyle = FRAME_INK;
  context.lineWidth = 2;
  context.stroke();
  for (const point of [start, end]) {
    context.beginPath();
    context.arc(point.x, point.y, 4, 0, Math.PI * 2);
    context.fillStyle = FRAME_INK;
    context.fill();
    context.strokeStyle = FRAME_CASING;
    context.lineWidth = 1;
    context.stroke();
  }
  context.restore();
}

export function drawCropShield({ context, document, viewport, toScreen }: OverlayPaintFrame, rect: RectShape, dragging: boolean): void {
  if (!document) {
    return;
  }

  const crop = clampRectToDocument(rect, document);

  if (!rectHasArea(crop)) {
    return;
  }

  const documentOrigin = toScreen({ x: 0, y: 0 });
  const documentWidth = document.width * viewport.zoom;
  const documentHeight = document.height * viewport.zoom;
  const cropOrigin = toScreen({ x: crop.x, y: crop.y });
  const cropWidth = crop.w * viewport.zoom;
  const cropHeight = crop.h * viewport.zoom;

  context.save();
  context.fillStyle = cropShadeFill(dragging);
  context.beginPath();
  context.rect(documentOrigin.x, documentOrigin.y, documentWidth, documentHeight);
  context.rect(cropOrigin.x, cropOrigin.y, cropWidth, cropHeight);
  context.fill('evenodd');
  context.restore();
}
