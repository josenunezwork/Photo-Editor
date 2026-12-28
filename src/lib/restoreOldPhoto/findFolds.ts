import type { Point } from '@/model/types';

import type { FoundLine } from './findLines';
import type { RestoreImage } from './restoreTypes';

/** Rim-to-rim fold detector: straight, two-piece bent, diagonal (±46° per axis), and corner-to-adjacent-edge creases. */
export interface FoundFold extends FoundLine {
  readonly isFold: true;
  readonly bandLeft: number;
  readonly bandRight: number;
  readonly bandKind: 'pale' | 'shade' | 'mixed';
}

const SLOPES = 26;
const STEP = 0.04;
export const clampNum = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const medianOf = (vs: readonly number[]): number => (vs.length ? Float32Array.from(vs).sort()[vs.length >> 1]! : 0);

export const distToLine = ({ points }: Pick<FoundLine, 'points'>, x: number, y: number): number => Math.min(...points.map((p, i) => {
  const q = points[i + 1] ?? p, l2 = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
  const t = l2 ? clampNum(((x - p.x) * (q.x - p.x) + (y - p.y) * (q.y - p.y)) / l2, 0, 1) : 0;
  return Math.hypot(p.x + (q.x - p.x) * t - x, p.y + (q.y - p.y) * t - y);
}));

export function scaleFoundLine(line: FoundLine, up: number): FoundLine | FoundFold {
  const points = line.points.map(({ x, y }) => ({ x: (x + 0.5) * up, y: (y + 0.5) * up })), halfWidth = line.halfWidth * up;
  return 'bandLeft' in line ? { ...(line as FoundFold), halfWidth, points, bandLeft: (line as FoundFold).bandLeft * up, bandRight: (line as FoundFold).bandRight * up } : { ...line, halfWidth, points };
}

/** How far a place lies off a fold at its height, below zero on its left or upper side. Past an end of the fold that end counts. */
function offFold({ points }: FoundFold, x: number, y: number): number {
  const from = points[0]!, to = points.at(-1)!, isTall = Math.abs(to.y - from.y) > Math.abs(to.x - from.x), along = isTall ? y : x, off = isTall ? x : y;
  const way = points.map((p) => (isTall ? [p.y, p.x] as const : [p.x, p.y] as const)).sort((a, b) => a[0] - b[0]), next = way.findIndex(([at]) => at >= along);
  if (next <= 0) return off - way.at(next)![1];
  const a = way[next - 1]!, b = way[next]!;
  return off - a[1] - ((b[1] - a[1]) * (along - a[0])) / (b[0] - a[0]);
}

/** The folds with the lines that are no piece of one. What goes farther across than a fold is wide is a scratch over it, however long it stays near. */
export function mergeWithFolds(folds: readonly FoundFold[], lines: readonly FoundLine[]): FoundLine[] {
  const isPiece = ({ points }: FoundLine, f: FoundFold): boolean => {
    const [from, to] = [points[0]!, points.at(-1)!].map(({ x, y }) => offFold(f, x, y)) as [number, number];
    return points.filter(({ x, y }) => distToLine(f, x, y) <= Math.max(f.bandLeft, f.bandRight) + 6).length >= points.length * 0.4 && Math.abs(from - to) <= f.bandLeft + f.bandRight;
  };
  return [...folds, ...lines.filter((l) => !folds.some((f) => isPiece(l, f)))];
}

/** Smooth 1D Viterbi tracker shared by `findFolds` and `mendFold`. */
export function trackPath(rows: number, drift: number, pen: number, obsAt: (r: number, off: number) => number): Float32Array {
  const wide = 2 * drift + 1, gain = new Float32Array(rows * wide), prev = new Int8Array(rows * wide);
  for (let r = 0; r < rows; r += 1) for (let k = 0; k < wide; k += 1) {
    const obs = obsAt(r, k - drift);
    if (!r) { gain[k] = obs; continue; }
    let best = -Infinity, bt = 0;
    for (let t = -1; t <= 1; t += 1) { const bk = k + t; if (bk >= 0 && bk < wide) { const v = gain[(r - 1) * wide + bk]! - (t ? pen : 0); if (v > best) { best = v; bt = t; } } }
    gain[r * wide + k] = best + obs; prev[r * wide + k] = bt;
  }
  let bk = drift;
  for (let k = 0; k < wide; k += 1) if (gain[(rows - 1) * wide + k]! > gain[(rows - 1) * wide + bk]!) bk = k;
  const out = new Float32Array(rows);
  for (let r = rows - 1, k = bk; r >= 0; r -= 1) { out[r] = k - drift; k += prev[r * wide + k]!; }
  return out;
}

