import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import type { ShownPhoto } from './shownOutline';
import { colorsOf } from './shownOutlineTidy';

/** A place in the photo's pixels. */
interface Corner { readonly x: number; readonly y: number }
interface Region { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** The longer side of the copy the sides are looked for in, and how far a side may lean, as a share of its length: each by itself, so that slanting lines do not crowd out the upright ones. */
const SIDE = 420, LEANS = [0.24, 0.5] as const;
/** Colors on both sides of a line are compared this far from it; a step of this much is an edge. */
const APART = 2, STEP = 9, CLEAR = 60;
/** A side stands out from both sides of it, this far away: carpet and gravel are edges everywhere, and a side there is on them by chance. */
const BESIDE = 7, GRAIN = 0.6;
/** Lines kept for each direction, and how near two may lie and still be the same one. */
const LINES = 26, SAME = 5;
/** A side of a flat thing: the share of it that lies on an edge, of the worst side, of all four and in each fifth of a side. */
const ON_EDGE = 0.77, ON_EDGES = 0.88, EACH_FIFTH = 0.55;
/** The four sides hold at least this much of the region, and what was found fills at least this much of them. */
const OF_REGION = 0.3, FOUND = 0.33;
/** What was found beyond the four sides, as a share of them, that is a part of its own: a bag's handles, a book's rings. */
const BEYOND = 0.012;
/** A small piece of that kind, and the most of the thing that a sliver of ground at its rim is. */
const CRUMB = 0.001, SLIVER = 0.03;
/** What is beyond the four sides and runs along the edge of the region this far, as a share of a side, is ground: a person draws the box round the whole thing. */
const ALONG = 0.1;

interface Line { readonly from: number; readonly to: number; readonly score: number; readonly sums: Float32Array; readonly steps: Float32Array; readonly before: Float32Array; readonly after: Float32Array }

/** The photo's region as a small copy, in floats. */
function smallOf({ width, rgba }: ShownPhoto, { x0, y0, x1, y1 }: Region): { w: number; h: number; look: Float32Array } {
  const scale = Math.min(1, SIDE / Math.max(x1 - x0, y1 - y0)), w = Math.max(8, Math.round((x1 - x0) * scale)), h = Math.max(8, Math.round((y1 - y0) * scale)), look = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const X0 = x0 + Math.floor(x * (x1 - x0) / w), X1 = Math.max(X0 + 1, x0 + Math.floor((x + 1) * (x1 - x0) / w)), Y0 = y0 + Math.floor(y * (y1 - y0) / h), Y1 = Math.max(Y0 + 1, y0 + Math.floor((y + 1) * (y1 - y0) / h));
    for (let Y = Y0; Y < Y1; Y += 1) for (let X = X0; X < X1; X += 1) for (let c = 0; c < 3; c += 1) look[(y * w + x) * 3 + c]! += rgba[(Y * width + X) * 4 + c]! / ((X1 - X0) * (Y1 - Y0));
  }
  return { w, h, look };
}

/**
 * 1 where the photo steps from one color to another across the direction `across`, and does so more than beside that place:
 * the thin crest of an edge, not the slope of a shadow. Read along rows for upright lines; `turned` swaps rows and columns.
 */
function crests(look: Float32Array, w: number, h: number, turned: boolean): { crest: Uint8Array; step: Float32Array; across: number; along: number } {
  const across = turned ? h : w, along = turned ? w : h, at = (k: number, n: number) => (turned ? k * w + n : n * w + k) * 3;
  const step = new Float32Array(across * along), crest = new Uint8Array(across * along);
  for (let n = 0; n < along; n += 1) for (let k = APART; k < across - APART; k += 1) {
    let most = 0;
    for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(look[at(k - APART, n) + c]! + look[at(k - 1, n) + c]! - look[at(k + 1, n) + c]! - look[at(k + APART, n) + c]!) / 2);
    step[n * across + k] = most;
  }
  // The last places have no neighbor to be weighed against.
  for (let n = 0; n < along; n += 1) for (let k = APART + 1; k < across - APART - 1; k += 1) {
    const i = n * across + k, own = step[i]!;
    // A place beside the crest counts too: a line falls between two pixels.
    if (own >= STEP && own >= step[i - 1]! && own >= step[i + 1]!) { crest[i] = 1; crest[i - 1] = 1; crest[i + 1] = 1; }
  }
  return { crest, step, across, along };
}

