/** The made scenes of `edges.ts`, with their true cover, and how far a cut-out lies from it. */
import { FOUND_ON } from '../../src/lib/marketplace/outlineAtFullSize';

export const EDGE_SEED = 20261229;
export const W = 1920, H = 1440, CELL = W / FOUND_ON;
export const KINDS = ['hard', 'hair', 'blur', 'glass'] as const, GROUNDS = ['plain', 'fading', 'textured'] as const;
type Kind = (typeof KINDS)[number]; type Ground = (typeof GROUNDS)[number];

function random(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));

function blurred(from: Float32Array, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3), weight = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-((k - r) ** 2) / (2 * sigma * sigma))), all = weight.reduce((a, b) => a + b, 0);
  let now = from;
  for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
    const next = new Float32Array(now.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += weight[k + r]! * now[clamp(y + k * dy, 0, H - 1) * W + clamp(x + k * dx, 0, W - 1)]!;
      next[y * W + x] = sum / all;
    }
    now = next;
  }
  return now;
}

export interface EdgeScene {
  readonly name: string; readonly kind: Kind; readonly ground: Ground;
  readonly photo: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  readonly truth: Float32Array; readonly soft: Uint8Array; readonly given: { readonly steps: Uint8Array; readonly soft: Uint8Array };
}

