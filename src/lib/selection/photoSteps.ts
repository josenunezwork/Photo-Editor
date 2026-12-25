interface Photo { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

/** How far either side of the outline the photo is read, in its own pixels; less along a diagonal. */
const REACH = 3, DIAGONAL = 2;
/** The least step of a product's own edge. A studio backdrop changes by 1 to 4 levels over the same distance. */
const EDGE_STEP = 8;

/** Largest channel difference between the 3x3 means on both sides of a pixel; 0 too near the frame to tell. */
function stepAt({ width, height, rgba }: Photo, x: number, y: number, dx: number, dy: number): number {
  const by = dx && dy ? DIAGONAL : REACH, near = REACH + 1;
  if (x < near || y < near || x >= width - near || y >= height - near) return 0;
  let most = 0;
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let oy = -1; oy <= 1; oy += 1) for (let ox = -1; ox <= 1; ox += 1) {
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
  const { width, height } = photo, steps: number[] = [], met = new Set<number>();
  for (const i of blob) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) for (let s = 1; s <= REACH && (dx || dy); s += 1) {
    const x = i % width + dx * s, y = Math.floor(i / width) + dy * s, j = y * width + x;
    if (x < 0 || y < 0 || x >= width || y >= height || met.has(j)) break;
    if (subjectAlpha[j]! >= 128) continue;
    met.add(j);
    steps.push(stepAt(photo, x, y, dx, dy));
    break;
  }
  return (steps.sort((p, q) => p - q)[steps.length >> 1] ?? 0) >= EDGE_STEP;
}