/** The straight lines that lie on the most edge, each from its place at the first row to its place at the last. */
function linesOn({ crest, step, across, along }: ReturnType<typeof crests>, most: number): Line[] {
  const lean = Math.round(along * most), found: { from: number; to: number; score: number }[] = [];
  for (let from = -lean; from < across + lean; from += 2) for (let to = from - lean; to <= from + lean; to += 2) {
    let run = 0, score = 0;
    // A long unbroken run counts, not crumbs of texture all over.
    for (let n = 0; n < along; n += 2) {
      const k = Math.round(from + (to - from) * n / (along - 1));
      run = k >= 0 && k < across && crest[n * across + k] ? Math.min(run + 1, 40) : Math.max(0, run - 4);
      score += run;
    }
    found.push({ from, to, score });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: { from: number; to: number; score: number }[] = [];
  for (const one of found) {
    if (kept.length === LINES || one.score <= 0) break;
    if (!kept.some(other => Math.abs(other.from - one.from) + Math.abs(other.to - one.to) < 2 * SAME)) kept.push(one);
  }
  return kept.map(line => {
    // Between the steps of the search lies the best place; of several alike, their middle.
    let top = -1, many = 0, fromAll = 0, toAll = 0;
    for (let from = line.from - 2; from <= line.from + 2; from += 0.5) for (let to = line.to - 2; to <= line.to + 2; to += 0.5) {
      let on = 0;
      for (let n = 0; n < along; n += 1) { const k = Math.round(from + (to - from) * n / (along - 1)); if (k > 0 && k < across - 1 && crest[n * across + k]) on += crest[n * across + k - 1]! + crest[n * across + k + 1]!; }
      if (on > top) { top = on; many = 0; fromAll = 0; toAll = 0; }
      if (on === top) { many += 1; fromAll += from; toAll += to; }
    }
    const best = { from: fromAll / many, to: toAll / many, score: line.score };
    const sums = new Float32Array(along + 1), steps = new Float32Array(along + 1), before = new Float32Array(along + 1), after = new Float32Array(along + 1);
    for (let n = 0; n < along; n += 1) {
      const k = Math.round(best.from + (best.to - best.from) * n / (along - 1)), on = k >= 0 && k < across && crest[n * across + k]! > 0;
      const near = (by: number) => Number(k + by >= 0 && k + by < across && crest[n * across + k + by]! > 0);
      before[n + 1] = before[n]! + near(-BESIDE); after[n + 1] = after[n]! + near(BESIDE);
      sums[n + 1] = sums[n]! + Number(on); steps[n + 1] = steps[n]! + (on ? Math.min(1, step[n * across + k]! / CLEAR) : 0);
    }
    return { ...best, sums, steps, before, after };
  });
}

/** The share of a line between two of its places that lies on edges; 0 where one fifth of it hardly does, or all beside it does too. */
function sideOn({ sums, before, after }: Line, from: number, to: number): number {
  const a = Math.max(0, Math.round(from)), b = Math.min(sums.length - 1, Math.round(to)), long = b - a;
  if (long < 10) return 0;
  for (let k = 0; k < 5; k += 1) { const p = a + Math.round(long * k / 5), q = a + Math.round(long * (k + 1) / 5); if (sums[q]! - sums[p]! < EACH_FIFTH * (q - p)) return 0; }
  if (Math.min(before[b]! - before[a]!, after[b]! - after[a]!) > GRAIN * long) return 0;
  return (sums[b]! - sums[a]!) / long;
}
/** How clear a side is, 0 to 1: the thing's own edge is clearer than that of its shadow. */
const clearOn = ({ steps }: Line, from: number, to: number): number => { const a = clampTo(from, steps.length - 1), b = clampTo(to, steps.length - 1); return (steps[b]! - steps[a]!) / Math.max(1, b - a); };

/** 1 inside four corners given clockwise from the top left. */
function insideFour(corners: readonly Corner[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    let left = Infinity, right = -Infinity;
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 4]!, py = y + 0.5;
      if ((a.y <= py) === (b.y <= py)) return;
      const x = a.x + (b.x - a.x) * (py - a.y) / (b.y - a.y);
      left = Math.min(left, x); right = Math.max(right, x);
    });
    for (let x = Math.max(0, Math.ceil(left - 0.5)); x < Math.min(width, right - 0.5); x += 1) out[y * width + x] = 1;
  }
  return out;
}

