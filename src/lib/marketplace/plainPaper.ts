import type { PixelBuffer } from '@/tools/select/fuzzy';
import { srgbToLinearChannel } from '@/lib/color/color';
import { dilate, erode, labelComponents } from './morphology';

/**
 * One product on plain paper of any color, with its shadow. The paper is read from the border inwards as one smooth
 * surface: its light changes slowly and its hue hardly. A shadow is the same paper with less light, so in the logarithm of
 * linear light it lies the same step below the paper in all three colors. What is neither paper nor shadow is the product.
 */

/** Levels a point may lie from the paper's own color, in the light that fits it best: grain and compression, not a tint. */
const PAPER = 7, SHADE = 9;
/** From this much of the paper's light on, a point lies in no shadow. */
const FULL = 0.94;
/** The least light a shadow leaves, and the most by which a bright spot outshines the paper. */
const DARKEST = 0.16, BRIGHTEST = 1.07;
/** How much of the frame's outer band must lie on the surface, and how much of the photo the paper must cover. */
const BORDER_ON_PAPER = 0.72, LEAST_PAPER = 0.2;
/** A step of light between neighbors that a soft shadow does not make: a thing's edge, or a hard shadow's. */
const STEP = 0.09;
/** How far from the outline both sides are asked, and the share of it that may run over open paper. */
const REACH = 4, OPEN = 0.06;
/** Product left outside a clean outline, as a share of it. */
const LEFT_OUT = 0.002;
/** Paper inside the outline this near its own color and light, and from this share of the product on, is an opening. */
const OPENING = { off: 4, light: 0.035, share: 0.004 };

/** The old paper shows on the new background from this many levels on. */
const SHOWS = 20;

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => Math.max(1e-4, srgbToLinearChannel(v / 255)));
const levelOf = (light: number) => 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);

/** Terms of the surface at a place of the frame, both from -1 to 1. */
const TERMS = 10;
function terms(x: number, y: number, into: Float64Array): void {
  into[0] = 1; into[1] = x; into[2] = y; into[3] = x * x; into[4] = x * y; into[5] = y * y;
  into[6] = x * x * x; into[7] = x * x * y; into[8] = x * y * y; into[9] = y * y * y;
}

/** Least squares over the places that `has` names, three colors at once; null when they do not settle the surface. */
function fit(log: Float32Array, w: number, h: number, places: Int32Array, has: (i: number) => boolean, count: number): Float64Array[] | null {
  const normal = new Float64Array(count * count), right = [0, 1, 2].map(() => new Float64Array(count)), at = new Float64Array(TERMS);
  let n = 0;
  for (const i of places) {
    if (!has(i)) continue;
    n += 1; terms((2 * (i % w)) / (w - 1) - 1, (2 * Math.floor(i / w)) / (h - 1) - 1, at);
    for (let a = 0; a < count; a += 1) {
      for (let b = 0; b < count; b += 1) normal[a * count + b]! += at[a]! * at[b]!;
      for (let c = 0; c < 3; c += 1) right[c]![a]! += at[a]! * log[i * 3 + c]!;
    }
  }
  if (n < count * 8) return null;
  for (let a = 0; a < count; a += 1) normal[a * count + a]! += 1e-3 * n * (a ? 0.01 : 0);
  for (let a = 0; a < count; a += 1) {
    let most = a;
    for (let b = a + 1; b < count; b += 1) if (Math.abs(normal[b * count + a]!) > Math.abs(normal[most * count + a]!)) most = b;
    if (Math.abs(normal[most * count + a]!) < 1e-9) return null;
    for (let b = 0; b < count; b += 1) { const t = normal[a * count + b]!; normal[a * count + b] = normal[most * count + b]!; normal[most * count + b] = t; }
    for (const side of right) { const t = side[a]!; side[a] = side[most]!; side[most] = t; }
    for (let b = 0; b < count; b += 1) if (b !== a) {
      const by = normal[b * count + a]! / normal[a * count + a]!;
      for (let c = a; c < count; c += 1) normal[b * count + c]! -= by * normal[a * count + c]!;
      for (const side of right) side[b]! -= by * side[a]!;
    }
  }
  return right.map((side) => { const out = new Float64Array(TERMS); for (let a = 0; a < count; a += 1) out[a] = side[a]! / normal[a * count + a]!; return out; });
}

