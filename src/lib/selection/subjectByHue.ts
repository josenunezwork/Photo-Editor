// A product whose hue its ground has at no brightness: black headphones on teal cloth in folds, an amber jar on pink fur.
// Light and shade take the ground through many tones, so neither its colour nor its edges tell it there; how far each
// tone leans to red or blue does. That is read along the rim of the photo, tone by tone, and compared everywhere else.

import { squareMost } from './subjectAcrossSurfaces';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Longest side of the grid, and the share of either side that is read as ground. */
const GRID = 360, RIM = 0.07;
/** Tones the ground is read in, the share of a tone's cells its spread holds, and the least spread, in levels. */
const TONES = 14, SPREAD = 0.9, LEAST_SPREAD = 0.8;
/** Spreads from the ground's hue from which a place is product, and up to which it is plainly ground. */
const UNLIKE = 2, ALIKE = 1.1;
/** Levels added to a brightness before a lean is taken as a share of it: the last few are noise. */
const DARK = 4;
/** A place this much darker than the darkest tone of the ground is not known to be ground, whatever its hue. */
const UNSEEN = 0.75;
const ROUNDS = 80;
/** Half the widest line that parts two pieces of one thing, in cells. */
const JOIN = 2;
/** Smallest and largest share of the photo, of a second thing beside it, and of its outline on the photo's own rim. */
const LEAST_AREA = 0.015, MOST_AREA = 0.6, SECOND_PIECE = 0.08, MOST_ON_RIM = 0.02;
/** Share of the product that must be told by its hue, of the rest that must read as ground, and of the outline that must lie on an edge. */
const LEAST_TOLD = 0.8, LEAST_EXPLAINED = 0.985, LEAST_ON_EDGE = 0.97;
/** Smallest opening that stays one, as a share of the photo. */
const LEAST_OPENING = 0.0006;
/** Share of the product an earlier answer must lack, or carry along as ground, to be replaced, and the most of what only it holds that may be another thing. A person is one unless nearly half is lacking. */
const MISSING_PIECE = 0.06, EXTRA_GROUND = 0.05, EXTRA_OTHER = 0.03, NO_PERSON = 0.4;
/** Share of the product an earlier answer must hold, or have on three of its sides. */
const LEAST_SPANNED = 0.9;
/** Least share of the product in one piece that only its hue tells. */
const LEAST_PIECE = 0.01;

export interface SubjectByHue {
  readonly width: number;
  readonly height: number;
  /** 255 inside the product, 0 outside. */
  readonly seed: Uint8Array;
  /** Whether each cell reads as the ground, in a tone the ground has. */
  readonly ground: Uint8Array;
}

/** Whether a cell lies between cells of `on`: left, right, above and below, one of the four free. */
export function between(on: (i: number) => boolean, w: number, h: number): (x: number, y: number) => boolean {
  const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1), top = new Int32Array(w).fill(h), foot = new Int32Array(w).fill(-1);
  for (let i = 0; i < w * h; i += 1) if (on(i)) {
    const x = i % w, y = (i - x) / w;
    left[y] = Math.min(left[y]!, x);
    right[y] = Math.max(right[y]!, x);
    top[x] = Math.min(top[x]!, y);
    foot[x] = Math.max(foot[x]!, y);
  }
  return (x, y) => Number(left[y]! < x) + Number(right[y]! > x) + Number(top[x]! < y) + Number(foot[x]! > y) >= 3;
}

/**
 * The product to take in place of `mask` (0 to 255, at any size), which lacks a real piece of it or carries ground along;
 * null when `mask` stands. What `mask` has beside the parts told by their hue stays where the ground is not seen in it.
 */
export function productByHue(found: SubjectByHue, mask: Uint8Array, width: number, height: number, person: boolean): Uint8Array | null {
  const { width: w, height: h, seed, ground } = found, n = w * h, old = new Uint8Array(n), out = seed.slice();
  let area = 0, missing = 0, spanned = 0;
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    old[i] = Number(mask[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128);
  }
  const held = between(i => old[i]! > 0 && seed[i]! > 0, w, h), inside = between(i => seed[i]! > 0, w, h);
  for (let i = 0; i < n; i += 1) if (seed[i]) { area += 1; spanned += Number(old[i]! > 0 || held(i % w, Math.floor(i / w))); }
  // A small piece that only its hue tells is as likely light on the ground.
  for (const cells of pieces(i => seed[i]! > 0 && !old[i], w, h)) if (cells.length >= area * LEAST_PIECE) missing += cells.length; else for (const i of cells) out[i] = 0;
  const reached: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (!out[i] && old[i] && inside(i % w, Math.floor(i / w))) out[i] = 255;
    if (out[i]) reached.push(i);
  }
  for (let k = 0; k < reached.length; k += 1) {
    const i = reached[k]!, x = i % w;
    for (const [j, within] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) if (within && !out[j] && old[j] && !ground[j]) { out[j] = 255; reached.push(j); }
  }
  let extra = 0, other = 0;
  for (let i = 0; i < n; i += 1) if (old[i] && !out[i]) { if (ground[i]) extra += 1; else other += 1; }
  if (person) return missing >= area * NO_PERSON ? out : null;
  // A mug never spans the board it stands on, whose hue is not the table's either.
  return spanned >= area * LEAST_SPANNED && (missing >= area * MISSING_PIECE || extra >= area * EXTRA_GROUND) && other <= area * EXTRA_OTHER ? out : null;
}