/**
 * The four corners, clockwise from the top left, of a flat thing with four straight sides in `region`: a book, a card, a box
 * seen from the front. Every side lies on an edge of the photo from corner to corner, and `found`, what a finder saw, lies
 * in it. The largest such thing counts, so a printed frame is not taken for the card. Null where there is none.
 */
export function fourSides(photo: ShownPhoto, region: Region, found: Uint8Array): readonly Corner[] | null {
  const { x0, y0, x1, y1 } = region;
  if (x1 - x0 < 24 || y1 - y0 < 24) return null;
  const { w, h, look } = smallOf(photo, region), columns = crests(look, w, h, false), rows = crests(look, w, h, true);
  const mine = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) { let row = 0; for (let x = 0; x < w; x += 1) { row += Number(found[(y0 + Math.floor((y + 0.5) * (y1 - y0) / h)) * photo.width + x0 + Math.floor((x + 0.5) * (x1 - x0) / w)]! >= 128); mine[(y + 1) * (w + 1) + x + 1] = mine[y * (w + 1) + x + 1]! + row; } }
  const all = mine[mine.length - 1]!;
  const cross = (v: Line, l: Line): Corner => {
    const a = (v.to - v.from) / (h - 1), b = (l.to - l.from) / (w - 1), y = (l.from + b * v.from) / (1 - a * b);
    return { x: v.from + a * y, y };
  };
  let best = null as { readonly corners: readonly Corner[]; readonly good: number } | null;
  for (const lean of LEANS) {
    const upright = linesOn(columns, lean), level = linesOn(rows, lean);
    for (const left of upright) for (const right of upright) {
      if (right.from + right.to - left.from - left.to < w * 0.4) continue;
      for (const top of level) for (const bottom of level) {
        if (bottom.from + bottom.to - top.from - top.to < h * 0.4) continue;
        const corners = [cross(left, top), cross(right, top), cross(right, bottom), cross(left, bottom)] as const, [a, b, c, d] = corners;
        if (corners.some(({ x, y }) => x < -2 || y < -2 || x > w + 1 || y > h + 1) || b.x - a.x < 10 || c.x - d.x < 10 || d.y - a.y < 10 || c.y - b.y < 10) continue;
        const area = ((a.x * b.y - b.x * a.y) + (b.x * c.y - c.x * b.y) + (c.x * d.y - d.x * c.y) + (d.x * a.y - a.x * d.y)) / 2;
        if (area < OF_REGION * w * h || best && area < best.good) continue;
        const sides = [sideOn(left, a.y, d.y), sideOn(right, b.y, c.y), sideOn(top, a.x, b.x), sideOn(bottom, d.x, c.x)], least = Math.min(...sides);
        if (least < ON_EDGE || sides.reduce((sum, v) => sum + v, 0) < ON_EDGES * 4) continue;
        const X0 = clampTo(Math.min(a.x, d.x), w), X1 = clampTo(Math.max(b.x, c.x), w), Y0 = clampTo(Math.min(a.y, b.y), h), Y1 = clampTo(Math.max(c.y, d.y), h);
        const seen = mine[Y1 * (w + 1) + X1]! - mine[Y0 * (w + 1) + X1]! - mine[Y1 * (w + 1) + X0]! + mine[Y0 * (w + 1) + X0]!;
        if (seen < FOUND * area || seen < 0.6 * all) continue;
        // The thing's own edges are clearer than those of its shadow and of what lies behind it; a printed frame leaves some of the found thing out.
        const clear = least * (clearOn(left, a.y, d.y) + clearOn(right, b.y, c.y) + clearOn(top, a.x, b.x) + clearOn(bottom, d.x, c.x)) / 4;
        const good = area * clear ** 1.5 - 0.5 * (all - seen);
        if (!best || good > best.good) best = { corners, good };
      }
    }
  }
  return best && best.corners.map(({ x, y }) => ({ x: x0 + (x + 0.5) * (x1 - x0) / w, y: y0 + (y + 0.5) * (y1 - y0) / h }));
}
const clampTo = (value: number, most: number): number => Math.max(0, Math.min(most, Math.round(value)));

