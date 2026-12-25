import { emptyPhotoFrames, isPhotoFrame, photoFrameAt, photoFrameBox } from '@/lib/layer/photoFrame';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { inkAlpha, type CanvasInk } from './canvasInk';
import { READOUT } from './markPainters';
import { strokeDocumentPolylines, vectorPolylinesInDocumentSpace, type OverlayPolyline } from './overlayPainters';

const HINT = 'Drop a photo';
/** A gray that shows on a white frame and on a dark one: the frame's own color is the person's. */
const EMPTY = { wash: 'rgba(120,120,132,0.14)', ink: 'rgba(110,110,122,0.95)' } as const;
/** Under this on screen a frame has no room for the words, and under half of it none for the picture either. */
const ROOM_FOR_WORDS_PX = 112;

function tracePolylines(context: CanvasRenderingContext2D, toScreen: (point: LocalPoint) => LocalPoint, polylines: readonly OverlayPolyline[]): void {
  context.beginPath();
  for (const { points } of polylines) {
    points.forEach((point, index) => {
      const at = toScreen(point);
      if (index === 0) context.moveTo(at.x, at.y);
      else context.lineTo(at.x, at.y);
    });
    context.closePath();
  }
}

function fillPolylines(context: CanvasRenderingContext2D, toScreen: (point: LocalPoint) => LocalPoint, polylines: readonly OverlayPolyline[], color: string): void {
  tracePolylines(context, toScreen, polylines);
  context.fillStyle = color;
  context.fill();
}

/** Keeps what is drawn next off the frames that lie over this one. */
function clipOutFramesAbove(context: CanvasRenderingContext2D, toScreen: (point: LocalPoint) => LocalPoint, document: Document, frame: Layer): void {
  for (const above of document.layers.slice(document.layers.indexOf(frame) + 1)) {
    if (!isPhotoFrame(above) || !above.visible) continue;
    tracePolylines(context, toScreen, vectorPolylinesInDocumentSpace(above, above.vector!));
    context.rect(0, 0, context.canvas.width, context.canvas.height);
    context.clip('evenodd');
  }
}

/** A picture: a frame, a hill and a sun, `side` wide round `at`. */
function drawPictureGlyph(context: CanvasRenderingContext2D, at: LocalPoint, side: number): void {
  const unit = side / 16;
  const x = (value: number) => at.x + (value - 8) * unit, y = (value: number) => at.y + (value - 8) * unit;
  context.lineWidth = Math.max(1.5, unit * 1.25);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = EMPTY.ink;
  context.beginPath();
  context.roundRect(x(1.5), y(2.5), unit * 13, unit * 11, unit * 2);
  context.moveTo(x(2.5), y(12));
  context.lineTo(x(6), y(8));
  context.lineTo(x(8.5), y(10.5));
  context.lineTo(x(10.5), y(8.5));
  context.lineTo(x(13.5), y(11.5));
  context.stroke();
  context.beginPath();
  context.arc(x(10.5), y(5.75), unit * 1.1, 0, Math.PI * 2);
  context.fillStyle = EMPTY.ink;
  context.fill();
}

/**
 * What the empty frames are for, and the frame a dragged photo would land in. Drawn over the photo and never into it: a
 * picture exported with an empty frame shows the frame's own color there.
 */
export function drawPhotoFrames(
  context: CanvasRenderingContext2D, toScreen: (point: LocalPoint) => LocalPoint, document: Document, targetId: string | null, ink: CanvasInk,
): void {
  const empty = emptyPhotoFrames(document);
  const target = document.layers.find((layer) => layer.id === targetId);
  if (empty.length === 0 && !target?.vector) return;
  context.save();
  for (const frame of empty) {
    const lines = vectorPolylinesInDocumentSpace(frame, frame.vector!);
    const points = lines.flatMap((line) => line.points.map(toScreen));
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const room = Math.min(right - left, bottom - top);
    context.save();
    clipOutFramesAbove(context, toScreen, document, frame);
    fillPolylines(context, toScreen, lines, EMPTY.wash);
    const box = photoFrameBox(frame);
    if (room >= ROOM_FOR_WORDS_PX / 2 && photoFrameAt(document, { x: box.x + box.w / 2, y: box.y + box.h / 2 }) === frame) {
      const words = room >= ROOM_FOR_WORDS_PX;
      const middle = { x: (left + right) / 2, y: (top + bottom) / 2 - (words ? 10 : 0) };
      const side = Math.min(32, room * 0.4);
      drawPictureGlyph(context, middle, side);
      if (words) {
        context.font = READOUT.font;
        context.textAlign = 'center';
        context.textBaseline = 'top';
        context.fillText(HINT, middle.x, middle.y + side / 2 + 8);
      }
    }
    context.restore();
  }
  if (target?.vector) {
    const lines = vectorPolylinesInDocumentSpace(target, target.vector);
    fillPolylines(context, toScreen, lines, inkAlpha(ink.ink, 0.22));
    strokeDocumentPolylines(context, toScreen, lines, ink, { width: 3 });
  }
  context.restore();
}

