import { feelFor, LEAST_SURE } from './feel';
import { applyLight, fillPolygonGrid, gridDepth, sampleGrid, spreadKnown } from './matchLight';
import { changedPatch, cutOut, LINEAR } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { solved } from './shadowRim';
import { boxBlurPlane, rectAround, type HandCover } from './shape';
import { OUTSIDE } from './strokeCover';

const LOG2 = Float32Array.from(LINEAR, (v) => Math.log2(v + 0.004));
const MIXED_RIM = 'The surroundings are of different things. Draw the outline smaller, so that the same material lies all around it.';
const lum = (r: number, g: number, b: number) => r * 0.2126 + g * 0.7152 + b * 0.0722;
const inCovers = (cs: readonly HandCover[], x: number, y: number, k: number) => cs.some(({ rect: q, data }) => x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h && data[(y - q.y) * q.w + x - q.x]! >= k);

/** Fits a robust plane to rim cells across five half-plane seeds and rejects bimodal two-material splits disguised as a ramp. */
function fitRim(sm: readonly Float32Array[], rim: readonly number[], sw: number, sh: number) {
  const n = rim.length, us = new Float32Array(n), vs = new Float32Array(n), wt = new Float32Array(n), r = new Float32Array(n), tmp = new Float32Array(n), M = new Float64Array(9), Y = new Float64Array(9);
  for (let j = 0; j < n; j += 1) { const i = rim[j]!; us[j] = (i % sw) / sw * 2 - 1; vs[j] = Math.floor(i / sw) / sh * 2 - 1; }
  let bestLoss = Infinity, bestS = 0.06, bestR = r;
  const bestCoef = new Float64Array(9), coef = new Float64Array(9);
  for (let s0 = 0; s0 < 5; s0 += 1) {
    for (let j = 0; j < n; j += 1) wt[j] = !s0 || (s0 < 3 ? us[j]! : vs[j]!) * (s0 & 1 ? -1 : 1) > 0 ? 1 : 0.001;
    let s = 0.06;
    for (let it = 0; it < 12; it += 1) {
      M.fill(0); Y.fill(0);
      for (let j = 0; j < n; j += 1) {
        const w = wt[j]!, u = us[j]!, v = vs[j]!, i = rim[j]!;
        M[0]! += w; M[1]! += w * u; M[2]! += w * v; M[4]! += w * u * u; M[5]! += w * u * v; M[8]! += w * v * v;
        for (let c = 0; c < 3; c += 1) { const val = sm[c]![i]!; Y[c]! += w * val; Y[3 + c]! += w * u * val; Y[6 + c]! += w * v * val; }
      }
      const ridge = (it < 3 ? 0.25 : 0.02) * M[0]!; M[3] = M[1]!; M[6] = M[2]!; M[7] = M[5]!; M[4]! += ridge; M[8]! += ridge;
      const sol = solved(M, Y, 3); if (sol) coef.set(sol);
      for (let j = 0; j < n; j += 1) { let sq = 0; for (let c = 0, i = rim[j]!; c < 3; c += 1) { const d = sm[c]![i]! - coef[c]! - coef[3 + c]! * us[j]! - coef[6 + c]! * vs[j]!; sq += d * d; } r[j] = Math.sqrt(sq); }
      tmp.set(r); tmp.sort(); s = Math.max(0.06, tmp[Math.floor(n * 0.4)]! * 1.8);
      for (let j = 0; j < n; j += 1) wt[j] = 1 / ((1 + (r[j]! / s) ** 2) ** 2);
    }
    let loss = 0; for (let j = 0; j < n; j += 1) { const e = Math.min(r[j]!, 0.22); loss += e * e; }
    if (loss < bestLoss) { bestLoss = loss; bestS = s; bestCoef.set(coef); bestR = r.slice(); }
  }
  const slope = (c: number) => Math.hypot(bestCoef[3 + c]!, bestCoef[6 + c]!), ch = [0, 1, 2].reduce((b, c) => (slope(c) > slope(b) ? c : b), 0);
  for (let j = 0; j < n; j += 1) tmp[j] = sm[ch]![rim[j]!]!;
  tmp.sort();
  const q1 = tmp[Math.floor(n / 3)]!, q3 = tmp[Math.floor(n * 2 / 3)]!, span = q3 - q1;
  let mae1 = 0, mae2 = 0, mid = 0;
  for (let j = 0; j < n; j += 1) { const x = tmp[j]!; mae1 += bestR[j]! / n; mae2 += Math.min(Math.abs(x - q1), Math.abs(x - q3)) / n; if (x > q1 + 0.25 * span && x < q3 - 0.25 * span) mid += 1; }
  return { coef: bestCoef, r: bestR, thr: Math.max(0.35, 2.5 * bestS), split: slope(ch) > 0.2 && span > 0.32 && mae1 > 0.08 && mae2 < 0.2 * span && mid < n * 0.1 };
}

