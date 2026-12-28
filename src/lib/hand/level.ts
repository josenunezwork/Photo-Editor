import { applyLight } from './applyLight';
import { feelFor, LEAST_SURE } from './feel';
import { fillPolygonGrid, gridDepth, sampleGrid, spreadKnown } from './matchLight';
import { changedPatch, cutOut, LINEAR } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { solved } from './shadowRim';
import { boxBlurPlane, rectAround, type HandCover } from './shape';
import { OUTSIDE } from './strokeCover';

const LOG2 = Float32Array.from(LINEAR, (v) => Math.log2(v + 0.004));
const MIXED_RIM = 'The surroundings are of different things. Draw the outline smaller, so that the same material lies all around it.';
const inCovers = (cs: readonly HandCover[], x: number, y: number, k: number) =>
  cs.some(({ rect: q, data }) => x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h && data[(y - q.y) * q.w + x - q.x]! >= k);

/** Fits a robust plane to rim cells across nine seeds (full + 8 half-planes every 45°), so a two-material split cannot hide as a ramp. */
function fitRim(sm: readonly Float32Array[], rim: readonly number[], sw: number) {
  const n = rim.length, us = new Float32Array(n), vs = new Float32Array(n), wt = new Float32Array(n), r = new Float32Array(n), tmp = new Float32Array(n);
  const M = new Float64Array(9), Y = new Float64Array(9), bestCoef = new Float64Array(9), coef = new Float64Array(9), b = [1, 0, 0];
  let x0 = sw, x1 = 0, y0 = 1e9, y1 = 0;
  for (const i of rim) { const x = i % sw, y = (i / sw) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ix = 2 / Math.max(1, x1 - x0), iy = 2 / Math.max(1, y1 - y0);
  for (let j = 0; j < n; j += 1) { const i = rim[j]!; us[j] = ((i % sw) - cx) * ix; vs[j] = (((i / sw) | 0) - cy) * iy; }
  let bestLoss = Infinity, bestS = 0.06, bestR = r;
  for (let s0 = 0; s0 < 9; s0 += 1) {
    const a = (s0 - 1) * Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j < n; j += 1) wt[j] = !s0 || ca * us[j]! + sa * vs[j]! > 0 ? 1 : 0.001;
    let s = 0.06;
    for (let it = 0; it < 12; it += 1) {
      M.fill(0); Y.fill(0);
      for (let j = 0; j < n; j += 1) {
        const w = wt[j]!, i = rim[j]!; b[1] = us[j]!; b[2] = vs[j]!;
        for (let p = 0; p < 3; p += 1) for (let q = 0, wp = w * b[p]!; q < 3; q += 1) { M[p * 3 + q]! += wp * b[q]!; Y[p * 3 + q]! += wp * sm[q]![i]!; }
      }
      const ridge = (it < 3 ? 0.25 : 0.02) * M[0]!; M[4]! += ridge; M[8]! += ridge;
      const sol = solved(M, Y, 3); if (sol) coef.set(sol);
      for (let j = 0; j < n; j += 1) { let sq = 0; for (let c = 0, i = rim[j]!; c < 3; c += 1) { const d = sm[c]![i]! - coef[c]! - coef[3 + c]! * us[j]! - coef[6 + c]! * vs[j]!; sq += d * d; } r[j] = Math.sqrt(sq); }
      tmp.set(r); tmp.sort(); s = Math.max(0.06, tmp[Math.floor(n * 0.4)]! * 1.8);
      for (let j = 0; j < n; j += 1) wt[j] = 1 / ((1 + (r[j]! / s) ** 2) ** 2);
    }
    let loss = 0; for (let j = 0; j < n; j += 1) { const e = Math.min(r[j]!, 0.14); loss += e * e; }
    if (loss < bestLoss) { bestLoss = loss; bestS = s; bestCoef.set(coef); bestR = r.slice(); }
  }
  return { coef: bestCoef, r: bestR, thr: Math.min(1.85, Math.max(0.35, 2.5 * bestS)), cx, cy, ix, iy };
}

