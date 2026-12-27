/**
 * Lens Correction's Auto: fits one radial bend (Main, Edge only when it clearly straightens further, and minimum Zoom
 * to keep borders filled) from smooth edges that all ask for it, in `lensCorrectionFragmentShader`
 * coordinates. Returns null ("No bend found.") on straight photos and rounded objects.
 */

export interface LensCorrectionSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface AutoLensCorrectionProposal {
  readonly main: number;
  readonly edge: number;
  readonly zoom: number;
}

interface CurvePiece {
  readonly sign: number; readonly u: number[]; readonly v: number[]; readonly strength: number[];
  readonly from: number; readonly to: number; readonly meanStrength: number;
}

interface PhotoCurve {
  readonly axis: 'horizontal' | 'vertical'; readonly sign: number; readonly side: -1 | 0 | 1;
  readonly crossPos: number; readonly quadA: number; readonly qRms: number; readonly span: number;
  readonly chord: number; readonly innerLum: number; readonly outerLum: number;
  readonly points: Float64Array; readonly radii: Float64Array; readonly e0: number; readonly bow0: number;
}

const MAX_MAIN = 60, MIN_MAIN = 2.5, MAX_EDGE = 40, SQRT12 = Math.sqrt(12), CAUCHY_SCALE = 0.35;
const scratchUx = new Float64Array(64), scratchUy = new Float64Array(64);
const bowOf = (e: number, qRms: number) => Math.sqrt(Math.max(0, e * e - qRms * qRms));

function luminance({ width, height, data }: LensCorrectionSample): Float32Array {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i += 1) grey[i] = (data[i * 4]! * 0.2126 + data[i * 4 + 1]! * 0.7152 + data[i * 4 + 2]! * 0.0722) * data[i * 4 + 3]! / 255;
  return grey;
}

function transpose(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[x * h + y] = src[y * w + x]!;
  return out;
}

function blurRows(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const row = y * w, at = (dx: number) => src[row + Math.max(0, Math.min(w - 1, x + dx))]!;
    out[row + x] = (at(-2) + at(2) + 4 * (at(-1) + at(1)) + 6 * at(0)) / 16;
  }
  return out;
}

function fitQuadratic(u: readonly number[], v: readonly number[]) {
  const n = u.length;
  let meanU = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0, sumSq = 0, worst = 0, where = 0;
  for (let i = 0; i < n; i += 1) meanU += u[i]!;
  meanU /= n;
  for (let i = 0; i < n; i += 1) {
    const x = u[i]! - meanU, x2 = x * x, y = v[i]!;
    s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; t0 += y; t1 += x * y; t2 += x2 * y;
  }
  const det = n * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s3 * s2) + s2 * (s1 * s3 - s2 * s2), ok = Math.abs(det) > 1e-12;
  const c = ok ? (t0 * (s2 * s4 - s3 * s3) - s1 * (t1 * s4 - s3 * t2) + s2 * (t1 * s3 - s2 * t2)) / det : t0 / n;
  const b = ok ? (n * (t1 * s4 - s3 * t2) - t0 * (s1 * s4 - s3 * s2) + s2 * (s1 * t2 - t1 * s2)) / det : 0;
  const a = ok ? (n * (s2 * t2 - t1 * s3) - s1 * (s1 * t2 - t1 * s2) + t0 * (s1 * s3 - s2 * s2)) / det : 0;
  for (let i = 0; i < n; i += 1) {
    const x = u[i]! - meanU, err = Math.abs(v[i]! - (c + b * x + a * x * x));
    sumSq += err * err;
    if (err > worst) { worst = err; where = i; }
  }
  return { meanU, a, b, c, rms: Math.sqrt(sumSq / n), worst, where };
}