function quantile(values: number[], share: number): number {
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
}

/**
 * How many spreads each cell lies from the ground's own hue at its brightness, and how many the ground itself lies from
 * grey there: where that is little, a dark place may be either. `darker` marks what is darker than any ground at the rim.
 */
function apartFromGround(rgb: Float32Array, w: number, h: number): { apart: Float32Array; tells: Float32Array; darker: Uint8Array } {
  const n = w * h, tone = new Float32Array(n), red = new Float32Array(n), blue = new Float32Array(n), rim: number[] = [];
  const bx = Math.max(2, Math.round(w * RIM)), by = Math.max(2, Math.round(h * RIM));
  for (let i = 0; i < n; i += 1) {
    const mean = (rgb[i * 3]! + rgb[i * 3 + 1]! + rgb[i * 3 + 2]!) / 3, x = i % w, y = (i - x) / w;
    // As a share of the brightness, so that a fold keeps its hue from light to shade.
    tone[i] = mean; red[i] = (rgb[i * 3]! - mean) / (mean + DARK); blue[i] = (rgb[i * 3 + 2]! - mean) / (mean + DARK);
    if (x < bx || y < by || x >= w - bx || y >= h - by) rim.push(i);
  }
  rim.sort((a, b) => tone[a]! - tone[b]!);
  const tones = Array.from({ length: TONES }, (_, t) => {
    const cells = rim.slice(Math.floor(t * rim.length / TONES), Math.floor((t + 1) * rim.length / TONES));
    const r = quantile(cells.map(i => red[i]!), 0.5), b = quantile(cells.map(i => blue[i]!), 0.5);
    return { at: quantile(cells.map(i => tone[i]!), 0.5), r, b, spread: quantile(cells.map(i => Math.hypot(red[i]! - r, blue[i]! - b)), SPREAD) };
  });
  const last = tones[TONES - 1]!, apart = new Float32Array(n), tells = new Float32Array(n), darker = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (tone[i]! < tones[0]!.at * UNSEEN) darker[i] = 1;
    const t = Math.max(tones[0]!.at, Math.min(last.at, tone[i]!));
    let k = 1;
    while (k < TONES - 1 && tones[k]!.at < t) k += 1;
    const p = tones[k - 1]!, q = tones[k]!, share = (t - p.at) / Math.max(1e-3, q.at - p.at), r = p.r + (q.r - p.r) * share, b = p.b + (q.b - p.b) * share;
    const spread = Math.max(p.spread + (q.spread - p.spread) * share, LEAST_SPREAD / (tone[i]! + DARK));
    apart[i] = Math.hypot(red[i]! - r, blue[i]! - b) / spread; tells[i] = Math.hypot(r, b) / spread;
  }
  return { apart, tells, darker };
}

/** The connected pieces of `on`, largest first. */
function pieces(on: (i: number) => boolean, w: number, h: number): number[][] {
  const n = w * h, seen = new Uint8Array(n), found: number[][] = [];
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || !on(start)) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w;
      for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) if (inside && !seen[j] && on(j)) { seen[j] = 1; cells.push(j); }
    }
    found.push(cells);
  }
  return found.sort((a, b) => b.length - a.length);
}

