/** A point on the photo, in document px. */
export interface AskAreaAnchor {
  readonly x: number;
  readonly y: number;
}

const MAX_GRID = 512;
const cache = new WeakMap<Float32Array, Readonly<{ width: number; height: number; anchor: AskAreaAnchor | null }>>();

/**
 * Where the "This area" tag sits on a mark: on its topmost row, at the mean x of the top 2% of its height. The mask
 * is sampled on a grid of at most 512 on its long edge, so the seat is within one grid step of the true edge and a
 * mark thinner than a step may be missed (null: no tag). Cached per mask: a mark's array is never written again.
 */
export function askAreaTagAnchor(mask: Float32Array, width: number, height: number): AskAreaAnchor | null {
  if (width < 1 || height < 1 || mask.length !== width * height) return null;
  const cached = cache.get(mask);
  if (cached && cached.width === width && cached.height === height) return cached.anchor;
  const anchor = findAnchor(mask, width, height);
  cache.set(mask, { width, height, anchor });
  return anchor;
}

function findAnchor(mask: Float32Array, width: number, height: number): AskAreaAnchor | null {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / MAX_GRID));
  const offset = step >> 1;
  const rowHit = (y: number): boolean => {
    const row = y * width;
    for (let x = offset; x < width; x += step) if (mask[row + x]! > 0.5) return true;
    return false;
  };
  let top = -1;
  for (let y = offset; y < height; y += step) if (rowHit(y)) { top = y; break; }
  if (top < 0) return null;
  let bottom = top;
  for (let y = offset + Math.floor((height - 1 - offset) / step) * step; y > top; y -= step) if (rowHit(y)) { bottom = y; break; }
  const bandEnd = top + Math.floor((bottom - top + step) * 0.02);
  let sum = 0;
  let count = 0;
  for (let y = top; y <= bandEnd; y += step) {
    const row = y * width;
    for (let x = offset; x < width; x += step) if (mask[row + x]! > 0.5) { sum += x; count += 1; }
  }
  let x = count > 0 ? sum / count : offset;
  // Two peaks of the same height average to the gap between them: the seat moves to the nearest marked sample.
  const topRow = top * width;
  if (!(mask[topRow + Math.min(width - 1, Math.round(x))]! > 0.5)) {
    let best = -1;
    for (let sx = offset; sx < width; sx += step) {
      if (mask[topRow + sx]! > 0.5 && (best < 0 || Math.abs(sx - x) < Math.abs(best - x))) best = sx;
    }
    if (best >= 0) x = best;
  }
  return { x: x + 0.5, y: Math.max(0, top - offset) };
}

export const ASK_AREA_TAG_HEIGHT = 22;
export const ASK_AREA_TAG_STEM = 8;
/** The pill's near edge sits this far from the mark's edge; the stem covers all but the last 2 px of it. */
const SEAT_GAP = 10;
const FLIP_WITHIN = 36;
const INSET = 8;

export interface AskAreaTagPlacement {
  /** The pill's top-left corner in workspace px. */
  readonly left: number;
  readonly top: number;
  /** The pill sits under the mark's top edge, inside the mark, because there is no room above it. */
  readonly below: boolean;
  /** The stem's centre from the pill's left edge; null when the pill was pushed off its seat and no stem can join them. */
  readonly stemX: number | null;
}

/**
 * The tag's place in the workspace for an anchor in document px: centred 10 px above it, under it when the anchor
 * is within 36 px of the workspace top, and kept 8 px inside the workspace. A workspace with no size (not laid out
 * yet) does not clamp. `lateWidth` is how much of the pill came after it was shown: it is centred without that, so
 * that nothing moves under the pointer.
 */
export function askAreaTagPlacement(
  anchor: AskAreaAnchor,
  viewport: Readonly<{ zoom: number; panX: number; panY: number }>,
  workspace: Readonly<{ width: number; height: number }>,
  pillWidth: number,
  lateWidth = 0,
): AskAreaTagPlacement {
  const sx = viewport.panX + anchor.x * viewport.zoom;
  const sy = viewport.panY + anchor.y * viewport.zoom;
  const below = sy < FLIP_WITHIN;
  const seatTop = below ? sy + SEAT_GAP : sy - SEAT_GAP - ASK_AREA_TAG_HEIGHT;
  const seatLeft = sx - (pillWidth - lateWidth) / 2;
  const maxLeft = workspace.width > 0 ? Math.max(INSET, workspace.width - pillWidth - INSET) : Infinity;
  const maxTop = workspace.height > 0 ? Math.max(INSET, workspace.height - ASK_AREA_TAG_HEIGHT - INSET) : Infinity;
  const left = Math.round(workspace.width > 0 ? Math.min(maxLeft, Math.max(INSET, seatLeft)) : seatLeft);
  const top = Math.round(workspace.height > 0 ? Math.min(maxTop, Math.max(INSET, seatTop)) : seatTop);
  const stemX = Math.round(sx - left);
  const seated = Math.abs(top - seatTop) <= 1 && stemX >= INSET + 2 && stemX <= pillWidth - INSET - 2;
  return { left, top, below, stemX: seated ? stemX : null };
}