/** Evens out blotches, creases and uneven skin on one material by carrying the slow light of its rim smoothly over the outline. */
export function playLevel({ photo, stroke, scale, thing }: HandTask): HandAnswer {
  const held = stroke.hold !== 'none', felt = feelFor(photo, stroke, scale), line = felt.line;
  const note = held && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '', numbers: Record<string, number> = held ? { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } : {};
  const inner = rectAround(line, 0, photo);
  if (!inner || inner.w < 4 || inner.h < 4) return { say: OUTSIDE, patch: null, path: line };
  const soft = Math.max(8, stroke.soft), grain = Math.max(5, stroke.size > 0 ? stroke.size : soft / 3.5), rimPx = Math.max(4, soft * 2 / 3);
  const rect = rectAround(line, Math.ceil(soft * 2 + grain * 4 + 8), photo)!, cell = Math.max(1, Math.min(grain / 2.5, rimPx / 2), Math.max(rect.w, rect.h) / 512);
  const sw = Math.max(4, Math.round(rect.w / cell)), sh = Math.max(4, Math.round(rect.h / cell)), size = sw * sh, kx = rect.w / sw, ky = rect.h / sh, each = Math.max(1, Math.floor(cell / 4));
  const skip = thing ? (x: number, y: number) => (thing.on.length > 0 && !inCovers(thing.on, x, y, 0.5)) || inCovers(thing.off, x, y, 0.1) : undefined;
  const { planes: sm, cnt } = sampleGrid(photo, rect, sw, sh, each, LOG2, skip), m = new Float32Array(size);
  fillPolygonGrid(m, sw, sh, rect, line);
  const rimw = Math.max(2, Math.round(rimPx / cell)), dil = boxBlurPlane(m, sw, sh, rimw, 1), eps = 0.5 / ((2 * rimw + 1) ** 2), rim: number[] = [];
  for (let i = 0; i < size; i += 1) if (!m[i] && dil[i]! > eps && cnt[i]! > 0) rim.push(i);
  if (rim.length < 8) return { say: MIXED_RIM, patch: null, path: line, numbers };
  const blurR = Math.max(1, Math.round(grain / cell - 0.4)), rRim = Math.max(1, Math.round(grain / (2 * cell)));
  const wRim = cnt.every(Boolean) ? null : boxBlurPlane(Float32Array.from(cnt, (v) => (v ? 1 : 0)), sw, sh, rRim, 2);
  const rimSm = sm.map((p) => { const o = boxBlurPlane(p, sw, sh, rRim, 2); if (wRim) for (let i = 0; i < size; i += 1) o[i] = wRim[i]! > 1e-4 ? o[i]! / wRim[i]! : 0; return o; });
  const { coef, r, thr, split } = fitRim(rimSm, rim, sw, sh), known = new Float32Array(size);
  let good = 0; for (let j = 0; j < rim.length; j += 1) if (r[j]! < thr) { known[rim[j]!] = 1; good += 1; }
  if (split || good * 3 < rim.length * 2) return { say: MIXED_RIM, patch: null, path: line, numbers };
  const tri = () => [new Float32Array(size), new Float32Array(size), new Float32Array(size)] as const, u = tri(), gain = tri();
  for (let y = 0; y < sh; y += 1) for (let x = 0, v = y / sh * 2 - 1; x < sw; x += 1) for (let c = 0, i = y * sw + x, ux = x / sw * 2 - 1; c < 3; c += 1) { const p = coef[c]! + coef[3 + c]! * ux + coef[6 + c]! * v; u[c]![i] = p; if (known[i]) gain[c]![i] = sm[c]![i]! - p; }
  const spread = spreadKnown(gain, known, sw, sh), { dist } = gridDepth(m, sw, sh, 1.414, 1e6);
  for (let c = 0; c < 3; c += 1) { for (let i = 0; i < size; i += 1) u[c]![i] = known[i] ? sm[c]![i]! : u[c]![i]! + spread[c]![i]!; boxBlurPlane(u[c]!, sw, sh, blurR, 3, true); }
  const measure = (p: readonly Float32Array[], setGain = false) => {
    for (let c = 0; c < 3; c += 1) { for (let i = 0; i < size; i += 1) if (!(m[i] && cnt[i]! > 0) && !known[i]) p[c]![i] = u[c]![i]!; boxBlurPlane(p[c]!, sw, sh, blurR, 3, true); }
    let sum = 0, n = 0;
    for (let i = 0; i < size; i += 1) if (m[i] && cnt[i]! > 0) {
      const g0 = u[0][i]! - p[0]![i]!, g1 = u[1][i]! - p[1]![i]!, g2 = u[2][i]! - p[2]![i]!;
      if (setGain) { const t = Math.min(1, Math.max(0, (dist[i]! - 1.42) * cell / soft)), f = t * t * (3 - 2 * t); gain[0][i] = g0 * f; gain[1][i] = g1 * f; gain[2][i] = g2 * f; }
      sum += lum(g0, g1, g2) ** 2; n += 1;
    } else if (setGain) gain[0][i] = gain[1][i] = gain[2][i] = 0;
    return { n, rms: rounded(Math.sqrt(sum / Math.max(1, n))) };
  };
  const { n: inside, rms: unevenBefore } = measure(sm, true);
  if (!inside) return { say: OUTSIDE, patch: null, path: line };
  numbers.unevenBefore = unevenBefore;
  const copy = { width: inner.w, height: inner.h, data: cutOut(photo, inner) };
  applyLight(copy, { rect: { x: 0, y: 0, w: inner.w, h: inner.h }, from: { x: rect.x - inner.x, y: rect.y - inner.y }, cell: { x: kx, y: ky }, gridWidth: sw, gridHeight: sh, gain, sign: 1, step: [0, 0, 0] }, stroke.amount);
  const patch = changedPatch(photo, inner, copy.data, true);
  numbers.unevenAfter = patch ? measure(sampleGrid(photo, rect, sw, sh, each, LOG2, skip, patch).planes).rms : unevenBefore;
  return { say: `${patch ? 'Evened out the light.' : 'Already even.'}${note}`, patch, path: line, numbers };
}