interface Cand { readonly isV: boolean; readonly pMid: number; readonly sl: number; readonly str: number }

function searchAxis(luma: Float32Array, white: Float32Array, sat: Float32Array, w: number, h: number, isV: boolean, unit: number): Cand[] {
  const span = (isV ? h : w) >> 1, room = (isV ? w : h) >> 1, n = span * room;
  const hwW = new Float32Array(n), hwL = new Float32Array(n), hwS = new Float32Array(n);
  for (let s = 0; s < span; s += 1) for (let p = 0; p < room; p += 1) {
    let mw = 0, sl = 0, ms = 255;
    for (let ds = 0; ds < 2; ds += 1) for (let dp = 0; dp < 2; dp += 1) {
      const a = isV ? (s * 2 + ds) * w + p * 2 + dp : (p * 2 + dp) * w + s * 2 + ds;
      if (white[a]! > mw) mw = white[a]!; sl += luma[a]!; if (sat[a]! < ms) ms = sat[a]!;
    }
    const i = s * room + p; hwW[i] = mw; hwL[i] = sl * 0.25; hwS[i] = ms;
  }

  const uH = Math.max(0.3, unit * 0.5), f0 = Math.max(5, Math.round(18 * uH)), f1 = Math.max(f0 + 2, Math.round(26 * uH));
  const maxHw = clampNum(Math.round(4.5 * uH), 1, 4), nA = Math.max(2, Math.round(5 * uH)), nB = Math.max(nA + 2, Math.round(9 * uH));
  const score = new Float32Array(n), fN = f1 - f0 + 1, nN = nB - nA + 1;
  for (let s = 0; s < span; s += 1) for (let p = f1 + 1; p < room - f1 - 1; p += 1) {
    const idx = s * room + p; if (hwS[idx]! > 65) continue;
    let sFL = 0, sFR = 0, sNL = 0, sNR = 0;
    for (let d = f0; d <= f1; d += 1) { sFL += hwL[idx - d]!; sFR += hwL[idx + d]!; }
    for (let d = nA; d <= nB; d += 1) { sNL += hwL[idx - d]!; sNR += hwL[idx + d]!; }
    const fL = sFL / fN, fR = sFR / fN, fStep = Math.abs(fL - fR);
    let best = -10, pkW = hwW[idx]!;
    for (let hw = 1; hw <= maxHw; hw += 1) {
      let pk = hwW[idx]!, aL = 0, aR = 0;
      for (let k = 1; k < hw; k += 1) pk = Math.max(pk, hwW[idx - k]!, hwW[idx + k]!);
      for (let d = hw + 1; d <= hw + 3; d += 1) { aL += hwL[idx - d]!; aR += hwL[idx + d]!; }
      const v = Math.min(pk - Math.max(aL, aR) / 3, (pk - Math.max(fL, fR)) * 0.9 + 5);
      if (v > best) { best = v; pkW = pk; }
    }
    const dL = sNL / nN - fL, dR = sNR / nN - fR;
    const sh = Math.min(fL, fR) > 185 && fStep < 32 && ((dL < -10 && dR > -3) || (dR < -10 && dL > -3)) ? Math.min(20, Math.max(-dL, -dR) * 0.7) : 0;
    score[idx] = clampNum(Math.max(best * (pkW >= 165 ? 1 : pkW >= 130 ? 0.5 : 0.15), sh) - Math.max(0, fStep - 32) * 0.35, -8, 32);
  }

  const numS = 2 * SLOPES + 1, mid = span >> 1, pad = Math.round(span * 0.52), pW = room + 2 * pad, edge = f1 + 1;
  const acc = new Float32Array(numS * pW), cnt = new Uint16Array(numS * pW);
  for (let k = 0; k < numS; k += 1) {
    const sl = (k - SLOPES) * STEP, base = k * pW;
    for (let s = 0; s < span; s += 1) {
      const sh = Math.round(sl * (s - mid)), row = s * room;
      for (let p = Math.max(-pad, edge - sh), hi = Math.min(room + pad, room - edge - sh); p < hi; p += 1) { acc[base + p + pad]! += score[row + p + sh]!; cnt[base + p + pad]! += 1; }
    }
  }

  const minLen = Math.max(24, Math.round(Math.min(span, room) * 0.34)), cands: Cand[] = [];
  for (let p = -pad + 2; p < room + pad - 2; p += 2) {
    const pi = p + pad; let best = 1.75, bK = SLOPES;
    for (let k = 0; k < numS; k += 1) {
      const i = k * pW + pi, c = cnt[i]!;
      if (c >= minLen) { const v = acc[i]! / c; if (v > best) { best = v; bK = k; } }
    }
    if (best > 1.75) cands.push({ isV, pMid: p, sl: (bK - SLOPES) * STEP, str: best });
  }
  cands.sort((a, b) => b.str - a.str);
  const kept: Cand[] = [], minSep = Math.max(18, Math.round(room * 0.04));
  for (const c of cands) if (kept.length < 5 && !kept.some((o) => Math.abs(o.pMid - c.pMid) < minSep && Math.abs(o.sl - c.sl) < 0.16)) kept.push(c);
  return kept;
}

