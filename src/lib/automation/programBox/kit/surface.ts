/**
 * The light on a thing, the texture of its stuff and the noise of the camera, told apart. A new color changes the light by a curve; put on
 * each pixel by itself, the same curve makes gray grain of the noise next to white, and takes the pores out of black leather.
 */

/** The four numbers of a pixel: its light, how far it is the thing's own (print is not), and two that only the caller reads. */
export type ReadPixel = (r: number, g: number, b: number, into: Float32Array, at: number) => void;
export const EACH = 4;

/** The surroundings of a pixel reach so far, as a share of the shorter side of the thing, in pixels no less and no more than these. */
const REACH = 1 / 64, LEAST = 3, MOST = 24;
/** A step in the light as strong as this is an edge, no texture: it is light itself, or it would get a seam. */
const EDGE = 0.08 ** 2;
/** A gleam can be smaller than those surroundings, but it holds together: three by three pixels on the average brighter than the lit side, wholly from so much more on. Noise and single threads are not. */
const SHINES = 0.015;

/** Calls `visit` for each pixel that is not clear, row by row: its place, its four numbers, the light around it, and how much the light changes there (squared). `lit`: how light the lit side of the thing is. */
export function eachWithLight({ data, height, width }: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }, read: ReadPixel, lit: number, visit: (pixel: number, own: Float32Array, at: number, light: number, spread: number) => void): void {
  const reach = Math.min(MOST, Math.max(LEAST, Math.round(Math.min(width, height) * REACH))), rows = 2 * reach + 1, ring = new Float32Array(rows * width * EACH), weights = new Float32Array(rows * width);
  // Sums over the columns of all rows in reach: of the weights, of the light, and of its square.
  const some = new Float64Array(width), first = new Float64Array(width), second = new Float64Array(width);
  const count = (y: number, sign: 1 | -1): void => {
    const row = (y % rows) * width;
    for (let x = 0; x < width; x += 1) {
      const p = row + x, at = p * EACH;
      if (sign === 1) {
        const from = (y * width + x) * 4, alpha = data[from + 3]!;
        if (alpha === 0) { weights[p] = 0; continue; }
        read(data[from]!, data[from + 1]!, data[from + 2]!, ring, at);
        // A pixel of the rim holds some of the ground.
        weights[p] = (alpha / 255) ** 2 * ring[at + 1]!;
      }
      const weight = weights[p]!;
      if (weight === 0) continue;
      const light = ring[at]!, by = weight * light * sign;
      some[x]! += weight * sign; first[x]! += by; second[x]! += by * light;
    }
  };
  for (let y = 0; y < Math.min(reach, height); y += 1) count(y, 1);
  for (let y = 0; y < height; y += 1) {
    if (y > reach) count(y - reach - 1, -1);
    if (y + reach < height) count(y + reach, 1);
    let n = 0, sum = 0, squares = 0;
    for (let x = 0; x < Math.min(reach, width); x += 1) { n += some[x]!; sum += first[x]!; squares += second[x]!; }
    const row = (y % rows) * width;
    for (let x = 0; x < width; x += 1) {
      if (x > reach) { n -= some[x - reach - 1]!; sum -= first[x - reach - 1]!; squares -= second[x - reach - 1]!; }
      if (x + reach < width) { n += some[x + reach]!; sum += first[x + reach]!; squares += second[x + reach]!; }
      const pixel = y * width + x;
      if (data[pixel * 4 + 3] === 0) continue;
      const at = (row + x) * EACH, own = ring[at]!;
      if (n < 0.5) { visit(pixel, ring, at, own, 0); continue; }
      const mean = sum / n, spread = Math.max(0, squares / n - mean * mean), kept = spread / (spread + EDGE), around = mean + (own - mean) * kept;
      if (own <= lit || own <= around) { visit(pixel, ring, at, around, spread); continue; }
      let spot = 0, of = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const p = (v % rows) * width + u, weight = weights[p]!; if (weight > 0) { of += weight; spot += weight * ring[p * EACH]!; } }
      visit(pixel, ring, at, of > 0 ? around + Math.max(0, spot / of - around) * Math.min(1, Math.max(0, spot / of - lit) / SHINES) : around, spread);
    }
  }
}

/** So many places tell the noise; so much of them, the most even ones, have no texture in them; a camera and its JPEG make no more of it than MOST_NOISE steps of 256, the rest is fine cloth. */
const PLACES = 1600, EVEN_ONES = 0.1, MOST_NOISE = 1.5, SIDE = 8;
/** `noise`: that of a picture in steps of 256, told by its evenest places; 0 for something drawn, that has none. `rough`: how much the light changes from pixel to pixel in the middle one of all its places. `step`: how much light one step is at a light. */
export function noiseOf({ data, height, width }: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }, read: ReadPixel, step: (light: number) => number): { readonly noise: number; readonly rough: number } {
  const every = Math.max(SIDE, Math.floor(Math.sqrt(width * height / PLACES))), found: number[] = [], all: number[] = [], one = new Float32Array(EACH);
  for (let top = 0; top + SIDE <= height; top += every) for (let left = 0; left + SIDE <= width; left += every) {
    // What is left of the light in this place once an even slope is taken out of it.
    let sum = 0, squares = 0, across = 0, down = 0, isWhole = true;
    for (let y = 0; y < SIDE && isWhole; y += 1) for (let x = 0; x < SIDE; x += 1) {
      const at = ((top + y) * width + left + x) * 4;
      if (data[at + 3]! < 250) { isWhole = false; break; }
      read(data[at]!, data[at + 1]!, data[at + 2]!, one, 0);
      if (one[1]! < 1) { isWhole = false; break; }
      const light = one[0]!; sum += light; squares += light * light; across += light * (x - 3.5); down += light * (y - 3.5);
    }
    if (!isWhole) continue;
    const by = Math.sqrt(Math.max(0, squares - sum * sum / 64 - (across * across + down * down) / 336) / 61);
    all.push(by); found.push(by / step(sum / 64));
  }
  const at = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor(list.length * share)] ?? 0;
  return { noise: Math.min(MOST_NOISE, at(found, EVEN_ONES)), rough: at(all, 0.5) };
}
