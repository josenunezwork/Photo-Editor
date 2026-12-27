/**
 * Measures one photo of a set against how it was before the harm, for `match.ts`. The product is found again by its
 * edges (size, place and turn), so its color is compared spot by spot; no part of the app's own measuring is used.
 */
import type { Read } from './matchScene';

type Lab = [number, number, number];
export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8Array }
export const picture = (read: Read): Picture => ({ width: read.width, height: read.height, data: new Uint8Array(Buffer.from(read.rgba, 'base64')) });

/** What a photo differs in from its own answer. Light and color in CIELAB steps; size, place in parts of the frame. */
export interface Apart {
  readonly light: number; readonly a: number; readonly b: number;
  /** The same change of color with the light as it was: less light takes color away as well, and that is no tint. */
  readonly tintA?: number; readonly tintB?: number;
  /** The spread of the product's tones, and how colorful it is, as shares of what they were. */
  readonly tones: number; readonly color: number;
  readonly backdrop: Lab; readonly wasBackdrop: Lab; readonly slope: number; readonly wasSlope: number;
  readonly size: number; readonly right: number; readonly down: number; readonly turn: number; readonly shape: number;
  /** The product's longer side in parts of the photo's shorter one, and where its middle is. */
  readonly fill: number; readonly x: number; readonly y: number;
  /** How well the edges lie on each other, 1 is all: low means that the product is damaged or was not found. */
  readonly found: number;
  /** The share of the places close beside the product that turned lighter than the backdrop: shreds a cut leaves. */
  readonly shreds: number;
  /** The share of the product that changed unlike the rest of it: a part taken for paper. */
  readonly patches: number;
}

const linear = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
function lab(r: number, g: number, b: number): Lab {
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116), R = linear[r]!, G = linear[g]!, B = linear[b]!;
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const middle = (values: number[]): number => { values.sort((x, y) => x - y); return values[values.length >> 1] ?? 0; };
const spread = (values: readonly number[]) => { const mean = values.reduce((x, y) => x + y, 0) / values.length; return Math.sqrt(values.reduce((x, y) => x + (y - mean) ** 2, 0) / values.length); };

/** The backdrop at the photo's edge: its middle color, and how far its light runs apart between places. */
function backdropOf({ width, height, data }: Picture): { color: Lab; slope: number } {
  const depth = Math.max(3, Math.round(Math.min(width, height) * 0.03)), spots: Lab[] = [];
  const spot = (x0: number, y0: number) => {
    const all: [number[], number[], number[]] = [[], [], []];
    for (let y = y0; y < y0 + depth; y += 1) for (let x = x0; x < x0 + depth; x += 1) { const p = (y * width + x) * 4; for (let c = 0; c < 3; c += 1) all[c]!.push(data[p + c]!); }
    spots.push(lab(middle(all[0]), middle(all[1]), middle(all[2])));
  };
  for (let i = 0; i < 9; i += 1) { const x = Math.round((width - depth) * i / 8), y = Math.round((height - depth) * i / 8); spot(x, 0); spot(x, height - depth); spot(0, y); spot(width - depth, y); }
  const levels = spots.map(s => s[0]).sort((x, y) => x - y);
  return { color: [0, 1, 2].map(c => middle(spots.map(s => s[c]!))) as Lab, slope: levels[Math.floor(levels.length * 0.92)]! - levels[Math.floor(levels.length * 0.08)]! };
}

interface Edges { readonly width: number; readonly height: number; readonly steps: Float32Array }
/** How strongly the light changes at each place, at a small size, a little softened so that a near miss still counts. */
function edgesOf(from: Picture, width: number, height: number): Edges {
  const gray = new Float32Array(width * height), seen = new Float32Array(width * height);
  for (let y = 0; y < from.height; y += 1) for (let x = 0; x < from.width; x += 1) {
    const at = Math.min(height - 1, Math.floor(y * height / from.height)) * width + Math.min(width - 1, Math.floor(x * width / from.width)), p = (y * from.width + x) * 4;
    gray[at]! += Math.cbrt(linear[from.data[p]!]! * 0.3 + linear[from.data[p + 1]!]! * 0.6 + linear[from.data[p + 2]!]! * 0.1); seen[at]! += 1;
  }
  for (let i = 0; i < gray.length; i += 1) gray[i]! /= Math.max(1, seen[i]!);
  const raw = new Float32Array(gray.length), steps = new Float32Array(gray.length);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const i = y * width + x; raw[i] = Math.min(0.25, Math.hypot(gray[i + 1]! - gray[i - 1]!, gray[i + width]! - gray[i - width]!)); }
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const i = y * width + x; steps[i] = (raw[i]! * 4 + (raw[i - 1]! + raw[i + 1]! + raw[i - width]! + raw[i + width]!) * 2 + raw[i - width - 1]! + raw[i - width + 1]! + raw[i + width - 1]! + raw[i + width + 1]!) / 16; }
  return { width, height, steps };
}

