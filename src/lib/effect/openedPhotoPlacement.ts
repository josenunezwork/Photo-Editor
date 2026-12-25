import { canvasPointMoveOf, type PointMap } from '@/lib/document/canvasPointMoves';
import type { Size } from '@/model/types';
import type { Command } from '@/state/history';

const sameSize = (a: Size, b: Size) => a.w === b.w && a.h === b.h;

/**
 * Where a point of the opened photo lies in the document now: through every crop, turn, flip and resize still applied.
 * When a step in between did not say how it moved the picture, the whole photo is fitted into the canvas instead.
 */
export function openedPhotoPlacement(opened: Size, now: Size, applied: readonly Command[]): PointMap {
  const moves = applied.map(canvasPointMoveOf).filter((move) => move !== null);
  let size = opened;
  for (const move of moves) {
    if (!sameSize(move.from, size)) return fitted(opened, now);
    size = move.to;
  }
  return sameSize(size, now) ? (point) => moves.reduce((at, move) => move.forward(at), point) : fitted(opened, now);
}

function fitted(opened: Size, now: Size): PointMap {
  const scale = Math.min(now.w / opened.w, now.h / opened.h);
  const x = (now.w - opened.w * scale) / 2, y = (now.h - opened.h * scale) / 2;
  return (point) => ({ x: x + point.x * scale, y: y + point.y * scale });
}
