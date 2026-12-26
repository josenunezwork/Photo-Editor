// The second look at a cut-out before it goes on white by itself. The finder tells product from ground by colour, so it
// takes the thrown shadow along and bites where both have the same tone. Here the ground is read round the product and
// carried on under it; what is that ground, only darker and just as smooth, is its shade; and the line between the two
// settles on the photo's sharp edges, which a product has all round and a shadow has not.

import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface GroundPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface CutoutOnGround {
  readonly width: number;
  readonly height: number;
  /** 255 inside the product, 0 outside. */
  readonly seed: Uint8Array;
  /** Share of the outline that lies on an edge of the photo as strong as the rest of it: a kept shadow's rim is not. */
  readonly onEdge: number;
  /** The longest stretch of outline without any edge under it, as a bite leaves it, as a share of the photo's longer side. */
  readonly longest: number;
  /** Share of what was kept that is smooth ground in shade, close to the outline. */
  readonly shade: number;
}

export const GROUND_GRID = 360;
/** How far the ground may still be product, and how far in the cut-out is surely it, as a share of the longer side. */
const ROOM = 0.05, SURE = 0.6;
/** How far a shaded ground's hue may drift, how much lighter the ground may get, and how dark its shade. */
const DRIFT = 0.06, DEEPER = 0.1, LIGHTER = 0.09, DARKEST = 0.1;
const EDGE = 7, PULL = 5, ROUNDS = 400, ROUGH_ROUNDS = 160;
/** A plain ground has little grain and hardly a line in it; a floor, a sofa or a room has more of both. */
const MOST_GRAIN = 16, MOST_LINES = 0.12;
/** Steps a channel is sorted into for the product's own colours, and the share of the product that makes a colour common in it. */
const TONES = 32, COMMON = 0.02;
/** A step between two cells that a shadow's fade does not make, in levels. */
const SOFT = 6;
/** What counts as an edge under the outline: this many levels, and this share of what is usual along it. */
const LEAST_EDGE = 12, OWN_EDGE = 0.2;
/** Right under a product its shadow keeps less of the ground's light than this; the product's own dark side keeps more, or has a colour of its own.
 * Beside a line darker by the second share, what stands on that line is product. */
const BLACK = 0.2, STANDS = 0.7;
/** Shares of the longer side or of the product: how deep a leftover or a notch goes, how large each may be. Then edge strengths, in levels. */
const BITE = 0.03, MOST_SCRAP = 0.02, MOST_BITE = 0.12, SHARP = 9, FAINT = 5, LEAP = 3;
/** Ground darker than `LIT` lies in shade and says nothing about the lit ground. The others are shares of the longer side: ground this near is compared with. */
const LIT = 0.88, BESIDE = 0.08, AROUND = 0.15;
/** How often the ground is read again once the product is roughly known, and from how near to it. */
const LOOKS = 3, NEAR = 0.012;

const linear = Float32Array.from({ length: 256 }, (_, level) => { const c = level / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

function shrink({ data, height, width }: GroundPhoto): { w: number; h: number; rgb: Float32Array; lin: Float32Array; grain: Float32Array } {
  const scale = Math.min(1, GROUND_GRID / Math.max(width, height)), w = Math.round(width * scale), h = Math.round(height * scale);
  const rgb = new Float32Array(w * h * 3), lin = new Float32Array(w * h * 3), grain = new Float32Array(w * h), count = new Uint32Array(w * h);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, i = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      count[i]! += 1;
      for (let c = 0; c < 3; c += 1) { rgb[i * 3 + c]! += data[p + c]!; lin[i * 3 + c]! += linear[data[p + c]!]!; }
      // What a slope leaves over: a shadow's fade is a slope, a weave, a rib or an outline is not.
      if (x > 1 && x < width - 2) grain[i]! += Math.abs(2 * data[p + 1]! - data[p - 7]! - data[p + 9]!);
      if (y > 1 && y < height - 2) grain[i]! += Math.abs(2 * data[p + 1]! - data[p + 1 - width * 8]! - data[p + 1 + width * 8]!);
    }
  }
  for (let i = 0; i < w * h; i += 1) { const n = Math.max(1, count[i]!); grain[i]! /= n; for (let c = 0; c < 3; c += 1) { rgb[i * 3 + c]! /= n; lin[i * 3 + c]! /= n; } }
  return { w, h, rgb, lin, grain };
}

