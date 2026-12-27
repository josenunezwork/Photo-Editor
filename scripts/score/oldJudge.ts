/**
 * How far a repaired print is from the photo before it was damaged: on the damage, on its rim, and everywhere else. All
 * pictures are as large as a screen shows them. Slow differences of light (a tone brought back a little too light) are
 * judged as tone, sharp ones as traces: what is left of a scratch, or an earring that is gone.
 */
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import type { OldKind } from './oldCases';

export interface Small { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** A picture as a screen shows it, `edge` pixels long: means of its pixels, and of a map of the damage the strongest one. */
export function onScreen({ width, height, data }: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }, edge: number, channels: 1 | 4 = 4): Small {
  const by = Math.min(1, edge / Math.max(width, height)), w = Math.round(width * by), h = Math.round(height * by), small = new Uint8Array(w * h * channels);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.floor(x / by), x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) / by))), y0 = Math.floor(y / by), y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) / by)));
    for (let c = 0; c < channels; c += 1) {
      let sum = 0, most = 0;
      for (let j = y0; j < y1; j += 1) for (let i = x0; i < x1; i += 1) { const value = data[(j * width + i) * channels + c]!; sum += value; most = Math.max(most, value); }
      small[(y * w + x) * channels + c] = channels === 1 ? most : Math.round(sum / ((x1 - x0) * (y1 - y0)));
    }
  }
  return { width: w, height: h, data: small };
}

export interface Judged {
  /** Share of the damage that is left, 1 is all of it. */
  readonly left: number;
  /** Length of the longest trace on the damage, on its rim and elsewhere, in thousandths of the long edge. */
  readonly trace: number;
  readonly rim: number;
  readonly away: number;
  /** All traces together, in thousandths of the photo. */
  readonly traces: number;
  readonly lost: number;
  /** Pixels on the damage that catch the eye however short the trace is: a white fleck on a dark wall. A hair that is gone does not. */
  readonly glare: number;
  /** Tones and colors beside the damage, in steps of CIELAB: the middle distance, light and darks (above 0 is lighter than it was), the color cast (of what was gray, where there is enough of it), and how colorful it is, where 1 is the same. */
  readonly tone: number;
  readonly light: number;
  readonly darks: number;
  readonly cast: number;
  readonly colorful: number;
}

const lum = (d: ArrayLike<number>, at: number): number => 0.2126 * d[at]! + 0.7152 * d[at + 1]! + 0.0722 * d[at + 2]!;

/** The mean over a square of 2 r + 1 pixels. */
function calm(from: Float32Array, w: number, h: number, r: number): Float32Array {
  let now = from;
  for (const [step, count, lines, stride] of [[1, w, h, w], [w, h, w, 1]] as const) {
    const to = new Float32Array(now.length);
    for (let line = 0; line < lines; line += 1) {
      let sum = 0, n = 0;
      for (let i = -r; i < count; i += 1) {
        if (i + r < count) { sum += now[line * stride + (i + r) * step]!; n += 1; }
        if (i - r - 1 >= 0) { sum -= now[line * stride + (i - r - 1) * step]!; n -= 1; }
        if (i >= 0) to[line * stride + i * step] = sum / n;
      }
    }
    now = to;
  }
  return now;
}

/** The difference to the photo without its slow part, which is measured only where there was no damage. */
function sharpDifference(now: Small, was: Small, sound: Float32Array, c: number): Float32Array {
  const { width: w, height: h } = was, n = w * h, d = new Float32Array(n);
  for (let i = 0; i < n; i += 1) d[i] = now.data[i * 4 + c]! - was.data[i * 4 + c]!;
  const weighted = d.map((value, i) => value * sound[i]!), base = new Float32Array(n), done = new Uint8Array(n);
  for (const r of [20, 70, 200, Math.max(w, h)]) {
    const sum = calm(weighted, w, h, r), share = calm(sound, w, h, r);
    for (let i = 0; i < n; i += 1) if (!done[i] && share[i]! > 0.12) { base[i] = sum[i]! / share[i]!; done[i] = 1; }
  }
  return calm(d.map((value, i) => value - base[i]!), w, h, 1);
}