/** Below this a product has hardly a color of its own: a share of it would call one unseen step on a white shoe a third more color. */
const COLORED = 14;

interface Pose { readonly scale: number; readonly x: number; readonly y: number; readonly turn: number }

export function apart(was: Picture, product: Uint8Array, now: Picture): Apart {
  const { width, height } = was;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let i = 0; i < width * height; i += 1) if (product[i * 4]! > 127) { const x = i % width, y = (i - x) / width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2, long = Math.max(x1 - x0, y1 - y0);
  // Poses are in pixels of `now`; both edge pictures are 160 long.
  const k = 160 / Math.max(width, height), q = 160 / Math.max(now.width, now.height);
  const mine = edgesOf(was, Math.round(width * k), Math.round(height * k)), theirs = edgesOf(now, Math.round(now.width * q), Math.round(now.height * q));
  const points: { x: number; y: number; step: number }[] = [];
  const reach = long * 0.06;
  for (let y = 1; y < mine.height - 1; y += 1) for (let x = 1; x < mine.width - 1; x += 1) {
    const px = x / k, py = y / k;
    if (px > x0 - reach && px < x1 + reach && py > y0 - reach && py < y1 + reach) points.push({ x: px - midX, y: py - midY, step: mine.steps[y * mine.width + x]! });
  }
  const meanStep = points.reduce((sum, p) => sum + p.step, 0) / points.length, power = Math.sqrt(points.reduce((sum, p) => sum + (p.step - meanStep) ** 2, 0));
  const score = ({ scale, x, y, turn }: Pose, every: number) => {
    const cos = Math.cos(turn * Math.PI / 180) * scale, sin = Math.sin(turn * Math.PI / 180) * scale;
    let sum = 0, squares = 0, both = 0, count = 0;
    for (let i = 0; i < points.length; i += every) {
      const p = points[i]!, u = (x + p.x * cos - p.y * sin) * q, v = (y + p.x * sin + p.y * cos) * q, iu = Math.floor(u), iv = Math.floor(v);
      let value = 0;
      if (iu >= 0 && iv >= 0 && iu < theirs.width - 1 && iv < theirs.height - 1) { const j = iv * theirs.width + iu, fu = u - iu, fv = v - iv; value = (theirs.steps[j]! * (1 - fu) + theirs.steps[j + 1]! * fu) * (1 - fv) + (theirs.steps[j + theirs.width]! * (1 - fu) + theirs.steps[j + theirs.width + 1]! * fu) * fv; }
      sum += value; squares += value * value; both += value * (p.step - meanStep); count += 1;
    }
    return both / Math.max(1e-6, power / Math.sqrt(every) * Math.sqrt(Math.max(1e-9, squares - sum * sum / count)));
  };
  const nowLong = Math.max(now.width, now.height), base = nowLong / Math.max(width, height);
  // Ribs and stitches lie on each other at many wrong sizes too, so the best few places of the coarse search are all followed to their end.
  const coarse: { pose: Pose; value: number }[] = [];
  for (let s = 0.55; s < 1.9; s *= 1.06) for (let x = -0.18; x <= 0.181; x += 0.03) for (let y = -0.18; y <= 0.181; y += 0.03) { const pose = { scale: base * s, x: now.width / 2 + x * nowLong, y: now.height / 2 + y * nowLong, turn: 0 }; coarse.push({ pose, value: score(pose, 7) }); }
  coarse.sort((one, other) => other.value - one.value);
  const starts: Pose[] = [];
  for (const { pose } of coarse) { if (starts.length === 10) break; if (!starts.some(o => Math.abs(Math.log(o.scale / pose.scale)) < 0.07 && Math.hypot(o.x - pose.x, o.y - pose.y) < 0.035 * nowLong)) starts.push(pose); }
  let best = starts[0]!, top = -1;
  for (const start of starts) {
    let own = start, value = score(start, 1);
    const tryPose = (pose: Pose) => { const next = score(pose, 1); if (next > value) { value = next; own = pose; } };
    for (let step = 1; step > 0.03; step *= 0.6) for (let again = 0; again < 2; again += 1) for (const by of [-1, 1]) {
      tryPose({ ...own, scale: own.scale * (1 + 0.04 * step * by) }); tryPose({ ...own, x: own.x + 0.02 * nowLong * step * by }); tryPose({ ...own, y: own.y + 0.02 * nowLong * step * by }); tryPose({ ...own, turn: own.turn + 2.5 * step * by });
    }
    if (value > top) { top = value; best = own; }
  }
  // Spots well inside the product.
  const inside: number[] = [], margin = Math.max(2, Math.round(width * 0.008));
  for (let y = margin; y < height - margin; y += 2) for (let x = margin; x < width - margin; x += 2) {
    const i = y * width + x;
    if ([i, i - margin, i + margin, i - margin * width, i + margin * width].every(j => product[j * 4]! > 250)) inside.push(i);
  }
  const cos = Math.cos(best.turn * Math.PI / 180) * best.scale, sin = Math.sin(best.turn * Math.PI / 180) * best.scale;
  const field: number[] = [], light: number[] = [], a: number[] = [], b: number[] = [], tintA: number[] = [], tintB: number[] = [], had: number[] = [], has: number[] = [], hadColor: number[] = [], hasColor: number[] = [];
  for (const i of inside) {
    const px = i % width, py = (i - px) / width, x = Math.round(best.x + (px - midX) * cos - (py - midY) * sin), y = Math.round(best.y + (px - midX) * sin + (py - midY) * cos);
    if (x < 0 || y < 0 || x >= now.width || y >= now.height) continue;
    const p = (y * now.width + x) * 4, before = lab(was.data[i * 4]!, was.data[i * 4 + 1]!, was.data[i * 4 + 2]!), after = lab(now.data[p]!, now.data[p + 1]!, now.data[p + 2]!);
    field.push(Math.floor(px / 10) * 1000 + Math.floor(py / 10)); light.push(after[0] - before[0]); a.push(after[1] - before[1]); b.push(after[2] - before[2]); const lit = (before[0] + 16) / (after[0] + 16); tintA.push(after[1] * lit - before[1]); tintB.push(after[2] * lit - before[2]); had.push(before[0]); has.push(after[0]); hadColor.push(Math.hypot(before[1], before[2])); hasColor.push(Math.hypot(after[1], after[2]));
  }
  // Over fields of ten pixels, so that a weave which lies half a pixel aside is no patch; the more a field shows, the more that moves its middle. Light, tint and contrast change
  // fields that were equally light by the same amount; a field that changed otherwise was taken for paper.
  const fields = new Map<number, number[]>();
  had.forEach((level, i) => { const sum = fields.get(field[i]!) ?? [0, 0, 0, 0, 0, 0]; [level, light[i]!, a[i]!, b[i]!, 1, level * level].forEach((v, k) => { sum[k]! += v; }); fields.set(field[i]!, sum); });
  const full = [...fields.values()].filter(sum => sum[4]! >= 12).map(sum => sum.map(v => v / sum[4]!));
  const patches = full.filter(own => { const alike = full.filter(other => Math.abs(other[0]! - own[0]!) < 8); return Math.hypot(...[1, 2, 3].map(k => own[k]! - middle(alike.map(other => other[k]!)))) > 3.5 + Math.sqrt(Math.max(0, own[5]! - own[0]! ** 2)) / 3; }).length / Math.max(1, full.length);
  const back = backdropOf(now), before = backdropOf(was);
  let beside = 0, shreds = 0;
  const near = Math.round(long * 0.05);
  for (let y = near; y < height - near; y += 2) for (let x = near; x < width - near; x += 2) {
    const i = y * width + x;
    if (product[i * 4]! > 20 || ![i - near, i + near, i - near * width, i + near * width].some(j => product[j * 4]! > 127)) continue;
    const u = Math.round(best.x + (x - midX) * cos - (y - midY) * sin), v = Math.round(best.y + (x - midX) * sin + (y - midY) * cos);
    if (u < 0 || v < 0 || u >= now.width || v >= now.height) continue;
    const p = (v * now.width + u) * 4;
    beside += 1;
    if (lab(now.data[p]!, now.data[p + 1]!, now.data[p + 2]!)[0] > back.color[0] + 2.5 && lab(was.data[i * 4]!, was.data[i * 4 + 1]!, was.data[i * 4 + 2]!)[0] < before.color[0] + 1) shreds += 1;
  }
  const mean = (values: readonly number[]) => values.reduce((x, y) => x + y, 0) / Math.max(1, values.length);
  const frame = (one: { width: number; height: number }) => Math.max((x1 - x0) / one.width, (y1 - y0) / one.height);
  return {
    light: middle(light), a: middle(a), b: middle(b), tintA: middle(tintA), tintB: middle(tintB), tones: spread(has) / Math.max(1, spread(had)), color: 1 + (mean(hasColor) - mean(hadColor)) / Math.max(COLORED, mean(hadColor) + 4),
    backdrop: back.color, wasBackdrop: before.color, slope: back.slope, wasSlope: before.slope,
    size: frame(now) * best.scale / frame(was), right: best.x / now.width - midX / width, down: best.y / now.height - midY / height, turn: best.turn,
    shape: now.width / now.height, fill: long * best.scale / Math.min(now.width, now.height), x: best.x / now.width, y: best.y / now.height, found: top, shreds: shreds / Math.max(1, beside), patches,
  };
}