/** Distance to the nearest cell that is `on`, in cells, near enough for a margin. */
function distance(on: (i: number) => boolean, w: number, h: number): Float32Array {
  const far = new Float32Array(w * h).fill(1e6);
  for (let i = 0; i < far.length; i += 1) if (on(i)) far[i] = 0;
  const pass = (y0: number, y1: number, d: 1 | -1) => {
    for (let y = y0; y !== y1; y += d) for (let x = d > 0 ? 0 : w - 1; x >= 0 && x < w; x += d) {
      const i = y * w + x; let least = far[i]!;
      const px = x - d, py = y - d;
      if (px >= 0 && px < w) least = Math.min(least, far[i - d]! + 1);
      if (py >= 0 && py < h) {
        least = Math.min(least, far[i - d * w]! + 1);
        if (px >= 0 && px < w) least = Math.min(least, far[i - d * w - d]! + 1.414);
        if (x + d >= 0 && x + d < w) least = Math.min(least, far[i - d * w + d]! + 1.414);
      }
      far[i] = least;
    }
  };
  pass(0, h, 1); pass(h - 1, -1, -1);
  return far;
}

/** The ground's colour everywhere: as it is where it is seen, and carried on smoothly where the product stands. */
function groundUnder(lin: Float32Array, seen: Uint8Array, w: number, h: number): Float32Array {
  type Level = { w: number; h: number; sum: Float32Array; weight: Float32Array };
  const base: Level = { w, h, sum: new Float32Array(w * h * 3), weight: new Float32Array(w * h) };
  for (let i = 0; i < w * h; i += 1) if (seen[i]) { base.weight[i] = 1; for (let c = 0; c < 3; c += 1) base.sum[i * 3 + c] = lin[i * 3 + c]!; }
  const levels = [base];
  while (Math.max(levels.at(-1)!.w, levels.at(-1)!.h) > 2) {
    const up = levels.at(-1)!, nw = Math.ceil(up.w / 2), nh = Math.ceil(up.h / 2);
    const next: Level = { w: nw, h: nh, sum: new Float32Array(nw * nh * 3), weight: new Float32Array(nw * nh) };
    for (let y = 0; y < up.h; y += 1) for (let x = 0; x < up.w; x += 1) {
      const i = y * up.w + x, j = (y >> 1) * nw + (x >> 1);
      next.weight[j]! += up.weight[i]!; for (let c = 0; c < 3; c += 1) next.sum[j * 3 + c]! += up.sum[i * 3 + c]!;
    }
    levels.push(next);
  }
  let out: Float32Array | null = null, from: Level | null = null;
  for (const level of levels.reverse()) {
    const here = new Float32Array(level.w * level.h * 3);
    for (let y = 0; y < level.h; y += 1) for (let x = 0; x < level.w; x += 1) {
      const i = y * level.w + x, k = Math.min(1, level.weight[i]!);
      for (let c = 0; c < 3; c += 1) {
        let below = 0;
        if (out && from) {
          const fx = Math.max(0, Math.min(from.w - 1, (x + 0.5) / 2 - 0.5)), fy = Math.max(0, Math.min(from.h - 1, (y + 0.5) / 2 - 0.5));
          const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(from.w - 1, x0 + 1), y1 = Math.min(from.h - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
          const at = (ax: number, ay: number) => out![(ay * from!.w + ax) * 3 + c]!;
          below = (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
        }
        here[i * 3 + c] = level.weight[i]! > 0 ? k * level.sum[i * 3 + c]! / level.weight[i]! + (1 - k) * below : below;
      }
    }
    out = here; from = level;
  }
  return out!;
}

const yieldFrame = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
/** Maximum synchronous slice inside async ground analysis so the window stays responsive. */
const SLICE_MS = 10;

function initSettle(rgb: Float32Array, own: Float32Array, w: number, h: number) {
  const n = w * h, u = new Float32Array(n), bar = new Float32Array(n), px = new Float32Array(n), py = new Float32Array(n), wx = new Float32Array(n), wy = new Float32Array(n);
  const cost = (i: number, j: number) => {
    const d = Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!);
    return PULL * (0.02 + 1 / (1 + (d / EDGE) ** 2));
  };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (x + 1 < w) wx[i] = cost(i, i + 1);
    if (y + 1 < h) wy[i] = cost(i, i + w);
    u[i] = bar[i] = own[i]! < 0 ? 1 : 0;
  }
  return { n, u, bar, px, py, wx, wy };
}