/** Lengths and sizes of the connected places. */
function places(marked: Uint8Array, w: number, h: number): { readonly longest: number; readonly all: number } {
  const seen = new Uint8Array(marked.length), stack: number[] = [];
  let longest = 0, all = 0;
  for (let start = 0; start < marked.length; start += 1) {
    if (!marked[start] || seen[start]) continue;
    let [x0, y0, x1, y1, size] = [w, h, 0, 0, 0];
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const at = stack.pop()!, x = at % w, y = (at - x) / w;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); size += 1;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i += 1) { const to = j * w + i; if (marked[to] && !seen[to]) { seen[to] = 1; stack.push(to); } }
    }
    if (size < 4) continue;
    all += size; longest = Math.max(longest, Math.hypot(x1 - x0 + 1, y1 - y0 + 1));
  }
  return { longest, all };
}

export function judgeOld(was: Small, photo: Small, now: Small, cover: Uint8Array): Judged {
  const { width: w, height: h } = was, n = w * h, long = Math.max(w, h);
  const spread = calm(Float32Array.from(cover, (v) => (v > 20 ? 1 : 0)), w, h, 5), sound = spread.map((v) => (v > 0 ? 0 : 1));
  // How lively the photo is around each pixel: in grass a trace of ten levels is lost, on a cheek it is not.
  const light = Float32Array.from({ length: n }, (_, i) => lum(was.data, i * 4)), mean = calm(light, w, h, 6), square = calm(light.map((v) => v * v), w, h, 6);
  const lightNow = calm(Float32Array.from({ length: n }, (_, i) => lum(now.data, i * 4)), w, h, 1), beside = calm(lightNow, w, h, 6);
  const now3 = [0, 1, 2].map((c) => sharpDifference(now, was, sound, c)), before3 = [0, 1, 2].map((c) => sharpDifference(photo, was, sound, c));
  const size = (parts: readonly Float32Array[], i: number): number => (Math.abs(parts[0]![i]!) + 1.4 * Math.abs(parts[1]![i]!) + 0.6 * Math.abs(parts[2]![i]!)) / 3;
  const on = new Uint8Array(n), rim = new Uint8Array(n), away = new Uint8Array(n), glare = new Uint8Array(n);
  let left = 0, all = 0;
  for (let i = 0; i < n; i += 1) {
    const off = size(now3, i), was0 = size(before3, i), lively = Math.sqrt(Math.max(0, square[i]! - mean[i]! ** 2)), shows = off > 7 + 0.75 * lively;
    if (cover[i]! > 20) { left += off; all += was0; glare[i] = Number(Math.min(off, Math.abs(lightNow[i]! - beside[i]!)) > 20 + 1.5 * lively); }
    if (!shows) continue;
    if (cover[i]! > 20) on[i] = 1;
    else if (spread[i]! > 0) rim[i] = 1;
    // Only what the repair did: a faded print has less contrast everywhere.
    else if (off > was0 + 3) away[i] = 1;
  }
  const traces = places(on, w, h), rims = places(rim, w, h), lost = places(away, w, h), k = 1000 / long;

  const STEP = 6, off: number[] = [], light0: number[] = [], darks: number[] = [], grays = { a: 0, b: 0, n: 0 }, whole = { a: 0, b: 0, n: 0 };
  let color = 0, colorWas = 0;
  const average = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0) / Math.max(1, list.length);
  for (let y = 0; y + STEP <= h; y += STEP) for (let x = 0; x + STEP <= w; x += STEP) {
    if (!sound[(y + 3) * w + x + 3]) continue;
    const mix = (d: Uint8Array) => { const s = [0, 0, 0]; for (let j = 0; j < STEP; j += 1) for (let i = 0; i < STEP; i += 1) for (let c = 0; c < 3; c += 1) s[c]! += d[((y + j) * w + x + i) * 4 + c]! / STEP ** 2; return srgb8ToLab(s[0]!, s[1]!, s[2]!); };
    const a = mix(was.data), b = mix(now.data);
    off.push(deltaE2000Lab(a, b)); for (const part of Math.hypot(a.a, a.b) < 12 ? [grays, whole] : [whole]) { part.a += b.a - a.a; part.b += b.b - a.b; part.n += 1; }
    light0.push(b.l - a.l); if (a.l < 35) darks.push(b.l - a.l); colorWas += Math.hypot(a.a, a.b) + 3; color += Math.hypot(b.a, b.b) + 3;
  }
  const castOf = (part: typeof whole): number => Math.hypot(part.a, part.b) / Math.max(1, part.n);
  off.sort((a, b) => a - b);
  return {
    left: all ? left / all : 0, trace: traces.longest * k, rim: rims.longest * k, away: lost.longest * k, traces: traces.all / n * 1000, lost: lost.all / n * 1000, glare: places(glare, w, h).all,
    tone: off[off.length >> 1] ?? 0, light: average(light0), darks: darks.length > off.length * 0.04 ? average(darks) : 0,
    cast: castOf(grays.n > whole.n * 0.08 ? grays : whole), colorful: colorWas ? color / colorWas : 1,
  };
}

