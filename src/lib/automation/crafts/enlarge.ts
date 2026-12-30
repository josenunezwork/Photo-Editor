/**
 * A small photo up to four times as large, sharper than `resize`: a small model on this Mac draws the light, tile by tile, and the
 * colors stay those of `resize`. It may choose only among the tones that lie there already, so it sharpens and invents nothing.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { resample } from '@/lib/automation/programBox/kit/resample';
import { srgbLuma601 } from '@/lib/marketplace/color';

/** The model file was made for this input, 1 × 160 × 160 × 1, and gives four times as much. */
export const TILE = 160;
const TIMES = 4;
/** Every tile sees so many pixels past what is used of it: more than the model looks around, so no seam shows. */
const RIM = 16, CORE = TILE - RIM * 2, WIDE = TILE * TIMES, EDGE = RIM * TIMES, STEP = CORE * TIMES;
/** 64 full tiles: the limit the model was used with so far. It bounds the time, not the memory. */
const MOST_SOURCE = 1_048_576;
/** Fainter than this it is JPEG noise and not sharpened; the rest gets so much stronger. */
const NOISE = 2 / 255, STRONGER = 0.8;
/** Of 255: the model moves no pixel further than this from what `resize` gives. */
const MOST_MOVED = 36;

/** src/assets/models/fsrcnn-x4-160.tflite. Another file needs other numbers here, and new measurements. */
const MODEL = { bytes: 45_756, sha256: '567638b215ac331ba47adca201618471e298520b8a7a8760e970e60fbc06a428' };
export async function isEnlargeModel(bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  if (bytes.byteLength !== MODEL.bytes) return false;
  const print = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(print, (byte) => byte.toString(16).padStart(2, '0')).join('') === MODEL.sha256;
}

/** One run of the model: light as stored, 0 to 1, TILE × TILE in, four times as wide and high out. The input is not used again and may be transferred. */
export type RunTile = (light: Float32Array) => Promise<Float32Array>;

export function whyNotEnlarged({ height, width }: Size, to: Size): string | null {
  // Half a pixel of rounding is no other shape.
  if (!Number.isSafeInteger(to.width) || !Number.isSafeInteger(to.height) || to.width < width || to.height < height || Math.abs(to.width * height - to.height * width) > Math.max(width, height) / 2) return 'enlarge keeps the shape and makes nothing smaller. For another shape or a smaller size use resize.';
  if (to.width > width * TIMES || to.height > height * TIMES) return `enlarge makes it at most ${TIMES.toString()} times as large, here ${(width * TIMES).toString()} × ${(height * TIMES).toString()}.`;
  return width * height > MOST_SOURCE ? `enlarge is for small pictures, up to 1 million pixels; this one has ${(width * height / 1e6).toFixed(1)}. Use resize, or cut out the part that matters first.` : null;
}

const held = (value: number, least: number, most: number): number => (value < least ? least : value > most ? most : value);

/** For each new pixel: where it lies on the model's grid, and the nearest given pixel before it. `first`: with which one each tile begins. */
interface Axis { readonly low: Int32Array; readonly part: Float64Array; readonly near: Int32Array; readonly first: Int32Array }
function axisOf(size: number, to: number): Axis {
  const low = new Int32Array(to), part = new Float64Array(to), near = new Int32Array(to), first = new Int32Array(Math.ceil(size / CORE) + 1).fill(to), fine = size * TIMES;
  for (let n = to - 1; n >= 0; n -= 1) {
    const at = held((n + 0.5) * fine / to - 0.5, 0, fine - 1);
    low[n] = Math.floor(at);
    part[n] = at - low[n]!;
    near[n] = Math.floor(held((n + 0.5) * size / to - 0.5, 0, size - 1));
    first[Math.floor(low[n]! / STEP)] = n;
  }
  return { low, part, near, first };
}

/** Null where all is of one light: there the model has nothing to add. Past the edge the edge goes on. */
function lightAt({ data, height, width }: Pixels, left: number, top: number): Float32Array | null {
  const out = new Float32Array(TILE * TILE);
  let least = Infinity, most = -Infinity;
  for (let y = 0; y < TILE; y += 1) {
    const row = held(top + y - RIM, 0, height - 1) * width;
    for (let x = 0; x < TILE; x += 1) {
      const p = (row + held(left + x - RIM, 0, width - 1)) * 4, light = srgbLuma601(data[p]!, data[p + 1]!, data[p + 2]!) / 255;
      out[y * TILE + x] = light;
      if (light < least) least = light;
      if (light > most) most = light;
    }
  }
  return most > least ? out : null;
}

