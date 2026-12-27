interface Photo { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

/**
 * How far either side of the outline the photo is read: in its own pixels up to `PLAIN_SIDE`, and in proportion beyond, where the
 * same product's edge is that much softer and what is taken for old backdrop reaches that much deeper. Less along a diagonal.
 */
const REACH = 3, DIAGONAL = 2, PLAIN_SIDE = 2000;
const scaleOf = ({ width, height }: Photo) => Math.max(1, Math.round(Math.max(width, height) / PLAIN_SIDE));
/** The least step of a product's own edge. A studio backdrop changes by 1 to 4 levels over the same distance. */
const EDGE_STEP = 8;

/** Largest channel difference between the 3x3 means on both sides of a pixel; 0 too near the frame to tell. */
function stepAt({ width, height, rgba }: Photo, scale: number, x: number, y: number, dx: number, dy: number): number {
  const by = (dx && dy ? DIAGONAL : REACH) * scale, near = (REACH + 1) * scale;
  if (x < near || y < near || x >= width - near || y >= height - near) return 0;
  let most = 0;
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let oy = -scale; oy <= scale; oy += scale) for (let ox = -scale; ox <= scale; ox += scale) {
      sum += rgba[((y - dy * by + oy) * width + x - dx * by + ox) * 4 + c]! - rgba[((y + dy * by + oy) * width + x + dx * by + ox) * 4 + c]!;
    }
    most = Math.max(most, Math.abs(sum) / 9);
  }
  return most;
}

/**
 * Whether the photo steps across the outline beside a blob at the product's edge (the middle one of its steps): then the outline
 * is the product's own edge and the blob its shade. Backdrop that was left in runs on past the outline without a step. Only for
 * an outline that something other than colour drew: one drawn by colour steps wherever it lies.
 */
export function photoStepsBeside(blob: readonly number[], photo: Photo, subjectAlpha: Uint8Array): boolean {
  const { width, height } = photo, scale = scaleOf(photo), steps: number[] = [], met = new Set<number>();
  for (const i of blob) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) for (let s = 1; s <= REACH * scale && (dx || dy); s += 1) {
    const x = i % width + dx * s, y = Math.floor(i / width) + dy * s, j = y * width + x;
    if (x < 0 || y < 0 || x >= width || y >= height || met.has(j)) break;
    if (subjectAlpha[j]! >= 128) continue;
    met.add(j);
    steps.push(stepAt(photo, scale, x, y, dx, dy));
    break;
  }
  return (steps.sort((p, q) => p - q)[steps.length >> 1] ?? 0) >= EDGE_STEP;
}
