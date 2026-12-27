import { LINEAR } from './patch';
import { gauss, solved } from './shadowRim';
import { rectAround, type HandCover } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';

type Planes = readonly [Float32Array, Float32Array, Float32Array];
const CELLS = 280, MOST_PLACES = 10;
/** The ground is no longer one: its light varies by more than `UNEVEN`, and more than `MOSTLY` of it lies further than `UNLIKE` from the middle of it (steps of light, log2). */
const UNEVEN = 0.15, UNLIKE = 0.38, MOSTLY = 0.6;
const DIRS: readonly [number, number][] = [[1, 0], [0.707, 0.707], [0, 1], [-0.707, 0.707], [-1, 0], [-0.707, -0.707], [0, -1], [0.707, -0.707]];
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const quantile = (v: readonly number[], q: number): number => (v.length ? Float64Array.from(v).sort()[Math.min(v.length - 1, Math.floor(v.length * q))]! : 0);
const median = (v: readonly number[]): number => quantile(v, 0.5);
const diff3 = (a: Planes, b: Planes, i: number): number => Math.hypot(a[0][i]! - b[0][i]!, a[1][i]! - b[1][i]!, a[2][i]! - b[2][i]!);
/** How far two cells of one picture are apart. */
const apart = (p: Planes, i: number, j: number): number => Math.hypot(p[0][i]! - p[0][j]!, p[1][i]! - p[1][j]!, p[2][i]! - p[2][j]!);
/** A step in three channels: its light, its color alone, and all of it. */
const parts = (d0: number, d1: number, d2: number): [number, number, number] => { const m = (d0 + d1 + d2) / 3; return [m, Math.hypot(d0 - m, d1 - m, d2 - m), Math.hypot(d0, d1, d2)]; };
const count = (cells: Uint8Array): number => cells.reduce((sum, v) => sum + v, 0);
const smoothstep = (e0: number, e1: number, x: number): number => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

function bilinear(src: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const x = clamp(fx, 0, w - 1), y = clamp(fy, 0, h - 1), x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = x - x0, ty = y - y0;
  return (src[y0 * w + x0]! * (1 - tx) + src[y0 * w + x1]! * tx) * (1 - ty) + (src[y1 * w + x0]! * (1 - tx) + src[y1 * w + x1]! * tx) * ty;
}

/** Fast Gaussian blur via `shadowRim.gauss`, downsampling wide sigmas so background blurs stay sub-ms. */
function smoothPlane(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 2.2 || Math.min(w, h) <= 12) return gauss(src, w, h, Math.max(0.5, sigma));
  const ds = Math.max(2, Math.ceil(sigma / 2)), sw = Math.max(2, Math.ceil(w / ds)), sh = Math.max(2, Math.ceil(h / ds));
  const small = new Float32Array(sw * sh), cnt = new Float32Array(sw * sh);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = Math.floor(y / ds) * sw + Math.floor(x / ds); small[i]! += src[y * w + x]!; cnt[i]! += 1; }
  for (let i = 0; i < small.length; i += 1) small[i]! /= Math.max(1, cnt[i]!);
  const bl = gauss(small, sw, sh, sigma / ds), out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[y * w + x] = bilinear(bl, sw, sh, (x + 0.5) / ds - 0.5, (y + 0.5) / ds - 0.5);
  return out;
}

function distanceFrom(mask: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h, away = new Float32Array(n).fill(1e9), near = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i += 1) if (mask[i]) { away[i] = 0; near[i] = i; }
  const step = (i: number, x: number, y: number, dx: number, dy: number) => {
    const f = x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h ? near[i + dy * w + dx]! : -1;
    if (f < 0) return;
    const d = Math.hypot(x - (f % w), y - Math.floor(f / w));
    if (d < away[i]!) { away[i] = d; near[i] = f; }
  };
  for (const d of [1, -1]) for (let k = 0; k < n; k += 1) { const i = d > 0 ? k : n - 1 - k, x = i % w, y = Math.floor(i / w); step(i, x, y, -d, 0); step(i, x, y, -d, -d); step(i, x, y, 0, -d); step(i, x, y, d, -d); }
  return away;
}

function nbrs(cur: number, w: number, n: number, fn: (nb: number) => void): void {
  const cx = cur % w;
  if (cx > 0) fn(cur - 1); if (cx + 1 < w) fn(cur + 1); if (cur >= w) fn(cur - w); if (cur + w < n) fn(cur + w);
}

function floodGrid(seed: number, w: number, n: number, vis: Uint8Array, allow: (nb: number, cur: number) => boolean): number[] {
  const q = [seed]; vis[seed] = 1;
  for (let at = 0; at < q.length; at += 1) nbrs(q[at]!, w, n, (nb) => { if (!vis[nb] && allow(nb, q[at]!)) { vis[nb] = 1; q.push(nb); } });
  return q;
}