/**
 * What a filled tear shows. Nobody knows what the lost corner showed, so what is there now is not compared with it: only paper that
 * is still there counts, as a share of the tear, and how much of its edge can be seen as a step of light that the photo did not have.
 */
export function judgeTear(was: Small, photo: Small, now: Small, cover: Uint8Array): { readonly paper: number; readonly seam: number } {
  const { width: w, height: h } = was, SIDE = 5, isTorn = (x: number, y: number): boolean => cover[y * w + x]! > 20;
  const lights = [was, now].map(({ data }) => calm(Float32Array.from({ length: w * h }, (_, i) => lum(data, i * 4)), w, h, 1)) as [Float32Array, Float32Array];
  let torn = 0, paper = 0, edge = 0, seam = 0;
  for (let y = SIDE; y < h - SIDE; y += 1) for (let x = SIDE; x < w - SIDE; x += 1) {
    if (!isTorn(x, y)) continue;
    const at = (y * w + x) * 4;
    torn += 1;
    if ([0, 1, 2].every((c) => Math.abs(now.data[at + c]! - photo.data[at + c]!) < 6)) paper += 1;
    if (isTorn(x - 1, y) && isTorn(x + 1, y) && isTorn(x, y - 1) && isTorn(x, y + 1)) continue;
    let dx = 0, dy = 0;
    for (let v = -3; v <= 3; v += 1) for (let u = -3; u <= 3; u += 1) if (!isTorn(x + u, y + v)) { dx += u; dy += v; }
    const far = Math.hypot(dx, dy) || 1, out = Math.round(y + dy / far * SIDE) * w + Math.round(x + dx / far * SIDE), inside = Math.round(y - dy / far * SIDE) * w + Math.round(x - dx / far * SIDE);
    const [before, after] = lights.map((light) => Math.abs(light[out]! - light[inside]!)) as [number, number];
    edge += 1;
    if (after > before + 10) seam += 1;
  }
  return { paper: paper / Math.max(1, torn), seam: seam / Math.max(1, edge) };
}

/**
 * Where a person would stop leaving the photo as it is, set by eye on rows of results from bad to good before anything was
 * counted. `faded` is for prints that had lost their colors: nobody knows them by heart, so they may be a little off.
 */
export const OLD_BARS = {
  trace: 22, traces: 0.5, rim: 26, away: 16, lost: 0.12, glare: 3, tone: 2.5, paper: 0.03, seam: 0.05,
  faded: { light: 10, darks: 10, cast: 7.5, dull: 0.72, gaudy: 1.35 },
} as const;