/** Skin rounds by no more than this many stops between the outline and its middle. */
const ROUNDEST = 0.6;
/**
 * A forehead or a cheek is round: it is lighter in the middle than at its rim, in one broad swell. That is no blotch, and
 * without it a face looks pressed flat. So how high the swell stands is read from the light between rim and middle, where
 * a mark covers the lesser part, and from the middle itself; the lower one counts, for a shining spot rises in the middle
 * only. Null where the outline does not lie on skin.
 */
function roundness(light: readonly Float32Array[], even: readonly Float32Array[], inside: Float32Array, dist: Float32Array, sw: number, sh: number): Float32Array | null {
  const known: number[] = [];
  let deep = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < inside.length; i += 1) if (inside[i]) { known.push(i); deep = Math.max(deep, dist[i]!); r += light[0]![i]!; g += light[1]![i]!; b += light[2]![i]!; }
  const n = known.length, redder = (r - g) / Math.max(1, n), yellower = (g - b) / Math.max(1, n);
  if (n < 40 || deep < 4 || redder < 0.25 || redder > 2.2 || yellower < 0.05 || yellower > 2) return null;
  const swell = new Float32Array(inside.length);
  for (const i of known) swell[i] = 1 - (1 - dist[i]! / deep) ** 2;
  boxBlurPlane(swell, sw, sh, Math.max(1, Math.round(deep / 5)), 3, true);
  const between: number[] = [], middle: number[] = [];
  for (const i of known) {
    const high = swell[i]!, more = (light[0]![i]! - even[0]![i]!) * 0.2126 + (light[1]![i]! - even[1]![i]!) * 0.7152 + (light[2]![i]! - even[2]![i]!) * 0.0722;
    if (high > 0.25) (high < 0.7 ? between : middle).push(more / high);
  }
  const half = (of: number[]) => of.sort((x, y) => x - y)[of.length >> 1] ?? 0, stands = Math.min(ROUNDEST, half(between), half(middle));
  return stands > 0.02 ? swell.map((v) => v * stands) : null;
}

/**
 * Light that comes from the side crosses a forehead from bright to dark, and its rim shows both. An even surface between
 * the two would be a patch with an edge. So where the rim itself differs by more than the inside lies away from it, the
 * broad run of the inside stays, read without what is redder or darker than the skin round it: that alone is evened out.
 * Null where the light does not cross, or where the outline does not lie on skin.
 */
function crossingLight(light: readonly Float32Array[], even: readonly Float32Array[], inside: Float32Array, known: Float32Array, dist: Float32Array, sw: number, sh: number): readonly Float32Array[] | null {
  const size = inside.length, off = light.map((plane, c) => plane.map((v, i) => (inside[i] || known[i] ? v - even[c]![i]! : 0)));
  const luma = (of: readonly Float32Array[], i: number) => of[0]![i]! * 0.2126 + of[1]![i]! * 0.7152 + of[2]![i]! * 0.0722;
  const rim: number[] = [], away: number[] = [], reds: number[] = [], redder = new Float32Array(size);
  let deep = 0, n = 0, warm = 0;
  for (let i = 0; i < size; i += 1) {
    if (known[i]) rim.push(luma(light, i));
    if (!inside[i]) continue;
    n += 1; deep = Math.max(deep, dist[i]!); warm += light[0]![i]! - light[1]![i]!;
    away.push(Math.abs(luma(off, i)));
    reds.push(redder[i] = off[0]![i]! - off[1]![i]! - 0.85 * (off[1]![i]! - off[2]![i]!));
  }
  const at = (of: number[], share: number) => of.sort((x, y) => x - y)[Math.floor(share * (of.length - 1))] ?? 0;
  if (n < 40 || deep < 4 || warm / n < 0.1 || warm / n > 2.2) return null;
  const spread = at(rim, 0.9) - at(rim, 0.1), usual = at(reds, 0.4), crosses = Math.min(1, Math.max(0, spread / Math.max(0.1, at(away, 0.5)) - 1.2));
  if (!(crosses > 0) || spread < 0.3) return null;
  const weight = Float32Array.from(inside, (v, i) => (v ? 1 - Math.min(1, Math.max(0, (redder[i]! - usual - 0.08) / 0.2)) : known[i]!)), reach = Math.max(2, Math.round(deep * 0.28)), least = Math.max(0.02, 0.045 * spread);
  let run: Float32Array[] = [];
  for (let turn = 0; turn < 3; turn += 1) {
    const under = boxBlurPlane(weight, sw, sh, reach, 3);
    run = off.map((plane) => boxBlurPlane(plane.map((v, i) => v * weight[i]!), sw, sh, reach, 3).map((v, i) => (under[i]! > 1e-3 ? v / under[i]! : 0)));
    // A crease or a dark spot is no part of the run of light either; where light falls off steeply, more counts as its run.
    for (let i = 0; i < size; i += 1) if (inside[i]) weight[i]! *= 1 - Math.min(1, Math.max(0, (luma(run, i) - luma(off, i) - least) / 0.18));
  }
  return run.map((plane) => plane.map((v) => v * crosses));
}