/**
 * `mask` with a flat four-sided thing in `region` whole: its four sides are its outline, so no corner or side of it is
 * missing. What was found beyond them stays where it is a part of its own, and a sliver that has the ground's colors, at a
 * corner that is round in truth, stays out. Null where there is no such thing.
 */
export function withFourSides(photo: ShownPhoto, region: Region, mask: Uint8Array): Uint8Array | null {
  const corners = fourSides(photo, region, mask);
  if (!corners) return null;
  const { width, height } = photo, flat = insideFour(corners, width, height), area = flat.reduce((sum, v) => sum + v, 0), side = Math.sqrt(area), r = Math.max(2, Math.round(side * 0.008));
  // Rings of a book are many crumbs near each other, so crumbs are weighed together; a small piece counts by its colors.
  const near = dilate(flat, width, height, r), beyond = mask.map((v, i) => Number(v >= 128 && !near[i])), { labels, components } = labelComponents(dilate(beyond, width, height, 2 * r), width, height, 8);
  const like = colorsOf(photo, i => (mask[i]! >= 128 ? flat[i] ? 1 : -1 : near[i] ? -1 : 0)), many = new Float64Array(components.length + 1), ground = new Float64Array(components.length + 1), along = new Float64Array(components.length + 1);
  beyond.forEach((v, i) => {
    if (!v) return;
    const x = i % width, y = (i - x) / width;
    along[labels[i]!]! += Number(x === region.x0 || x === region.x1 - 1 || y === region.y0 || y === region.y1 - 1);
    many[labels[i]!]! += 1; ground[labels[i]!]! += Number(like(0, i) >= like(1, i));
  });
  const own = (id: number) => along[id]! < side * ALONG && (many[id]! >= area * BEYOND || many[id]! >= area * CRUMB && ground[id]! < many[id]! / 2);
  const back = dilate(beyond.map((v, i) => Number(v && own(labels[i]!))), width, height, r + 1);
  const out = flat.map((v, i) => v || back[i] && mask[i]! >= 128 ? 255 : 0);
  // What the finder left out at a rim is ground, at a round corner or in the thing's shadow, where the clearer edge parts it from
  // the thing; it is the thing where the clearer edge is the straight side.
  const added = out.map((v, i) => Number(v && mask[i]! < 128)), broad = erode(added, width, height, 2), slivers = labelComponents(added, width, height, 4), told = new Map(slivers.components.filter(({ pixels }) => pixels < area * SLIVER).map(({ id }) => [id, { broad: 0, within: 0, inner: 0, outward: 0, outer: 0 }]));
  const step = (i: number, by: number) => Math.max(...[0, 1, 2].map(c => Math.abs((photo.rgba[(i - 3 * by) * 4 + c] ?? 0) - (photo.rgba[(i + 4 * by) * 4 + c] ?? 0))));
  added.forEach((v, i) => {
    const one = v && told.get(slivers.labels[i]!);
    if (!one) return;
    one.broad += broad[i]!;
    for (const by of [1, -1, width, -width]) {
      if (!out[i + by]) { one.outward += step(i, by); one.outer += 1; }
      else if (!added[i + by]) { one.within += step(i, by); one.inner += 1; }
    }
  });
  const notIts = new Set([...told].filter(([, one]) => one.broad && one.outer && one.within * one.outer > one.outward * one.inner).map(([id]) => id));
  slivers.labels.forEach((id, i) => { if (notIts.has(id)) out[i] = 0; });
  return out;
}
