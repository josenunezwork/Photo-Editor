import { labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { LINEAR, type BackdropSurface } from './replacementBackdropSurface';

// The shadow a product throws on its floor, as the share of light it takes away. Laid on another background, that share
// darkens the new colour; the old floor's own colour is not part of it.

/** Rows of the photo that can be floor under a product: from a little above its middle. Null for one cut by the frame's bottom. */
export function floorRows(width: number, height: number, alpha: Uint8Array): number | null {
  let top = height, bottom = -1;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) { const y = Math.floor(i / width); if (y < top) top = y; bottom = y; }
  return bottom < 0 || bottom >= height - Math.max(2, Math.floor(height * 0.025)) ? null : top + Math.floor((bottom - top) * 0.45);
}

interface Photo { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly alpha: Uint8Array; readonly span: number }

/** Light lost, and the tint of what is left (how far apart the channels are for their brightness), read over 3x3 pixels, for the rows the floor covers. */
function measure({ width, height, rgba }: Photo, floor: BackdropSurface, floorTop: number, left: number, top: number): { lost: Float32Array; tint: Float32Array; first: number } {
  const lost = new Float32Array(width * height), tint = new Float32Array(width * height), first = Math.max(1, floorTop - top);
  for (let y = first; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    let most = -1, least = 9;
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let dy = -width; dy <= width; dy += width) for (let dx = -1; dx <= 1; dx += 1) sum += LINEAR[rgba[(y * width + x + dy + dx) * 4 + c]!]!;
      const share = sum / 9 / floor.at(left + x, top + y, c);
      if (share > most) most = share;
      if (share < least) least = share;
    }
    const i = y * width + x;
    lost[i] = 1 - most; tint[i] = (most - least) / Math.max(0.02, most);
  }
  return { lost, tint, first };
}

/**
 * The most tint a shadow of this depth may have: light bounced off the product colours it more where it is deep. Lit
 * floor has none, which is all that tells it from a pale product of the same brightness.
 */
const tintLimit = (lost: number): number => Math.min(0.06 + 0.6 * Math.max(0, lost), 0.12 + 0.14 * Math.max(0, lost));

/**
 * Marks shadow the matte took for product. Walks in from the outline over floor that darkens without an edge. The walk
 * counts only when it fades outwards, as a shadow does and the shaded side of a box does not, and when an edge separates
 * it from the product nearly all along: a base that runs into its shadow without one keeps its pixels.
 */