/** The bar, set by looking at 21 sets with 10 to 60 percent of their harm left in, in mixed order, and 12 with one product turned by 1 to 4 degrees: past any of these a person names the odd one. */
export const BAR = { light: 5, tint: 4.5, backdrop: 5, slope: 5, size: 0.075, place: 0.03, turn: 2.2, tones: 0.16, color: 0.22, shape: 0.02, wrongTint: 7, wrongLight: 14, found: 0.55, shreds: 0.02, patches: 0.03 } as const;

const range = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
const farthest = (points: readonly (readonly number[])[]) => Math.max(0, ...points.flatMap((p, i) => points.slice(i + 1).map(o => Math.hypot(...p.map((v, c) => v - o[c]!)))));
export interface Unlike { readonly light: number; readonly tint: number; readonly backdrop: number; readonly slope: number; readonly size: number; readonly place: number; readonly turn: number; readonly tones: number; readonly color: number; readonly shape: number; readonly wrongTint: number; readonly wrongLight: number; readonly found: number; readonly shreds: number; readonly patches: number }

/** How much further each product's color, and its light, is from the true one than before the mending; below 0 it came nearer. */
export const awayBy = (before: readonly (Apart | null)[], after: readonly (Apart | null)[]): { color: number; light: number; photo: number } => {
  const each = after.flatMap((now, i) => { const was = before[i]; return now && was ? [{ color: Math.hypot(now.tintA ?? now.a, now.tintB ?? now.b) - Math.hypot(was.tintA ?? was.a, was.tintB ?? was.b), light: Math.abs(now.light) - Math.abs(was.light), photo: i + 1 }] : []; });
  return { color: Math.max(...each.map(one => one.color)), light: Math.max(...each.map(one => one.light)), photo: each.reduce((worst, one) => one.color > worst.color ? one : worst).photo };
};
/** Past this a person sees that a product was given a color it does not have. */
export const AWAY = 2;