/** Minimum Zoom (0..100, 0.1 steps) keeping every shader sample inside [0, 1] for centered (main, edge). */
export function minLensCorrectionZoom(main: number, edge: number, width: number, height: number): number {
  const k1 = main / 200, k2 = edge / 200, shortSide = Math.min(width, height);
  const stops = [0, (shortSide * shortSide) / (width * width + height * height), 1];
  if (k2 < 0) { const peak = -k1 / (2 * k2); if (peak > 0 && peak < 1) stops.push(peak); }
  const maxScale = Math.max(1, ...stops.map(r2 => 1 + r2 * (k1 + k2 * r2)));
  return maxScale <= 1 + 1e-6 ? 0 : Math.min(100, Math.ceil((100 * Math.log2(maxScale) + 0.05) * 10) / 10);
}

const isValidWarp = (k1: number, k2: number) =>
  [0.25, 0.5, 0.75, 1].every(r2 => 1 + r2 * (k1 + k2 * r2) > 0.35 && 1 + r2 * (3 * k1 + 5 * k2 * r2) > 0.15);

/** Scale-normalized orthogonal RMS from a straight line after `lensCorrectionFragmentShader` with (k1, k2). */
function curveError(curve: PhotoCurve, k1: number, k2: number): number {
  const { points: pts, radii } = curve, n = radii.length;
  let mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const x = pts[i * 2]!, y = pts[i * 2 + 1]!, rs = radii[i]!;
    if ((k1 === 0 && k2 === 0) || rs < 1e-9) { scratchUx[i] = x; scratchUy[i] = y; }
    else {
      let rd = rs, f = 0;
      for (let iter = 0; iter < 8; iter += 1) {
        const rd2 = rd * rd, df = 1 + rd2 * (3 * k1 + 5 * k2 * rd2);
        f = rd * (1 + rd2 * (k1 + k2 * rd2)) - rs;
        if (df <= 0.1) return Number.POSITIVE_INFINITY;
        rd -= f / df;
        if (Math.abs(f) < 1e-9) break;
      }
      if (rd <= 0 || Math.abs(f) > 1e-4) return Number.POSITIVE_INFINITY;
      scratchUx[i] = x * rd / rs; scratchUy[i] = y * rd / rs;
    }
    mx += scratchUx[i]!; my += scratchUy[i]!;
  }
  mx /= n; my /= n;
  for (let i = 0; i < n; i += 1) { const dx = scratchUx[i]! - mx, dy = scratchUy[i]! - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const disc = Math.hypot(sxx - syy, 2 * sxy), lMax = 0.5 * (sxx + syy + disc);
  return lMax > 1e-9 ? Math.sqrt(Math.max(0, 0.5 * (sxx + syy - disc)) / lMax) * curve.chord / SQRT12 : 0;
}

