/**
 * A mask as the runs of its rows. The photo has twelve million pixels and the rim of a thing in it ten thousand: what is asked
 * of a mask here costs by the length of its rim. Each function gives pixel for pixel what the same over the whole mask gives.
 */
import type { Box, Size } from '@/lib/automation/askChain/types';

export interface Runs {
  readonly width: number; readonly height: number;
  /** For each row its first run and the one after its last. */
  readonly first: Int32Array; readonly last: Int32Array;
  /** From and end of each run, in columns; the end is not in it. */
  readonly at: Int32Array;
}
export interface RunPart { readonly id: number; readonly pixels: number; readonly touchesFrame: boolean }
/** Connected parts, numbered from 1 in the order of their first pixels, and the part of each run. */
export interface RunParts { readonly ids: Int32Array; readonly parts: readonly RunPart[] }

function writer(width: number, height: number): { begin(y: number): void; end(y: number): void; add(from: number, end: number): void; join(from: number, end: number): void; done(): Runs } {
  const first = new Int32Array(height), last = new Int32Array(height);
  let at = new Int32Array(4096), many = 0, start = 0;
  const add = (from: number, end: number): void => {
    if (many + 2 > at.length) { const more = new Int32Array(at.length * 2); more.set(at); at = more; }
    at[many] = from; at[many + 1] = end; many += 2;
  };
  return {
    begin: (y) => { first[y] = many >> 1; start = many; },
    end: (y) => { last[y] = many >> 1; },
    add,
    /** What begins in or right after the last run of this row makes that one longer. */
    join: (from, end) => { if (many > start && from <= at[many - 1]!) { if (end > at[many - 1]!) at[many - 1] = end; } else add(from, end); },
    done: () => ({ width, height, first, last, at }),
  };
}

const EMPTY = 0, FULL = 0xffffffff;
/** Four pixels at a time, where the bytes lie so that they can be read like that. */
export const wordsOf = (cover: Uint8Array): Uint32Array | null => (cover.byteOffset % 4 ? null : new Uint32Array(cover.buffer, cover.byteOffset, cover.length >> 2));

/** Where the cover is at least so much (1 or more), for several such limits at once: the mask is read a single time. */
export function runsAt(cover: Uint8Array, width: number, height: number, ...least: readonly number[]): Runs[] {
  const all = least.map(() => writer(width, height)), words = wordsOf(cover), many = least.length, from = new Int32Array(many);
  for (let y = 0; y < height; y += 1) {
    const start = y * width, end = start + width;
    for (let k = 0; k < many; k += 1) { all[k]!.begin(y); from[k] = -1; }
    let p = start;
    while (p < end) {
      const word = words && !(p & 3) && p + 4 <= end ? words[p >> 2]! : 1, isFast = word === EMPTY || word === FULL, value = cover[p]!;
      for (let k = 0; k < many; k += 1) if (value >= least[k]! !== from[k]! >= 0) { if (from[k]! < 0) from[k] = p; else { all[k]!.add(from[k]! - start, p - start); from[k] = -1; } }
      if (isFast) do p += 4; while (p + 4 <= end && words![p >> 2] === word); else p += 1;
    }
    for (let k = 0; k < many; k += 1) { if (from[k]! >= 0) all[k]!.add(from[k]! - start, width); all[k]!.end(y); }
  }
  return all.map((one) => one.done());
}
export const runsOf = (cover: Uint8Array, width: number, height: number, least: number, isBelow = false): Runs => { const [one] = runsAt(cover, width, height, least) as [Runs]; return isBelow ? outsideOf(one) : one; };
export const outsideOf = (one: Runs): Runs => less(wholeOf(one.width, one.height), one);

/** The same runs in another picture, so far to the right and down; what lies outside of it is left out. */
export function moved({ at, first, height: rows, last }: Runs, dx: number, dy: number, width: number, height: number): Runs {
  const out = writer(width, height);
  for (let y = 0; y < height; y += 1) {
    out.begin(y);
    if (y >= dy && y - dy < rows) for (let n = first[y - dy]!; n < last[y - dy]!; n += 1) { const from = Math.max(0, at[n * 2]! + dx), end = Math.min(width, at[n * 2 + 1]! + dx); if (from < end) out.add(from, end); }
    out.end(y);
  }
  return out.done();
}

