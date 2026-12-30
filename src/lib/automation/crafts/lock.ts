/**
 * What must stay, stays to the byte: a drawing is laid beside it with a soft edge that lies wholly on the drawing's side, and it
 * is told where the drawing went on into what stays and is now cut off in a visible line.
 */
import { scaled, sized, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** So many pixels next to what stays are mixed. Outward it would change what stays; wider, the old thing shows through. */
const SOFT = 2;
/** The numbers below were found on replies of 1000 to 2000 pixels, so a larger photo is read at this long edge. */
const EDGE = 1400;
/** Measured on real replies, of 255: from CHANGED on a pixel was drawn anew, and a step this much above the photo's own and the drawing's own is seen as a cut. */
const CHANGED = 28, CUT = 44;
/** Fewer pixels in a row are noise; and so much of the outline of one thing that stays must be cut. */
const RUN = 12, SHARE = 0.15;
const WAYS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

const isLike = (one: Size, other: Size): boolean => one.width === other.width && one.height === other.height;

/** How many pixels that had to stay did not, clear or not, and by how much at most. Both 0, or it is not true that they stayed. */
export function strayed(was: Pixels, now: Pixels, stays: Uint8Array): { readonly pixels: number; readonly most: number } {
  if (!isLike(was, now) || stays.length !== was.width * was.height) return { pixels: was.width * was.height, most: 255 };
  let pixels = 0, most = 0;
  for (let p = 0; p < stays.length; p += 1) {
    if (!stays[p]) continue;
    let by = 0;
    for (let at = p * 4; at < p * 4 + 4; at += 1) by = Math.max(by, Math.abs(was.data[at]! - now.data[at]!));
    if (by) { pixels += 1; most = Math.max(most, by); }
  }
  return { pixels, most };
}

/** `made` with every pixel that `stays` as it was, and a soft edge beside it. What was clear is all drawing: there is nothing to mix it with. */
export function lockedTo(was: Pixels, made: Pixels, stays: Uint8Array): Pixels {
  const { height, width } = was, from = was.data, data = made.data.slice(), reach = SOFT + 1;
  if (!isLike(was, made) || stays.length !== width * height) throw new RangeError('What stays is told for a picture of another size.');
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, at = p * 4;
    if (from[at] === data[at] && from[at + 1] === data[at + 1] && from[at + 2] === data[at + 2] && from[at + 3] === data[at + 3]) continue;
    if (stays[p]) { for (let c = 0; c < 4; c += 1) data[at + c] = from[at + c]!; continue; }
    if (from[at + 3] !== 255 || data[at + 3] !== 255) continue;
    let near = reach * reach;
    for (let v = Math.max(0, y - SOFT); v <= Math.min(height - 1, y + SOFT); v += 1) for (let u = Math.max(0, x - SOFT); u <= Math.min(width - 1, x + SOFT); u += 1) if (stays[v * width + u]) near = Math.min(near, (u - x) ** 2 + (v - y) ** 2);
    if (near >= reach * reach) continue;
    // In linear light: mixed as stored, the edge between light and dark gets a dark line.
    const much = 0.5 - 0.5 * Math.cos(Math.PI * Math.sqrt(near) / reach);
    for (let c = 0; c < 3; c += 1) { const old = SRGB8_TO_LINEAR[from[at + c]!]!; data[at + c] = encodeLinear(old + (SRGB8_TO_LINEAR[data[at + c]!]! - old) * much); }
  }
  return { width, height, data };
}

/** 1 where all that lies under a pixel of the smaller size stays: a mixed one would hide the step. Boxes as `scaled` takes them. */
function allUnder(stays: Uint8Array, { height, width }: Size, to: Size): Uint8Array {
  const out = new Uint8Array(to.width * to.height), kx = width / to.width, ky = height / to.height;
  for (let y = 0; y < to.height; y += 1) for (let x = 0; x < to.width; x += 1) {
    const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(width, Math.floor((x + 1) * kx))), y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) * ky)));
    let all = 1;
    for (let v = y0; v < y1 && all; v += 1) for (let u = x0; u < x1 && all; u += 1) if (!stays[v * width + u]) all = 0;
    out[y * to.width + x] = all;
  }
  return out;
}

const off = (one: Pixels, p: number, other: Pixels, q: number): number => Math.max(Math.abs(one.data[p * 4]! - other.data[q * 4]!), Math.abs(one.data[p * 4 + 1]! - other.data[q * 4 + 1]!), Math.abs(one.data[p * 4 + 2]! - other.data[q * 4 + 2]!));

/**
 * The longest visible cut along what `stays`, in pixels of the photo; null when there is none. `made` is the finished picture, before or
 * after `lockedTo`. `drew` is the whole reply, of any size and the same shape: with it, an edge the model itself drew there is no cut.
 */
export function cutAlong(was: Pixels, made: Pixels, stays: Uint8Array, drew?: Pixels): Box | null {
  const a = scaled(was, EDGE), b = scaled(made, EDGE), c = drew && sized(drew, a), { height, width } = a;
  // Each thing that stays is judged by its own outline: a small one would be lost among large ones.
  const { components, labels } = labelComponents(allUnder(stays, was, a), width, height), torn = new Int32Array(width * height), edge = new Uint32Array(components.length + 1), cuts = new Uint32Array(components.length + 1);
  const isSolid = (p: number): boolean => a.data[p * 4 + 3]! > 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (labels[p] || !isSolid(p)) continue;
    let known = 0;
    for (const [dx, dy] of WAYS) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const out = v * width + u, is = labels[out]!;
      if (!is) continue;
      if (is !== known) { edge[is]! += 1; known = is; }
      if (torn[p] || !isSolid(out)) continue;
      if (c) {
        if (off(c, out, a, out) < CHANGED) continue;
        // One pixel over the edge is only the soft rim of a drawing that ends there; two are not.
        const s = u + dx, t = v + dy, far = t * width + s;
        if (s >= 0 && t >= 0 && s < width && t < height && labels[far] && isSolid(far) && off(c, far, a, far) < CHANGED) continue;
      }
      // Read behind the soft edge, which would hide a dark cut in its first step.
      let inner = p;
      for (let step = 1; step <= SOFT; step += 1) {
        const s = x - dx * step, t = y - dy * step, next = t * width + s;
        if (s < 0 || t < 0 || s >= width || t >= height || labels[next] || !isSolid(next)) break;
        inner = next;
      }
      if (off(b, inner, a, inner) < CHANGED) continue;
      const own = Math.max(off(a, inner, a, out), c ? off(c, inner, c, out) : 0);
      if (off(b, inner, a, out) - own >= CUT) { torn[p] = is; cuts[is]! += 1; }
    }
  }
  let longest: number[] = [];
  for (let start = 0; start < torn.length; start += 1) {
    const is = torn[start]!;
    if (!is) continue;
    const run = [start];
    torn[start] = 0;
    for (let n = 0; n < run.length; n += 1) {
      const x = run[n]! % width, y = (run[n]! - x) / width;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const q = v * width + u; if (torn[q] === is) { torn[q] = 0; run.push(q); } }
    }
    if (run.length >= RUN && run.length > longest.length && cuts[is]! >= edge[is]! * SHARE) longest = run;
  }
  if (!longest.length) return null;
  let left = width, top = height, right = 0, bottom = 0;
  for (const p of longest) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  const kx = was.width / width, ky = was.height / height;
  return within({ left: left * kx, top: top * ky, right: right * kx, bottom: bottom * ky }, was);
}