function traceCurves(soft: Float32Array, w: number, h: number, axis: 'horizontal' | 'vertical', imgW: number, imgH: number, norm: number): PhotoCurve[] {
  const sqrtNorm = Math.sqrt(norm), change = new Float32Array(w * h), counts = new Uint32Array(512);
  for (let v = 1; v < h - 1; v += 1) for (let u = 1; u < w - 1; u += 1) {
    const i = v * w + u;
    const down = (soft[i + w - 1]! - soft[i - w - 1]! + 2 * (soft[i + w]! - soft[i - w]!) + soft[i + w + 1]! - soft[i - w + 1]!) / 8;
    change[i] = down; counts[Math.min(511, Math.floor(Math.abs(down) * 16))]!++;
  }
  let median = 0;
  for (let seen = 0; median < 511 && seen + counts[median]! < (w - 2) * (h - 2) / 2; median += 1) seen += counts[median]!;
  const least = Math.max(1.2, Math.min(6, (median / 16) * 3));

  type Chain = { sign: number; u: number[]; v: number[]; strength: number[]; taken: boolean };
  const chains: Chain[] = [], buckets: (Chain[] | undefined)[] = new Array(h);
  let open: Chain[] = [];
  for (let u = 1; u < w - 1; u += 1) {
    for (const c of open) { c.taken = false; (buckets[Math.max(0, Math.min(h - 1, Math.round(c.v[c.v.length - 1]!)))] ??= []).push(c); }
    const next: Chain[] = [];
    for (let v = 2; v < h - 2; v += 1) {
      const i = v * w + u, here = Math.abs(change[i]!), above = Math.abs(change[i - w]!), below = Math.abs(change[i + w]!);
      if (here < least || here < above || here <= below) continue;
      const bend = above + below - 2 * here, place = v + (bend < 0 ? (above - below) / (2 * bend) : 0), sign = Math.sign(change[i]!);
      let nearest: Chain | undefined, bestGap = 0.95;
      for (let r = Math.max(0, Math.round(place) - 1); r <= Math.min(h - 1, Math.round(place) + 1); r += 1) {
        for (const chain of buckets[r] ?? []) {
          if (chain.taken || chain.sign !== sign) continue;
          const len = chain.v.length, lastV = chain.v[len - 1]!;
          if (Math.abs(place - lastV) >= 1.15) continue;
          const k = Math.min(4, len - 1), slope = k > 0 ? Math.max(-0.65, Math.min(0.65, (lastV - chain.v[len - 1 - k]!) / k)) : 0;
          const away = Math.abs(place - (lastV + slope));
          if (away < bestGap) { nearest = chain; bestGap = away; }
        }
      }
      if (nearest) { nearest.u.push(u); nearest.v.push(place); nearest.strength.push(here); nearest.taken = true; next.push(nearest); }
      else next.push({ sign, u: [u], v: [place], strength: [here], taken: false });
    }
    for (const c of open) { buckets[Math.max(0, Math.min(h - 1, Math.round(c.v[c.v.length - (c.taken ? 2 : 1)]!)))] = undefined; if (!c.taken) chains.push(c); }
    open = next;
  }
  chains.push(...open);

  const minPiece = Math.max(14, Math.round(w * 0.06)), rawPieces: CurvePiece[] = [];
  const cut = (u: number[], v: number[], strength: number[], sign: number) => {
    if (u.length < minPiece) return;
    const q = fitQuadratic(u, v);
    if (q.worst > 1.5) {
      const mid = Math.max(2, Math.min(u.length - 2, q.where));
      cut(u.slice(0, mid), v.slice(0, mid), strength.slice(0, mid), sign); cut(u.slice(mid), v.slice(mid), strength.slice(mid), sign);
      return;
    }
    const span = u[u.length - 1]! - u[0]!;
    if (span > 0 && Math.abs(v[v.length - 1]! - v[0]!) / span <= 0.65) {
      rawPieces.push({ sign, u, v, strength, from: u[0]!, to: u[u.length - 1]!, meanStrength: strength.reduce((a, b) => a + b, 0) / strength.length });
    }
  };
  for (const chain of chains) cut(chain.u, chain.v, chain.strength, chain.sign);

  const pieces = rawPieces.sort((a, b) => (b.to - b.from) - (a.to - a.from)).slice(0, 100), used = new Set<CurvePiece>(), curves: PhotoCurve[] = [];
  for (const seed of pieces) {
    if (used.has(seed)) continue;
    let members = [seed];
    for (let round = 0; round < 3; round += 1) {
      const allU = members.flatMap(p => p.u), allV = members.flatMap(p => p.v);
      const from = Math.min(...members.map(p => p.from)), to = Math.max(...members.map(p => p.to)), q = fitQuadratic(allU, allV);
      let added = false;
      for (const piece of pieces) {
        if (used.has(piece) || members.includes(piece) || piece.sign !== seed.sign) continue;
        const gap = Math.max(piece.from - to, from - piece.to);
        if (gap < -Math.min(10, (piece.to - piece.from) * 0.1) || gap > w * 0.35) continue;
        if (Math.min(piece.meanStrength, seed.meanStrength) / Math.max(piece.meanStrength, seed.meanStrength) < 0.25) continue;
        if (![0, piece.u.length - 1].every(idx => Math.abs(piece.v[idx]! - (q.c + q.b * (piece.u[idx]! - q.meanU) + q.a * (piece.u[idx]! - q.meanU) ** 2)) < 2.5 + 0.014 * Math.max(0, gap))) continue;
        const joint = fitQuadratic([...allU, ...piece.u], [...allV, ...piece.v]);
        if (joint.worst <= 1.6 && joint.rms <= 0.72) { members = [...members, piece]; added = true; break; }
      }
      if (!added) break;
    }
    for (const p of members) used.add(p);

    const combined = members.flatMap(p => p.u.map((uu, idx) => ({ u: uu, v: p.v[idx]!, s: p.strength[idx]! }))).sort((a, b) => a.u - b.u);
    const span = combined[combined.length - 1]!.u - combined[0]!.u;
    if (span < w * 0.16 || combined.length < Math.max(24, w * 0.11) || combined.length < span * 0.48) continue;

    const midU = (combined[0]!.u + combined[combined.length - 1]!.u) / 2;
    let sLeft = 0, nLeft = 0, sRight = 0, nRight = 0, sAll = 0;
    for (const pt of combined) { sAll += pt.s; if (pt.u <= midU) { sLeft += pt.s; nLeft += 1; } else { sRight += pt.s; nRight += 1; } }
    if (nLeft < 8 || nRight < 8) continue;
    const mLeft = sLeft / nLeft, mRight = sRight / nRight, mAll = sAll / combined.length;
    if (mLeft < least || mRight < least || Math.min(mLeft, mRight) / Math.max(mLeft, mRight) < 0.2) continue;
    if (combined.filter(pt => pt.s >= mAll * 0.25).length / combined.length < 0.65) continue;

    const q = fitQuadratic(combined.map(pt => pt.u), combined.map(pt => pt.v));
    if (q.rms > 0.72) continue;
    const qRms = q.rms / Math.hypot(1, q.b);

    const sampleCount = Math.min(48, combined.length), points = new Float64Array(sampleCount * 2), radii = new Float64Array(sampleCount);
    let meanCross = 0, negLum = 0, posLum = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const pt = combined[Math.round((i * (combined.length - 1)) / (sampleCount - 1))]!;
      const uu = Math.round(pt.u), vv = Math.round(pt.v);
      negLum += soft[Math.max(0, vv - 4) * w + uu]!; posLum += soft[Math.min(h - 1, vv + 4) * w + uu]!;
      const x = (axis === 'horizontal' ? pt.u : pt.v) + 0.5 - imgW / 2, y = (axis === 'horizontal' ? pt.v : pt.u) + 0.5 - imgH / 2;
      points[i * 2] = x; points[i * 2 + 1] = y; radii[i] = Math.hypot(x, y) * sqrtNorm; meanCross += axis === 'horizontal' ? y : x;
    }
    const crossPos = (meanCross / sampleCount) / (axis === 'horizontal' ? imgH : imgW);
    const side: -1 | 0 | 1 = crossPos < -0.12 ? -1 : crossPos > 0.12 ? 1 : 0;
    const chord = Math.hypot(points[(sampleCount - 1) * 2]! - points[0]!, points[(sampleCount - 1) * 2 + 1]! - points[1]!);
    const draft: PhotoCurve = {
      axis, sign: seed.sign, side, crossPos, quadA: q.a, qRms, span, chord,
      innerLum: (side < 0 ? posLum : negLum) / sampleCount, outerLum: (side < 0 ? negLum : posLum) / sampleCount,
      points, radii, e0: 0, bow0: 0,
    };
    const e0 = curveError(draft, 0, 0);
    curves.push({ ...draft, e0, bow0: bowOf(e0, qRms) });
  }
  return curves;
}

