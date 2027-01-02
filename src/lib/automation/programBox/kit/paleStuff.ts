/**
 * A white label in a pink collar is no part of the pink that gets a new color, though nobody named it. Its pixels carry some of the pink, for a
 * JPEG keeps color in coarse blocks; taken for a gleam it was lifted toward white in these blocks, and its letters were gone. A gleam with so
 * little of the thing's color left would be nearly white. What is darker than that, paler and lighter than the thing, and ends at a sharp edge is another stuff.
 */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import type { ColorTable } from './byColor';

type Lab = readonly [number, number, number];
/** Of the thing's color it has less than this, but as a whole at least TOOK: a gleam of the window or chrome has none, and stays by that alone. It is so much lighter than the thing, and so much darker than a gleam would be there. */
const HAS = 0.35, TOOK = 0.05, LIGHTER = 0.05, NO_GLEAM = 0.08;
/** So many pixels, and so many steps deep: a soft rim is a line. Its light changes by STEP over so many pixels on this part of its border; the worn knee of blue jeans goes over softly. */
const LEAST = 24, DEEP = 3, STEP = 0.05, OVER = 2, SHARP = 0.6;
/** So far around it a pixel is shared by both: by its light, or by how little of the thing's color it has. One darker than the thing by this is shade. */
const AROUND = 3, SHARED = [0.35, 0.65] as const, SHADE = 0.04;

/** For each pixel how much of it is such a stuff, 0 to 1. Null where there is none, or the thing has no clear color to tell it by. */
export function paleStuff({ data, height, width }: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }, { at: colorAt, values }: ColorTable, [mean, meanA, meanB]: Lab): Float32Array | null {
  const strong = meanA ** 2 + meanB ** 2, total = width * height, minLight = mean + LIGHTER, oneMinusMean = 1 - mean;
  let many = 0;
  for (let p = 0, i = 0; p < total; p += 1, i += 4) {
    if (data[i + 3]! < 128) continue;
    const from = colorAt(data[i]!, data[i + 1]!, data[i + 2]!), x = values[from]!, much = (values[from + 1]! * meanA + values[from + 2]! * meanB) / strong;
    if (much < HAS && x > minLight && 1 - Math.max(0, much) * oneMinusMean - x > NO_GLEAM) {
      many += 1;
      if (many >= LEAST) break;
    }
  }
  if (many < LEAST) return null;
  const light = new Float32Array(total), has = new Float32Array(total), sure = new Uint8Array(total);
  for (let p = 0, i = 0; p < total; p += 1, i += 4) {
    if (data[i + 3]! < 128) { light[p] = -1; continue; }
    const from = colorAt(data[i]!, data[i + 1]!, data[i + 2]!), x = values[from]!, much = (values[from + 1]! * meanA + values[from + 2]! * meanB) / strong;
    light[p] = x; has[p] = much;
    if (much < HAS && x > minLight && 1 - Math.max(0, much) * oneMinusMean - x > NO_GLEAM) sure[p] = 1;
  }
  const deep = stepsTo((p) => !sure[p], width, height, DEEP), { components, labels } = labelComponents(sure, width, height), lit = new Float64Array(components.length + 1), took = new Float64Array(components.length + 1), rim = new Uint32Array(components.length + 1), sharp = new Uint32Array(components.length + 1), isDeep = new Uint8Array(components.length + 1);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const one = labels[p]!;
    if (!one) continue;
    lit[one]! += light[p]!; took[one]! += has[p]!; if (deep[p]! >= DEEP) isDeep[one] = 1;
    if (deep[p] !== 1) continue;
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const outX = x + u, outY = y + v;
      if (outX < 0 || outY < 0 || outX >= width || outY >= height || labels[outY * width + outX] === one) continue;
      const far = [x + u * OVER, y + v * OVER, x - u * OVER, y - v * OVER] as const;
      rim[one]! += 1;
      if (far[0] < 0 || far[1] < 0 || far[0] >= width || far[1] >= height || far[2] < 0 || far[3] < 0 || far[2] >= width || far[3] >= height || light[far[1] * width + far[0]]! < 0 || Math.abs(light[far[1] * width + far[0]]! - light[far[3] * width + far[2]]!) > STEP) sharp[one]! += 1;
      break;
    }
  }
  const stays = components.map(({ pixels }, n) => pixels >= LEAST && took[n + 1]! >= pixels * TOOK && isDeep[n + 1] === 1 && sharp[n + 1]! >= rim[n + 1]! * SHARP);
  if (!stays.some(Boolean)) return null;
  const share = new Float32Array(width * height);
  for (let p = 0; p < share.length; p += 1) if (labels[p] && stays[labels[p]! - 1]) share[p] = 1;
  // The pixels around it go by the light of the piece they lie at.
  for (let p = 0; p < share.length; p += 1) {
    const one = share[p] === 1 && deep[p]! <= 1 ? labels[p]! : 0;
    if (!one) continue;
    const full = lit[one]! / components[one - 1]!.pixels, x0 = p % width, y0 = Math.floor(p / width);
    for (let y = Math.max(0, y0 - AROUND); y <= Math.min(height - 1, y0 + AROUND); y += 1) for (let x = Math.max(0, x0 - AROUND); x <= Math.min(width - 1, x0 + AROUND); x += 1) {
      const q = y * width + x;
      if (share[q] === 1 || light[q]! < mean - SHADE) continue;
      share[q] = Math.max(share[q]!, Math.min(0.999, Math.max(0, (light[q]! - mean) / (full - mean), (SHARED[1] - has[q]!) / (SHARED[1] - SHARED[0]) * Math.min(1, (light[q]! - mean + SHADE) / SHADE))));
    }
  }
  return share;
}