/** Where a cell's own word is weak its neighbours decide, and across an edge of the photo they say little. */
function settle(rgb: Float32Array, own: Float32Array, w: number, h: number): Float32Array {
  const n = w * h, across = new Float32Array(n), down = new Float32Array(n);
  const mean = (i: number): number => (rgb[i * 3]! + rgb[i * 3 + 1]! + rgb[i * 3 + 2]!) / 3;
  // A step counts by how large it is for its own brightness: in the dark the outline is a matter of a few levels.
  const step = (i: number, j: number): number => Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!) / (12 + (mean(i) + mean(j)) / 2);
  const steps: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (i % w < w - 1) { across[i] = step(i, i + 1); steps.push(across[i]!); }
    if (i < n - w) { down[i] = step(i, i + w); steps.push(down[i]!); }
  }
  const quiet = Math.max(0.02, quantile(steps, 0.6)) * 2.5, bond = (d: number): number => Math.exp(-((d / quiet) ** 2)) + 0.004;
  for (let i = 0; i < n; i += 1) { across[i] = i % w < w - 1 ? bond(across[i]!) : 0; down[i] = i < n - w ? bond(down[i]!) : 0; }
  const out = own.map(v => v > 0 ? 1 : 0);
  for (let round = 0; round < ROUNDS; round += 1) for (let half = 0; half < 2; half += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1 + ((y + half) & 1); x < w - 1; x += 2) {
    const i = y * w + x, l = across[i - 1]!, r = across[i]!, u = down[i - w]!, d = down[i]!, word = Math.abs(own[i]!) * 0.5;
    out[i] = out[i]! + 1.8 * ((l * out[i - 1]! + r * out[i + 1]! + u * out[i - w]! + d * out[i + w]! + (own[i]! > 0 ? word : 0)) / (l + r + u + d + word) - out[i]!);
  }
  return out;
}

/** The one product a photo shows by its hue, or null. */
export function findSubjectByHue(photo: Photo): SubjectByHue | null {
  const { width, height, data } = photo, scale = Math.min(1, GRID / Math.max(width, height)), w = Math.round(width * scale), h = Math.round(height * scale), n = w * h;
  if (w < 64 || h < 64 || data.length !== width * height * 4) return null;
  const rgb = new Float32Array(n * 3), count = new Uint32Array(n);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      rgb[g * 3]! += data[p]!; rgb[g * 3 + 1]! += data[p + 1]!; rgb[g * 3 + 2]! += data[p + 2]!; count[g]! += 1;
    }
  }
  for (let i = 0; i < n * 3; i += 1) rgb[i]! /= Math.max(1, count[Math.floor(i / 3)]!);
  const { apart, tells, darker } = apartFromGround(rgb, w, h), own = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) own[i] = -4;
    else if (apart[i]! >= UNLIKE) own[i] = Math.min(1.5, (apart[i]! - UNLIKE) / 1.2 + 0.2);
    else if (apart[i]! <= ALIKE && tells[i]! >= UNLIKE) own[i] = -1;
  }
  const settled = settle(rgb, own, w, h);
  // Pieces of one thing that a thin dark or bright line parts, a jar and its rim, are one.
  const joined = squareMost(squareMost(settled.reduce((on, v, i) => { on[i] = Number(v >= 0.5); return on; }, new Uint8Array(n)), w, h, JOIN, 1), w, h, JOIN, 0);
  const [largest, second] = pieces(i => joined[i]! > 0, w, h);
  if (!largest || largest.length < n * LEAST_AREA || largest.length > n * MOST_AREA || (second && second.length > largest.length * SECOND_PIECE)) return null;
  const whole = new Uint8Array(n), ground = new Uint8Array(n), seed = new Uint8Array(n);
  for (const i of largest) whole[i] = 1;
  for (let i = 0; i < n; i += 1) ground[i] = Number(apart[i]! < UNLIKE && !darker[i]);
  const kept = squareMost(squareMost(whole, w, h, 1, 0), w, h, 2, 1);
  for (let i = 0; i < n; i += 1) seed[i] = whole[i]! & kept[i]! ? 255 : 0;
  // A hole that does not read as ground is a part of the product in another colour.
  for (const cells of pieces(i => !seed[i], w, h)) {
    if (cells.some(i => i % w === 0 || i % w === w - 1 || i < w || i >= n - w)) continue;
    if (cells.length < n * LEAST_OPENING || quantile(cells.map(i => apart[i]!), 0.5) > ALIKE) for (const i of cells) seed[i] = 255;
  }
  let told = 0, area = 0, read = 0, beside = 0, outline = 0, held = 0, onRim = 0;
  const change = (i: number, j: number): number => Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!) / (12 + (rgb[i * 3 + 1]! + rgb[j * 3 + 1]!) / 2);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    if (!seed[i]) { beside += 1; read += Number(apart[i]! < UNLIKE); continue; }
    area += 1; told += Number(apart[i]! >= UNLIKE);
    if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) { onRim += 1; continue; }
    if (seed[i - 1] && seed[i + 1] && seed[i - w] && seed[i + w]) continue;
    outline += 1;
    held += Number(Math.max(change(i - 2, i + 2), change(i - w * 2, i + w * 2)) > 0.12);
  }
  return onRim > outline * MOST_ON_RIM || told < area * LEAST_TOLD || read < beside * LEAST_EXPLAINED || held < outline * LEAST_ON_EDGE ? null : { width: w, height: h, seed, ground };
}
