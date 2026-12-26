/**
 * The exact place of a straight horizon.
 *
 * `findHorizon` in `skyline.ts` finds the line on a small picture, so it lies a few pixels of the photo beside the
 * edge. Here it moves onto the edge itself, on the finer picture. Where nothing stands in front of it, the line alone
 * says what is sky: sea and sky can be so much alike that the grain of the photo would decide from pixel to pixel.
 */
import { boxBlur, ramp } from './skyGuidedFilter';

export interface PlacedHorizon {
  /** For each column the border between sky and land, in rows from the top. */
  readonly border: Float32Array;
  /** Half of the rows in which the one turns into the other: more of them out of focus or in haze. */
  readonly half: Float32Array;
  /** Close to the border: 1 where only sky and land meet, 0 where something stands in front. */
  readonly free: Float32Array;
}

interface Picture {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** 1 where the sky was found. */
  readonly inside: Uint8Array;
  readonly w: number;
  readonly h: number;
}

/** How many rows above and below the first guess are looked at, and then above and below the best line. */
const LOOK = 14;
const CLOSE = 7;

const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * `found` holds the first row of land for each column of a picture `foundHeight` rows high. Null when the edge runs up
 * and down beside that line, like a row of hills.
 */
export function placeHorizon(found: Int32Array, foundHeight: number, { r, g, b, inside, w, h }: Picture): PlacedHorizon | null {
  const photo = [r, g, b];
  // The straight line through the rows that were found, as its height in the middle and its rise over the width.
  let middle = 0, rise = 0, wide = 0;
  found.forEach((row, x) => {
    const across = (x + 0.5) / found.length - 0.5;
    middle += row * h / foundHeight / found.length;
    rise += across * row * h / foundHeight;
    wide += across * across;
  });
  rise /= wide;
  const lineAt = (x: number, more = 0, moreRise = 0): number => middle + more + (rise + moreRise) * ((x + 0.5) / w - 0.5);
  const mean = (channel: Float32Array, x: number, from: number, to: number): number => {
    let sum = 0;
    for (let y = from; y <= to; y += 1) sum += channel[Math.max(0, Math.min(h - 1, y)) * w + x]!;
    return sum / (to - from + 1);
  };

  // The change from sky to land that most columns show, and how much of it lies at each row close by.
  const way = photo.map((channel) => median(Array.from({ length: w }, (_, x) => {
    const at = Math.round(lineAt(x));
    return mean(channel, x, at + 4, at + 8) - mean(channel, x, at - 9, at - 5);
  })));
  const size = Math.max(1e-3, Math.hypot(...way));
  const rows = LOOK * 2 + 1;
  const change = new Float32Array(w * rows);
  for (let x = 0; x < w; x += 1) for (let k = 0; k < rows; k += 1) {
    const at = Math.round(lineAt(x)) + k - LOOK;
    let along = 0;
    photo.forEach((channel, c) => { along += (mean(channel, x, at, at + 1) - mean(channel, x, at - 2, at - 1)) * way[c]! / size; });
    // A person or a mast in front counts no more than the horizon itself.
    change[x * rows + k] = Math.max(-size, Math.min(size, along));
  }
  const changeOn = (more: number, moreRise: number): number => {
    let sum = 0;
    for (let x = 0; x < w; x += 1) {
      const k = Math.round(lineAt(x, more, moreRise)) - Math.round(lineAt(x)) + LOOK;
      sum += change[x * rows + Math.max(0, Math.min(rows - 1, k))]!;
    }
    return sum / w;
  };
  let best = 0, more = 0, moreRise = 0;
  for (let turn = -CLOSE; turn <= CLOSE; turn += 1) for (let up = -CLOSE; up <= CLOSE; up += 0.5) {
    const value = changeOn(up, turn);
    if (value > best) { best = value; more = up; moreRise = turn; }
  }

  // Column by column, where the sky reaches the line: how far from it the edge lies, and in how many rows it changes.
  // Along the line the grain of the photo and the waves of the sea even out.
  const calm = Array.from({ length: CLOSE * 2 + 1 }, (_, k) => boxBlur(Float32Array.from({ length: w }, (__, x) => {
    const at = Math.round(lineAt(x, more, moreRise)) - Math.round(lineAt(x)) + LOOK + k - CLOSE;
    return change[x * rows + Math.max(0, Math.min(rows - 1, at))]!;
  }), w, 1, Math.max(3, Math.round(w * 0.012))));
  const edges: { readonly x: number; readonly off: number; readonly rows: number }[] = [];
  for (let x = 0; x < w; x += 1) {
    const line = lineAt(x, more, moreRise);
    if (!inside[Math.max(0, Math.round(line) - 9) * w + x]) continue;
    // The clear edge closest to the line. The strongest one may be a dark wave a little below it.
    const clear = calm.reduce((most, along) => Math.max(most, along[x]!), 0) * 0.5;
    let peak = CLOSE, away = CLOSE + 1;
    calm.forEach((along, k) => { if (along[x]! >= clear && Math.abs(k - CLOSE) < away) { peak = k; away = Math.abs(k - CLOSE); } });
    while (peak > 0 && calm[peak - 1]![x]! > calm[peak]![x]!) peak -= 1;
    while (peak < CLOSE * 2 && calm[peak + 1]![x]! > calm[peak]![x]!) peak += 1;
    let first = peak, last = peak;
    const enough = calm[peak]![x]! * 0.35;
    while (first > 0 && calm[first - 1]![x]! >= enough) first -= 1;
    while (last < CLOSE * 2 && calm[last + 1]![x]! >= enough) last += 1;
    let sum = 0, weight = 0;
    for (let k = first; k <= last; k += 1) { sum += (k - CLOSE) * calm[k]![x]!; weight += calm[k]![x]!; }
    if (weight <= 0) continue;
    edges.push({ x, off: Math.round(line) + sum / weight - line, rows: last - first + 1 });
  }
  const usual = median(edges.map(({ rows: deep }) => deep));
  const onLine = edges.filter(({ off }) => Math.abs(off) <= 1 + Math.max(0.5, (usual - 2) / 2) / 2);
  if (edges.length < w * 0.1 || onLine.length < edges.length * 0.6) return null;

  // Through a lens the line bends a little. It follows the edges, averaged over a long stretch: exact to a part of a row.
  // Haze and focus change along it too, on a shorter one.
  const known = new Float32Array(w), offs = new Float32Array(w), deeps = new Float32Array(w);
  for (const { x, off, rows: deep } of onLine) { known[x] = 1; offs[x] = off; deeps[x] = deep; }
  const long = Math.round(w * 0.12), nearKnown = boxBlur(known, w, 1, long), nearOffs = boxBlur(offs, w, 1, long);
  const border = Float32Array.from({ length: w }, (_, x) => lineAt(x, more, moreRise) + nearOffs[x]! / (nearKnown[x]! + 0.01));
  const short = Math.round(w * 0.04), closeKnown = boxBlur(known, w, 1, short), closeDeeps = boxBlur(deeps, w, 1, short);
  const half = Float32Array.from({ length: w }, (_, x) => (
    Math.max(0.5, ((closeDeeps[x]! + usual * 0.05) / (closeKnown[x]! + 0.05) - 2) / 2)
  ));

  // The colors on both sides of the line, and with them the one to expect in each row. Any other stands in front.
  const beside = (x: number, side: number): number => Math.round(border[x]! + (side ? half[x]! + 2 : -half[x]! - 10));
  const own = [0, 1].map((side) => photo.map((channel) => (
    Float32Array.from({ length: w }, (_, x) => mean(channel, x, beside(x, side), beside(x, side) + 5))
  )));
  const sides = own.map((side) => side.map((channel) => boxBlur(channel, w, 1, Math.max(2, Math.round(w * 0.006)))));
  const reaches = Float32Array.from({ length: w }, (_, x) => {
    for (let y = beside(x, 0); y <= beside(x, 0) + 5; y += 1) if (!inside[Math.max(0, y) * w + x]) return 0;
    return 1;
  });

  // Where the two differ clearly, the border goes down with the edge itself, like to a low place between dunes: to where
  // as much light comes from the land as from the sky. `land` holds the share of land from one row above the border on.
  const few = Math.max(2, Math.round(w * 0.003)), nearReaches = boxBlur(reaches, w, 1, few);
  const contrast = (x: number, below: readonly Float32Array[]): number => Math.hypot(...below.map((channel, c) => channel[x]! - sides[0]![c]![x]!));
  const land = Array.from({ length: CLOSE + 2 }, (_, k) => boxBlur(Float32Array.from({ length: w }, (__, x) => {
    const y = Math.max(0, Math.min(h - 1.01, border[x]! + k - 1.5)), above = Math.floor(y) * w + x;
    let along = 0;
    photo.forEach((channel, c) => {
      const from = sides[0]![c]![x]!, here = channel[above]! + (channel[above + w]! - channel[above]!) * (y - Math.floor(y));
      along += (here - from) * (sides[1]![c]![x]! - from);
    });
    return reaches[x]! * along / Math.max(1e-6, contrast(x, sides[1]!) ** 2);
  }), w, 1, few));
  for (let x = 0; x < w; x += 1) {
    if (!reaches[x]) continue;
    const [skyLight, landLight] = sides.map((side) => side.reduce((sum, channel) => sum + channel[x]!, 0.05));
    const even = Math.min(0.75, skyLight! / (skyLight! + landLight!));
    const share = (k: number): number => land[k]![x]! / nearReaches[x]!;
    const k = land.findIndex((_, row) => share(row) >= even);
    // The column's own color says whether it is clear: beside a dark pier the mean is dark, and the sea is not.
    if (k > 0) border[x]! += Math.max(0, k - 1 - (share(k) - even) / (share(k) - share(k - 1))) * ramp(0.18, 0.3, contrast(x, own[1]!));
  }

  const free = new Float32Array(w * h);
  for (let x = 0; x < w; x += 1) {
    if (!reaches[x]) continue;
    for (let y = Math.max(0, Math.floor(border[x]! - half[x]! - 6)); y < Math.min(h, border[x]! + half[x]! + 6); y += 1) {
      const share = ramp(-half[x]!, half[x]!, y + 0.5 - border[x]!);
      const strange = photo.map((channel, c) => channel[y * w + x]! - sides[0]![c]![x]! * (1 - share) - sides[1]![c]![x]! * share);
      free[y * w + x] = 1 - ramp(0.05, 0.12, Math.hypot(...strange));
    }
  }
  return { border, half, free };
}