function settleRound(state: ReturnType<typeof initSettle>, own: Float32Array, w: number): void {
  const { n, u, bar, px, py, wx, wy } = state;
  const step = 0.35;
  for (let i = 0; i < n; i += 1) {
    if (wx[i]) px[i] = Math.max(-wx[i]!, Math.min(wx[i]!, px[i]! + step * (bar[i + 1]! - bar[i]!)));
    if (wy[i]) py[i] = Math.max(-wy[i]!, Math.min(wy[i]!, py[i]! + step * (bar[i + w]! - bar[i]!)));
  }
  for (let i = 0; i < n; i += 1) {
    const out = px[i]! + py[i]! - (i % w ? px[i - 1]! : 0) - (i >= w ? py[i - w]! : 0);
    const next = Math.max(0, Math.min(1, u[i]! + step * (out - own[i]!)));
    bar[i] = 2 * next - u[i]!; u[i] = next;
  }
}

/** The line that costs least: `own` below 0 speaks for the product, and running along an edge of the photo costs little. */
function settle(rgb: Float32Array, own: Float32Array, w: number, h: number, rounds: number): Float32Array {
  const state = initSettle(rgb, own, w, h);
  for (let round = 0; round < rounds; round += 1) settleRound(state, own, w);
  return state.u;
}

async function settleAsync(rgb: Float32Array, own: Float32Array, w: number, h: number, rounds: number, signal?: AbortSignal): Promise<Float32Array | null> {
  const state = initSettle(rgb, own, w, h);
  let sliceStart = performance.now();
  for (let round = 0; round < rounds; round += 1) {
    settleRound(state, own, w);
    if (round + 1 < rounds && performance.now() - sliceStart >= SLICE_MS) {
      await yieldFrame();
      if (signal?.aborted) return null;
      sliceStart = performance.now();
    }
  }
  return state.u;
}

/** How common each cell's colour is among the cells that are surely product, 0 to 1. */
function ownColours(rgb: Float32Array, sure: (i: number) => boolean, n: number): Float32Array {
  const bin = (v: number) => Math.min(TONES - 1, Math.max(0, Math.floor(v / 256 * TONES)));
  const counts = new Float32Array(TONES ** 3), out = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n; i += 1) if (sure(i)) { counts[(bin(rgb[i * 3]!) * TONES + bin(rgb[i * 3 + 1]!)) * TONES + bin(rgb[i * 3 + 2]!)]! += 1; total += 1; }
  if (!total) return out;
  for (let i = 0; i < n; i += 1) {
    let near = 0;
    const [a, b, c] = [bin(rgb[i * 3]!), bin(rgb[i * 3 + 1]!), bin(rgb[i * 3 + 2]!)];
    for (let x = Math.max(0, a - 1); x <= Math.min(TONES - 1, a + 1); x += 1) for (let y = Math.max(0, b - 1); y <= Math.min(TONES - 1, b + 1); y += 1) {
      for (let z = Math.max(0, c - 1); z <= Math.min(TONES - 1, c + 1); z += 1) near += counts[(x * TONES + y) * TONES + z]!;
    }
    out[i] = Math.min(1, near / total / COMMON);
  }
  return out;
}

const middle = (values: number[], share = 0.5) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;

interface Foot {
  readonly common: Float32Array; readonly depths: Float32Array; readonly like: Float32Array; readonly sharp: Uint8Array;
  readonly w: number; readonly h: number; readonly reach: number; readonly most: number;
}