function unite(a: Runs, y: number, b: Runs, v: number, join: (from: number, end: number) => void): void {
  let i = a.first[y]!, j = b.first[v]!;
  const m = a.last[y]!, n = b.last[v]!;
  while (i < m || j < n) {
    if (j === n || (i < m && a.at[i * 2]! <= b.at[j * 2]!)) { join(a.at[i * 2]!, a.at[i * 2 + 1]!); i += 1; } else { join(b.at[j * 2]!, b.at[j * 2 + 1]!); j += 1; }
  }
}

/** Wider by so many pixels on all sides: the squares of `grown`, in blocks of rows as there. */
export function grownRuns(one: Runs, by: number): Runs {
  const { at, first, height, last, width } = one, reach = Math.ceil(by), deep = Math.floor(by), block = 2 * deep + 1, wide = writer(width, height);
  for (let y = 0; y < height; y += 1) {
    wide.begin(y);
    for (let n = first[y]!; n < last[y]!; n += 1) wide.join(Math.max(0, at[n * 2]! - reach), Math.min(width, at[n * 2 + 1]! + reach));
    wide.end(y);
  }
  const rows = wide.done();
  if (deep < 1) return rows;
  const empty: Runs = { ...rows, first: new Int32Array(height), last: new Int32Array(height) };
  /** In each block of rows all from its first row down to each, or from its last row up to each. */
  const summed = (from: number, way: 1 | -1, isNew: (y: number) => boolean): Runs => {
    const sum = writer(width, height);
    let soFar = sum.done();
    for (let y = from; y >= 0 && y < height; y += way) { sum.begin(y); unite(rows, y, isNew(y) ? empty : soFar, isNew(y) ? y : y - way, sum.join); sum.end(y); soFar = sum.done(); }
    return soFar;
  };
  const down = summed(0, 1, (y) => y % block === 0), up = summed(height - 1, -1, (y) => y === height - 1 || (y + 1) % block === 0), out = writer(width, height);
  for (let y = 0; y < height; y += 1) {
    const low = Math.min(height - 1, y + deep), high = y - deep, isInOne = high >= 0 && high % block > 0 && Math.floor(high / block) === Math.floor(low / block);
    out.begin(y);
    unite(isInOne ? empty : down, low, high < 0 ? empty : up, Math.max(0, high), out.join);
    out.end(y);
  }
  return out.done();
}

/** What is in the one and not in the other. */
export function less(one: Runs, other: Runs): Runs {
  const { height, width } = one, out = writer(width, height);
  for (let y = 0; y < height; y += 1) {
    out.begin(y);
    let j = other.first[y]!;
    for (let n = one.first[y]!; n < one.last[y]!; n += 1) {
      const end = one.at[n * 2 + 1]!;
      let from = one.at[n * 2]!;
      while (j < other.last[y]! && other.at[j * 2 + 1]! <= from) j += 1;
      for (let k = j; k < other.last[y]! && other.at[k * 2]! < end; k += 1) { if (other.at[k * 2]! > from) out.add(from, other.at[k * 2]!); from = Math.max(from, other.at[k * 2 + 1]!); }
      if (from < end) out.add(from, end);
    }
    out.end(y);
  }
  return out.done();
}
/** What is in either. */
export function joined(one: Runs, other: Runs): Runs {
  const out = writer(one.width, one.height);
  for (let y = 0; y < one.height; y += 1) { out.begin(y); unite(one, y, other, y, out.join); out.end(y); }
  return out.done();
}
export const both = (one: Runs, other: Runs): Runs => less(one, less(one, other));
/** A box in a picture, and all of it. */
export function boxed({ bottom, left, right, top }: Box, { height, width }: Size): Runs {
  const out = writer(width, height), from = Math.max(0, left), end = Math.min(width, right);
  for (let y = 0; y < height; y += 1) { out.begin(y); if (y >= top && y < bottom && from < end) out.add(from, end); out.end(y); }
  return out.done();
}
export const wholeOf = (width: number, height: number): Runs => boxed({ left: 0, top: 0, right: width, bottom: height }, { height, width });
/** The box round all runs. */
export function boxIn({ at, first, height, last, width }: Runs): Box | null {
  let left = width, right = 0, top = -1, bottom = 0;
  for (let y = 0; y < height; y += 1) if (last[y]! > first[y]!) { if (top < 0) top = y; bottom = y + 1; left = Math.min(left, at[first[y]! * 2]!); right = Math.max(right, at[last[y]! * 2 - 1]!); }
  return top < 0 ? null : { left, top, right, bottom };
}