/** Evens out blotches, creases and uneven skin on one material by carrying the slow light of its rim smoothly over the outline. */
export function playLevel({ photo, stroke, scale, thing }: HandTask): HandAnswer {
  const held = stroke.hold !== 'none', felt = feelFor(photo, stroke, scale), line = felt.line;
  const note = held && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '', numbers: Record<string, number> = held ? { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } : {};
  const inner = rectAround(line, 0, photo);
  if (!inner || inner.w < 4 || inner.h < 4) return { say: OUTSIDE, patch: null, path: line };
  const soft = Math.max(8, stroke.soft), grain = Math.max(5, stroke.size > 0 ? stroke.size : soft / 3.5), rimPx = Math.max(4, soft * 2 / 3);
  const rect = rectAround(line, Math.ceil(soft * 2 + grain * 4 + 8), photo)!, cell = Math.max(1, Math.min(grain / 2.5, rimPx / 2), Math.max(rect.w, rect.h) / 512);
  const sw = Math.max(4, Math.round(rect.w / cell)), sh = Math.max(4, Math.round(rect.h / cell)), size = sw * sh, each = Math.max(1, Math.floor(cell / 4));
  const skip = thing ? (x: number, y: number) => (thing.on.length > 0 && !inCovers(thing.on, x, y, 0.5)) || inCovers(thing.off, x, y, 0.1) : undefined;
  const { planes: sm, cnt } = sampleGrid(photo, rect, sw, sh, each, LOG2, skip), m = new Float32Array(size);
  fillPolygonGrid(m, sw, sh, rect, line);
  const rimw = Math.max(2, Math.round(rimPx / cell)), dil = boxBlurPlane(m, sw, sh, rimw, 1), eps = 0.5 / ((2 * rimw + 1) ** 2), rim: number[] = [];
  for (let i = 0; i < size; i += 1) if (!m[i] && dil[i]! > eps && cnt[i]! > 0) rim.push(i);
  if (rim.length < 8) return { say: MIXED_RIM, patch: null, path: line, numbers };
  const blurR = Math.max(1, Math.round(grain / cell - 0.4)), rRim = Math.max(1, Math.round(grain / (2 * cell)));
  const wRim = cnt.every(Boolean) ? null : boxBlurPlane(Float32Array.from(cnt, (v) => (v ? 1 : 0)), sw, sh, rRim, 2);
  const rimSm = sm.map((p) => { const o = boxBlurPlane(p, sw, sh, rRim, 2); if (wRim) for (let i = 0; i < size; i += 1) o[i] = wRim[i]! > 1e-4 ? o[i]! / wRim[i]! : 0; return o; });
  const { coef, r, thr, cx, cy, ix, iy } = fitRim(rimSm, rim, sw), known = new Float32Array(size);
  let good = 0; for (let j = 0; j < rim.length; j += 1) if (r[j]! < thr) { known[rim[j]!] = 1; good += 1; }
  if (good * 3 < rim.length * 2) return { say: MIXED_RIM, patch: null, path: line, numbers };
  const tri = () => [new Float32Array(size), new Float32Array(size), new Float32Array(size)] as const, u = tri(), gain = tri();
  for (let i = 0; i < size; i += 1) for (let c = 0, ux = ((i % sw) - cx) * ix, vy = (((i / sw) | 0) - cy) * iy; c < 3; c += 1) { const p = coef[c]! + coef[3 + c]! * ux + coef[6 + c]! * vy; u[c][i] = p; if (known[i]) gain[c][i] = sm[c][i]! - p; }
  const spread = spreadKnown(gain, known, sw, sh), { dist } = gridDepth(m, sw, sh, 1.414, 1e6);
  for (let c = 0; c < 3; c += 1) { for (let i = 0; i < size; i += 1) u[c][i] = known[i] ? sm[c][i]! : u[c][i]! + spread[c]![i]!; boxBlurPlane(u[c], sw, sh, blurR, 3, true); }
  const inside = Float32Array.from(m, (v, i) => (v && cnt[i]! > 0 ? 1 : 0)), run = crossingLight(sm, u, inside, known, dist, sw, sh), swell = run ? null : roundness(sm, u, inside, dist, sw, sh);
  if (run) for (let c = 0; c < 3; c += 1) for (let i = 0; i < size; i += 1) if (m[i]) u[c]![i]! += run[c]![i]!;
  if (swell) for (const p of u) for (let i = 0; i < size; i += 1) if (m[i]) p[i]! += swell[i]!;
  const measure = (p: readonly Float32Array[], setGain = false) => {
    for (let c = 0; c < 3; c += 1) { for (let i = 0; i < size; i += 1) if (!(m[i] && cnt[i]! > 0) && !known[i]) p[c]![i] = u[c][i]!; boxBlurPlane(p[c]!, sw, sh, blurR, 3, true); }
    let sum = 0, n = 0;
    for (let i = 0; i < size; i += 1) if (m[i] && cnt[i]! > 0) {
      const g0 = u[0][i]! - p[0]![i]!, g1 = u[1][i]! - p[1]![i]!, g2 = u[2][i]! - p[2]![i]!;
      if (setGain) { const t = Math.min(1, Math.max(0, (dist[i]! - 1.42) * cell / soft)), f = t * t * (3 - 2 * t); gain[0][i] = g0 * f; gain[1][i] = g1 * f; gain[2][i] = g2 * f; }
      sum += (g0 * 0.2126 + g1 * 0.7152 + g2 * 0.0722) ** 2; n += 1;
    } else if (setGain) gain[0][i] = gain[1][i] = gain[2][i] = 0;
    return { n, rms: rounded(Math.sqrt(sum / Math.max(1, n))) };
  };
  const { n: cells, rms: unevenBefore } = measure(sm, true);
  if (!cells) return { say: OUTSIDE, patch: null, path: line };
  numbers.unevenBefore = unevenBefore;
  const copy = { width: inner.w, height: inner.h, data: cutOut(photo, inner) };
  applyLight(copy, { rect: { x: 0, y: 0, w: inner.w, h: inner.h }, from: { x: rect.x - inner.x, y: rect.y - inner.y }, cell: { x: rect.w / sw, y: rect.h / sh }, gridWidth: sw, gridHeight: sh, gain, sign: 1, step: [0, 0, 0] }, stroke.amount);
  const patch = changedPatch(photo, inner, copy.data, true);
  numbers.unevenAfter = patch ? measure(sampleGrid(photo, rect, sw, sh, each, LOG2, skip, patch).planes).rms : unevenBefore;
  return { say: `${patch ? 'Evened out the light.' : 'Already even.'}${note}`, patch, path: line, numbers };
}
