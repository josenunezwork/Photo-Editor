import { linearToSrgbChannel } from '@/lib/color/color';
import type { PhotoPaper } from './paperOfPhoto';
import { productShare } from './productShare';
import { LINEAR } from './replacementBackdropSurface';

// Gives the paper under a product another color. The light on it changes as one smooth field, shadows and all, and each
// pixel takes the part of the change that its part of paper is due: nothing is cut out, so there is no line to see.

type Rgb = readonly [number, number, number];
type Size = { readonly width: number; readonly height: number };
type Pixels = Size & { readonly data: Uint8Array };

const BYTE = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(linearToSrgbChannel(i / 4096) * 255));
const ramp = (value: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };
/** How far on both sides of an edge, in pixels of the small picture, a pixel can show product and paper at once. */
const REACH = 3;
/** Up to here such a line is not seen. */
const TORN = 0.017;

/** How deep each pixel lies in the product (+) or in the paper (-), in pixels, no further than `most`. */
function depths(share: Float32Array, width: number, height: number, most: number): Float32Array {
  const out = new Float32Array(share.length).fill(most);
  const near = (i: number, j: number, by: number) => { const other = share[i]! >= 0.5 === share[j]! >= 0.5 ? out[j]! + by : by * 0.5; if (other < out[i]!) out[i] = other; };
  for (const way of [1, -1]) for (let n = 0; n < share.length; n += 1) {
    const i = way > 0 ? n : share.length - 1 - n, x = i % width, y = (i - x) / width, back = x - way >= 0 && x - way < width, up = y - way >= 0 && y - way < height;
    if (back) near(i, i - way, 1);
    if (up) near(i, i - way * width, 1);
    if (up && back) near(i, i - way * (width + 1), 1.41);
    if (up && x + way >= 0 && x + way < width) near(i, i - way * (width - 1), 1.41);
  }
  return out.map((far, i) => share[i]! >= 0.5 ? far : -far);
}

/** The colors `known` pixels show, carried on over the others as far as `REACH` asks for. */
function carried(colors: Float32Array, known: Uint8Array, width: number, height: number): Float32Array {
  const out = Float32Array.from(colors), has = Uint8Array.from(known);
  for (let pass = 0; pass < REACH * 3; pass += 1) {
    const now = Uint8Array.from(has);
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (now[i]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const j of [i - width - 1, i - width, i - width + 1, i - 1, i + 1, i + width - 1, i + width, i + width + 1]) if (now[j]) { r += out[j * 3]!; g += out[j * 3 + 1]!; b += out[j * 3 + 2]!; n += 1; }
      if (n) { out[i * 3] = r / n; out[i * 3 + 1] = g / n; out[i * 3 + 2] = b / n; has[i] = 1; }
    }
  }
  return out;
}

/** Where a small picture is read for every pixel of a large one, along one side. */
function readings(length: number, small: number): { at: Int32Array; part: Float32Array } {
  const at = new Int32Array(length), part = new Float32Array(length);
  for (let i = 0; i < length; i += 1) { const u = Math.max(0, Math.min(small - 1.001, (i + 0.5) * small / length - 0.5)); at[i] = Math.floor(u); part[i] = u - at[i]!; }
  return { at, part };
}

/**
 * How much of the line between product and paper runs where the photo shows no edge, by how much the paper changes. The new
 * paper would end there in a torn line, or show through the product.
 */
function tornLine(share: Float32Array, { width, height, data }: Pixels, paper: PhotoPaper, target: readonly number[]): number {
  const roots = new Float32Array(share.length * 3);
  let change = 0, spots = 0, torn = 0, whole = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    for (let c = 0; c < 3; c += 1) roots[i * 3 + c] = Math.sqrt(LINEAR[data[i * 4 + c]!]! / paper.surface.at(x, y, c));
    if (share[i]! > 0) continue;
    change += Math.max(...target.map((channel, c) => Math.abs(Math.sqrt(channel / paper.surface.at(x, y, c)) - 1)));
    spots += 1;
  }
  for (const [across, down] of [[1, 0], [0, 1]] as const) for (let y = 2; y < height - 3; y += 1) for (let x = 2; x < width - 3; x += 1) {
    const i = y * width + x, by = across + down * width, part = Math.abs(share[i]! - share[i + by]!);
    if (!part) continue;
    let step = 0;
    for (let k = -2; k <= 2; k += 1) for (let c = 0; c < 3; c += 1) step = Math.max(step, Math.abs(roots[(i + k * by) * 3 + c]! - roots[(i + (k + 1) * by) * 3 + c]!));
    torn += part * Math.exp(-((step / 0.03) ** 2)); whole += part;
  }
  return whole && spots ? torn / whole * change / spots : 0;
}