/** Closes tiny notches and fills small enclosed holes inside split marks so variegated centers never stay unhealed. */
function closeSmallHoles(mask: Uint8Array, inside: Uint8Array, w: number, h: number, maxHole: number, block?: Uint8Array): void {
  const n = w * h, dil = mask.slice(), ext = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (mask[i]) nbrs(i, w, n, (nb) => { if (inside[nb] && !block?.[nb]) dil[nb] = 1; });
  const markExt = (i: number) => { if (!dil[i] && !ext[i]) floodGrid(i, w, n, ext, (nb) => !dil[nb]); };
  for (let x = 0; x < w; x += 1) { markExt(x); markExt((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { markExt(y * w); markExt(y * w + w - 1); }
  for (let i = 0; i < n; i += 1) if (!dil[i] && !ext[i]) { const hole = floodGrid(i, w, n, ext, (nb) => !dil[nb]); if (hole.length <= maxHole && hole.every((c) => inside[c] && !block?.[c])) for (const c of hole) dil[c] = 1; }
  for (let i = 0; i < n; i += 1) if (dil[i] && !mask[i]) { let all = true; nbrs(i, w, n, (nb) => { if (!dil[nb]) all = false; }); if (all) mask[i] = 1; }
}

/** Robust linear plane in log2 linear RGB: pure multiplicative shadows shift all 3 channels identically (zero tint). */
function fitGround(samples: readonly number[], w: number, h: number, sm: Planes, raw: Planes) {
  const coef = Float64Array.from({ length: 9 }, (_, c) => (c < 3 ? median(samples.map((i) => sm[c]![i]!)) : 0));
  const wt = new Float64Array(samples.length).fill(1), uv = (i: number): [number, number] => [((i % w) / Math.max(1, w - 1)) * 2 - 1, (Math.floor(i / w) / Math.max(1, h - 1)) * 2 - 1];
  const at = (c: number, u: number, v: number) => coef[c]! + coef[3 + c]! * u + coef[6 + c]! * v;
  for (let round = 0; round < 5; round += 1) {
    const res = samples.map((i) => { const [u, v] = uv(i); return Math.hypot(sm[0][i]! - at(0, u, v), sm[1][i]! - at(1, u, v), sm[2][i]! - at(2, u, v)); });
    const sc = Math.max(0.03, median(res) * 1.6), m = new Float64Array(9), y = new Float64Array(9);
    let wSum = 0;
    for (let s = 0; s < samples.length; s += 1) {
      const r = res[s]! / sc, ww = 1 / (1 + r * r), i = samples[s]!, [u, v] = uv(i);
      wt[s] = ww; wSum += ww;
      m[0]! += ww; m[1]! += ww * u; m[2]! += ww * v; m[4]! += ww * u * u; m[5]! += ww * u * v; m[8]! += ww * v * v;
      for (let c = 0; c < 3; c += 1) { const val = sm[c]![i]!; y[c]! += ww * val; y[3 + c]! += ww * val * u; y[6 + c]! += ww * val * v; }
    }
    m[3] = m[1]!; m[6] = m[2]!; m[7] = m[5]!; m[4]! += 0.045 * Math.max(1, wSum); m[8]! += 0.045 * Math.max(1, wSum);
    const sol = solved(m, y, 3);
    if (sol) coef.set(sol);
  }
  const inL: number[] = [], inT: number[] = [], inRaw: number[] = [];
  for (let s = 0; s < samples.length; s += 1) if (wt[s]! >= 0.35) {
    const i = samples[s]!, [u, v] = uv(i), off = (p: Planes) => parts(p[0][i]! - at(0, u, v), p[1][i]! - at(1, u, v), p[2][i]! - at(2, u, v)), [m, t] = off(sm);
    inL.push(Math.abs(m)); inT.push(t); inRaw.push(off(raw)[2]);
  }
  const gRef = [0, 1, 2].map((c) => Float32Array.from({ length: w * h }, (_, i) => { const [u, v] = uv(i); return at(c, u, v); })) as unknown as Planes;
  return { gRef, noiseL: Math.max(0.015, median(inL)), noiseTint: Math.max(0.015, median(inT)), rawNoise: Math.max(0.035, median(inRaw)) };
}

/** A place to heal; nothing is copied from the other small things that lie `aside`. */
export type HealPlace = HandCover & { readonly aside?: HandCover };

/**
 * Grows `cover` over clipped rims and the thing's own cast shadow while refusing neighbors, edges, folds and staying
 * shadows. A rough `outline` that is mostly clean ground around scattered marks is split into them; a `spot` is one mark;
 * the outline of a named `thing` is exact, so only its shadow is looked for; `large` is a large outline that found its edge.
 */
export function withWhatIsLeft(photo: HandPhoto, cover: HandCover, fine: number, kind: 'outline' | 'spot' | 'thing' | 'large'): readonly HealPlace[] {
  const { width, data } = photo, { rect } = cover, size = Math.sqrt(rect.w * rect.h), large = kind === 'large';
  const maybeMulti = kind === 'outline' && Math.min(rect.w, rect.h) >= 68 * fine && rect.w * rect.h >= 9500 * fine * fine;
  const reach = Math.min(92 * fine, Math.max(26 * fine, size * 0.92));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], maybeMulti ? Math.min(reach * 1.45 + 4, Math.max(48 * fine, size * 0.45)) : reach * 1.5 + 4, photo);
  if (!around) return [cover];
  const k = Math.max(1, Math.ceil(Math.max(around.w, around.h) / CELLS)), w = Math.ceil(around.w / k), h = Math.ceil(around.h / k), n = w * h, far = reach / k;
  const inside = new Uint8Array(n), lin = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], wt = new Float32Array(n);
  const pxStep = k >= 6 ? Math.max(1, Math.floor(k / 3)) : k >= 4 ? 2 : 1;
  let insideCells = 0;
  for (let y = 0; y < around.h; y += pxStep) for (let x = 0; x < around.w; x += pxStep) {
    const cell = Math.floor(y / k) * w + Math.floor(x / k), at = ((y + around.y) * width + x + around.x) * 4, u = x + around.x - rect.x, v = y + around.y - rect.y;
    if (u >= 0 && v >= 0 && u < rect.w && v < rect.h && cover.data[v * rect.w + u]! > 0.35) { if (!inside[cell]) insideCells += 1; inside[cell] = 1; }
    lin[0]![cell]! += LINEAR[data[at]!]!; lin[1]![cell]! += LINEAR[data[at + 1]!]!; lin[2]![cell]! += LINEAR[data[at + 2]!]!; wt[cell]! += 1;
  }
  if (insideCells < 2) return [cover];
  const raw = lin.map((arr) => Float32Array.from(arr, (v, i) => Math.log2(v / Math.max(1, wt[i]!) + 0.012))) as unknown as Planes;
  const initAway = distanceFrom(inside, w, h);
  const blurMasked = (mask: Uint8Array, sPx: number): Planes => {
    const sig = Math.max(1.0, (sPx * fine) / k), out = Float32Array.from(mask, (v) => 1 - v), part = smoothPlane(out, w, h, sig);
    return raw.map((ch) => smoothPlane(ch.map((v, i) => v * out[i]!), w, h, sig).map((v, i) => (part[i]! > 0.03 ? v / part[i]! : ch[i]!))) as unknown as Planes;
  };
  let sm = blurMasked(inside, 2.1), maxAway = 0;
  for (let i = 0; i < n; i += 1) if (initAway[i]! > maxAway) maxAway = initAway[i]!;
  const ring = Array.from({ length: n }, (_, i) => i).filter((i) => initAway[i]! > Math.min(far * 0.85, maxAway * 0.52) && initAway[i]! < Math.min(far * 1.65, maxAway * 0.98));
  if (ring.length < 24) return [cover];
  const ground = fitGround(ring.filter((_, idx) => idx % Math.max(1, Math.floor(ring.length / 420)) === 0), w, h, sm, raw);
  let gRef = ground.gRef;
  const rawOff = (i: number) => diff3(raw, gRef, i);
  const delta = (p: Planes, i: number, from: Planes = gRef) => parts(p[0][i]! - from[0][i]!, p[1][i]! - from[1][i]!, p[2][i]! - from[2][i]!);

  // Split large outlines that are mostly clean ground around scattered marks; clean uniform textures never split.
  let core = inside, split = false;
  if (maybeMulti && insideCells * k * k >= 9500 * fine * fine) {
    let globalDiff = 0;
    for (let i = 0; i < n; i += 1) if (inside[i]) { const [, gT, gD] = delta(raw, i); if (gD > Math.max(0.32, 3 * ground.rawNoise) && (gT > 0.13 || gD > 0.78)) globalDiff += 1; }
    if (globalDiff / insideCells < 0.38) {
      const coarseBg = raw.map((ch) => smoothPlane(ch, w, h, Math.max(4, (16 * fine) / k))) as unknown as Planes;
      const localBg = blurMasked(Uint8Array.from({ length: n }, (_, i) => (inside[i] && diff3(raw, coarseBg, i) > Math.max(0.24, 2.6 * ground.rawNoise) ? 1 : 0)), 16);
      const smIn = raw.map((ch) => smoothPlane(ch, w, h, Math.max(1.0, (2.0 * fine) / k))) as unknown as Planes;
      // A large thing beside the outline says nothing about the ground.
      const big = new Uint8Array(n), met = new Uint8Array(n), unlike = Math.min(1.1, Math.max(0.55, 4 * ground.rawNoise)), isUnlike = (i: number) => !inside[i] && diff3(sm, gRef, i) > unlike;
      for (let i = 0; i < n; i += 1) if (!met[i] && isUnlike(i)) { const blob = floodGrid(i, w, n, met, isUnlike); if (blob.length > n * 0.01) for (const c of blob) big[c] = 1; }
      const fromBig = big.includes(1) ? distanceFrom(big, w, h) : null;
      const ringStep = Math.max(1, Math.floor(ring.length / 2000)), rSm: number[] = [], rRaw: number[] = [], rSym: number[] = [], rTint: number[] = [];
      // Grain and shade differ in light, a thing in its color too.
      const tintOff = (i: number) => delta(smIn, i, localBg)[1];
      for (const lim of [1.25, Math.max(0.85, 5.5 * ground.rawNoise)]) {
        for (let idx = 0; idx < ring.length; idx += ringStep) { const i = ring[idx]!; if (diff3(sm, gRef, i) <= lim && !(fromBig && fromBig[i]! < 8)) { rSm.push(diff3(smIn, localBg, i)); rTint.push(tintOff(i)); rRaw.push(diff3(raw, localBg, i)); rSym.push(diff3(smIn, coarseBg, i)); } }
        if (rSm.length >= 40) break;
        rSm.length = rRaw.length = rSym.length = rTint.length = 0;
      }
      let maxInSym = 0;
      for (let i = 0; i < n; i += 1) if (inside[i]) maxInSym = Math.max(maxInSym, diff3(smIn, coarseBg, i));
      const ringSmP98 = quantile(rSm, 0.98), ringSmPeak = Math.min(quantile(rSm, 0.995), 1.85 * ringSmP98);
      // Where the ground itself changes as much as a mark does, marks cannot be told from it: then the whole outline is filled.
      if (ringSmPeak < 1.8 && maxInSym > Math.max(0.68, 2.5 * quantile(rSym, 0.95))) {
        const smCut = Math.max(0.21, 3.2 * median(rSm)), rawCut = Math.max(0.30, 3.4 * median(rRaw)), fg = new Uint8Array(n), seen = new Uint8Array(n), kept = new Uint8Array(n);
        let fgCount = 0, compCount = 0, largestComp = 0, keptCount = 0, merged = false;
        for (let i = 0; i < n; i += 1) if (inside[i]) { const dS = diff3(smIn, localBg, i); if (dS > smCut || (diff3(raw, localBg, i) > rawCut && dS > smCut * 0.65)) { fg[i] = 1; fgCount += 1; } }
        const tintCut = Math.max(0.2, 1.6 * quantile(rTint, 0.995)), stayReach = Math.max(8, Math.round((16 * fine) / k)), minArea = Math.max(2, Math.round((14 * fine * fine) / (k * k)));
        for (let i = 0; i < n; i += 1) if (fg[i] && !seen[i]) {
          let peakSm = diff3(smIn, localBg, i), onRim = false, grazed = false;
          const q = floodGrid(i, w, n, seen, (nb) => { if (!inside[nb]) { onRim = true; return false; } if (!fg[nb]) return false; peakSm = Math.max(peakSm, diff3(smIn, localBg, nb)); return true; });
          const mult = q.length >= minArea * 3 ? 1.32 : q.length >= minArea ? 1.52 : q.length >= Math.max(1, minArea >> 1) ? 2.0 : 99;
          if (!(q.length >= minArea && Math.max(...q.map(tintOff)) > tintCut) && peakSm <= Math.max(mult * 0.21, mult * ringSmPeak, (mult + 0.14) * ringSmP98)) continue;
          if (onRim) {
            const vis = new Uint8Array(n), oq = [...q];
            for (const c of q) vis[c] = 1;
            for (let at = 0; at < oq.length && !grazed; at += 1) if (initAway[oq[at]!]! > stayReach) grazed = true; else nbrs(oq[at]!, w, n, (nb) => { if (!inside[nb] && !vis[nb] && diff3(smIn, localBg, nb) > Math.max(smCut * 0.9, peakSm * 0.45)) { vis[nb] = 1; oq.push(nb); } });
            // A thing whose color ends inside, but that runs together with what lies outside, cannot be taken out of it alone.
            const atRim = (c: number) => { let rim = false; nbrs(c, w, n, (nb) => { if (!inside[nb]) rim = true; }); return rim; };
            if (grazed && q.filter((c) => tintOff(c) > 3 * tintCut).length >= minArea && !q.some((c) => tintOff(c) > 1.5 * tintCut && atRim(c))) merged = true;
          }
          if (grazed) continue;
          compCount += 1; largestComp = Math.max(largestComp, q.length); keptCount += q.length;
          for (const c of q) kept[c] = 1;
        }
        const cleanShare = 1 - fgCount / insideCells;
        if (!merged && cleanShare >= 0.56 && keptCount > 0 && largestComp / insideCells < 0.30 && (compCount >= 2 || (cleanShare >= 0.78 && largestComp / insideCells < 0.20))) {
          closeSmallHoles(kept, inside, w, h, Math.max(48, Math.round(((22 * fine) / k) ** 2)));
          core = kept; split = true; gRef = localBg; sm = blurMasked(core, 2.1);
        }
      }
    }
  }

  // Where most of what lies around is not one even ground, as between a basket and a floor, nothing tells what is shadow: then only the place itself is healed.
  if (!split && kind !== 'spot') {
    const smDiffs = large ? ring.map((i) => diff3(sm, ground.gRef, i)) : null;
    const flatMottled = large && quantile(smDiffs!, 0.9) < 1.7 && quantile(ring.map((i) => delta(sm, i)[1]), 0.9) < 0.2;
    const splitLarge = large && quantile(smDiffs!, 0.75) > 2.5;
    if (splitLarge || (!flatMottled && ground.noiseL > UNEVEN && ring.filter((i) => diff3(raw, ground.gRef, i) > UNLIKE).length > MOSTLY * ring.length)) return [cover];
  }

  // Phase 1: absorb bounded clipped rims touching `core`; if bright grain leaks, retry with pure chromatic contrast.
  const coreAway = split ? distanceFrom(core, w, h) : initAway, coreWithRem = core.slice(), remSeen = new Uint8Array(n);
  const coreCells = count(core), maxRem = Math.max(64, coreCells * 0.95), remReach = split ? Math.max(3, Math.round((5 * fine) / k)) : Math.min(far * 0.45, Math.max((10 * fine) / k, (Math.sqrt(coreCells) * k * 0.28) / k));
  const remCut = Math.max(0.22, 2.3 * ground.rawNoise);
  const isChromaRim = (i: number) => { const [m, t] = delta(raw, i); return t > Math.max(0.30, 3.8 * ground.noiseTint + 0.22 * Math.max(0, -m)); };
  const isRem = (i: number) => { const [m, t, off] = delta(raw, i); return isChromaRim(i) || (off > remCut && (t > Math.max(0.16, 2.8 * ground.noiseTint + 0.22 * Math.max(0, -m)) || m > Math.max(0.18, 2.8 * ground.noiseL) || -m > Math.max(1.5, 8 * ground.noiseL))); };
  const tryRem = (first: number, test: (i: number) => boolean, vis: Uint8Array) => {
    let runs = false;
    const comp = floodGrid(first, w, n, vis, (nb, cur) => (coreAway[cur]! > remReach || (split && initAway[cur]! > remReach) ? ((runs = true), false) : !core[nb] && test(nb)));
    return !runs && comp.length <= maxRem && comp.every((c) => coreAway[c]! <= remReach && (!split || initAway[c]! <= remReach)) ? comp : null;
  };
  if (kind !== 'thing') for (let s = 0; s < n; s += 1) if (core[s]) nbrs(s, w, n, (first) => {
    if (core[first] || remSeen[first] || !isRem(first)) return;
    const comp = tryRem(first, isRem, remSeen) ?? (isChromaRim(first) ? tryRem(first, isChromaRim, new Uint8Array(n)) : null);
    if (comp) for (const c of comp) coreWithRem[c] = 1;
  });
  // A colored rim that runs into something else is followed as far as it looks like the thing it belongs to.
  if (kind !== 'thing' && !large) {
    const own: number[] = [], follow = (nb: number, cur: number) => { if (!coreWithRem[nb] && coreAway[nb]! <= remReach && isChromaRim(nb) && apart(raw, nb, cur) < 0.5 * rawOff(nb)) { coreWithRem[nb] = 1; own.push(nb); } };
    for (let i = 0; i < n; i += 1) if (core[i]) nbrs(i, w, n, (nb) => follow(nb, i));
    for (let at = 0; at < own.length; at += 1) nbrs(own[at]!, w, n, (nb) => follow(nb, own[at]!));
    // So much of it is no rim: the ground close by is another one than further out.
    if (own.length > coreCells * 0.3) for (const c of own) coreWithRem[c] = 0;
  }
  const hasRem = coreWithRem.some((v, i) => v !== core[i]), away = hasRem ? distanceFrom(coreWithRem, w, h) : coreAway;
  if (hasRem) sm = blurMasked(coreWithRem, 2.1);
  const fullCore = count(coreWithRem), fullDiam = Math.sqrt(fullCore) * k;

  // Phase 2: priority downhill flood over the thing's own cast shadow, refusing folds and staying shadows past `shFar`.
  const shDrop = new Float32Array(n), shTint = new Float32Array(n), rawDrop = new Float32Array(n), rawGrad = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const [m, t] = delta(sm, i); shDrop[i] = -m; shTint[i] = t; rawDrop[i] = -delta(raw, i)[0]; }
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; rawGrad[i] = Math.max(...[i - 1, i + 1, i - w, i + w].map((j) => apart(raw, i, j))); }
  const minDrop = Math.max(0.05, 2.2 * ground.noiseL), uphillSlack = clamp(0.65 * ground.noiseL, 0.014, 0.026), sharpStep = Math.max(0.28, 2.8 * ground.rawNoise);
  const shFar = split ? Math.min(far, (14 * fine) / k) : Math.min(far, Math.max((24 * fine) / k, (fullDiam * 1.05) / k));
  const peakZone = Math.max(2, Math.min(shFar * 0.18, (3.2 * fine) / k)), foreignCut = Math.max(0.38, 3.4 * ground.rawNoise);
  const isShadowAt = (i: number, cut: number) => shDrop[i]! > cut && shTint[i]! < Math.max(0.14, 0.34 * shDrop[i]! + 2.5 * ground.noiseTint) && (large || rawDrop[i]! < 2.6);
  const rfMark = new Uint16Array(n), visMark = new Uint16Array(n), floor = new Float32Array(n), shadowMask = new Uint8Array(n), stayDark = new Uint8Array(n), hitUphill = new Uint8Array(n), shadowWt = large ? new Float32Array(n) : null;
  let rfGen = 0, visGen = 0;
  const runsFar = (seed: number, cut: number): boolean => {
    rfGen += 1; const q = [seed]; rfMark[seed] = rfGen;
    for (let at = 0; at < q.length; at += 1) { const cur = q[at]!; if (away[cur]! > shFar * 0.85 && shDrop[cur]! >= cut) return true; nbrs(cur, w, n, (nb) => { if (rfMark[nb] !== rfGen && !coreWithRem[nb] && isShadowAt(nb, cut)) { rfMark[nb] = rfGen; q.push(nb); } }); }
    return false;
  };
  const floodLobe = (seed: number, cut: number) => {
    visGen += 1;
    const blocked: number[] = [], comp: number[] = [], queues: number[][] = Array.from({ length: 32 }, () => []), bOf = (d: number) => clamp(Math.floor(d * 18), 0, 31);
    let top = bOf(shDrop[seed]!), runsOn = false, peak = shDrop[seed]!, farMax = 0, maxDist = 0;
    visMark[seed] = visGen; floor[seed] = shDrop[seed]!; queues[top]!.push(seed);
    while (top >= 0) {
      const q = queues[top]!; if (!q.length) { top -= 1; continue; }
      const cur = q.pop()!; comp.push(cur); maxDist = Math.max(maxDist, away[cur]!);
      if (away[cur]! > shFar * 0.85) { farMax = Math.max(farMax, shDrop[cur]!); if (away[cur]! > shFar * 0.9) { runsOn = true; continue; } }
      nbrs(cur, w, n, (nb) => {
        if (coreWithRem[nb] || visMark[nb] === visGen || shadowMask[nb] || !isShadowAt(nb, cut)) return;
        const isRim = away[nb]! <= peakZone;
        if ((rawDrop[nb]! - rawDrop[cur]! > sharpStep && rawGrad[nb]! > sharpStep) || (!isRim && (shDrop[nb]! > floor[cur]! + uphillSlack || shDrop[nb]! > shDrop[cur]! + 0.018 || shDrop[nb]! > peak * 1.08))) { blocked.push(cur); return; }
        visMark[nb] = visGen; if (isRim && shDrop[nb]! > peak) peak = shDrop[nb]!;
        floor[nb] = isRim ? Math.max(floor[cur]!, shDrop[nb]!) : Math.min(floor[cur]!, shDrop[nb]!);
        const b = bOf(shDrop[nb]!); queues[b]!.push(nb); if (b > top) top = b;
      });
    }
    return { comp, runsOn, peak, farMax, maxDist, blocked };
  };
  const seeds: number[] = [], isSeed = new Uint8Array(n), visitedSeed = new Uint8Array(n);
  for (let s = 0; s < n; s += 1) if (coreWithRem[s]) nbrs(s, w, n, (f) => { if (!coreWithRem[f] && !isSeed[f] && isShadowAt(f, minDrop) && !(rawGrad[f]! > sharpStep * 1.4 && rawDrop[f]! > shDrop[f]! + 0.35)) { isSeed[f] = 1; seeds.push(f); } });
  seeds.sort((a, b) => shDrop[b]! - shDrop[a]!);
  let maxShDist = 0, shadowCells = 0;
  for (const first of seeds) {
    if (visitedSeed[first] || shadowMask[first]) continue;
    let res = floodLobe(first, minDrop);
    if (res.runsOn && res.farMax < Math.min(0.32, res.peak * 0.36)) { const cut2 = Math.max(minDrop * 1.45, res.farMax * 1.25); if (isShadowAt(first, cut2)) { const retry = floodLobe(first, cut2); if (!retry.runsOn) res = retry; } }
    // A deep shadow of a large thing that runs on is taken where it stays above a third of its deepest, fading softly below that.
    const takeRuns = large && res.runsOn && res.peak > 1;
    const cut3 = Math.max(minDrop, res.peak / 3);
    const wtOf = (c: number) => (takeRuns ? smoothstep(minDrop, cut3, shDrop[c]!) * smoothstep(shFar * 0.92, shFar * 0.58, away[c]!) : 1);
    const kept = takeRuns ? res.comp.filter((c) => wtOf(c) >= 0.08) : res.comp;
    const maxLobe = res.peak < minDrop * 2.8 ? Math.max(40, fullCore * 1.8) : Math.max(80, fullCore * 3.5);
    const thinCrease = res.maxDist > Math.max(6, (fullDiam * 0.48) / k) && res.comp.length < res.maxDist * res.maxDist * 0.36 && res.peak < minDrop * 2.2;
    const reject = (res.runsOn && !takeRuns) || !kept.length || res.peak < minDrop * 1.22 || (res.peak < minDrop * 1.32 && res.comp.length < 32) || (res.peak < minDrop * 2.0 && res.comp.length < 12)
      || kept.length > maxLobe || shadowCells + kept.length > Math.max(90, fullCore * 3.5) || thinCrease || (res.peak < Math.max(0.24, minDrop * 2.6) && runsFar(first, minDrop * 0.72));
    for (const c of res.comp) { visitedSeed[c] = 1; if (reject) stayDark[c] = 1; }
    if (!reject) {
      for (const c of kept) {
        shadowMask[c] = 1;
        if (shadowWt) shadowWt[c] = Math.max(shadowWt[c]!, wtOf(c));
        maxShDist = Math.max(maxShDist, away[c]!); shadowCells += 1;
      }
      for (const b of res.blocked) hitUphill[b] = 1;
    }
  }

  // Adaptive downhill pad onto clean ground so Poisson seam-blending anchors off the shadow tail.
  const padSteps = maxShDist >= 2.2 ? clamp(Math.round(Math.max((2.5 * fine) / k, maxShDist * 0.30)), 2, split ? Math.max(2, Math.round((3 * fine) / k)) : Math.max(4, Math.round((6 * fine) / k))) : 0;
  let frontier = Array.from({ length: n }, (_, i) => i).filter((i) => shadowMask[i] && !hitUphill[i] && (!shadowWt || shadowWt[i]! >= 0.5));
  const padded = shadowMask.slice(), nearBad = (i: number) => { let b = false; nbrs(i, w, n, (nb) => { if (!coreWithRem[nb] && (stayDark[nb] || rawOff(nb) > foreignCut)) b = true; }); return b; };
  for (let s = 0; s < padSteps && frontier.length; s += 1) {
    const next: number[] = [];
    for (const cur of frontier) nbrs(cur, w, n, (nb) => {
      if (!coreWithRem[nb] && !padded[nb] && !stayDark[nb] && away[nb]! <= shFar * 1.05 && shTint[nb]! < Math.max(0.13, 2.4 * ground.noiseTint)
        && rawOff(nb) < Math.max(0.22, 2.5 * ground.rawNoise) && rawGrad[nb]! < sharpStep && shDrop[nb]! <= minDrop * 1.05 && shDrop[nb]! <= shDrop[cur]! + 0.012 && !nearBad(nb)) { padded[nb] = 1; if (shadowWt) shadowWt[nb] = shadowWt[cur]!; next.push(nb); }
    });
    frontier = next;
  }

  const finalCell = Uint8Array.from({ length: n }, (_, i) => (padded[i] || (coreWithRem[i] && (split || !inside[i])) ? 1 : 0));
  if (split) closeSmallHoles(finalCell, inside, w, h, Math.max(48, Math.round(((22 * fine) / k) ** 2)), stayDark);
  else if (shadowCells) {
    // A dark remnant that the healed shadow encloses belongs to it.
    const whole = finalCell.map((v, i) => (v || core[i] ? 1 : 0)), before = whole.slice();
    closeSmallHoles(whole, new Uint8Array(n).fill(1), w, h, Math.max(12, Math.round(((10 * fine) / k) ** 2)));
    for (let i = 0; i < n; i += 1) if (whole[i] && !before[i]) {
      finalCell[i] = 1; padded[i] = 1;
      if (shadowWt) { let mw = 0; nbrs(i, w, n, (nb) => { if (before[nb]) mw = Math.max(mw, core[nb] ? 1 : shadowWt[nb]!); }); shadowWt[i] = mw || 1; }
    }
  }

  // Other things nearby of about the same size, but no grain and no mere shadow: copied from, they would stand there again.
  const asideOf = (): HandCover | undefined => {
    const cut = Math.max(0.55, 4 * ground.rawNoise), seen = new Uint8Array(n), marks = new Uint8Array(n);
    let any = false;
    for (let i = 0; i < n; i += 1) if (!seen[i] && !coreWithRem[i] && !padded[i] && rawOff(i) > cut) {
      const blob = floodGrid(i, w, n, seen, (nb) => !coreWithRem[nb] && !padded[nb] && rawOff(nb) > cut);
      if (blob.length < Math.max(6, fullCore * 0.4) || blob.length > Math.max(80, fullCore * 4) || blob.some((c) => c % w === 0 || c % w === w - 1 || c < w || c >= n - w) || blob.reduce((sum, c) => sum + rawOff(c), 0) < 2.5 * blob.length) continue;
      any = true;
      for (const c of blob) { marks[c] = 1; nbrs(c, w, n, (nb) => { marks[nb] = 1; }); }
    }
    return any ? { rect: around, data: Float32Array.from({ length: around.w * around.h }, (_, i) => marks[Math.floor(Math.floor(i / around.w) / k) * w + Math.floor((i % around.w) / k)]!) } : undefined;
  };
  if (!split && !hasRem && !finalCell.some(Boolean)) return [{ ...cover, aside: asideOf() }];
  const isDarkNear = (i: number) => large && away[i]! <= 4 && shDrop[i]! > minDrop && shTint[i]! < Math.max(0.14, 0.34 * shDrop[i]! + 2.5 * ground.noiseTint);
  const bad = Float32Array.from({ length: n }, (_, i) => (!coreWithRem[i] && !padded[i] && !(visitedSeed[i] && !stayDark[i]) && !isDarkNear(i) && (stayDark[i] || rawOff(i) > foreignCut || shDrop[i]! > Math.max(0.11, minDrop * 1.4)) ? 1 : 0));
  const hasBad = bad.some(Boolean), cPad = Math.max(2, Math.ceil((2.4 * fine) / k) + 1), sigMask = Math.max(0.8, (0.95 * fine) / k);

  const rasterize = (cells: readonly number[], includeOrig: boolean): HandCover | null => {
    let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1;
    for (const i of cells) { const x = i % w, y = Math.floor(i / w); cx0 = Math.min(cx0, x); cy0 = Math.min(cy0, y); cx1 = Math.max(cx1, x); cy1 = Math.max(cy1, y); }
    const gx0 = Math.max(0, cx0 - cPad), gy0 = Math.max(0, cy0 - cPad), gx1 = Math.min(w - 1, cx1 + cPad), gy1 = Math.min(h - 1, cy1 + cPad), gw = gx1 - gx0 + 1, gh = gy1 - gy0 + 1;
    let bx0 = gx0 * k, by0 = gy0 * k, bx1 = Math.min(around.w, (gx1 + 1) * k), by1 = Math.min(around.h, (gy1 + 1) * k);
    if (includeOrig) { bx0 = Math.min(bx0, rect.x - around.x); by0 = Math.min(by0, rect.y - around.y); bx1 = Math.max(bx1, rect.x + rect.w - around.x); by1 = Math.max(by1, rect.y + rect.h - around.y); }
    bx0 = Math.max(0, bx0); by0 = Math.max(0, by0);
    const bw = Math.min(around.w, bx1) - bx0, bh = Math.min(around.h, by1) - by0;
    if (bw <= 0 || bh <= 0) return null;
    const grid = new Float32Array(gw * gh), growRim = large || k <= fine * 2;
    for (const i of cells) { const at = (Math.floor(i / w) - gy0) * gw + (i % w) - gx0; grid[at] = Math.max(grid[at]!, shadowWt && padded[i] ? shadowWt[i]! : 1); if (!padded[i] && growRim) nbrs(i, w, n, (nb) => { if (!bad[nb]) grid[(Math.floor(nb / w) - gy0) * gw + (nb % w) - gx0] = 1; }); }
    // Under the thing itself the shadow's cover goes on for two cells, gated to the seam so it never bleeds past non-shadow edges.
    let seamSoft: Float32Array | null = null;
    if (includeOrig) {
      const seamGrid = new Float32Array(gw * gh);
      let hasSeam = false;
      for (const i of cells) if (padded[i]) {
        const sw = shadowWt ? shadowWt[i]! : 1;
        nbrs(i, w, n, (a) => {
          if (!coreWithRem[a]) return;
          const put = (c: number) => { const x = (c % w) - gx0, y = Math.floor(c / w) - gy0, idx = y * gw + x; if (x >= 0 && y >= 0 && x < gw && y < gh && grid[idx] === 0 && sw > seamGrid[idx]!) { seamGrid[idx] = sw; hasSeam = true; } };
          put(a);
          nbrs(a, w, n, (b) => { if (coreWithRem[b]) put(b); });
        });
      }
      if (hasSeam) seamSoft = gauss(seamGrid, gw, gh, sigMask);
    }
    const soft = gauss(grid, gw, gh, sigMask), shape = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y += 1) {
      const fy = (y + by0 + 0.5) / k - 0.5, ly = fy - gy0;
      if (ly < -1 || ly > gh) continue;
      const oy = y + by0 + around.y - rect.y;
      for (let x = 0; x < bw; x += 1) {
        const fx = (x + bx0 + 0.5) / k - 0.5, lx = fx - gx0;
        if (lx < -1 || lx > gw) continue;
        let v = bilinear(soft, gw, gh, lx, ly);
        if (seamSoft) {
          const ox = x + bx0 + around.x - rect.x;
          const orig = includeOrig && ox >= 0 && oy >= 0 && ox < rect.w && oy < rect.h ? cover.data[oy * rect.w + ox]! : 0;
          if (orig > 0 || v >= 0.02) v += bilinear(seamSoft, gw, gh, lx, ly) * Math.max(smoothstep(0, 0.15, orig), smoothstep(0.02, 0.2, v));
        }
        if (v >= 0.002 && hasBad) v *= smoothstep(0.5, 0.05, bilinear(bad, w, h, fx, fy));
        if (v >= 0.002) shape[y * bw + x] = Math.min(1, v);
      }
    }
    if (includeOrig) for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) { const at = (y + rect.y - around.y - by0) * bw + x + rect.x - around.x - bx0; if (at >= 0 && at < shape.length) shape[at] = Math.max(shape[at]!, cover.data[y * rect.w + x]!); }
    return { rect: { x: around.x + bx0, y: around.y + by0, w: bw, h: bh }, data: shape };
  };
  if (!split) return [{ ...(rasterize(Array.from({ length: n }, (_, i) => i).filter((i) => finalCell[i]), true) ?? cover), aside: asideOf() }];

  // Marks that lie close together are one place, and many small ones are gathered into a few: each place is filled on its own.
  const gapTo = distanceFrom(finalCell, w, h);
  let places: number[][] = [];
  for (let gap = cPad; ; gap *= 1.4) {
    const seen = new Uint8Array(n);
    places = [];
    for (let i = 0; i < n; i += 1) if (finalCell[i] && !seen[i]) places.push(floodGrid(i, w, n, seen, (nb) => gapTo[nb]! <= gap).filter((c) => finalCell[c]));
    if (places.length <= MOST_PLACES) break;
  }
  const out = places.map((cells) => rasterize(cells, false)).filter((c): c is HandCover => c !== null);
  return out.length ? out : [cover];
}