function goldenMin(lo: number, hi: number, f: (x: number) => number, rounds = 18) {
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo, b = hi, c = b - phi * (b - a), d = a + phi * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < rounds; i += 1) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = f(d); }
  }
  const mid = (a + b) / 2, fMid = f(mid);
  return fc <= fd && fc <= fMid ? { x: c, value: fc } : fd <= fc && fd <= fMid ? { x: d, value: fd } : { x: mid, value: fMid };
}

/** How many pixels its middle may stay off its ends for an edge to count for a bend, or which share of what it was. */
const VOTE_REACH = 0.6, VOTE_SHARE = 0.16;
/** Pixels the middle of an edge lies off its ends once Main is taken out: a parabola through all of it, so that grain evens out. */
function bowAfter(curve: PhotoCurve, main: number): number {
  if (!Number.isFinite(curveError(curve, main / 200, 0))) return Number.POSITIVE_INFINITY;
  const n = curve.radii.length, dx = scratchUx[n - 1]! - scratchUx[0]!, dy = scratchUy[n - 1]! - scratchUy[0]!, length = Math.hypot(dx, dy);
  const along: number[] = [], off: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = scratchUx[i]! - scratchUx[0]!, y = scratchUy[i]! - scratchUy[0]!;
    along.push((x * dx + y * dy) / length); off.push((y * dx - x * dy) / length);
  }
  return Math.abs(fitQuadratic(along, off).a) * (length / 2) ** 2;
}
/** Pixels its middle moves off its ends for each unit of Main: long and far out, an edge says much; through the middle, nothing. */
const pullOf = (curve: PhotoCurve, width: number, height: number): number =>
  curve.crossPos * (curve.axis === 'horizontal' ? height : width) * (curve.span / 2) ** 2 * 4 / (width * width + height * height) / 200;