export interface PaperReading {
  readonly width: number; readonly height: number;
  /** Levels between the paper's strongest and weakest color: near 0 for white and gray. */
  readonly tint: number;
  /** Per point: the light it has if it is paper (1: as much as the paper around it), and how many levels it then lies off. */
  readonly light: Float32Array; readonly off: Float32Array;
}

/** The logarithm of the light in all three colors, evened over three by three points: grain would hide a step of light. */
function lightOf({ width: w, height: h, data }: PixelBuffer): Float32Array {
  const n = w * h, log = new Float32Array(n * 3), rows = new Float32Array(n * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
    const i = y * w + x, a = x ? i - 1 : i, b = x < w - 1 ? i + 1 : i;
    rows[i * 3 + c] = (LINEAR[data[a * 4 + c]!]! + LINEAR[data[i * 4 + c]!]! + LINEAR[data[b * 4 + c]!]!) / 3;
  }
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) log[i * 3 + c] = Math.log((rows[(i < w ? i : i - w) * 3 + c]! + rows[i * 3 + c]! + rows[(i < n - w ? i + w : i) * 3 + c]!) / 3);
  return log;
}

/** Compares the places with the surface: their share of its light, and how far their color then lies off. */
function measure(log: Float32Array, w: number, h: number, surface: readonly Float64Array[], places: Int32Array | null, light: Float32Array, off: Float32Array): void {
  const at = new Float64Array(TERMS), paper = [0, 0, 0];
  for (let k = 0; k < (places?.length ?? w * h); k += 1) {
    const i = places ? places[k]! : k; let step = 0, most = 0;
    terms((2 * (i % w)) / (w - 1) - 1, (2 * Math.floor(i / w)) / (h - 1) - 1, at);
    for (let c = 0; c < 3; c += 1) { let sum = 0; for (let t = 0; t < TERMS; t += 1) sum += surface[c]![t]! * at[t]!; paper[c] = sum; step += (log[i * 3 + c]! - sum) / 3; }
    for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(levelOf(Math.exp(log[i * 3 + c]!)) - levelOf(Math.exp(Math.min(0.2, paper[c]! + step)))));
    light[i] = Math.exp(step); off[i] = most;
  }
}

/**
 * The paper behind a product, or null when the frame's border is not one smooth surface. On `against`, the new background,
 * paper of nearly that color leaves nothing to see, and is not read.
 */