/** The first thing a person would say, or null when it is right. */
export function oldComplaint(kind: OldKind, j: Judged): string | null {
  if (j.trace > OLD_BARS.trace || j.traces > OLD_BARS.traces) return j.left > 0.6 ? 'the damage is still there' : 'a trace of the damage shows';
  if (j.glare > OLD_BARS.glare) return 'a trace of the damage catches the eye';
  if (j.rim > OLD_BARS.rim) return 'the rim of the damage shows';
  if (j.away > OLD_BARS.away || j.lost > OLD_BARS.lost) return 'something of the photo is gone';
  if (kind !== 'faded' && kind !== 'mixed') return j.tone > OLD_BARS.tone ? 'colors or tones are off' : null;
  const bar = OLD_BARS.faded;
  if (j.cast > bar.cast) return 'a color cast';
  if (j.darks > bar.darks) return 'still pale';
  if (Math.abs(j.light) > bar.light) return j.light > 0 ? 'too light' : 'too dark';
  return j.colorful < bar.dull ? 'dull colors' : j.colorful > bar.gaudy ? 'gaudy colors' : null;
}

/** A print cut out of its page: whether it is the whole photo, straight, and nothing of the page. */
export function cutOutComplaint(was: Small, now: Small, isCut: boolean): string | null {
  if (!isCut) return 'the page is still there';
  const shape = (now.width / now.height) / (was.width / was.height);
  if (Math.abs(shape - 1) > 0.02) return 'the photo has another shape';
  // Compared coarsely: the cut takes a hair's breadth off each side.
  const W = 60, H = Math.round(W * was.height / was.width);
  const coarse = (from: Small): Float32Array => {
    const out = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const x0 = Math.floor(x * from.width / W), x1 = Math.floor((x + 1) * from.width / W), y0 = Math.floor(y * from.height / H), y1 = Math.floor((y + 1) * from.height / H);
      for (let j = y0; j < y1; j += 1) for (let i = x0; i < x1; i += 1) for (let c = 0; c < 3; c += 1) out[(y * W + x) * 3 + c]! += from.data[(j * from.width + i) * 4 + c]! / ((x1 - x0) * (y1 - y0));
    }
    return out;
  };
  const a = coarse(was), b = coarse(now), off = (x: number, y: number) => { const i = (y * W + x) * 3; return (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!)) / 3; };
  const edge: number[] = [], middle: number[] = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) (x === 0 || y === 0 || x === W - 1 || y === H - 1 ? edge : middle).push(off(x, y));
  const share = (list: number[], part: number) => list.sort((p, q) => p - q)[Math.floor(part * (list.length - 1))]!;
  return share(middle, 0.9) > 9 ? 'it is not the whole photo, or not straight' : share(edge, 0.85) > 22 ? 'the page shows at an edge' : null;
}

/** What a person would say of one case, null when it is right. Without its page a print has another size, so its pixels are not compared one by one. */
export function verdictOf(kind: OldKind, was: Small, photo: Small, now: Small, cover: Uint8Array, isCut: boolean): { readonly judged: Judged | null; readonly why: string | null } {
  const judged = isCut ? null : judgeOld(was, photo, now, cover);
  if (kind === 'torn' && judged) {
    const { paper, seam } = judgeTear(was, photo, now, cover);
    const off = oldComplaint(kind, { ...judged, trace: 0, traces: 0, glare: 0 });
    return { judged, why: paper > OLD_BARS.paper ? 'the damage is still there' : seam > OLD_BARS.seam ? 'the edge of the tear shows' : off };
  }
  return { judged, why: kind === 'album page' ? cutOutComplaint(was, now, isCut) : judged ? oldComplaint(kind, judged) : 'a part of the photo is cut off' };
}