export function markCastShadow(photo: Photo, floor: BackdropSurface, floorTop: number, left: number, top: number, released: Uint8Array): void {
  const { width, height, alpha, span } = photo, { lost, tint, first } = measure(photo, floor, floorTop, left, top), least = 2 * floor.noise;
  let product = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) product += 1;
  // A step counts by ratio: between two dark tones the same edge is a small difference in light.
  const step = (i: number, j: number): number => Math.abs(Math.log(Math.max(0.01, 1 - lost[i]!) / Math.max(0.01, 1 - lost[j]!)));
  // Over four pixels too: where product and shadow are nearly as dark, single steps are too small to stop the walk.
  const smooth = (i: number, d: number): boolean => step(i - d, i + d) <= 0.12 + 0.5 * Math.max(0, lost[i]!) && Math.abs(tint[i - d]! - tint[i + d]!) <= 0.05;
  const neighbours = [-1, 1, -width, width], walked = new Uint8Array(alpha.length), seen = new Uint8Array(alpha.length);
  const enters = (from: number, i: number): boolean => alpha[i]! >= 128 && lost[i]! > -least && lost[i]! < 0.93
    && tint[i]! <= tintLimit(lost[i]!) && step(i, from) <= 0.03 + 0.12 * Math.max(0, lost[i]!);
  // All outlines at once, so each pixel is reached from its nearest rim.
  const peak = new Float32Array(alpha.length), order: number[] = [], depth = new Uint16Array(alpha.length), lit = Math.round(span / 64);
  const visit = (from: number, j: number, steps: number): void => {
    const jx = j % width;
    if (walked[j] || jx < 9 || jx >= width - 9 || j < (first + 1) * width || j >= (height - 9) * width || !enters(from, j)) return;
    // Walking in from its rim a shadow only deepens. Lighter again, or lit floor far from the outline, is the product.
    const deepest = alpha[from]! >= 128 ? peak[from]! : lost[j]!;
    if (lost[j]! < deepest - 0.04 - 0.15 * Math.max(0, deepest) || (lost[j]! <= least && steps > lit)) return;
    walked[j] = 1; peak[j] = Math.max(deepest, lost[j]!); depth[j] = steps; order.push(j);
  };
  for (let y = Math.max(first + 1, 9); y < height - 9; y += 1) for (let x = 9; x < width - 9; x += 1) {
    const i = y * width + x;
    if (alpha[i]! < 128) for (const d of neighbours) if (alpha[i + d]! >= 128) visit(i, i + d, 1);
  }
  for (let n = 0; n < order.length; n += 1) {
    const i = order[n]!;
    for (const e of neighbours) if (smooth(i + e, 2) && smooth(i + e, 2 * width)) visit(i, i + e, depth[i]! + 1);
  }
  // That look ahead stops short of the product's edge; the last pixels go by single steps.
  for (let ring = 0, begin = 0; ring < 3; ring += 1) {
    const end = order.length;
    for (let n = begin; n < end; n += 1) for (const e of neighbours) visit(order[n]!, order[n]! + e, depth[order[n]!]! + 1);
    begin = end;
  }
  const { components, labels } = labelComponents(walked, width, height, 4), members = new Map<number, number[]>();
  for (const { id, pixels } of components) if (pixels >= 40) members.set(id, []);
  for (const i of order) members.get(labels[i]!)?.push(i);
  // Rows from the bottom up: whether the matte still holds product further down this column.
  const stands = new Uint8Array(alpha.length);
  for (let i = alpha.length - width - 1; i >= 0; i -= 1) stands[i] = stands[i + width] || (alpha[i + width]! >= 128 && !walked[i + width]) ? 1 : 0;
  // The matte ends in a soft rim. Around a shadow that is now cut loose it would stay behind as a pale line.
  const takeRim = (own: number[]): void => {
    const queue = own.slice(), far = new Map<number, number>();
    for (let n = 0; n < queue.length; n += 1) for (const e of neighbours) {
      const i = queue[n]! + e, steps = (far.get(queue[n]!) ?? 0) + 1, x = i % width;
      if (released[i] || alpha[i] === 0 || alpha[i]! >= 128 || steps > lit || x < 3 || x >= width - 3 || i < width * 3 || i >= alpha.length - width * 3) continue;
      if ([-3, 3, -3 * width, 3 * width].some(d => alpha[i + d]! >= 128 && !released[i + d] && !walked[i + d])) continue;
      released[i] = 1; far.set(i, steps); queue.push(i);
    }
  };
  for (const own of members.values()) {
    let clear = 0, contact = 0, blind = 0;
    const rim: number[] = [], depths: number[] = [];
    for (const i of own) {
      depths.push(lost[i]!);
      for (const e of neighbours) {
        if (walked[i + e]) continue;
        if (alpha[i + e]! < 128) { rim.push(lost[i]!); continue; }
        if (seen[i]) continue;
        // By colour alone: a grey rail under a grey box is darker than the floor just as its shadow is. Ahead or to
        // either side, as the look ahead also stops the walk beside an edge it runs along.
        let edge = false;
        for (const d of e === 1 || e === -1 ? [e, -width, width] : [e, -1, 1]) for (let n = 2; n <= 8 && !edge; n += 1) edge = Math.abs(tint[i + d * n]! - tint[i]!) >= 0.08;
        if (edge) clear += 1;
        // Towards the contact the floor darkens ever faster and light off the product warms it, so the walk may stop
        // there without an edge. Those pixels stay product; they do not show that the walk ran into it.
        else if (lost[i + e * 4]! - lost[i]! >= 0.05 || (lost[i]! >= 0.5 && tint[i + e]! > tintLimit(lost[i + e]!))) contact += 1;
        else blind += 1;
      }
      seen[i] = 1;
    }
    depths.sort((p, q) => p - q); rim.sort((p, q) => p - q);
    const fades = (rim[rim.length >> 1] ?? 1) <= 0.75 * depths[Math.floor((depths.length - 1) * 0.9)]!;
    // Floor has no product under it in the picture; the white upper of a shoe stands on its sole.
    let above = 0;
    for (const i of own) above += stands[i]!;
    if (clear > contact && fades && blind <= clear * 0.1 && above <= own.length * 0.15 && own.length <= product * 0.5) {
      for (const i of own) released[i] = 1;
      takeRim(own);
    }
  }
}

const ramp = (value: number, from: number, to: number): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * The light the product takes from its floor, 0-255, to lay on a new background: nothing on clear floor, and fading to
 * nothing before the frame's edge, so that a plain background stays plain there. `subject` is the matte without the
 * shadow. Null where the product throws none.
 */