/**
 * The one bend that the straight edges of a scene ask for together. The rim of a plate or the side of a vase bows too,
 * but asks for another bend at every place. Null where the edges ask for none, or for different ones.
 */
function voteForBend(curves: readonly PhotoCurve[], width: number, height: number, scale: number): { readonly main: number; readonly voters: PhotoCurve[] } | null {
  const said = curves.map(curve => ({ curve, pull: Math.abs(pullOf(curve, width, height)) * 200 })).filter(({ pull }) => pull >= 4 * scale)
    .map(one => ({ ...one, weight: Math.min(40 * scale, one.pull), reach: Math.max(VOTE_REACH * scale, VOTE_SHARE * bowAfter(one.curve, 0)) }));
  const all = said.reduce((sum, { weight }) => sum + weight, 0);
  const offBy = ({ curve, reach }: (typeof said)[number], main: number) => bowAfter(curve, main) / reach;
  const votes = (main: number) => said.reduce((sum, one) => sum + one.weight * Math.max(0, 1 - offBy(one, main) ** 2), 0);
  let best = 0, most = votes(0);
  for (let main = -MAX_MAIN; main <= MAX_MAIN; main += 1) { const found = votes(main); if (found > most) { most = found; best = main; } }
  if (Math.abs(best) < MIN_MAIN || most < 0.35 * all || most - votes(0) < 0.22 * all) return null;
  const agree = said.filter(one => offBy(one, best) < 1), voters = agree.map(({ curve }) => curve);
  // One of them long and far out: near the middle the ribs of a vase would do.
  if (!agree.some(({ pull }) => pull >= 30 * scale)) return null;
  const places = voters.map(({ axis, crossPos }) => (axis === 'horizontal' ? 2 : 0) + crossPos).sort((a, b) => a - b);
  let apart = 0, last = -Infinity;
  for (const place of places) if (place - last > 0.03) { apart += 1; last = place; }
  return apart >= 3 ? { main: best, voters } : null;
}

function scoreCurves(curves: readonly PhotoCurve[], k1: number, k2: number, mode: 'cauchy' | 'rms' | 'bow'): number {
  const s2 = CAUCHY_SCALE * CAUCHY_SCALE;
  let num = 0, den = 0;
  for (const c of curves) {
    const e = curveError(c, k1, k2);
    if (!Number.isFinite(e)) return Number.POSITIVE_INFINITY;
    num += c.span * (mode === 'cauchy' ? s2 * Math.log(1 + (e * e) / s2) : (mode === 'bow' ? bowOf(e, c.qRms) : e) ** 2);
    den += c.span;
  }
  return den > 0 ? (mode === 'cauchy' ? num / den : Math.sqrt(num / den)) : Number.POSITIVE_INFINITY;
}