/** Fills small notches that look like the product, and takes away the small, nearly black leftovers of a shadow right where the product stands. */
function tidyFoot(seed: Uint8Array, { common, depths, h, like, most, reach, sharp, w }: Foot): void {
  const n = w * h, far = distance((i) => seed[i]! > 0, w, h), back = distance((i) => far[i]! > reach, w, h);
  const notch = Uint8Array.from(seed, (on, i) => (!on && back[i]! > reach ? 1 : 0));
  const notches = labelComponents(notch, w, h, 4);
  const sums = notches.components.map(() => ({ unlike: 0, lines: 0, outer: 0 }));
  for (let i = w; i < n - w; i += 1) {
    const sum = sums[notches.labels[i]! - 1];
    if (!sum) continue;
    sum.unlike += Math.min(3, like[i]!);
    if ([i - 1, i + 1, i - w, i + w].some((j) => !seed[j] && !notch[j])) { sum.outer += 1; if (sharp[i]! > SHARP) sum.lines += 1; }
  }
  const mine = new Set(notches.components.filter(({ id, pixels }) => {
    const { lines, outer, unlike } = sums[id - 1]!;
    return pixels < most && unlike > pixels * 0.8 && lines >= outer * 0.7;
  }).map(({ id }) => id));
  for (let i = 0; i < n; i += 1) if (mine.has(notches.labels[i]!)) seed[i] = 255;

  const edge = distance((i) => !seed[i], w, h);
  // A shadow is darkest where it touches the product. What stands on a darker line is the product's own foot.
  const under = new Float32Array(n).fill(9);
  for (let i = n - w - 1; i >= 0; i -= 1) if (seed[i + w]) under[i] = Math.min(depths[i + w]!, under[i + w]!);
  const shaded = (i: number, more = 1) => under[i]! >= depths[i]! * STANDS && (depths[i]! < BLACK * more || (depths[i]! < 0.45 && like[i]! < 1.6));
  const scrap = Uint8Array.from(seed, (on, i) => (on && edge[i]! < reach && shaded(i) && common[i]! < 0.2 ? 1 : 0));
  const scraps = labelComponents(scrap, w, h, 4), below = new Uint32Array(scraps.components.length), open = new Uint32Array(scraps.components.length);
  for (let i = 0; i < n - w; i += 1) {
    const id = scraps.labels[i]!;
    if (!id) continue;
    if (!seed[i + w]) below[id - 1]! += 1;
    if (!seed[i + w] || !seed[i - 1] || !seed[i + 1]) open[id - 1]! += 1;
  }
  const gone = new Set(scraps.components.filter(({ box, id, pixels }) => pixels < most && below[id - 1]! >= box.width * 0.5 && open[id - 1]! > 0).map(({ id }) => id));
  if (!gone.size) return;
  // Its paler rim goes with it, and what hung on the product by it alone.
  const by = distance((i) => gone.has(scraps.labels[i]!), w, h);
  for (let i = 0; i < n; i += 1) if (by[i]! < 1 || (by[i]! < 2.5 && shaded(i, 1.6) && common[i]! < 0.4)) seed[i] = 0;
  const { components, labels } = labelComponents(seed, w, h, 4);
  const specks = new Set(components.filter(({ pixels }) => pixels < most).map(({ id }) => id));
  for (let i = 0; i < n; i += 1) if (specks.has(labels[i]!) && by[i]! < reach * 2) seed[i] = 0;
}

