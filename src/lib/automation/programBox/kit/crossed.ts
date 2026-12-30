/**
 * A line of the ground that runs behind what goes, like the back edge of a table. Light that runs through from all sides would wipe it out,
 * so there the ground is carried from the one side of the place to the other along the line.
 */

/** Three colors for each cell. */
export interface Cells { readonly width: number; readonly height: number; readonly data: Float32Array }

/** The strip on one side, across the line: three colors for each step of it, NaN where nothing is known. */
type Strip = readonly (readonly number[])[];

/** It steps up or down on both sides of the place at nearly the same height: by so much of 255 at least, by so many times what the light changes there otherwise, no farther off its place than such a share. */
const LINE = 3, STANDS_OUT = 5, ASKEW = 0.12;
/** A band that is wider than such a share of the place's side is a strap or a pole that runs on past the place: nobody can say whether it is to go. It steps back by at least that share of its first step. */
const BAND = 0.15, BACK = 0.75;
/** The ground beside the place is read in strips so many cells wide. */
const STRIP = 8;
/** Away from the line the strip is evened over so many cells to both sides, or its grain would run through as streaks. */
const EVEN = 14;
const evened = (strip: Strip, line: number): Strip => strip.map((_, n) => { const by = Math.min(EVEN, Math.max(0, Math.abs(n - line) - 3)), some = strip.slice(Math.max(0, n - by), n + by + 1).filter(([one]) => !Number.isNaN(one!)); return [0, 1, 2].map((c) => (some.length ? some.reduce((sum, one) => sum + one[c]!, 0) / some.length : Number.NaN)); });

/** `isAcross`: from left to right. `one`, `other`: the ground at both ends; `shift`: how many cells farther the line lies at the other. */
export interface Crossing { readonly isAcross: boolean; readonly one: Strip; readonly other: Strip; readonly from: number; readonly to: number; readonly shift: number }

const light = (color: readonly number[] | undefined): number => (color ? (color[0]! + color[1]! + color[2]!) / 3 : Number.NaN);

/** The line that runs behind the place; null where there is none. */
export function crossingOf({ data, height, width }: Cells, gone: Uint8Array, kept: Uint8Array): Crossing | null {
  let left = width, top = height, right = 0, bottom = 0;
  gone.forEach((is, at) => { if (is) { const x = at % width, y = Math.floor(at / width); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  const read = (from: number, to: number, isAcross: boolean): Strip => Array.from({ length: isAcross ? height : width }, (_, n) => {
    const sum = [0, 0, 0];
    let count = 0;
    for (let i = from; i < to; i += 1) { const at = isAcross ? n * width + i : i * width + n; if (!gone[at] && !kept[at]) { count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += data[at * 3 + c]!; } }
    return sum.map((one) => (count ? one / count : Number.NaN));
  });
  const stepIn = (strip: Strip, start: number, end: number): { readonly at: number; readonly by: number } | null => {
    const long = end - start, lag = Math.max(2, Math.round(long / 24));
    if (long < 24) return null;
    const steps = Array.from({ length: long }, (_, n) => { let by = 0; for (let k = 0; k < lag; k += 1) by += light(strip[start + n + k + 1]) - light(strip[start + n - k]); return by / lag; }), known = steps.filter((one) => !Number.isNaN(one)).sort((a, b) => a - b);
    if (known.length < long / 2) return null;
    const usual = known[known.length >> 1]!, off = known.map((one) => Math.abs(one - usual)).sort((a, b) => a - b)[known.length >> 1]!;
    const best = steps.reduce((most, one, n) => (Math.abs(one - usual) > Math.abs(most.by) ? { at: n, by: one - usual } : most), { at: 0, by: 0 });
    const isBand = steps.some((one, n) => Math.abs(n - best.at) > BAND * long && Math.sign(one - usual) !== Math.sign(best.by) && Math.abs(one - usual) > Math.max(BACK * Math.abs(best.by), STANDS_OUT * off));
    return Math.abs(best.by) >= Math.max(LINE, STANDS_OUT * off) && !isBand ? best : null;
  };
  for (const isAcross of [true, false]) {
    const [from, to, start, end, most] = isAcross ? [left, right, top, bottom, width] : [top, bottom, left, right, height];
    if (from < 2 || to > most - 2) continue;
    const one = read(Math.max(0, from - STRIP), from, isAcross), other = read(to, Math.min(most, to + STRIP), isAcross), a = stepIn(one, start, end), b = stepIn(other, start, end);
    if (a && b && Math.sign(a.by) === Math.sign(b.by) && Math.abs(a.at - b.at) < ASKEW * (end - start)) return { isAcross, one: evened(one, start + a.at), other: evened(other, start + b.at), from: from - STRIP / 2, to: to + STRIP / 2, shift: b.at - a.at };
  }
  return null;
}

/** The ground as it goes on along that line, for every cell. */
export function alongLine({ height, width }: Cells, { from, isAcross, one, other, shift, to }: Crossing): Float32Array {
  const at = (strip: Strip, n: number, c: number): number => {
    const i = Math.max(0, Math.min(strip.length - 1, Math.floor(n))), j = Math.min(strip.length - 1, i + 1), a = Math.max(0, Math.min(1, n - i)), u = strip[i]![c]!, v = strip[j]![c]!;
    return Number.isNaN(u) ? v : Number.isNaN(v) ? u : u * (1 - a) + v * a;
  };
  return Float32Array.from({ length: width * height * 3 }, (_, p) => {
    const q = Math.floor(p / 3), x = q % width, y = Math.floor(q / width), c = p % 3, along = isAcross ? x : y, n = isAcross ? y : x, share = Math.max(0, Math.min(1, (along - from) / Math.max(1, to - from))), off = shift * share, a = at(one, n - off, c), b = at(other, n - off + shift, c);
    return Number.isNaN(a) ? b : Number.isNaN(b) ? a : a * (1 - share) + b * share;
  });
}