function sharpened(from: Float32Array): Float32Array {
  // The WASM runtime can fail without a word and give zeros only.
  if (from.length !== WIDE * WIDE || !from.every((one) => Number.isFinite(one)) || !from.some((one) => one !== 0)) throw new Error('The model for enlarging gave no usable picture.');
  const out = new Float32Array(from.length);
  // One pixel further than the tile's own part, for the way to the next one.
  for (let y = EDGE; y <= EDGE + STEP; y += 1) for (let x = EDGE; x <= EDGE + STEP; x += 1) {
    const p = y * WIDE + x, detail = from[p]! - (from[p - TIMES]! + from[p + TIMES]! + from[p - TIMES * WIDE]! + from[p + TIMES * WIDE]!) / 4;
    out[p] = from[p]! + (detail > NOISE ? detail - NOISE : detail < -NOISE ? detail + NOISE : 0) * STRONGER;
  }
  return out;
}

/** What is clear or half clear stays as `resize` makes it: the rim of a cut-out has no light of its own. */
function lay(out: Uint8ClampedArray, to: Size, { data, height, width }: Pixels, fine: Float32Array, across: Axis, down: Axis, column: number, row: number): void {
  const lightOf = (p: number): number => srgbLuma601(data[p]!, data[p + 1]!, data[p + 2]!);
  for (let y = down.first[row]!; y < down.first[row + 1]!; y += 1) {
    const line = (down.low[y]! - row * STEP + EDGE) * WIDE, fy = down.part[y]!, above = down.near[y]! * width, below = Math.min(height - 1, down.near[y]! + 1) * width;
    for (let x = across.first[column]!; x < across.first[column + 1]!; x += 1) {
      const left = across.near[x]!, right = Math.min(width - 1, left + 1), a = (above + left) * 4, b = (above + right) * 4, c = (below + left) * 4, d = (below + right) * 4;
      if (data[a + 3] !== 255 || data[b + 3] !== 255 || data[c + 3] !== 255 || data[d + 3] !== 255) continue;
      const la = lightOf(a), lb = lightOf(b), lc = lightOf(c), ld = lightOf(d), t = line + across.low[x]! - column * STEP + EDGE, fx = across.part[x]!;
      const drawn = (fine[t]! * (1 - fx) + fine[t + 1]! * fx) * (1 - fy) + (fine[t + WIDE]! * (1 - fx) + fine[t + WIDE + 1]! * fx) * fy;
      const at = (y * to.width + x) * 4, red = out[at]!, green = out[at + 1]!, blue = out[at + 2]!;
      const moved = held(held(drawn * 255, Math.min(la, lb, lc, ld), Math.max(la, lb, lc, ld)) - srgbLuma601(red, green, blue), -MOST_MOVED, MOST_MOVED);
      // All three by the same, so that no color shifts at the end of the scale.
      const by = held(moved, -Math.min(red, green, blue), 255 - Math.max(red, green, blue));
      out[at] = red + by; out[at + 1] = green + by; out[at + 2] = blue + by;
    }
  }
}

/** Straight alpha, sRGB bytes, in and out. Holds one tile at a time, never the model's whole picture. */
export async function enlarge(photo: Pixels, to: Size, run: RunTile, signal: AbortSignal): Promise<Pixels> {
  signal.throwIfAborted();
  if (to.width === photo.width && to.height === photo.height) return photo;
  const why = whyNotEnlarged(photo, to);
  if (why) throw new Error(why);
  const plain = resample({ width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) }, to.width, to.height);
  const out = new Uint8ClampedArray(plain.data.buffer as ArrayBuffer), across = axisOf(photo.width, to.width), down = axisOf(photo.height, to.height);
  for (let row = 0; row < down.first.length - 1; row += 1) for (let column = 0; column < across.first.length - 1; column += 1) {
    const light = lightAt(photo, column * CORE, row * CORE);
    if (!light) continue;
    lay(out, to, photo, sharpened(await run(light)), across, down, column, row);
    // A worker hears “cancel” only between two tasks.
    await new Promise<void>((go) => { setTimeout(go, 0); });
    signal.throwIfAborted();
  }
  return { width: to.width, height: to.height, data: out };
}