function setupGroundState(photo: GroundPhoto, found: readonly Uint8Array[]) {
  const { w, h, rgb, lin, grain } = shrink(photo), n = w * h, long = Math.max(w, h);
  if (!found.length || found.some((mask) => mask.length !== n)) return null;
  const among = (i: number) => found.some((mask) => mask[i]! >= 128), all = (i: number) => found.every((mask) => mask[i]! >= 128);
  const outside = distance(among, w, h), inside = distance((i) => !all(i), w, h);
  const room = Uint8Array.from(outside, (far) => (far > long * ROOM ? 0 : 1));
  const seen: Uint8Array = Uint8Array.from(room, (here) => 1 - here), seed: Uint8Array = new Uint8Array(n);
  const body = inside.reduce((most, far) => Math.max(most, far), 1);
  const own = new Float32Array(n), like = new Float32Array(n);
  const smooth: number[] = [];
  for (let i = 0; i < n; i += 3) if (seen[i]) smooth.push(grain[i]!);
  const still = Math.max(1.5, middle(smooth, 0.9));
  const step = (i: number, j: number) => Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!);
  const sharp = new Uint8Array(n);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; sharp[i] = Math.min(255, Math.max(step(i - 1, i + 1), step(i - w, i + w), step(i - w - 1, i + w + 1), step(i - w + 1, i + w - 1))); }
  let lines = 0;
  for (let i = 0; i < n; i += 1) if (seen[i] && sharp[i]! > SHARP) lines += 1;
  if (still > MOST_GRAIN || lines > (n - room.reduce((sum, here) => sum + here, 0)) * MOST_LINES) return null;
  const common: Float32Array = new Float32Array(n), depths: Float32Array = new Float32Array(n);
  return { w, h, rgb, lin, grain, n, long, among, all, outside, inside, room, seen, seed, body, own, like, still, step, sharp, common, depths };
}

type GroundState = NonNullable<ReturnType<typeof setupGroundState>>;

function prepareGroundLook(state: GroundState) {
  const { w, h, rgb, lin, grain, n, long, among, all, outside, inside, room, seen, body, own, like, still, step, sharp } = state;
  const ground = groundUnder(lin, seen, w, h);
  const depth = new Float32Array(n), red = new Float32Array(n), blue = new Float32Array(n), green = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = [0, 1, 2].map((c) => (lin[i * 3 + c]! + 0.003) / (ground[i * 3 + c]! + 0.003)), k = (r[0]! + r[1]! + r[2]!) / 3;
    depth[i] = k; red[i] = r[0]! / k - 1; green[i] = r[1]! / k - 1; blue[i] = r[2]! / k - 1;
  }
  // From the lit ground into its shade there is no sharp step; into the product there is.
  const reached = Uint8Array.from(seen), queue = Array.from({ length: n }, (_, i) => i).filter((i) => reached[i]);
  for (let at = 0; at < queue.length; at += 1) {
    const i = queue[at]!, x = i % w;
    for (const [j, within] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) {
      if (within && !reached[j] && room[j] && step(i, j) < SOFT && sharp[j]! <= SHARP && grain[j]! < still * 1.6 && depth[j]! < 1.06 && depth[j]! > DARKEST) { reached[j] = 1; queue.push(j); }
    }
  }
  const slopes: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < n; i += 1) if (reached[i] && depth[i]! < 0.88) [red, green, blue].forEach((of, c) => { slopes[c]!.push(of[i]! / (1 - depth[i]!)); });
  const slope = slopes[0].length > n * 0.0008 ? slopes.map((of) => Math.max(-0.75, Math.min(0.75, middle(of)))) : [0.15, 0, -0.15];
  // Lighter than the ground beside it, but no lighter than the ground is anywhere near: a lit patch among shade.
  const tones: number[] = [];
  for (let i = 0; i < n; i += 1) if (seen[i] && outside[i]! < long * AROUND) tones.push(lin[i * 3]! + lin[i * 3 + 1]! + lin[i * 3 + 2]!);
  const lit = Math.max(0.01, middle(tones, 0.95));
  const unlike = (i: number, of: Float32Array, at: number) => {
    const r = (lin[i * 3]! + 0.003) / (of[at]! + 0.003), g = (lin[i * 3 + 1]! + 0.003) / (of[at + 1]! + 0.003), b = (lin[i * 3 + 2]! + 0.003) / (of[at + 2]! + 0.003);
    const k = (r + g + b) / 3, dark = Math.max(0, Math.min(1, 1 - k));
    const drift = Math.max(Math.abs(r / k - 1 - slope[0]! * dark), Math.abs(g / k - 1 - slope[1]! * dark), Math.abs(b / k - 1 - slope[2]! * dark));
    return (drift / (DRIFT + DEEPER * dark)) ** 2 + (k > 1 ? (Math.min(k - 1, Math.max(0, (lin[i * 3]! + lin[i * 3 + 1]! + lin[i * 3 + 2]!) / lit - 1)) / LIGHTER) ** 2 : 0) + (k < DARKEST ? ((DARKEST - k) / 0.04) ** 2 : 0);
  };
  for (let i = 0; i < n; i += 1) like[i] = unlike(i, ground, i * 3);
  // Where a wall meets a table the ground is one or the other, not something between: whatever is seen next on each side counts too.
  const sides = (count: number, length: number, index: (line: number, at: number) => number) => {
    for (let line = 0; line < count; line += 1) for (const back of [false, true]) {
      let last = -1, since = 0;
      for (let k = 0; k < length; k += 1) {
        const i = index(line, back ? length - 1 - k : k);
        if (seen[i]) { last = i; since = 0; } else if (last >= 0 && room[i] && (since += 1) <= long * BESIDE) like[i] = Math.min(like[i]!, unlike(i, lin, last * 3));
      }
    }
  };
  sides(h, w, (y, x) => y * w + x); sides(w, h, (x, y) => y * w + x);
  for (let i = 0; i < n; i += 1) like[i] = (like[i]! + Math.max(0, grain[i]! / still - 1.3) * 0.8) * (reached[i] ? 0.6 : 1);
  const mine = ownColours(rgb, (i) => inside[i]! > 1 && like[i]! > 2.5, n);
  state.common = mine; state.depths = depth;
  for (let i = 0; i < n; i += 1) {
    // A thrown shadow hangs on the product as a tongue, thin beside the product's own body.
    const deep = Math.min(1, inside[i]! / (body * SURE));
    // Lit ground runs on into open ground. What an edge fences off from it may be a part of the ground's tone, or an opening: the edges say, and the finds where they differ.
    if (room[i] && !reached[i] && depth[i]! > LIT && like[i]! < 1.6) { own[i] = (!among(i) ? 0.2 : all(i) ? 0.08 : like[i]! < 0.8 ? 0.6 : 0.2) - 0.5 * mine[i]! * deep - 0.7 * deep * deep; continue; }
    own[i] = room[i] ? Math.max(-2, Math.min(2, 1 - like[i]!)) - mine[i]! * (0.35 + 0.6 * deep) - 0.7 * deep * deep + (among(i) ? 0 : 0.15) : 9;
  }
  return { depth, reached };
}