function verifyCandidate(luma: Float32Array, white: Float32Array, sat: Float32Array, w: number, h: number, p95: number, cand: Cand, unit: number): FoundFold | null {
  const { isV } = cand, span = isV ? h : w, room = isV ? w : h, step = 2, midS = span * 0.5;
  const coarseP = (s: number) => cand.pMid * 2 + 0.5 + cand.sl * (s - midS);
  const at = (arr: Float32Array, s: number, p: number) => arr[isV ? clampNum(Math.round(s), 0, span - 1) * w + clampNum(Math.round(p), 0, room - 1) : clampNum(Math.round(p), 0, room - 1) * w + clampNum(Math.round(s), 0, span - 1)]!;

  const allRows = Math.ceil(span / step), minSpan = Math.max(80, Math.round(Math.min(w, h) * 0.36));
  let r0 = -1, r1 = -1;
  for (let r = 0; r < allRows; r += 1) { const p = coarseP(Math.min(span - 1, r * step)); if (p >= -4 && p <= room + 3) { if (r0 < 0) r0 = r; r1 = r; } }
  const rows = r1 - r0 + 1;
  if (r0 < 0 || rows * step < minSpan) return null;

  const nearOff = Math.max(3, Math.round(6 * unit)), farOff = Math.max(10, Math.round(24 * unit));
  const rowSig = (s: number, p: number) => {
    if (p < farOff || p >= room - farOff) return 0;
    const wh = Math.max(at(white, s, p), at(white, s, p - 1), at(white, s, p + 1));
    const nL = (at(luma, s, p - nearOff) + at(luma, s, p - nearOff - 2)) * 0.5, nR = (at(luma, s, p + nearOff) + at(luma, s, p + nearOff + 2)) * 0.5;
    const rg = wh > 145 ? wh - Math.max(nL, nR) : 0;
    if (rg > 10) return Math.min(44, rg);
    const fL = at(luma, s, p - farOff), fR = at(luma, s, p + farOff);
    if (Math.min(fL, fR) > 190 && Math.abs(fL - fR) < 34 && wh > 180) {
      const sh = Math.abs((nL - fL) - (nR - fR)), cl = Math.abs(at(luma, s, p - 3) - at(luma, s, p + 3));
      if (sh > 14 && cl > 14) return Math.min(40, (sh + cl) * 0.45);
    }
    return rg > 7 ? rg : 0;
  };

  const cBase = (r: number) => coarseP(Math.min(span - 1, (r0 + r) * step));
  const cOff = trackPath(rows, Math.max(14, Math.round(22 * unit)), 3.5, (r, o) => rowSig(Math.min(span - 1, (r0 + r) * step), cBase(r) + o) - 0.16 * Math.abs(o));
  const cP = Float32Array.from({ length: rows }, (_, r) => cBase(r) + cOff[r]!);
  const cConf = Float32Array.from({ length: rows }, (_, r) => { const sg = rowSig(Math.min(span - 1, (r0 + r) * step), cP[r]!); return sg > 9 ? sg : 0; });

  const fitSeg = (a0: number, a1: number) => {
    let a = cP[(a0 + a1) >> 1]!, b = cand.sl * step, cnt = 0;
    for (let it = 0; it < 3; it += 1) {
      let sw = 0, sr = 0, sp = 0, srr = 0, srp = 0; cnt = 0;
      for (let r = a0; r < a1; r += 1) if (cConf[r]! > 0) {
        const wt = cConf[r]! * (it ? Math.min(1, (3 * unit) / Math.max(1e-3, Math.abs(a + b * r - cP[r]!))) : 1);
        sw += wt; sr += wt * r; sp += wt * cP[r]!; srr += wt * r * r; srp += wt * r * cP[r]!; cnt += 1;
      }
      const det = sw * srr - sr * sr;
      if (sw < 10 || Math.abs(det) < 1e-6) return { a: cBase(a0), b: cand.sl * step, err: 1e6, cnt: 0 };
      a = (srr * sp - sr * srp) / det; b = (sw * srp - sr * sp) / det;
    }
    let es = 0, ws = 0;
    for (let r = a0; r < a1; r += 1) if (cConf[r]! > 0) { es += cConf[r]! * Math.min(12 * unit, Math.abs(a + b * r - cP[r]!)); ws += cConf[r]!; }
    return { a, b, err: ws ? es / ws : 1e6, cnt };
  };
  const sng = fitSeg(0, rows), spine = Float32Array.from({ length: rows }, (_, r) => sng.a + sng.b * r);
  if (sng.err > 2.4 * unit) {
    let bestErr = Math.min(sng.err * 0.68, sng.err - 1.3 * unit);
    for (const share of [0.36, 0.5, 0.64]) {
      const rk = Math.round(rows * share), f1 = fitSeg(0, rk), f2 = fitSeg(rk, rows);
      if (f1.cnt < rk * 0.35 || f2.cnt < (rows - rk) * 0.35 || Math.abs(f1.b - f2.b) > 0.27 * step) continue;
      const pk = 0.5 * (f1.a + f1.b * rk + f2.a + f2.b * rk), b1 = (pk - f1.a) / Math.max(1, rk), b2 = (f2.a + f2.b * (rows - 1) - pk) / Math.max(1, rows - 1 - rk);
      let es = 0, ws = 0;
      for (let r = 0; r < rows; r += 1) if (cConf[r]! > 0) { es += cConf[r]! * Math.min(12 * unit, Math.abs(pk + (r < rk ? b1 : b2) * (r - rk) - cP[r]!)); ws += cConf[r]!; }
      if (Math.abs(b1 - b2) <= 0.27 * step && ws && es / ws < bestErr) { bestErr = es / ws; for (let r = 0; r < rows; r += 1) spine[r] = pk + (r < rk ? b1 : b2) * (r - rk); }
    }
  }
  const fOff = trackPath(rows, Math.max(5, Math.round(6.5 * unit)), 8.5, (r, o) => rowSig(Math.min(span - 1, (r0 + r) * step), spine[r]! + o) - 0.7 * Math.abs(o));
  const smP = Float32Array.from({ length: rows }, (_, r) => { let s = 0, n = 0; for (let j = Math.max(0, r - 2); j <= Math.min(rows - 1, r + 2); j += 1) { s += spine[j]! + fOff[j]!; n += 1; } return s / n; });

  let i0 = 0, i1 = rows - 1;
  while (i0 < rows && (smP[i0]! < 0 || smP[i0]! > room - 1)) i0 += 1;
  while (i1 >= i0 && (smP[i1]! < 0 || smP[i1]! > room - 1)) i1 -= 1;
  const eff = i1 - i0 + 1;
  if (eff * step < minSpan) return null;
  const ptAt = (r: number): Point => { const s = clampNum((r0 + r) * step, 0, span - 1), p = clampNum(smP[r]!, 0, room - 1); return isV ? { x: p, y: s } : { x: s, y: p }; };
  const sPt = ptAt(i0), ePt = ptAt(i1), onRim = (pt: Point) => Math.min(pt.x, pt.y, w - 1 - pt.x, h - 1 - pt.y) <= Math.max(8, Math.round(12 * unit));
  if (!onRim(sPt) || !onRim(ePt) || Math.hypot(ePt.x - sPt.x, ePt.y - sPt.y) < minSpan) return null;

  const maxB = Math.max(8, Math.round(22 * unit)), gW = Math.max(4, Math.round(7 * unit)), reach = maxB + gW;
  const bStep = Math.max(1, Math.round(unit)), bBins = Math.ceil(maxB / bStep);
  const lB: number[][] = Array.from({ length: bBins }, () => []), rB: number[][] = Array.from({ length: bBins }, () => []);
  const ws: number[] = [], whs: number[] = [], sts: number[] = [], rgs: number[] = [], fRgs: number[] = [], fDs: number[] = [], bds: number[] = [], dLs: number[] = [], dRs: number[] = [], pL: number[] = [], pR: number[] = [];
  const oHit = new Uint16Array(8), oCnt = new Uint16Array(8), oB: number[][] = Array.from({ length: 8 }, () => []), oP: number[][] = Array.from({ length: 8 }, () => []);
  const rW = new Float32Array(eff), rWh = new Float32Array(eff);
  let calm = 0;

  for (let rr = 0; rr < eff; rr += 1) {
    const r = i0 + rr, s = Math.min(span - 1, (r0 + r) * step), p0 = smP[r]!;
    if (p0 < reach + 2 || p0 >= room - reach - 2) continue;
    let fL = 0, fR = 0;
    for (let d = maxB; d < reach; d += 1) { fL += at(luma, s, p0 - d); fR += at(luma, s, p0 + d); }
    fL /= gW; fR /= gW; fDs.push(Math.log((fL + 12) / (fR + 12)));

    const cSc = Math.max(1, Math.round(1.5 * unit));
    let pkW = -1, pkL = -1, pkO = 0, pkS = 255;
    for (let o = -cSc; o <= cSc; o += 1) { const wh = at(white, s, p0 + o); if (wh > pkW) { pkW = wh; pkL = at(luma, s, p0 + o); pkO = o; pkS = at(sat, s, p0 + o); } }
    const maxCH = Math.max(4, Math.round(10 * unit)), nCk = Math.min(maxB - 2, maxCH + 3);
    const bL = (at(white, s, p0 + pkO - nCk) + at(white, s, p0 + pkO - nCk - 2)) * 0.5, bR = (at(white, s, p0 + pkO + nCk) + at(white, s, p0 + pkO + nCk + 2)) * 0.5;
    let cL = 0.5, cR = 0.5;
    while (cL < maxCH && at(white, s, p0 + pkO - cL) > bL + Math.max(8, 0.35 * (pkW - bL))) cL += 0.5;
    while (cR < maxCH && at(white, s, p0 + pkO + cR) > bR + Math.max(8, 0.35 * (pkW - bR))) cR += 0.5;
    rW[rr] = cL + cR; rWh[rr] = pkW;

    const b0 = Math.max(2, Math.ceil(Math.max(cL, cR)) + Math.max(1, Math.round(1.2 * unit))), b1 = Math.min(maxB - 2, b0 + Math.max(3, Math.round(4.5 * unit)));
    let nL = 0, nR = 0, nn = 0;
    for (let d = b0; d <= b1; d += 1) { nL += at(luma, s, p0 + pkO - d); nR += at(luma, s, p0 + pkO + d); nn += 1; }
    if (!nn) continue;
    nL /= nn; nR /= nn;
    const rg = pkL - Math.max(nL, nR), oct = Math.min(7, Math.floor((rr * 8) / eff));
    oCnt[oct]! += 1;
    if (Math.max(nL, nR) < 240) { ws.push(cL + cR); whs.push(pkW); sts.push(pkS); rgs.push(rg); }
    if (Math.max(fL, fR) < 210) fRgs.push(pkW - Math.max(fL, fR));
    const bd = Math.log((nL + 10) / (nR + 10)) - Math.log((fL + 10) / (fR + 10)), dL = nL - fL, dR = nR - fR, fAvg = (fL + fR) * 0.5;
    if (Math.abs(fL - fR) < 42 && Math.max(fL, fR) < 242) {
      calm += 1; bds.push(bd); oB[oct]!.push(bd); dLs.push(dL); dRs.push(dR);
      if (fAvg < 208) { pL.push(dL); pR.push(dR); oP[oct]!.push((dL + dR) * 0.5); }
      if (rr % 2 === 0) for (let b = 0; b < bBins; b += 1) {
        const d = (b + 1) * bStep; if (d < b0) continue;
        lB[b]!.push(at(luma, s, p0 - d) - (fL + ((fR - fL) * (maxB - d)) / (2 * maxB)));
        rB[b]!.push(at(luma, s, p0 + d) - (fR + ((fL - fR) * (maxB - d)) / (2 * maxB)));
      }
    }
    if ((rg > 7 && pkW > 150 && pkS < 55 && cL + cR <= 12 * unit) || (fAvg > 195 && Math.abs(fL - fR) < 25 && (Math.abs(bd) > 0.09 || Math.abs(dL) > 10 || Math.abs(dR) > 10))) oHit[oct]! += 1;
  }

  let active = 0;
  for (let o = 0; o < 8; o += 1) if (oCnt[o]! > 0 && oHit[o]! / oCnt[o]! >= 0.35) active += 1;
  if (calm < eff * 0.22 || active < 6 || (oHit[0]! / Math.max(1, oCnt[0]!) < 0.25 && oHit[1]! / Math.max(1, oCnt[1]!) < 0.35) || (oHit[7]! / Math.max(1, oCnt[7]!) < 0.25 && oHit[6]! / Math.max(1, oCnt[6]!) < 0.35)) return null;

  const medW = ws.length > 10 ? medianOf(ws) : 3 * unit, medWh = whs.length > 10 ? medianOf(whs) : 220, medSt = sts.length > 10 ? medianOf(sts) : 12, medRg = rgs.length > 10 ? medianOf(rgs) : 0;
  const posRg = rgs.filter((v) => v > 4).length / Math.max(1, rgs.length);
  if (medW > 11.5 * unit || medSt > 44 || medWh < clampNum(0.84 * p95, 165, 202) || (rgs.length > 10 && (medRg < 6 || posRg < 0.55)) || (fRgs.length > 15 && medianOf(fRgs) < 10)) return null;
  if (dLs.length >= 15 && Math.max(medianOf(dLs), medianOf(dRs)) < -5) return null;

  const wD: number[] = [], whD: number[] = [];
  for (let rr = 4; rr < eff - 4; rr += 2) if (rW[rr]! > 0 && rW[rr - 4]! > 0) { wD.push(Math.abs(rW[rr]! - rW[rr - 4]!)); whD.push(Math.abs(rWh[rr]! - rWh[rr - 4]!)); }
  const isFray = medianOf(wD) / Math.max(0.5, unit) >= 0.16 || medianOf(whD) >= 2.0;

  const medBd = medianOf(bds), absBd = Math.abs(medBd), bSgn = Math.sign(medBd) || 1;
  const medFar = Math.abs(medianOf(fDs)), same = Math.max(fDs.filter((v) => v > 0.06).length, fDs.filter((v) => v < -0.06).length) / Math.max(1, fDs.length);
  if (!(isFray && medWh >= 205 && medRg >= 18 && posRg >= 0.72 && absBd >= 0.14) && ((medFar > 0.14 && same > 0.74) || medFar > 0.30)) return null;
  if (medFar > 0.44) return null;

  const hasShade = absBd >= 0.065 && oB.filter((vs) => vs.length >= 4 && bSgn * medianOf(vs) > 0.035).length >= 4;
  const hasPale = medWh >= clampNum(0.85 * p95, 172, 205) && medRg >= 7.5 && pL.length >= 20 && (medianOf(pL) + medianOf(pR)) * 0.5 > 2.2 && Math.min(medianOf(pL), medianOf(pR)) > 1.0
    && pL.filter((v) => v > 1).length >= pL.length * 0.54 && pR.filter((v) => v > 1).length >= pR.length * 0.54 && oP.filter((vs) => vs.length >= 4 && medianOf(vs) > 1.5).length >= 4;

  const lPr = lB.map((vs) => (vs.length >= 10 ? Math.abs(medianOf(vs)) : 0)), rPr = rB.map((vs) => (vs.length >= 10 ? Math.abs(medianOf(vs)) : 0));
  const decays = Math.max(...lPr.slice(0, Math.ceil(bBins * 0.45)), ...rPr.slice(0, Math.ceil(bBins * 0.45))) > Math.max(...lPr.slice(Math.floor(bBins * 0.78)), ...rPr.slice(Math.floor(bBins * 0.78))) + 1.4;

  const hasBand = (hasPale || (hasShade && (isFray || (absBd >= 0.20 && medWh >= 216 && medRg >= 12)))) && decays;
  if (!hasBand && !(active >= 7 && medWh >= 208 && medSt <= 28 && medRg >= 12 && posRg >= 0.80 && medFar < 0.08 && isFray)) return null;

  let parallel = 0;
  for (const sh of [-14, -10, 10, 14]) {
    let hits = 0, tot = 0;
    for (let rr = 4; rr < eff - 4; rr += 4) {
      const s = Math.min(span - 1, (r0 + i0 + rr) * step), p = smP[i0 + rr]! + Math.round(sh * unit);
      if (p < 6 || p >= room - 6) continue;
      tot += 1; const wh = at(white, s, p);
      if (wh > 160 && wh - Math.max(at(luma, s, p - 4), at(luma, s, p + 4)) > Math.max(10, medRg * 0.55)) hits += 1;
    }
    if (tot > 10 && hits / tot > 0.45) parallel += 1;
  }
  if (parallel >= 2) return null;

  const reachOf = (pr: readonly number[]) => { let end = Math.max(4, Math.ceil(medW * 0.6)); for (let b = 0; b < pr.length; b += 1) if (pr[b]! > 1.3) end = (b + 1) * bStep; return clampNum(end + 1.5 * unit, 6 * unit, 21 * unit); };
  const points: Point[] = [];
  for (let r = i0; r <= i1; r += Math.max(3, Math.round(5 * unit))) points.push(ptAt(r));
  if (!points.length || Math.hypot(points.at(-1)!.x - ePt.x, points.at(-1)!.y - ePt.y) > 1) points.push(ePt);

  return {
    points, halfWidth: Math.max(0.8 * unit, medW * 0.5), certainty: 0.96, among: 0.96, weighed: 0.96, isFold: true, isPlain: true, isFrayed: true,
    bandLeft: reachOf(lPr), bandRight: reachOf(rPr), bandKind: hasShade && hasPale ? 'mixed' : hasShade ? 'shade' : 'pale',
  };
}

export function findFolds(image: RestoreImage): FoundFold[] {
  const { width, height, data } = image;
  if (Math.min(width, height) < 120) return [];
  const unit = Math.max(width, height) / 1500, n = width * height;
  const luma = new Float32Array(n), white = new Float32Array(n), sat = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, lo = Math.min(r, g, b);
    luma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b; white[i] = lo; sat[i] = Math.max(r, g, b) - lo; hist[lo]! += 1;
  }
  let acc = 0, p95 = 235;
  for (let v = 0; v < 256; v += 1) if ((acc += hist[v]!) >= n * 0.95) { p95 = v; break; }
  const cands = [...searchAxis(luma, white, sat, width, height, true, unit), ...searchAxis(luma, white, sat, width, height, false, unit)].sort((a, b) => b.str - a.str);
  const folds: FoundFold[] = [];
  for (const c of cands) {
    const v = verifyCandidate(luma, white, sat, width, height, p95, c, unit);
    if (v && !folds.some((o) => v.points.filter((p) => o.points.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 32 * unit)).length >= v.points.length * 0.4)) folds.push(v);
  }
  return folds;
}