export function readPaper(picture: PixelBuffer, against?: readonly [number, number, number]): PaperReading | null {
  const { width, height, data } = picture;
  if (width < 128 || height < 128 || data.length !== width * height * 4) return null;
  // The surface is found at half the size: it has nothing small in it.
  const w = width >> 1, h = height >> 1, n = w * h, half = new Uint8ClampedArray(n * 4), band = Math.max(3, Math.round(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 4; c += 1) { const p = (2 * y * width + 2 * x) * 4 + c; half[(y * w + x) * 4 + c] = (data[p]! + data[p + 4]! + data[p + width * 4]! + data[p + width * 4 + 4]!) / 4; }
  const all = Int32Array.from({ length: n }, (_, i) => i), some = all.filter((i) => i % 3 === 0);
  const border = all.filter((i) => { const x = i % w, y = Math.floor(i / w); return x < band || y < band || x >= w - band || y >= h - band; });
  const middleOf = (values: number[], share = 0.5) => values.sort((a, b) => a - b)[Math.floor(values.length * share)]!;
  const color = [0, 1, 2].map((c) => middleOf(Array.from(border, (i) => half[i * 4 + c]!)));
  if (against && !against.some((level, c) => Math.abs(level - color[c]!) >= SHOWS)) return null;
  const log = lightOf({ width: w, height: h, data: half }), light = new Float32Array(n), off = new Float32Array(n);
  const lit = (i: number, by: number) => off[i]! < PAPER && Math.abs(Math.log(light[i]!)) < by;
  // A shadow or the product may cross the border: what lies off the surface has no say in the next round.
  let surface = fit(log, w, h, border, () => true, 3);
  for (const [by, count] of [[0.35, 3], [0.2, 6], [0.12, 6], [0.08, 6], [0.06, 6]] as const) {
    if (!surface) return null;
    measure(log, w, h, surface, border, light, off);
    const middle = middleOf(Array.from(border, (i) => Math.log(light[i]!)), 0.6);
    surface = fit(log, w, h, border, (i) => off[i]! < PAPER * 1.6 && Math.abs(Math.log(light[i]!) - middle) < by, count);
  }
  if (!surface) return null;
  measure(log, w, h, surface, border, light, off);
  if (border.reduce((sum, i) => sum + Number(lit(i, 0.08)), 0) < border.length * BORDER_ON_PAPER) return null;
  // Then from the whole paper that the border reaches, which also knows how the light falls in the middle.
  for (let round = 0; round < 3; round += 1) {
    measure(log, w, h, surface, null, light, off);
    const reached = flood(w, n, (i) => lit(i, round ? 0.045 : 0.09)), next = fit(log, w, h, some, (i) => reached[i] === 1, TERMS);
    if (!next) return null;
    surface = next;
  }
  measure(log, w, h, surface, null, light, off);
  if (all.reduce((sum, i) => sum + Number(lit(i, 0.06)), 0) < n * LEAST_PAPER) return null;
  const reading = { width, height, tint: Math.max(...color) - Math.min(...color), light: new Float32Array(width * height), off: new Float32Array(width * height) };
  measure(lightOf(picture), width, height, surface, null, reading.light, reading.off);
  return reading;
}

/** What the frame's border reaches through places that `open` admits. */
function flood(w: number, n: number, open: (i: number, from: number) => boolean): Uint8Array {
  const reached = new Uint8Array(n), queue = new Int32Array(n), h = n / w;
  let head = 0, tail = 0;
  const add = (i: number, from: number): void => { if (!reached[i] && open(i, from)) { reached[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x += 1) { add(x, x); add(n - w + x, n - w + x); }
  for (let y = 1; y < h - 1; y += 1) { add(y * w, y * w); add(y * w + w - 1, y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % w;
    if (x > 0) add(i - 1, i);
    if (x < w - 1) add(i + 1, i);
    if (i >= w) add(i - w, i);
    if (i < n - w) add(i + w, i);
  }
  return reached;
}

/** Whether a point is the paper itself, in full light or in a shadow. */
export const isPaperAt = ({ light, off }: PaperReading, i: number): boolean => light[i]! >= DARKEST && light[i]! <= BRIGHTEST && off[i]! < (light[i]! > FULL ? PAPER : SHADE);
const paperTest = (reading: PaperReading) => (i: number): boolean => isPaperAt(reading, i);

/** Whether light goes on evenly from one point to another: no edge of a thing lies between. */
const goesOn = (light: Float32Array, a: number, b: number): boolean => Math.abs(Math.log(light[a]! / light[b]!)) < STEP;

/** The outline's points that have paper on both sides and no step of light between: there it runs over the paper, not along an edge. */
function openPoints({ width: w, height: h, light }: PaperReading, mask: Uint8Array, isPaper: (i: number) => boolean, inShade: boolean): { open: number; outline: number } {
  const inner = erode(mask, w, h, 1); let outline = 0, open = 0;
  for (let y = REACH; y < h - REACH; y += 1) for (let x = REACH; x < w - REACH; x += 1) {
    const i = y * w + x;
    if (!mask[i] || inner[i]) continue;
    outline += 1;
    // Away from the edge on both sides, along the way that leaves the product fastest.
    let best = 0, step = 0;
    for (const d of [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1]) { let out = 0; for (let k = 1; k <= REACH; k += 1) out += Number(!mask[i + d * k]) + Number(mask[i - d * k]!); if (out > best) { best = out; step = d; } }
    if (best < 2 * REACH) continue;
    const a = i + step * REACH, b = i - step * REACH;
    if (isPaper(a) && isPaper(b) && isPaper(i) && goesOn(light, a, b) && (!inShade || light[a]! <= FULL)) open += 1;
  }
  return { open, outline };
}

export interface PaperFaults {
  /** Share of the outline that runs over open paper. */
  readonly open: number;
  /** What is neither paper nor inside the outline, and the largest patch of plain paper inside it, as shares of the product. */
  readonly leftOut: number; readonly opening: number;
}

/**
 * What is wrong with an outline on the reading's grid; null when it holds nothing. `isWitnessed`: two outlines agree on it, so where it
 * runs over paper in full light the product has the paper's color. In a shadow it still counts: both may have taken the shadow in.
 */
export function paperFaults(reading: PaperReading, alpha: Uint8Array, isWitnessed = false): PaperFaults | null {
  const { width: w, height: h, light, off } = reading, n = w * h, mask = new Uint8Array(n), isPaper = paperTest(reading);
  let area = 0, out = 0;
  for (let i = 0; i < n; i += 1) if (alpha[i]! >= 128) { mask[i] = 1; area += 1; }
  if (!area) return null;
  const near = dilate(mask, w, h, 2), left = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!near[i] && !isPaper(i)) left[i] = 1;
  for (const v of erode(left, w, h, 1)) out += v;
  const { open, outline } = openPoints(reading, mask, isPaper, isWitnessed), inner = erode(mask, w, h, 2);
  const same = inner.map((v, i) => Number(v && off[i]! < OPENING.off && Math.abs(light[i]! - 1) < OPENING.light));
  // An opening ends at an edge all round. A pale product passes through the paper's color without one.
  const { labels, components } = labelComponents(erode(same, w, h, 1), w, h, 4), around = new Map(components.map(({ id }) => [id, { rim: 0, edge: 0 }]));
  for (let y = REACH; y < h - REACH; y += 1) for (let x = REACH; x < w - REACH; x += 1) {
    const i = y * w + x, id = labels[i]!;
    if (id) for (const d of [1, -1, w, -w]) if (labels[i + d] !== id) {
      const one = around.get(id)!, far = i + d * REACH; one.rim += 1;
      if (off[far]! >= PAPER || !goesOn(light, i, far)) one.edge += 1;
    }
  }
  const patch = components.reduce((most, { id, pixels }) => { const { rim, edge } = around.get(id)!; return edge > rim / 2 ? Math.max(most, pixels) : most; }, 0);
  return { open: open / Math.max(1, outline), leftOut: out / area, opening: patch / area };
}

/** Whether an outline holds the product and nothing of the paper: it leaves nothing out, closes no opening and runs over no shadow. */
export function isCleanOnPaper(reading: PaperReading, alpha: Uint8Array, isWitnessed = false): boolean {
  const faults = paperFaults(reading, alpha, isWitnessed);
  return faults !== null && faults.leftOut <= LEFT_OUT && faults.opening <= OPENING.share && faults.open <= OPEN;
}

/** How deep the rim of a product is asked for the paper's color, and the share of it that must have it before a bite there is possible. */
const RIM = 6, SAME_COLOR = 0.02;

/** Whether the product has the paper's color somewhere along its edge. Where it has not, no part of it can be mistaken for paper. */
export function hasPaperColorAtEdge(reading: PaperReading, alpha: Uint8Array): boolean {
  const mask = alpha.map((value) => Number(value >= 128)), deep = erode(mask, reading.width, reading.height, RIM); let rim = 0, same = 0;
  mask.forEach((on, i) => { if (on && !deep[i]) { rim += 1; if (isPaperAt(reading, i)) same += 1; } });
  return same > rim * SAME_COLOR;
}

/** Paper of fewer levels of tint is gray. */
const GRAY = 16;

/**
 * Whether a clean outline drawn by color alone is good enough without a model. On tinted paper it is not: a part of the product in
 * the paper's tint is left out, and nothing here can tell.
 */
export const standsWithoutModel = (reading: PaperReading, alpha: Uint8Array): boolean => reading.tint < GRAY && isCleanOnPaper(reading, alpha);

/** How far beside an outline a point that is no paper still belongs to it: a model draws a thin arm too narrow by as much. */
const BESIDE = 3;

/**
 * The points in and beside a clean outline that are surely product, 255 each: what lies deep inside, and what is no paper, all but
 * the outermost points, which are half paper. A model that is unsure of a thin, shiny or pale part leaves it half clear or out.
 */
export function sureProduct(reading: PaperReading, alpha: Uint8Array): Uint8Array {
  const { width: w, height: h } = reading, isPaper = paperTest(reading), mask = alpha.map((value) => Number(value >= 128)), deep = erode(mask, w, h, 3);
  return erode(dilate(mask, w, h, BESIDE).map((near, i) => Number(near && (deep[i] || !isPaper(i)))), w, h, 1).map((on) => on * 255);
}
