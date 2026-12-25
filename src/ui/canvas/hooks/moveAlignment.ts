/** The layer-to-layer half of a Move drag's snapping. Ruler guides are read, never changed, here. */
import type { ContentBox } from '@/lib/layer/layerContentBounds';
import { heldSnapGaps, heldSnapLines, nearestPull, type SnapGap, type SnapLine } from '@/lib/layer/layerSnapLines';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import type { Guide } from '@/model/Guide';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { moveSnapLines, moveTargetVisibleBounds, stillLayerBoxes } from './gestureGeometry';
import type { MoveSession } from './interactionTypes';

interface MoveAlignmentInput {
  /** The guides that may already have caught the drag; empty while guide snapping is off. */
  readonly guides: readonly Guide[];
  readonly lockX: boolean;
  readonly lockY: boolean;
  readonly snaps: boolean;
  readonly zoom: number;
}

function guideHolds(box: ContentBox, guides: readonly Guide[], axis: 'x' | 'y'): boolean {
  const start = box[axis];
  const size = axis === 'x' ? box.w : box.h;
  return guides.some((guide) => (guide.orientation === 'vertical') === (axis === 'x')
    && [start, start + size / 2, start + size].some((edge) => Math.abs(edge - guide.position) <= 0.5));
}

/** Whether the keys held let a Move drag snap. Option held at the press makes a copy, so there it is Command or Control alone that lets go. */
export function moveDragSnaps(move: MoveSession, keys: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean }): boolean {
  return !(keys.altKey && !move.copies) && (move.commandPressed || !(keys.ctrlKey || keys.metaKey));
}

/** Where the layer would be under the pointer, before anything snaps. */
export function moveDragTravel(move: MoveSession, point: LocalPoint, shiftKey: boolean): {
  readonly rawOffset: LocalPoint; readonly lockHorizontalPosition: boolean; readonly lockVerticalPosition: boolean;
} {
  const dx = point.x - move.start.x;
  const dy = point.y - move.start.y;
  // Shift locks the drag to the dominant axis (Photoshop/GIMP muscle memory).
  const lockVerticalPosition = shiftKey && Math.abs(dx) >= Math.abs(dy);
  const lockHorizontalPosition = shiftKey && !lockVerticalPosition;
  // A dragged layer lands on whole document pixels at every zoom, so its
  // pixels are not resampled soft and Position shows whole numbers. A
  // Shift-locked axis keeps the exact value it started with.
  return {
    rawOffset: {
      x: lockHorizontalPosition ? move.offset.x : Math.round(move.offset.x + dx),
      y: lockVerticalPosition ? move.offset.y : Math.round(move.offset.y + dy),
    },
    lockHorizontalPosition, lockVerticalPosition,
  };
}

/**
 * Pulls the drag onto the nearest canvas or layer line, or an even space, unless a ruler guide
 * holds that axis and is at least as near. `raw` is the offset under the
 * pointer and `guided` the same after guide snapping. The result keeps whole pixels.
 */
export function alignMoveDrag(
  move: MoveSession, raw: LocalPoint, guided: LocalPoint, { guides, lockX, lockY, snaps, zoom }: MoveAlignmentInput,
): { offset: LocalPoint; lines: SnapLine[]; gaps: SnapGap[] } {
  const start = snaps ? moveTargetVisibleBounds(move.before, move.offsets) : null;
  if (!start) return { offset: guided, lines: [], gaps: [] };
  // A copy lines up with the layer it was taken from too.
  const still = move.copies ? {} : move.offsets;
  const lines = move.snapLines ??= moveSnapLines(move.before, still);
  const boxes = move.snapBoxes ??= stillLayerBoxes(move.before, (id) => Boolean(still[id]));
  const at = (offset: LocalPoint): ContentBox => ({ ...start, x: start.x + offset.x - move.offset.x, y: start.y + offset.y - move.offset.y });
  const settle = (axis: 'x' | 'y', locked: boolean) => {
    if (locked) return guided[axis];
    const shift = nearestPull(at(raw), lines, boxes, axis, DEFAULT_GUIDE_SNAP_THRESHOLD_PX / zoom);
    if (shift === null || (guideHolds(at(guided), guides, axis) && Math.abs(guided[axis] - raw[axis]) <= Math.abs(shift) + 0.5)) return guided[axis];
    return Math.round(raw[axis] + shift);
  };
  const offset = { x: settle('x', lockX), y: settle('y', lockY) };
  const free = ({ axis }: { readonly axis: 'x' | 'y' }) => !(axis === 'x' ? lockX : lockY);
  return { offset, lines: heldSnapLines(at(offset), lines).filter(free), gaps: heldSnapGaps(at(offset), boxes).filter(free) };
}
