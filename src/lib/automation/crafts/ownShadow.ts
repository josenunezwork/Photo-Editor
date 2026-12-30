/**
 * The shadow a thing really throws in its photo, as a black layer for another ground: how dark it is there, not what color its floor had.
 * Null when it cannot be had whole and clean: then a made one is better than a torn one.
 */
import { shadowOf, stepsTo } from '@/lib/automation/askChain/maskReport';
import { blank, boxOf, cut, isEmpty, scaled, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

/** Where in the photo it lies, and a small picture of it: enlarge it once, to its last size. */
export interface OwnShadow { readonly box: Box; readonly pixels: Pixels }

/** Room around the thing, as a share of its long side, and the copy it is read on. The finder follows a shadow over 160 pixels at most, so a larger copy would see less of a long one. */
const ROOM = 0.6, EDGE = 1024;
/** The finder stops at 0.88 of the light: so many pixels further the faint rest is taken, fading out; and the lit floor is read in a band beyond that (40: from the old removal check). */
const TAIL = 32, BAND = 40;
/** Beside the thing its own color is in the pixels: these are filled from outside, and so far in under it, or a light line would show. */
const RIM = 2, FILL = 12;
/** The old anchors of the shadow lift: with fewer, nobody knows the floor. And so much of them must agree on one plane. */
const LEAST = 32, AGREE = 0.6;
/** Floor rougher than this would print its pattern on the new ground. Darker than this (gray 108, measured for the studio shadow) a shadow is not told from a dark thing's foot. */
const UNEVEN = 0.06, DARK_FLOOR = 0.15;
/** Still so dark at its end, along so much of the end, it runs on or is another thing. So dark at the edge of the photo, one would see it cut. */
const AT_END = 0.12, OF_END = 0.03, AT_EDGE = 0.05;

const luma = (r: number, g: number, b: number): number => r * 0.2126 + g * 0.7152 + b * 0.0722;
const ramp = (value: number, from: number, to: number): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

interface Plane { readonly mean: number; readonly x: number; readonly y: number; readonly across: number; readonly down: number }
interface Floor { readonly at: (p: number, c: number) => number; readonly rough: number }

function planeOf({ data, width }: Pixels, spots: readonly number[], c: number): Plane {
  let x = 0, y = 0, mean = 0, xx = 0, xy = 0, yy = 0, xv = 0, yv = 0;
  for (const p of spots) { x += p % width; y += Math.floor(p / width); mean += SRGB8_TO_LINEAR[data[p * 4 + c]!]!; }
  x /= spots.length; y /= spots.length; mean /= spots.length;
  for (const p of spots) { const u = p % width - x, v = Math.floor(p / width) - y, value = SRGB8_TO_LINEAR[data[p * 4 + c]!]! - mean; xx += u * u; xy += u * v; yy += v * v; xv += u * value; yv += v * value; }
  const det = xx * yy - xy * xy, isFlat = det <= xx * yy * 1e-6;
  return { mean, x, y, across: isFlat ? 0 : (xv * yy - yv * xy) / det, down: isFlat ? 0 : (yv * xx - xv * xy) / det };
}

/** The light of the bare floor, linear, going on under the shadow. What does not fit goes, and the plane is laid again. */
function litFloor(from: Pixels, spots: readonly number[]): Floor | null {
  const { data, width } = from, every = Math.max(1, Math.floor(spots.length / 20_000)), all = spots.filter((_, n) => n % every === 0);
  let planes: readonly Plane[] = [], kept = all, rough = 1;
  const at = (p: number, c: number): number => { const { across, down, mean, x, y } = planes[c]!; return Math.max(0.001, mean + (p % width - x) * across + (Math.floor(p / width) - y) * down); };
  const share = (p: number, c: number): number => SRGB8_TO_LINEAR[data[p * 4 + c]!]! / at(p, c);
  for (let round = 0; round < 5; round += 1) {
    if (kept.length < LEAST) return null;
    const now = kept;
    planes = [0, 1, 2].map((c) => planeOf(from, now, c));
    const offs = all.map((p) => Math.abs(luma(share(p, 0), share(p, 1), share(p, 2)) - 1)), limit = Math.max(0.02, 3 * [...offs].sort((a, b) => a - b)[offs.length >> 1]!);
    let sum = 0;
    kept = all.filter((_, n) => { const isIn = offs[n]! <= limit; if (isIn) sum += offs[n]! ** 2; return isIn; });
    rough = Math.sqrt(sum / Math.max(1, kept.length));
  }
  if (kept.length < all.length * AGREE || rough > UNEVEN || luma(planes[0]!.mean, planes[1]!.mean, planes[2]!.mean) < DARK_FLOOR) return null;
  return { at, rough: Math.max(0.01, rough) };
}

/** `thing`: as it was cut out of this photo, at its place in it, neither moved nor resized. */
export function ownShadow(photo: Pixels, thing: Pixels & { readonly left: number; readonly top: number }): OwnShadow | null {
  const area = within(wider({ left: thing.left, top: thing.top, right: thing.left + thing.width, bottom: thing.top + thing.height }, Math.ceil(Math.max(thing.width, thing.height) * ROOM)), photo);
  if (isEmpty(area)) return null;
  const small = scaled(cut(photo, area), EDGE), { data, height, width } = small, kx = (area.right - area.left) / width, ky = (area.bottom - area.top) / height, count = width * height, cover = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = Math.floor((x + 0.5) * kx) + area.left - thing.left, v = Math.floor((y + 0.5) * ky) + area.top - thing.top;
    if (u >= 0 && v >= 0 && u < thing.width && v < thing.height) cover[y * width + x] = thing.data[(v * thing.width + u) * 4 + 3]!;
  }
  const { cover: found } = shadowOf(small, cover);
  if (!found) return null;
  const far = stepsTo((p) => found[p]! > 0, width, height, TAIL + BAND + 1), gap = stepsTo((p) => cover[p]! > 0, width, height, RIM + 1), isFree = (p: number): boolean => gap[p]! > RIM, spots: number[] = [];
  for (let p = 0; p < count; p += 1) if (far[p]! > TAIL && far[p]! <= TAIL + BAND && isFree(p) && data[p * 4 + 3] === 255) spots.push(p);
  const floor = litFloor(small, spots);
  if (!floor) return null;

  const lost = new Float32Array(count);
  let end = 0, dark = 0, cutOff = 0;
  for (let p = 0; p < count; p += 1) {
    if (far[p]! > TAIL || !isFree(p) || data[p * 4 + 3] !== 255) continue;
    const r = SRGB8_TO_LINEAR[data[p * 4]!]! / floor.at(p, 0), g = SRGB8_TO_LINEAR[data[p * 4 + 1]!]! / floor.at(p, 1), b = SRGB8_TO_LINEAR[data[p * 4 + 2]!]! / floor.at(p, 2), most = Math.max(r, g, b), by = 1 - luma(r, g, b), isEnd = far[p]! > TAIL - 2;
    if (isEnd) end += 1;
    // A red thing reddens its own shadow, the more so the deeper it is; anything more colored lies on the floor. Numbers of the old background exchange.
    if ((most - Math.min(r, g, b)) / Math.max(0.02, most) > 0.15 + 0.8 * Math.max(0, by)) continue;
    if (isEnd && by > AT_END) dark += 1;
    lost[p] = Math.max(0, by) * ramp(by, floor.rough, 4 * floor.rough) * Math.min(1, 2 * (1 - far[p]! / (TAIL + 1)));
    const x = p % width;
    if (lost[p]! > AT_EDGE && (x === 0 || x === width - 1 || p < width || p >= count - width)) cutOff += 1;
  }
  if (dark > end * OF_END || cutOff > 2) return null;

  const deep = stepsTo(isFree, width, height, FILL + 1);
  for (let d = 1; d <= FILL; d += 1) for (let p = 0; p < count; p += 1) {
    if (deep[p] !== d) continue;
    const x = p % width, y = (p - x) / width;
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) if (deep[v * width + u] === d - 1) { sum += lost[v * width + u]!; n += 1; }
    lost[p] = n ? sum / n : 0;
  }
  // The grain of the old floor stays behind. Black laid on stored bytes takes away more than its alpha of the light, so the share is brought into bytes first.
  const alpha = new Uint8Array(count);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x;
    let sum = 0;
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) sum += lost[p + v * width + u]! * (2 - Math.abs(u)) * (2 - Math.abs(v));
    alpha[p] = 255 - encodeLinear(1 - sum / 16);
  }
  const at = boxOf(alpha, width, 1);
  if (!at) return null;
  const pixels = blank(at.right - at.left, at.bottom - at.top);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) pixels.data[(y * pixels.width + x) * 4 + 3] = alpha[(y + at.top) * width + x + at.left]!;
  return { pixels, box: { left: Math.round(area.left + at.left * kx), top: Math.round(area.top + at.top * ky), right: Math.round(area.left + at.right * kx), bottom: Math.round(area.top + at.bottom * ky) } };
}