function contradictedSpan(curves: readonly PhotoCurve[], main: number, edge: number): number {
  let bad = 0;
  for (const c of curves) if (c.e0 <= 0.28) { const e = curveError(c, main / 200, edge / 200); if (e > 1.0 && e > c.e0 * 2.2) bad += c.span; }
  return bad;
}

export function proposeAutoLensCorrection(sample: LensCorrectionSample): AutoLensCorrectionProposal | null {
  const { width, height } = sample;
  if (Math.min(width, height) < 64) return null;
  // Scale pixel-unit bow thresholds on smaller photos (< 512 px) so a 300 px wide photo behaves like a 512 px sample.
  const scale = Math.max(0.55, Math.min(1, Math.max(width, height) / 512));
  const norm = 4 / (width * width + height * height);
  const soft = blurRows(transpose(blurRows(transpose(luminance(sample), width, height), height, width), height, width), width, height);
  const curves = [
    ...traceCurves(soft, width, height, 'horizontal', width, height, norm),
    ...traceCurves(transpose(soft, width, height), height, width, 'vertical', width, height, norm),
  ];
  if (curves.length < 2) return null;

  const vote = voteForBend(curves, width, height, scale);
  if (!vote) return null;
  const bestCoarse = vote.main, supporters = vote.voters;
  const mainOnly = goldenMin(
    Math.max(-MAX_MAIN, bestCoarse - 6), Math.min(MAX_MAIN, bestCoarse + 6),
    m => (isValidWarp(m / 200, 0) ? scoreCurves(supporters, m / 200, 0, 'cauchy') : Number.POSITIVE_INFINITY),
  ).x;
  if (Math.abs(mainOnly) < MIN_MAIN) return null;

  const supporterSpan = supporters.reduce((sum, c) => sum + c.span, 0);
  if (contradictedSpan(curves, mainOnly, 0) >= supporterSpan * 0.65) return null;

  const bowZero = scoreCurves(supporters, 0, 0, 'bow'), bowMain = scoreCurves(supporters, mainOnly / 200, 0, 'bow');
  const rmsMain = scoreCurves(supporters, mainOnly / 200, 0, 'rms');
  if (!(bowMain <= bowZero * 0.48 && bowZero - bowMain >= 0.16 * scale && rmsMain <= 0.6)) return null;

  const pairLoss = (m: number, e: number) =>
    Math.abs(m) <= MAX_MAIN && Math.abs(e) <= MAX_EDGE && m * mainOnly > 0 && (m < 0 ? m + e <= 0 : m + e >= 0) && isValidWarp(m / 200, e / 200)
      ? scoreCurves(supporters, m / 200, e / 200, 'cauchy') : Number.POSITIVE_INFINITY;
  let jm = mainOnly, je = 0;
  for (let round = 0; round < 3; round += 1) {
    const anchor = jm + 0.65 * je;
    je = goldenMin(-MAX_EDGE, MAX_EDGE, e => pairLoss(anchor - 0.65 * e, e), 16).x;
    jm = goldenMin(Math.max(-MAX_MAIN, anchor - 0.65 * je - 12), Math.min(MAX_MAIN, anchor - 0.65 * je + 12), m => pairLoss(m, je), 16).x;
  }
  const rmsBoth = Number.isFinite(pairLoss(jm, je)) ? scoreCurves(supporters, jm / 200, je / 200, 'rms') : Number.POSITIVE_INFINITY;
  const useEdge = Math.abs(je) >= 1 && Math.abs(jm) >= MIN_MAIN && rmsBoth <= rmsMain * 0.75 && rmsMain - rmsBoth >= 0.04
    && contradictedSpan(curves, jm, je) < supporterSpan * 0.65;

  const roundTenth = (v: number) => Math.round(v * 10) / 10 || 0;
  const main = roundTenth(useEdge ? jm : mainOnly), edge = useEdge ? roundTenth(je) : 0;
  return { main, edge, zoom: minLensCorrectionZoom(main, edge, width, height) };
}