function advanceGroundLook(state: GroundState, u: Float32Array, depth: Float32Array, reached: Uint8Array): void {
  const { w, h, long, room, outside, like } = state;
  state.seed = Uint8Array.from(u, (share) => (share >= 0.5 ? 255 : 0));
  const near = distance((i) => state.seed[i]! > 0, w, h);
  state.seen = Uint8Array.from(near, (far, i) => (!room[i] || ((far > long * NEAR || (outside[i]! > long * NEAR && like[i]! < 1.6)) && depth[i]! > LIT && reached[i]) ? 1 : 0));
}

function finishGroundCutout(state: GroundState): CutoutOnGround {
  const { w, h, n, long, among, all, room, seed, like, step, sharp, common, depths } = state;
  // The line where wall and table meet is an edge too, and no part of a product that nobody saw there.
  const within = distance((i) => !seed[i], w, h), core = distance((i) => within[i]! > 2, w, h);
  for (let i = 0; i < n; i += 1) if (seed[i] && core[i]! > 3 && !all(i)) seed[i] = 0;
  // A piece of the product that was cut off has no edge where it was cut and one on its far side; a shadow, or an opening, has it the other way round.
  let kept = seed.reduce((sum, on) => sum + (on ? 1 : 0), 0);
  // First what was found and then taken for ground, then what never was found though the outline closes round it.
  for (const [least, piece] of [[SHARP, among], [FAINT, (i: number) => room[i] === 1]] as const) {
    for (let again = 0; again < 3; again += 1) {
      const lost = Uint8Array.from(seed, (on, i) => (!on && sharp[i]! <= least && piece(i) ? 1 : 0));
      const { components, labels } = labelComponents(lost, w, h, 4);
      const sums = components.map(() => ({ inner: 0, outer: 0, inners: 0, outers: 0 }));
      for (let y = LEAP; y < h - LEAP; y += 1) for (let x = LEAP; x < w - LEAP; x += 1) {
        const i = y * w + x, id = labels[i]!, sum = sums[id - 1];
        if (sum) for (const d of [-1, 1, -w, w]) {
          if (labels[i + d] === id) continue;
          const j = i + d * LEAP;
          if (seed[j]) { sum.inner += step(i, j); sum.inners += 1; } else if (labels[j] !== id) { sum.outer += step(i, j); sum.outers += 1; }
        }
      }
      let more = false;
      for (const { id, pixels } of components) {
        const { inner, inners, outer, outers } = sums[id - 1]!;
        if (least === FAINT && pixels > kept * MOST_BITE) continue;
        if (pixels < 6 || inners < 3 || inners < outers * 0.4 || (outers > 0 && (outer / outers < least || outer / outers < 1.3 * inner / inners))) continue;
        more = true;
        for (let i = 0; i < n; i += 1) if (labels[i] === id) seed[i] = 255;
      }
      if (!more) break;
      // The line between a piece and the rest comes along.
      const back = distance((i) => seed[i]! > 0, w, h), out = distance((i) => back[i]! > 2, w, h);
      for (let i = 0; i < n; i += 1) if (!seed[i] && out[i]! > 2 && (among(i) || sharp[i]! > least)) seed[i] = 255;
    }
  }
  // The outline is judged before the foot is tidied: where a black leftover is taken off there is no edge to be had.
  const area = kept;
  let edge = 0, held = 0, shade = 0;
  const outline: number[] = [];
  kept = 0;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (!seed[i]) continue;
    kept += 1;
    if (like[i]! < 0.8) shade += 1;
    if (seed[i - 1] && seed[i + 1] && seed[i - w] && seed[i + w]) continue;
    edge += 1; outline.push(i);
  }
  // Where a product stands out strongly, the soft rim of its shadow is a weak edge beside its own.
  const loose = new Uint8Array(n), least = Math.max(LEAST_EDGE, OWN_EDGE * middle(outline.map((i) => sharp[i]!)));
  for (const i of outline) { if (sharp[i]! > least) held += 1; if (sharp[i]! <= LEAST_EDGE) loose[i] = 1; }
  const longest = labelComponents(loose, w, h).components.reduce((most, { pixels }) => Math.max(most, pixels), 0);
  tidyFoot(seed, { common, depths, like, sharp, w, h, reach: long * BITE, most: area * MOST_SCRAP });
  return { longest: longest / long, width: w, height: h, seed, onEdge: held / Math.max(1, edge), shade: shade / Math.max(1, kept) };
}