export function readFloorShadow(width: number, height: number, rgba: Uint8Array, subject: Uint8Array, floor: BackdropSurface, floorTop: number): Uint8Array | null {
  const span = Math.min(width, height), cell = Math.max(2, Math.round(span / 340)), gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  let left = width, right = -1, top = height, bottom = -1;
  const held = new Uint8Array(gw * gh);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const share = subject[y * width + x]!;
    if (share > 0) held[Math.floor(y / cell) * gw + Math.floor(x / cell)] = 1;
    if (share < 128) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  if (right < 0) return null;
  // Cells are read whole and clear of the product, whose blurred edge would pass for shadow; those beside it are filled.
  const first = Math.max(1, Math.ceil(floorTop / cell)), dark = new Float32Array(gw * gh), known = new Uint8Array(gw * gh);
  for (let gy = first; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    let near = false;
    for (let ny = gy - 1; ny <= Math.min(gh - 1, gy + 1) && !near; ny += 1) for (let nx = Math.max(0, gx - 1); nx <= Math.min(gw - 1, gx + 1); nx += 1) if (held[ny * gw + nx]) near = true;
    if (near) continue;
    const x1 = Math.min(width, (gx + 1) * cell), y1 = Math.min(height, (gy + 1) * cell), share = [0, 0, 0];
    let n = 0;
    for (let y = gy * cell; y < y1; y += 1) for (let x = gx * cell; x < x1; x += 1) { n += 1; for (let c = 0; c < 3; c += 1) share[c]! += LINEAR[rgba[(y * width + x) * 4 + c]!]!; }
    for (let c = 0; c < 3; c += 1) share[c]! /= n * floor.at((gx * cell + x1) / 2, (gy * cell + y1) / 2, c);
    const lost = 1 - (share[0]! * 0.2126 + share[1]! * 0.7152 + share[2]! * 0.0722), most = Math.max(...share), g = gy * gw + gx;
    known[g] = 1;
    // Something coloured that lies on the floor is no shadow; a red product does redden its own, the more so the deeper.
    if ((most - Math.min(...share)) / Math.max(0.02, most) <= 0.15 + 0.8 * Math.max(0, lost)) dark[g] = Math.max(0, lost) * ramp(lost, floor.noise, 4 * floor.noise);
  }
  const clean = known.slice();
  // A shadow is dark where it meets the product's foot. A band that is faint there is the sweep's own horizon.
  const joined = new Uint8Array(gw * gh), queue: number[] = [], base = Math.max(first, Math.floor((bottom - (bottom - top) * 0.2) / cell)), around = [-1, 1, -gw, gw];
  for (let gy = base; gy < gh - 2; gy += 1) for (let gx = 2; gx < gw - 2; gx += 1) {
    const g = gy * gw + gx;
    if (dark[g]! > 0.08 && !joined[g] && around.some(d => !known[g + d] && (held[g + d] || held[g + d * 2]))) { joined[g] = 1; queue.push(g); }
  }
  for (let n = 0; n < queue.length; n += 1) for (const d of around) {
    const g = queue[n]! + d;
    if (g % gw > 0 && g % gw < gw - 1 && g < gw * (gh - 1) && dark[g]! > 0 && !joined[g]) { joined[g] = 1; queue.push(g); }
  }
  if (queue.length < 12) return null;
  for (let g = 0; g < dark.length; g += 1) if (known[g] && !joined[g]) dark[g] = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    const fill: [number, number][] = [];
    for (let gy = first + 1; gy < gh - 1; gy += 1) for (let gx = 1; gx < gw - 1; gx += 1) {
      const g = gy * gw + gx;
      if (known[g]) continue;
      let sum = 0, n = 0;
      for (let dy = -gw; dy <= gw; dy += gw) for (let dx = -1; dx <= 1; dx += 1) if (known[g + dy + dx]) { sum += dark[g + dy + dx]!; n += 1; }
      if (n) fill.push([g, sum / n]);
    }
    for (const [g, value] of fill) { dark[g] = value; known[g] = 1; }
  }
  const away = squaredDistanceTransform(held, gw, gh), wide = right - left + 1, reach = wide * 0.8 / cell, rim = span * 0.16;
  const soft = new Float32Array(gw * gh), fade = new Float32Array(gw * gh);
  for (let gy = first + 1; gy < gh - 1; gy += 1) for (let gx = 1; gx < gw - 1; gx += 1) {
    const g = gy * gw + gx, x = (gx + 0.5) * cell, y = (gy + 0.5) * cell;
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += dark[g + dy * gw + dx]! * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
    fade[g] = (1 - ramp(Math.sqrt(away[g]!), reach * 0.45, reach)) * ramp(y, Math.max(floorTop, bottom - wide * 0.9), Math.max(floorTop + wide * 0.2, bottom - wide * 0.6))
      * ramp(Math.min(x, width - x, height - y), 2 * cell, 2 * cell + rim);
    soft[g] = Math.min(0.8, sum / 16) * fade[g]!;
  }
  const out = new Uint8Array(width * height);
  for (let y = first * cell; y < height; y += 1) {
    const v = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / cell - 0.5)), gy = Math.floor(v), fy = v - gy;
    for (let x = 0; x < width; x += 1) {
      const u = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / cell - 0.5)), gx = Math.floor(u), fx = u - gx, g = gy * gw + gx;
      const value = (soft[g]! * (1 - fx) + soft[g + 1]! * fx) * (1 - fy) + (soft[g + gw]! * (1 - fx) + soft[g + gw + 1]! * fx) * fy;
      if (value <= 0) continue;
      const i = y * width + x;
      let contact = 0;
      // Against the product the shadow deepens within a few pixels, finer than a cell shows.
      if (value > 0.06 && subject[i] === 0 && !clean[Math.floor(y / cell) * gw + Math.floor(x / cell)]) {
        const at = (c: number): number => LINEAR[rgba[i * 4 + c]!]! / floor.at(x, y, c);
        contact = Math.min(0.92, 1 - at(0) * 0.2126 - at(1) * 0.7152 - at(2) * 0.0722) * fade[g]!;
      }
      out[i] = Math.round(Math.max(value, contact) * 255);
    }
  }
  return out;
}