/** Alike in size and place: as they were before the harm, or all equally large, or all in the same place. */
const sizeRange = (set: readonly Apart[]) => Math.min(range(set.map(p => Math.log(p.size))), range(set.map(p => Math.log(p.fill))));
const placeRange = (set: readonly Apart[]) => Math.min(Math.max(range(set.map(p => p.right)), range(set.map(p => p.down))), Math.max(range(set.map(p => p.x)), range(set.map(p => p.y))));

/** How far the photos of one set are from each other, and how far the product colors are from what they were. */
export function unlike(set: readonly Apart[]): Unlike {
  return {
    light: range(set.map(p => p.light)), tint: farthest(set.map(p => [p.a, p.b])), backdrop: farthest(set.map(p => p.backdrop)), slope: Math.max(...set.map(p => p.slope - p.wasSlope)),
    size: sizeRange(set), place: placeRange(set), turn: range(set.map(p => p.turn)), tones: range(set.map(p => p.tones)), color: range(set.map(p => p.color)), shape: range(set.map(p => Math.log(p.shape))),
    wrongTint: Math.max(...set.map(p => Math.hypot(p.a, p.b))), wrongLight: Math.max(...set.map(p => Math.abs(p.light))), found: Math.min(...set.map(p => p.found)), shreds: Math.max(...set.map(p => p.shreds)), patches: Math.max(...set.map(p => p.patches ?? 0)),
  };
}
/** Everything a person would name, in words; empty is right. */
export function complaints(set: Unlike): string[] {
  const words = { light: 'light differs', tint: 'product tint differs', backdrop: 'backdrop differs', slope: 'backdrop uneven', size: 'size differs', place: 'place differs', turn: 'turned', tones: 'contrast differs', color: 'colorfulness differs', shape: 'shape differs', wrongTint: 'product color wrong', wrongLight: 'product light wrong' } as const;
  return [...(Object.keys(words) as (keyof typeof words)[]).filter(key => set[key] > BAR[key]).map(key => words[key]), ...(set.found < BAR.found || set.shreds > BAR.shreds || set.patches > BAR.patches ? ['product damaged'] : [])];
}