/** `found` are cut-outs of the photo on a grid whose longer side is `GROUND_GRID`. Null where the ground is not plain: there this way of telling says nothing. */
export function cutoutOnGround(photo: GroundPhoto, found: readonly Uint8Array[]): CutoutOnGround | null {
  const state = setupGroundState(photo, found);
  if (!state) return null;
  for (let look = 0; look < LOOKS; look += 1) {
    const { depth, reached } = prepareGroundLook(state);
    const u = settle(state.rgb, state.own, state.w, state.h, look === LOOKS - 1 ? ROUNDS : ROUGH_ROUNDS);
    advanceGroundLook(state, u, depth, reached);
  }
  return finishGroundCutout(state);
}

/** Same analysis as {@link cutoutOnGround}, yielding between short slices so a batch run never stalls the window and honours Cancel mid-photo. */
export async function cutoutOnGroundAsync(photo: GroundPhoto, found: readonly Uint8Array[], signal?: AbortSignal): Promise<CutoutOnGround | null> {
  if (signal?.aborted) return null;
  const state = setupGroundState(photo, found);
  if (!state) return null;
  for (let look = 0; look < LOOKS; look += 1) {
    await yieldFrame();
    if (signal?.aborted) return null;
    const { depth, reached } = prepareGroundLook(state);
    await yieldFrame();
    if (signal?.aborted) return null;
    const u = await settleAsync(state.rgb, state.own, state.w, state.h, look === LOOKS - 1 ? ROUNDS : ROUGH_ROUNDS, signal);
    if (!u || signal?.aborted) return null;
    advanceGroundLook(state, u, depth, reached);
  }
  await yieldFrame();
  if (signal?.aborted) return null;
  return finishGroundCutout(state);
}