/** Finds the most isolated, compact spot-like mark within ~24 seen pixels of `rough`, refusing edges, letters and repeating patterns. */
export function spotNear(photo: HandPhoto, rough: HandPoint, scale: number): (HandPoint & { readonly radius: number }) | null {
  const { width, height, data } = photo, k = Math.max(1, Math.floor(scale)), reach = Math.max(12, Math.round((24 * scale) / k));
  const largest = Math.min(48, Math.max(24, Math.round((24 * Math.max(1, scale)) / k))), half = Math.ceil(reach + largest * 3.2) + 3, side = half * 2 + 1, stride = side + 1;
  const plane = new Float32Array(side * side * 3), sum = new Float64Array(stride * stride * 4), ox = Math.round(rough.x) - half * k, oy = Math.round(rough.y) - half * k, cnt = k * k;
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < k; dy += 1) { const yy = clamp(oy + y * k + dy, 0, height - 1) * width; for (let dx = 0; dx < k; dx += 1) { const p = (yy + clamp(ox + x * k + dx, 0, width - 1)) * 4; r += LINEAR[data[p]!]!; g += LINEAR[data[p + 1]!]!; b += LINEAR[data[p + 2]!]!; } }
    r /= cnt; g /= cnt; b /= cnt;
    const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b), M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const l = 0.2105 * L + 0.7936 * M - 0.0041 * S, ca = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S), cb = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
    const p = (y * side + x) * 3, dst = ((y + 1) * stride + x + 1) * 4, up = (y * stride + x + 1) * 4, left = ((y + 1) * stride + x) * 4, diag = (y * stride + x) * 4;
    plane[p] = l; plane[p + 1] = ca; plane[p + 2] = cb;
    for (let c = 0, vals = [l, ca, cb, l * l + ca * ca + cb * cb]; c < 4; c += 1) sum[dst + c] = vals[c]! + sum[up + c]! + sum[left + c]! - sum[diag + c]!;
  }
  const box = (x0: number, y0: number, x1: number, y1: number): [number, number, number, number] => {
    const ax = clamp(x0, 0, side), ay = clamp(y0, 0, side), bx = clamp(x1, 0, side), by = clamp(y1, 0, side), area = Math.max(1, (bx - ax) * (by - ay));
    const p00 = (ay * stride + ax) * 4, p10 = (ay * stride + bx) * 4, p01 = (by * stride + ax) * 4, p11 = (by * stride + bx) * 4;
    const l = (sum[p11]! - sum[p10]! - sum[p01]! + sum[p00]!) / area, a = (sum[p11 + 1]! - sum[p10 + 1]! - sum[p01 + 1]! + sum[p00 + 1]!) / area, b = (sum[p11 + 2]! - sum[p10 + 2]! - sum[p01 + 2]! + sum[p00 + 2]!) / area;
    return [l, a, b, Math.sqrt(Math.max(0, (sum[p11 + 3]! - sum[p10 + 3]! - sum[p01 + 3]! + sum[p00 + 3]!) / area - (l * l + a * a + b * b)))];
  };
  const d3 = (u: readonly number[], v: readonly number[]) => Math.hypot(u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!);
  const beside = (inn: readonly number[], u: readonly number[], v: readonly number[]) => {
    const dx = v[0]! - u[0]!, dy = v[1]! - u[1]!, dz = v[2]! - u[2]!, len = dx * dx + dy * dy + dz * dz;
    const t = len > 0 ? clamp(((inn[0]! - u[0]!) * dx + (inn[1]! - u[1]!) * dy + (inn[2]! - u[2]!) * dz) / len, 0, 1) : 0;
    return Math.hypot(inn[0]! - u[0]! - dx * t, inn[1]! - u[1]! - dy * t, inn[2]! - u[2]! - dz * t);
  };
  const nearTap = Math.max(8, Math.round((9 * scale) / k));
  const isCompactIsolated = (cx: number, cy: number, r: number, core: number, inn: readonly number[], bg: readonly number[], contrast: number, close: boolean): boolean => {
    const pxLike = (nx: number, ny: number, thr: number, same: boolean) => { const np = (ny * side + nx) * 3, d0 = plane[np]! - bg[0]!, d1 = plane[np + 1]! - bg[1]!, d2 = plane[np + 2]! - bg[2]!; return Math.hypot(d0, d1, d2) > thr && (!same || d0 * (inn[0]! - bg[0]!) + d1 * (inn[1]! - bg[1]!) + d2 * (inn[2]! - bg[2]!) > 0); };
    if (!pxLike(cx, cy, 0.42 * contrast, false)) return false;
    const wR = Math.max(9, Math.round(r * 2.4)), wB = Math.max(5, Math.round(r * 1.1));
    const qStds = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([dx, dy]) => box(cx + dx * wR - wB, cy + dy * wR - wB, cx + dx * wR + wB + 1, cy + dy * wR + wB + 1)[3]).sort((a, b) => a - b);
    if (r < 2.2 ? contrast < (close ? 2.2 : 4.6) * qStds[1]! + (close ? 0.01 : 0.032) : contrast < 1.82 * qStds[close ? 1 : 2]! + 0.004) return false;
    const cr = Math.max(1, Math.round(r * 0.55));
    let coreOn = 0, coreAll = 0;
    for (let dy = -cr; dy <= cr; dy += 1) for (let dx = -cr; dx <= cr; dx += 1) if (cx + dx >= 0 && cy + dy >= 0 && cx + dx < side && cy + dy < side) { coreAll += 1; if (pxLike(cx + dx, cy + dy, 0.42 * contrast, false)) coreOn += 1; }
    if (r >= 3 && coreOn / Math.max(1, coreAll) < 0.52) return false;
    const lim = Math.min(side - 2, Math.max(5, Math.ceil(r * 2.5))), xMin = Math.max(1, cx - lim), xMax = Math.min(side - 2, cx + lim), yMin = Math.max(1, cy - lim), yMax = Math.min(side - 2, cy + lim);
    const cbw = xMax - xMin + 1, vis = new Uint8Array(cbw * (yMax - yMin + 1)), thr = Math.max(0.035, 0.42 * contrast), q = [cy * side + cx];
    vis[(cy - yMin) * cbw + (cx - xMin)] = 1;
    let bx0 = cx, bx1 = cx, by0 = cy, by1 = cy;
    for (let at = 0; at < q.length; at += 1) {
      const cur = q[at]!, px = cur % side, py = Math.floor(cur / side);
      if (px === xMin || px === xMax || py === yMin || py === yMax) return false;
      bx0 = Math.min(bx0, px); bx1 = Math.max(bx1, px); by0 = Math.min(by0, py); by1 = Math.max(by1, py);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if ((dx || dy) && px + dx >= xMin && px + dx <= xMax && py + dy >= yMin && py + dy <= yMax) { const vi = (py + dy - yMin) * cbw + (px + dx - xMin); if (!vis[vi] && pxLike(px + dx, py + dy, thr, true)) { vis[vi] = 1; q.push((py + dy) * side + px + dx); } }
    }
    const cw = bx1 - bx0 + 1, ch = by1 - by0 + 1;
    if (Math.max(cw, ch) > largest * 2.4 || Math.max(cw, ch) / Math.max(1, Math.min(cw, ch)) > 3.2 || (Math.max(cw, ch) >= 5 && q.length / (cw * ch) < 0.42)) return false;
    const fineWeave = r <= 2.5, rIn = Math.max(3, Math.round(r * 2.1)), rOut = Math.max(fineWeave ? 22 : 18, Math.round(r * 4.5)), stepA = r >= 6 ? 2 : 1, dirs = [0, 0, 0, 0], tol = fineWeave ? 2 : 0;
    const twinAt = (nx: number, ny: number): boolean => {
      if (nx < 0 || ny < 0 || nx >= side || ny >= side || (nx >= xMin && nx <= xMax && ny >= yMin && ny <= yMax && vis[(ny - yMin) * cbw + (nx - xMin)]) || !pxLike(nx, ny, (fineWeave ? 0.48 : 0.56) * contrast, true)) return false;
      const b = box(nx - core, ny - core, nx + core + 1, ny + core + 1);
      return d3(b, inn) < (fineWeave ? 0.54 : 0.45) * contrast && d3(b, bg) > (fineWeave ? 0.50 : 0.58) * contrast;
    };
    for (let dy = 0; dy <= rOut; dy += stepA) for (let dx = dy === 0 ? stepA : -rOut; dx <= rOut; dx += stepA) {
      const d = Math.hypot(dx, dy);
      if (d < rIn || d > rOut || !twinAt(cx + dx, cy + dy)) continue;
      let match = false;
      for (let oy = -tol; oy <= tol && !match; oy += 1) for (let ox = -tol; ox <= tol && !match; ox += 1) if (twinAt(cx - dx + ox, cy - dy + oy)) match = true;
      if (match) { dirs[Math.min(3, Math.floor((Math.atan2(dy, dx) / Math.PI) * 4))] = 1; if (dirs[0]! + dirs[1]! + dirs[2]! + dirs[3]! >= 2) return false; }
    }
    return true;
  };
  let best = 0, found: { x: number; y: number; radius: number } | null = null;
  for (let r = 1; r <= largest; r = r === 1 ? 1.5 : Math.max(r + 1, Math.round(r * 1.32))) {
    const step = r >= 11 ? 2 : 1, core = r <= 1.2 ? 0 : Math.max(0, Math.round(r * 0.62)), ringR = Math.max(2, Math.round(r * 1.9)), bw = Math.max(1, Math.round(r * 0.52));
    for (let y = half - reach; y <= half + reach; y += step) for (let x = half - reach; x <= half + reach; x += step) {
      const away = Math.hypot(x - half, y - half);
      if (away > reach) continue;
      const close = away <= nearTap, inn = box(x - core, y - core, x + core + 1, y + core + 1), sectors = DIRS.map(([dx, dy]) => { const sx = Math.round(x + dx * ringR), sy = Math.round(y + dy * ringR); return box(sx - bw, sy - bw, sx + bw + 1, sy + bw + 1); });
      const bg: [number, number, number] = [median(sectors.map((s) => s[0])), median(sectors.map((s) => s[1])), median(sectors.map((s) => s[2]))], contrast = d3(inn, bg);
      if (contrast < (close ? 0.052 : 0.062) || (r >= 3 && inn[3] > 1.08 * contrast)) continue;
      const sOff = sectors.map((s) => d3(s, bg)).sort((a, b) => a - b), ringSpread = sOff[5]!;
      if (contrast < 2.25 * ringSpread + (close ? 0.015 : 0.025) || sOff[6]! > 0.78 * contrast) continue;
      const axes = [0, 1, 2, 3].map((m) => beside(inn, sectors[m]!, sectors[m + 4]!)).sort((a, b) => a - b);
      if (axes[0]! < 0.44 * contrast || axes[0]! < (close ? 0.036 : 0.042) || axes[1]! < 0.60 * contrast || Math.min(...sectors.map((s) => d3(inn, s))) < 0.45 * contrast) continue;
      const medStd = median(sectors.map((s) => s[3]));
      if (contrast < (close ? 1.25 : 1.45) * medStd + (close ? 0.012 : 0.025)) continue;
      const score = axes[0]! * Math.min(2.2, Math.max(0.95, Math.sqrt(r) * 0.72)) * Math.min(1.6, contrast / Math.max(0.025, ringSpread + medStd) / 2.2) * (1 - 0.25 * away / reach);
      if (score <= best || score <= (close ? (r < 2 ? 0.045 : 0.052) : 0.068) || !isCompactIsolated(x, y, r, core, inn, bg, contrast, close)) continue;
      best = score; found = { x: ox + (x + 0.5) * k, y: oy + (y + 0.5) * k, radius: Math.max(1.2, r * k) };
    }
  }
  return found;
}
