/**
 * A filling that many pieces of ground agreed on is their mean: the light is right, the grain is gone, and at full size the place is a smear.
 * So where a filling is that smooth it gets the grain of a piece of the photo's own ground nearby, as strong as it is all around.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

/** Whether a place is smooth shows in what is finer than so many pixels to each side, at least and at most, and by the place's length; what is lent is all that is finer than the second: threads and boards, too. */
const FINE = [3, 10, 45] as const, COARSE = [4, 32, 24] as const;
/** Smoother than such a share of the ground around it is too smooth; ground with less grain than that, in steps of a logarithm, has none. */
const SMOOTH = 0.7, GRAIN = 0.006;
/** Ground that lends its grain has about as much of it as is usual there, and no edge or mark that stands out, lies all in the open but for such a share, and light that is nearer counts more than a way that is shorter. */
const USUAL = [0.6, 1.7] as const, OPEN = 0.92, LIGHT = 60, SAME = 0.35;
/** So many squares from the place its ground is read. */
const BESIDE = 3;
/** So small a smooth spot is left. */
const LEAST = 3;
const ROOM = 8;

/** Changes `filled`, pixels as large as `image`, inside of the hole. `image`: the photo it was filled from. */
export function grainBack(image: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array): void {
  const { height, width } = image;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (right <= left) return;
  const long = Math.max(right - left, bottom - top), within = ([least, most, share]: readonly [number, number, number]): number => Math.min(most, Math.max(least, Math.round(long / share))), by = within(COARSE), l = Math.max(0, left - long), t = Math.max(0, top - long), w = Math.min(width, right + long) - l, h = Math.min(height, bottom + long) - t, wide = Math.floor(w / by), high = Math.floor(h / by), size = wide * high;
  if (size < 30) return;
  const own = (p: number): number => Math.floor(p / w + t) * width + (p % w) + l, light = Float32Array.from({ length: w * h }, (_, p) => { const q = own(p), from = roles[q] === FILL_HOLE ? filled : image.data; return Math.log((from[q * 4]! + from[q * 4 + 1]! + from[q * 4 + 2]!) / 3 + ROOM); }), calm = blurred(light, w, h, by), fine = blurred(light, w, h, within(FINE));
  const much = new Float32Array(size), broad = new Float32Array(size), mean = new Float32Array(size), inside = new Uint8Array(size), open = new Uint8Array(size);
  for (let q = 0; q < size; q += 1) {
    let known = 0, gone = 0;
    for (let v = 0; v < by; v += 1) for (let u = 0; u < by; u += 1) { const p = (Math.floor(q / wide) * by + v) * w + (q % wide) * by + u, role = roles[own(p)]; much[q]! += Math.abs(light[p]! - fine[p]!) / by / by; broad[q] = Math.max(broad[q]!, Math.abs(light[p]! - calm[p]!)); mean[q]! += calm[p]! / by / by; if (role === FILL_HOLE) gone += 1; else if (role === FILL_KNOWN) known += 1; }
    if (known === by * by) open[q] = 1; else if (gone > by * by / 2) inside[q] = 1;
  }
  // What is usual is told by the ground right beside the place: farther off lie other things.
  const far = stepsTo((q) => inside[q] === 1, wide, high, BESIDE + 1), beside = [...open.keys()].filter((q) => open[q] && far[q]! <= BESIDE), middleOf = (of: Float32Array): number => { const all = beside.map((q) => of[q]!).sort((one, other) => one - other); return all[all.length >> 1] ?? 0; }, around = beside.length, usual = middleOf(much), usualBroad = middleOf(broad);
  if (around < 12 || usual < GRAIN) return;
  const more = new Float32Array(size), smooth = Uint8Array.from(inside, (is, q) => Number(is && much[q]! < SMOOTH * usual)), lends = Uint8Array.from(open, (is, q) => Number(is && much[q]! > USUAL[0] * usual && much[q]! < USUAL[1] * usual && broad[q]! < USUAL[1] * usualBroad)), across = new Int32Array(size), down = new Int32Array(size);
  const { components, labels } = labelComponents(smooth, wide, high);
  const spots = components.map(({ id }) => [...labels.keys()].filter((q) => labels[q] === id));
  for (const cells of spots) {
    if (cells.length < LEAST) continue;
    let best = { cost: Infinity, dx: 0, dy: 0 };
    for (let dy = 1 - high; dy < high; dy += 1) for (let dx = 1 - wide; dx < wide; dx += 1) {
      let good = 0, off = 0;
      for (const q of cells) { const x = q % wide + dx, y = Math.floor(q / wide) + dy, at = y * wide + x; if (x >= 0 && y >= 0 && x < wide && y < high && lends[at] && Math.abs(mean[at]! - mean[q]!) < SAME) { good += 1; off += Math.abs(mean[at]! - mean[q]!); } }
      const cost = Math.hypot(dx, dy) + (off / Math.max(1, good)) * LIGHT + (1 - good / cells.length) * 200;
      if (good >= OPEN * cells.length && cost < best.cost) best = { cost, dx, dy };
    }
    if (best.cost === Infinity) {
      // No piece of ground is that large: its halves are looked for by themselves.
      const column = (q: number): number => q % wide, row = (q: number): number => Math.floor(q / wide), wayOf = (of: (q: number) => number): number => Math.max(...cells.map(of)) - Math.min(...cells.map(of)), of = wayOf(column) > wayOf(row) ? column : row, middle = (Math.max(...cells.map(of)) + Math.min(...cells.map(of))) / 2;
      if (wayOf(of) > 1) spots.push(cells.filter((q) => of(q) <= middle), cells.filter((q) => of(q) > middle));
      continue;
    }
    for (const q of cells) { more[q] = 1 - much[q]! / usual; across[q] = best.dx * by; down[q] = best.dy * by; }
  }
  for (let y = 0; y < high * by; y += 1) for (let x = 0; x < wide * by; x += 1) {
    const p = y * w + x, to = own(p);
    if (roles[to] !== FILL_HOLE) continue;
    // Each pixel mixes the pieces of the squares around it, so that no two of them meet in a step.
    const u = (x + 0.5) / by - 0.5, v = (y + 0.5) / by - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    let change = 0;
    for (const [m, n, share] of [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]] as const) {
      const q = Math.min(high - 1, Math.max(0, n)) * wide + Math.min(wide - 1, Math.max(0, m)), lx = x + across[q]!, ly = y + down[q]!, lent = ly * w + lx;
      if (!more[q] || lx < 0 || ly < 0 || lx >= w || ly >= h || roles[own(lent)] !== FILL_KNOWN) continue;
      change += share * more[q]! * (light[lent]! - calm[lent]! - light[p]! + calm[p]!);
    }
    if (change) for (let c = 0; c < 3; c += 1) filled[to * 4 + c] = (filled[to * 4 + c]! + ROOM) * Math.exp(change) - ROOM;
  }
}

/** The mean of a square around each pixel. */
function blurred(from: Float32Array, wide: number, high: number, by: number): Float32Array {
  const along = (given: Float32Array, many: number, count: number, step: number, next: number): Float32Array => {
    const out = new Float32Array(given.length);
    for (let row = 0; row < count; row += 1) {
      let sum = 0, known = 0;
      for (let i = 0; i < Math.min(by, many); i += 1) { sum += given[row * next + i * step]!; known += 1; }
      for (let i = 0; i < many; i += 1) { if (i + by < many) { sum += given[row * next + (i + by) * step]!; known += 1; } if (i - by - 1 >= 0) { sum -= given[row * next + (i - by - 1) * step]!; known -= 1; } out[row * next + i * step] = sum / known; }
    }
    return out;
  };
  return along(along(from, wide, high, 1, wide), high, wide, wide, 1);
}