/** Each run, as places in the picture. */
export function eachRun({ at, first, height, last, width }: Runs, visit: (from: number, end: number, run: number) => void): void {
  for (let y = 0; y < height; y += 1) for (let n = first[y]!; n < last[y]!; n += 1) visit(y * width + at[n * 2]!, y * width + at[n * 2 + 1]!, n);
}
export function pixelsIn(one: Runs): number { let sum = 0; eachRun(one, (from, end) => { sum += end - from; }); return sum; }
export const filledIn = (out: Uint8Array, one: Runs, value: number): Uint8Array => { eachRun(one, (from, end) => { out.fill(value, from, end); }); return out; };

/** `near`: 0 where only sides connect, 1 where corners do as well. */
export function partsOf({ at, first, height, last, width }: Runs, near: 0 | 1): RunParts {
  const many = height ? last[height - 1]! : 0, up = new Int32Array(many), rootOf = (run: number): number => { let root = run; while (up[root] !== root) root = up[root] = up[up[root]!]!; return root; };
  for (let y = 0; y < height; y += 1) {
    let above = y ? first[y - 1]! : 0;
    const stop = y ? last[y - 1]! : 0;
    for (let run = first[y]!; run < last[y]!; run += 1) {
      const from = at[run * 2]!, end = at[run * 2 + 1]!;
      let root = up[run] = run;
      while (above < stop && at[above * 2 + 1]! + near <= from) above += 1;
      for (let one = above; one < stop && at[one * 2]! < end + near; one += 1) { const other = rootOf(one); if (other < root) { up[root] = other; root = other; } else up[other] = root; }
    }
  }
  const ids = new Int32Array(many), found: { id: number; pixels: number; touchesFrame: boolean }[] = [];
  for (let y = 0; y < height; y += 1) for (let run = first[y]!; run < last[y]!; run += 1) {
    const root = rootOf(run), from = at[run * 2]!, end = at[run * 2 + 1]!, id = ids[run] = root === run ? found.push({ id: found.length + 1, pixels: 0, touchesFrame: false }) : ids[root]!, part = found[id - 1]!;
    part.pixels += end - from;
    if (from === 0 || end === width || y === 0 || y === height - 1) part.touchesFrame = true;
  }
  return { ids, parts: found };
}
/** Only the runs of these parts. */
export function chosenOf(one: Runs, { ids, parts }: RunParts, isChosen: (part: RunPart) => boolean): Runs {
  const { at, first, height, last, width } = one, is = parts.map(isChosen), out = writer(width, height);
  for (let y = 0; y < height; y += 1) { out.begin(y); for (let n = first[y]!; n < last[y]!; n += 1) if (is[ids[n]! - 1]) out.add(at[n * 2]!, at[n * 2 + 1]!); out.end(y); }
  return out.done();
}
/** The places of these runs for which something holds. */
export function thoseOf(one: Runs, holds: (p: number) => boolean): Runs {
  const { at, first, height, last, width } = one, out = writer(width, height);
  for (let y = 0; y < height; y += 1) {
    out.begin(y);
    for (let n = first[y]!; n < last[y]!; n += 1) for (let p = y * width + at[n * 2]!, end = y * width + at[n * 2 + 1]!; p < end; p += 1) if (holds(p)) out.join(p - y * width, p - y * width + 1);
    out.end(y);
  }
  return out.done();
}