export function edgeScene(kind: Kind, ground: Ground, turn: number): EdgeScene {
  const rnd = random(EDGE_SEED + KINDS.indexOf(kind) * 100 + GROUNDS.indexOf(ground) * 10 + turn), n = W * H;
  const cx = W / 2 + (rnd() - 0.5) * 120, wide = 330 + rnd() * 90, top = 470 + rnd() * 60, foot = 1180, tilt = (rnd() - 0.5) * 0.16, round = turn ? 90 : 0;
  // The body: a box with corners, or with round ones; `past` is how far outside of it a place lies.
  const past = (x: number, y: number) => {
    const u = Math.abs(x - cx - (y - 800) * tilt) - (wide - round), v = Math.abs(y - (top + foot) / 2) - ((foot - top) / 2 - round);
    return Math.hypot(Math.max(0, u), Math.max(0, v)) + Math.min(0, Math.max(u, v)) - round;
  };
  let truth = new Float32Array(n);
  const soft = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) truth[y * W + x] = clamp(0.5 - past(x + 0.5, y + 0.5));
  if (kind === 'hair') {
    // Over the upper side a head of long hair, or short dense fur: strands that start inside, bend and thin out.
    // Between the hairs of fur lie finer ones than a pixel, which cover less and less.
    if (turn) for (let x = 0; x < W; x++) {
      const tall = 16 + 8 * Math.sin(x / 23) + rnd() * 10;
      for (let y = 0; y < top + 50; y++) { const i = y * W + x; truth[i] = Math.max(truth[i]!, clamp(1 + past(x + 0.5, y + 0.5) / -tall)); }
    }
    for (let s = 0; s < (turn ? 500 : 900); s++) {
      let x = cx + (rnd() * 2 - 1) * wide * 0.8, y = top + 50, way = -Math.PI / 2 + (x - cx) / wide * 0.9 + (rnd() - 0.5) * 0.5;
      const long = turn ? 65 + rnd() * 30 : 130 + rnd() * 130, bend = (rnd() - 0.5) * 0.012, thick = 1 + rnd() * 1.6;
      for (let k = 0; k < long; k++) {
        x += Math.cos(way); y += Math.sin(way); way += bend;
        const r = thick * (1 - k / long * 0.7), x0 = Math.floor(x), y0 = Math.floor(y);
        for (let v = y0 - 3; v <= y0 + 3; v++) for (let u = x0 - 3; u <= x0 + 3; u++) if (u >= 0 && v >= 0 && u < W && v < H) truth[v * W + u] = Math.max(truth[v * W + u]!, clamp(r + 0.5 - Math.hypot(u + 0.5 - x, v + 0.5 - y)));
      }
    }
    for (let y = 0; y < top + 60; y++) soft.fill(1, y * W, (y + 1) * W);
  } else if (kind === 'blur') {
    // The far side lies out of focus: from sharp in the middle to wide on the right.
    const near = blurred(truth, 4), far = blurred(truth, 11), farther = blurred(truth, 18), sharp = truth;
    truth = sharp.map((v, i) => { const t = clamp((i % W - cx) / wide) * 3, k = Math.floor(Math.min(2.999, t)), f = t - k, all = [v, near[i]!, far[i]!, farther[i]!]; return all[k]! * (1 - f) + all[k + 1]! * f; });
    for (let y = 0; y < H; y++) for (let x = Math.round(cx + wide * 0.25); x < W; x++) soft[y * W + x] = 1;
  } else if (kind === 'glass') {
    // The upper half lets the ground through, less so toward its rim, which fades.
    for (let y = 0; y < top + 330; y++) for (let x = 0; x < W; x++) { const i = y * W + x, d = -past(x + 0.5, y + 0.5); truth[i] = truth[i]! * clamp(d / 14) * (0.35 + 0.65 * clamp((y - top - 250) / 80)); soft[i] = 1; }
  }
  // The photo: thing over ground in linear light, a lens a little soft, and grain.
  const thing = [[0.05, 0.06, 0.09], [0.3, 0.09, 0.05], [0.62, 0.55, 0.45]][Math.floor(rnd() * 3)]!, back = [[0.42, 0.4, 0.36], [0.2, 0.27, 0.24], [0.33, 0.24, 0.2]][Math.floor(rnd() * 3)]!, rough = ground === 'textured' ? blurred(Float32Array.from({ length: n }, () => rnd() - 0.5), 2.2) : null;
  const rgba = new Uint8Array(n * 4).fill(255), waves = rnd() * 6;
  for (let c = 0; c < 3; c++) {
    const plane = new Float32Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, light = ground === 'fading' ? 0.6 + 0.8 * (x / W * 0.6 + y / H * 0.4) : 1 + (rough ? rough[i]! * 3 + 0.12 * Math.sin(y / 17 + waves + Math.sin(x / 90)) : 0), own = 1 + 0.12 * Math.sin(x / 130 + waves) + 0.1 * (y / H - 0.5);
      plane[i] = back[c]! * light * (1 - truth[i]!) + thing[c]! * own * truth[i]!;
    }
    const seen = blurred(plane, 0.7);
    for (let i = 0; i < n; i++) { const v = clamp(seen[i]!); rgba[i * 4 + c] = Math.round(clamp((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) + (rnd() - 0.5) * 0.016) * 255); }
  }
  // What a finder hands over: read a little beside the place, on its own small grid.
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), small = new Float32Array(gw * gh), count = new Float32Array(gw * gh), a = rnd() * 6, b = rnd() * 6;
  const moved = (x: number, y: number) => truth[clamp(Math.round(y + 1.5 * Math.sin(x / 47 + a)), 0, H - 1) * W + clamp(Math.round(x + 1.5 * Math.sin(y / 53 + b)), 0, W - 1)]!;
  const aside = new Float32Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, g = Math.floor(y / CELL) * gw + Math.floor(x / CELL); aside[i] = moved(x, y); small[g] = small[g]! + aside[i]!; count[g] = count[g]! + 1; }
  const even = blurred(aside, CELL * 0.45);
  return {
    name: `${kind} ${ground} ${turn + 1}`, kind, ground, photo: { width: W, height: H, rgba }, truth, soft,
    given: { steps: Uint8Array.from(truth, (_, i) => { const g = Math.floor(Math.floor(i / W) / CELL) * gw + Math.floor(i % W / CELL); return small[g]! / count[g]! >= 0.5 ? 255 : 0; }), soft: Uint8Array.from(even, v => Math.round(v * 255)) },
  };
}

/** Wrong cover along the hard and along the soft part of the edge, in pixels. */
export function edgeError({ truth, soft }: EdgeScene, mask: Uint8Array): { hard: number; soft: number } {
  const wrong = [0, 0], long = [0, 0];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, k = soft[i]!;
    wrong[k] = wrong[k]! + Math.abs(mask[i]! / 255 - truth[i]!);
    // The slope of the cover, summed over a straight edge, is its length.
    long[k] = long[k]! + Math.hypot(truth[i + 1]! - truth[i - 1]!, truth[i + W]! - truth[i - W]!) / 2;
  }
  return { hard: wrong[0]! / Math.max(1, long[0]!), soft: long[1]! ? wrong[1]! / long[1]! : 0 };
}