/**
 * The photo with its paper brought to the one color `to`. A shadow stays as dark beside the paper as it was, and the product
 * keeps its light and color; `torn` when a person would see where one ends and the other begins. `small` is the photo at a few hundred pixels, `paper` what was read from it.
 */
export function relightPaper(rgba: Uint8Array, { width, height }: Size, small: Pixels, paper: PhotoPaper, to: Rgb): { readonly data: Uint8Array; readonly torn: boolean } {
  const { width: w, height: h } = small, count = w * h, share = productShare(small, paper), depth = depths(share, w, h, REACH + 1);
  const target = to.map(channel => LINEAR[Math.round(channel)]!), light = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) for (let c = 0; c < 3; c += 1) { light[i * 3 + c] = paper.surface.at(x, y, c); colors[i * 3 + c] = LINEAR[small.data[i * 4 + c]!]!; }
  // What the product and what the paper look like on both sides of the edge between them, the mixed pixels left out.
  const inside = carried(colors, depth.map(far => far >= 1.6 ? 1 : 0) as unknown as Uint8Array, w, h), outside = carried(colors, depth.map(far => far <= -1.6 ? 1 : 0) as unknown as Uint8Array, w, h);
  // An edge is where the share falls within a few pixels; elsewhere it runs out softly, and is taken as it is.
  const edge = new Float32Array(count);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    if (Math.abs(depth[i]!) > REACH) continue;
    let most = 0, least = 1;
    for (let dy = -REACH; dy <= REACH; dy += 1) for (let dx = -REACH; dx <= REACH; dx += 1) { const value = share[Math.max(0, Math.min(h - 1, y + dy)) * w + Math.max(0, Math.min(w - 1, x + dx))]!; most = Math.max(most, value); least = Math.min(least, value); }
    edge[i] = ramp(most - least, 0.45, 0.8);
  }
  const out = new Uint8Array(rgba.length), across = readings(width, w), down = readings(height, h), lines = new Float32Array(w * 15);
  for (let y = 0, p = 0; y < height; y += 1) {
    const top = down.at[y]! * w, fy = down.part[y]!, mix = (from: Float32Array, i: number) => from[i]! * (1 - fy) + from[i + (from.length / count) * w]! * fy;
    for (let x = 0; x < w; x += 1) {
      const i = top + x, o = x * 15;
      lines[o] = mix(share, i); lines[o + 1] = mix(depth, i); lines[o + 2] = mix(edge, i);
      for (let c = 0; c < 3; c += 1) { const own = mix(light, i * 3 + c); lines[o + 3 + c] = target[c]! / own - 1; lines[o + 6 + c] = mix(inside, i * 3 + c); lines[o + 9 + c] = mix(outside, i * 3 + c); lines[o + 12 + c] = own; }
    }
    for (let x = 0; x < width; x += 1, p += 4) {
      const o = across.at[x]! * 15, f = across.part[x]!, read = (k: number) => lines[o + k]! * (1 - f) + lines[o + 15 + k]! * f;
      const deep = read(1);
      let own = read(0), rim = 0;
      out[p + 3] = rgba[p + 3]!;
      if (own > 0.999 && deep > REACH) { out[p] = rgba[p]!; out[p + 1] = rgba[p + 1]!; out[p + 2] = rgba[p + 2]!; continue; }
      if (Math.abs(deep) < REACH && (rim = read(2)) > 0) {
        // How far the pixel's color lies on the way from the paper's to the product's says how much of each it shows.
        let along = 0, whole = 0;
        for (let c = 0; c < 3; c += 1) { const from = read(9 + c), way = (read(6 + c) - from) / read(12 + c); along += (LINEAR[rgba[p + c]!]! - from) / read(12 + c) * way; whole += way * way; }
        const seen = Math.max(ramp(deep, 0.8, REACH), Math.min(1 - ramp(-deep, 0.8, REACH), whole > 0 ? along / whole : 0)), told = ramp(Math.sqrt(whole), 0.03, 0.08) * rim;
        own += (seen - own) * told; rim = told;
      }
      // Half a step of scatter: a smooth change of light over an even paper would show as bands.
      const scatter = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 256 / 256;
      for (let c = 0; c < 3; c += 1) {
        const now = LINEAR[rgba[p + c]!]!, bare = rim > 0 ? now + (read(9 + c) - now) * own * rim : now;
        out[p + c] = BYTE[Math.max(0, Math.min(4096, (now + (1 - own) * bare * read(3 + c)) * 4096 + scatter | 0))]!;
      }
    }
  }
  return { data: out, torn: tornLine(share, small, paper, target) > TORN };
}
