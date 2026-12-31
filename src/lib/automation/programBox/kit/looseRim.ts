/**
 * Loose hair, fur and threads beside what stays sharp. A mask takes them for half there and the wall between them too. Where the ground there is smooth it
 * can be told what the ground is without them; then each hair stays as the photo has it, and only the ground between them is changed. Where the ground is
 * itself full of detail, hair and ground cannot be told apart by plain code: that is said.
 */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import type { Picture } from './pictures';
import { wider } from './shadowOf';

export interface LooseRim {
  /** What the ground is there without any hair, in steps of 256, three for each cell. */ readonly ground: Float32Array;
  /** 0 to 1 for each cell: how far the photo's own pixels are kept there. */ readonly kept: Float32Array;
  readonly cell: number; readonly width: number; readonly height: number;
  /** 1 where a hair is, or its dark or light rim. */ readonly isHair: Uint8Array;
  /** So much loose rim lies on a ground that is full of detail, as a share of the whole rim; a head of hair may have more than 1. */ readonly lost: number;
}

/** Cells on the long side. */
const CELLS = 320;
/** Hair stands off from its head so far, in shares of the long side; what the ground is like is read as far again. */
const BAND = 0.05;
/** A curl hangs out of its mask no farther, in shares of the long side. */
const HANG = 0.12;
/** A clean rim is no wider, for each 1000 pixels of the long side. */
const RIM = 2.5;
/** Cover from here on is the thing itself; from there on some of it. */
const WHOLE = 200, SOME = 24;
/** Steps of 256: within these a smooth ground stays in one cell, and from one to the next beyond its own slope. */
const CALM = 9;
/** Beside the thing a pixel so far from the ground is a hair. */
const HAIR = 5;
/** Along a clean rim the photo's own pixels are kept for so many cells: a mask may lie a little inside of its thing. */
const CLEAN = 3;
/** So many cells on both sides of a line of the ground belong to it. */
const BESIDE_LINE = 3;

/**
 * A mask often cuts curls off altogether. Fine detail that hangs on the thing before a ground without any is its hair; what runs on past its reach is a line
 * of the ground, or another thing. It is followed through all that is not smooth, for a horizon lies before calm sky in the gap between a tail and a head, and
 * before waves farther out; and behind the thing. Gives 1 for each cell of such a line: no hair is told from it.
 */
function hangingOn({ hang, height, isRead, loose, spread, toFull, width }: { readonly width: number; readonly height: number; readonly hang: number; readonly spread: Float32Array; readonly isRead: Uint8Array; readonly toFull: Uint16Array; readonly loose: Uint8Array }): Uint8Array {
  const count = width * height, sums = new Float32Array((width + 1) * (height + 1) * 2), isBusy = Uint8Array.from(isRead, (one, c) => (one && spread[c]! > CALM * 1.6 ? 1 : 0)), isLine = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) for (let x = 0, a = 0, b = 0; x < width; x += 1) { const c = y * width + x, to = ((y + 1) * (width + 1) + x + 1) * 2; if (isRead[c] && toFull[c]! > hang / 2) { a += 1; b += 1 - isBusy[c]!; } sums[to] = sums[to - (width + 1) * 2]! + a; sums[to + 1] = sums[to - (width + 1) * 2 + 1]! + b; }
  const { components, labels } = labelComponents(isBusy, width, height, 8), touches = new Set<number>(), runsOn = new Set<number>(), fine = new Map<number, number[]>(components.map(({ id }) => [id, []]));
  for (let c = 0; c < count; c += 1) {
    if (!isBusy[c]) continue;
    const id = labels[c]!;
    if (toFull[c]! <= 1) touches.add(id);
    if (toFull[c]! >= hang) runsOn.add(id);
    if (toFull[c]! > hang) continue;
    const x = c % width, y = (c - x) / width, l = Math.max(0, x - hang), r = Math.min(width, x + hang + 1), t = Math.max(0, y - hang) * (width + 1), d = Math.min(height, y + hang + 1) * (width + 1), sum = (n: number): number => sums[(d + r) * 2 + n]! - sums[(d + l) * 2 + n]! - sums[(t + r) * 2 + n]! + sums[(t + l) * 2 + n]!;
    if (sum(0) > 4 && sum(1) > sum(0) * 0.9) fine.get(id)!.push(c);
  }
  // Seen through a gap, a line comes out again on both sides of the thing.
  const comesOut = (from: number, way: -1 | 1): boolean => {
    const row = from - from % width;
    let c = from + way;
    while (c >= row && c < row + width && !isRead[c]) c += way;
    return c >= row && c < row + width && [-2, -1, 0, 1, 2].some((by) => runsOn.has(labels[c + by * width] ?? 0));
  }, isBehind = (cells: readonly number[]): boolean => comesOut(cells.reduce((a, b) => (b % width < a % width ? b : a)), -1) && comesOut(cells.reduce((a, b) => (b % width > a % width ? b : a)), 1), hair: number[] = [];
  for (const [id, cells] of fine) {
    if (!cells.length) continue;
    if (runsOn.has(id) || (touches.has(id) && isBehind(cells))) for (const c of cells) isLine[c] = 1;
    else if (touches.has(id)) hair.push(...cells);
  }
  // Between two lines, as shore and horizon are, lies more of the same ground.
  const wide = wider(isLine, width, height, BESIDE_LINE);
  for (let c = 0; c < count; c += 1) if (loose[c]) wide[c] = 0;
  for (const c of hair) if (!wide[c] && toFull[c]! > 1) loose[c] = 1;
  return wide;
}

export function looseRim({ data, height: h, width: w }: Picture, own: Uint8Array): LooseRim | null {
  const long = Math.max(w, h), cell = Math.max(2, Math.round(long / CELLS)), width = Math.ceil(w / cell), height = Math.ceil(h / cell), count = width * height, whole = new Uint8Array(own.length);
  for (let p = 0; p < own.length; p += 1) if (own[p]! > 127) whole[p] = 1;
  const near = wider(whole, w, h, Math.max(2, Math.round(RIM * long / 1000))), loose = new Uint8Array(count), full = new Uint8Array(count), inner = new Uint8Array(count).fill(1);
  for (let y = 0; y < h; y += 1) { const row = Math.floor(y / cell) * width; for (let x = 0, p = y * w; x < w; x += 1, p += 1) { const c = row + Math.floor(x / cell); if (own[p]! > WHOLE) full[c] = 1; else { inner[c] = 0; if (own[p]! > SOME && !near[p]) loose[c] = 1; } } }
  // A cell that is all thing is still its rim where the next one is open.
  const isAll = inner.slice();
  for (let c = 0; c < count; c += 1) { const x = c % width; if (isAll[c] && ((x > 0 && !full[c - 1]) || (x < width - 1 && !full[c + 1]) || (c >= width && !full[c - width]) || (c + width < count && !full[c + width]))) inner[c] = 0; }
  const band = Math.max(3, Math.round(BAND * long / cell)), hang = Math.round(HANG * long / cell), toFull = stepsTo((c) => full[c] === 1 || loose[c] === 1, width, height, hang * 3);
  // What a cell has for the most part, and how much is in it; hairs are few enough beside the head not to be that.
  const ground = new Float32Array(count * 3), spread = new Float32Array(count), isRead = new Uint8Array(count), each = Math.max(1, Math.floor(cell / 6)), values: number[][] = [[], [], []];
  for (let c = 0; c < count; c += 1) {
    if (full[c] || toFull[c]! > hang * 2) continue;
    for (const one of values) one.length = 0;
    const x = c % width, y = (c - x) / width;
    for (let v = y * cell; v < Math.min(h, (y + 1) * cell); v += each) for (let u = x * cell; u < Math.min(w, (x + 1) * cell); u += each) { const at = (v * w + u) * 4; if (own[at >> 2]! <= WHOLE) for (let k = 0; k < 3; k += 1) values[k]!.push(data[at + k]!); }
    const n = values[0]!.length;
    if (!n) continue;
    isRead[c] = 1;
    for (let k = 0; k < 3; k += 1) { const all = values[k]!.sort((a, b) => a - b); ground[c * 3 + k] = all[n >> 1]!; spread[c] = Math.max(spread[c]!, all[Math.floor(n * 0.9)]! - all[Math.floor(n * 0.1)]!); }
  }
  const isLine = hangingOn({ width, height, hang, spread, isRead, toFull, loose });
  let rims = 0;
  for (let c = 0; c < count; c += 1) rims += full[c]! - inner[c]!;
  if (!rims) return null;
  const toThing = stepsTo((c) => full[c] === 1, width, height, band * 3), toLoose = stepsTo((c) => loose[c] === 1, width, height, band * 3), toRim = stepsTo((c) => loose[c] === 1 || (full[c] === 1 && !inner[c]), width, height, band * 3);
  // Out of reach of the hair the ground tells what it is; between them it has to be like that, or it is a hair, a curl or a shadow.
  const isSure = new Uint8Array(count);
  for (let c = 0; c < count; c += 1) if (isRead[c] && spread[c]! <= CALM * 1.6 && toLoose[c]! > 1 && toThing[c]! > 1) isSure[c] = 1;
  const told = ground.slice(), goOn = (sure: Uint8Array): Float32Array => {
    const out = new Float32Array(count * 3), has = sure.slice();
    for (let c = 0; c < count; c += 1) if (sure[c]) for (let k = 0; k < 3; k += 1) out[c * 3 + k] = told[c * 3 + k]!;
    for (let far = band * 2; far >= 1; far = far > 1 ? Math.floor(far / 1.6) : 0) for (let turn = 0; turn < (far > 2 ? 1 : 4); turn += 1) {
      const was = out.slice(), had = has.slice();
      for (let c = 0; c < count; c += 1) {
        if (sure[c] || (inner[c] && toRim[c]! > 2) || toRim[c]! > band * 2) continue;
        const x = c % width, y = (c - x) / width; let n = 0, r = 0, g = 0, b = 0;
        for (let i = 0; i < 8; i += 1) { const u = x + Math.round(Math.cos(i * Math.PI / 4) * far), v = y + Math.round(Math.sin(i * Math.PI / 4) * far); if (u < 0 || v < 0 || u >= width || v >= height) continue; const q = v * width + u; if ((full[q] && far > 2) || !had[q]) continue; n += 1; r += was[q * 3]!; g += was[q * 3 + 1]!; b += was[q * 3 + 2]!; }
        if (n) { has[c] = 1; out[c * 3] = r / n; out[c * 3 + 1] = g / n; out[c * 3 + 2] = b / n; }
      }
    }
    // One cell more all around, so that a place between two cells has both of them.
    for (let turn = 0; turn < 3; turn += 1) { const had = has.slice(); for (let c = 0; c < count; c += 1) if (!had[c] && toRim[c]! <= 6) for (const q of [c % width ? c - 1 : -1, (c + 1) % width ? c + 1 : -1, c - width, c + width]) if (q >= 0 && q < count && had[q]) { has[c] = 1; for (let k = 0; k < 3; k += 1) out[c * 3 + k] = out[q * 3 + k]!; break; } }
    for (let c = 0; c < count; c += 1) if (!has[c]) out[c * 3] = -1;
    return out;
  };
  let bare = goOn(isSure);
  for (let turn = 0; turn < 2; turn += 1) {
    for (let c = 0; c < count; c += 1) if (isRead[c] && !isSure[c] && toThing[c]! > 0 && spread[c]! <= CALM * 2 && [0, 1, 2].every((k) => Math.abs(told[c * 3 + k]! - bare[c * 3 + k]!) <= CALM * 0.6)) isSure[c] = 1;
    bare = goOn(isSure);
  }
  // Is it smooth there? Of the open cells around a place nearly all have to be.
  const kept = new Float32Array(count), sums = new Float32Array((width + 1) * (height + 1) * 2);
  for (let y = 0; y < height; y += 1) for (let x = 0, a = 0, b = 0; x < width; x += 1) { const c = y * width + x, isOpen = isRead[c] === 1 && toLoose[c]! > 1 && toRim[c]! <= band * 2 && toThing[c]! > 1; if (isOpen) { a += 1; b += isSure[c]!; } const to = ((y + 1) * (width + 1) + x + 1) * 2; sums[to] = sums[to - (width + 1) * 2]! + a; sums[to + 1] = sums[to - (width + 1) * 2 + 1]! + b; }
  let lost = 0;
  for (let c = 0; c < count; c += 1) {
    if ((inner[c] && toRim[c]! > 2) || (toRim[c]! >= CLEAN && toLoose[c]! >= band)) continue;
    const x = c % width, y = (c - x) / width;
    let open = 0, calm = 0;
    // In the middle of a wide head of hair the open ground is farther off.
    for (let far = band; far <= band * 4 && open <= 4; far *= 2) { const l = Math.max(0, x - far), r = Math.min(width, x + far + 1), t = Math.max(0, y - far) * (width + 1), d = Math.min(height, y + far + 1) * (width + 1), sum = (n: number): number => sums[(d + r) * 2 + n]! - sums[(d + l) * 2 + n]! - sums[(t + r) * 2 + n]! + sums[(t + l) * 2 + n]!; open = sum(0); calm = open > 4 ? Math.min(1, Math.max(0, (sum(1) / open - 0.55) / 0.3)) : 0; }
    kept[c] = bare[c * 3]! < 0 || isLine[c] ? 0 : calm * Math.min(1, Math.max(1 - toLoose[c]! / band, inner[c] ? 1 : 1 - toRim[c]! / CLEAN) * 2);
    if (loose[c]) lost += 1 - calm;
  }
  const isHair = new Uint8Array(own.length);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const p = y * w + x, c = Math.floor(y / cell) * width + Math.floor(x / cell); if (kept[c]! > 0 && own[p]! <= WHOLE) { let off = 0; for (let k = 0; k < 3; k += 1) off = Math.max(off, Math.abs(data[p * 4 + k]! - bare[c * 3 + k]!)); if (off > HAIR * 1.6) isHair[p] = 1; } }
  return { ground: bare, kept, cell, width, height, isHair: wider(isHair, w, h, 1), lost: lost / rims };
}
