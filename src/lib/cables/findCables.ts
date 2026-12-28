/**
 * Finds long thin cables, power lines, cords and hanging strings (1.5-24 px wide, or up to 49 px on
 * >= 2400 px photos, >= 1/20 of photo) and snaps hand-drawn strokes, reusing `snapPath` and `mark` helpers.
 */
import { shrunk } from '@/lib/hand/patch';
import { snapToLine } from '@/lib/hand/snapLine';
import { evenPoints, type HandPhoto, type HandPoint } from '@/lib/hand/snapPath';
import { ramp } from '@/lib/specks/mark';
import type { HealRect } from '@/tools/paint/healRect';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from './cableCertainty';
import { refineCableSides } from './cableSides';

export type CableImage = HandPhoto;
export type CablePoint = HandPoint;

export interface CableFind {
  readonly id: string; readonly points: readonly CablePoint[]; readonly widths: readonly number[];
  readonly width: number; readonly length: number; readonly score: number;
  readonly manual?: boolean; readonly gaps?: readonly (readonly [number, number])[];
}
export interface CableSearch { readonly finds: readonly CableFind[] }
export interface ManualCableChunkInput { readonly rect: HealRect; readonly data: Uint8Array; readonly points: readonly CablePoint[] }

export const MAX_CABLES = 64;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const medianOf = (v: readonly number[]): number => (v.length === 0 ? 0 : Float32Array.from(v).sort()[v.length >> 1]!);
const polyLen = (pts: readonly CablePoint[]): number => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);
function calmLine(points: readonly CablePoint[], closed: boolean, rounds: number): CablePoint[] {
  let line = [...points];
  for (let r = 0; r < rounds; r += 1) line = line.map((p, i) => {
    const a = line[i - 1] ?? (closed ? line.at(-1)! : null), b = line[i + 1] ?? (closed ? line[0]! : null);
    return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 } : p;
  });
  return line;
}

interface WorkImage { readonly w: number; readonly h: number; readonly shrink: number; readonly ch: readonly [Float32Array, Float32Array, Float32Array]; readonly opaque: Uint8Array }
interface RidgeField { readonly work: WorkImage; readonly nms: Float32Array; readonly raw: Float32Array; readonly nx: Float32Array; readonly ny: Float32Array; readonly hw: Float32Array; readonly sign: Int8Array }
type RawGap = [number, number, boolean?];
interface RawSegment { points: CablePoint[]; gaps: RawGap[]; sign: number; hw: number; meanResp: number; mean: readonly [number, number, number] }
interface EndInfo { readonly pt: CablePoint; readonly dx: number; readonly dy: number }
interface EvalCable { readonly find: CableFind; readonly angle: number; readonly mid: CablePoint; readonly straight: number; readonly bEnds: number; readonly medC: number; readonly pol: -1 | 0 | 1; readonly mean: readonly [number, number, number]; readonly sign?: number }

function endTangent(pts: readonly CablePoint[], atEnd: 0 | 1): EndInfo {
  const n = pts.length, span = Math.min(n - 1, Math.max(2, Math.round(n * 0.14)), 12);
  const a = atEnd === 0 ? pts[0]! : pts[n - 1]!, b = atEnd === 0 ? pts[span]! : pts[n - 1 - span]!, l = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  return { pt: a, dx: (a.x - b.x) / l, dy: (a.y - b.y) / l };
}

function hermiteAt(a: EndInfo, b: EndInfo, gap: number, t: number): { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number } {
  const t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = (t3 - 2 * t2 + t) * gap, h01 = -2 * t3 + 3 * t2, h11 = (t3 - t2) * gap;
  const d00 = 6 * t2 - 6 * t, d10 = (3 * t2 - 4 * t + 1) * gap, d11 = (3 * t2 - 2 * t) * gap;
  return {
    x: h00 * a.pt.x + h10 * a.dx + h01 * b.pt.x - h11 * b.dx,
    y: h00 * a.pt.y + h10 * a.dy + h01 * b.pt.y - h11 * b.dy,
    dx: d00 * (a.pt.x - b.pt.x) + d10 * a.dx - d11 * b.dx,
    dy: d00 * (a.pt.y - b.pt.y) + d10 * a.dy - d11 * b.dy,
  };
}

function distToPoly(p: CablePoint, pts: readonly CablePoint[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!, b = pts[i]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
  }
  return best;
}

const normalsOf = (pts: readonly CablePoint[]): CablePoint[] => pts.map((_, i) => {
  const a = pts[Math.max(0, i - 2)]!, b = pts[Math.min(pts.length - 1, i + 2)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
});

function buildRidgeField(image: CableImage): RidgeField {
  const { width, height, data } = image, shrink = Math.max(width, height) > 1200 ? Math.ceil(Math.max(width, height) / 1200) : 1;
  const w = Math.floor(width / shrink), h = Math.floor(height / shrink), n = w * h, inv = 1 / (shrink * shrink);
  const ch: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], opaque = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let dy = 0; dy < shrink; dy += 1) for (let dx = 0, q = ((y * shrink + dy) * width + x * shrink) * 4; dx < shrink; dx += 1, q += 4) { sr += data[q]!; sg += data[q + 1]!; sb += data[q + 2]!; sa += data[q + 3]!; }
    const p = y * w + x;
    if (sa * inv < 245) continue;
    const r = sr * inv, g = sg * inv, bl = sb * inv;
    opaque[p] = 1; ch[0][p] = 0.299 * r + 0.587 * g + 0.114 * bl; ch[1][p] = (r - g) * 0.7; ch[2][p] = (0.5 * (r + g) - bl) * 0.6;
  }

  const tmp = new Float32Array(n), colSum = new Float32Array(w), sm: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const blur = (inp: Float32Array, out: Float32Array, rad: number) => {
    const invW = 1 / (rad * 2 + 1);
    for (let y = 0; y < h; y += 1) {
      const r = y * w; let sum = inp[r]! * (rad + 1);
      for (let x = 1; x <= rad; x += 1) sum += inp[r + Math.min(w - 1, x)]!;
      for (let x = 0; x < w; x += 1) { tmp[r + x] = sum * invW; sum += inp[r + Math.min(w - 1, x + rad + 1)]! - inp[r + Math.max(0, x - rad)]!; }
    }
    for (let x = 0; x < w; x += 1) colSum[x] = tmp[x]! * (rad + 1);
    for (let y = 1; y <= rad; y += 1) { const r = Math.min(h - 1, y) * w; for (let x = 0; x < w; x += 1) colSum[x] = colSum[x]! + tmp[r + x]!; }
    for (let y = 0; y < h; y += 1) {
      const r = y * w, rAdd = Math.min(h - 1, y + rad + 1) * w, rSub = Math.max(0, y - rad) * w;
      for (let x = 0; x < w; x += 1) { const s = colSum[x]!; out[r + x] = s * invW; colSum[x] = s + tmp[rAdd + x]! - tmp[rSub + x]!; }
    }
  };
  const maxFx = w - 1.001, maxFy = h - 1.001;
  const bil = (pl: Float32Array, fx: number, fy: number) => {
    const x = fx < 0 ? 0 : fx > maxFx ? maxFx : fx, y = fy < 0 ? 0 : fy > maxFy ? maxFy : fy, x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0, p = y0 * w + x0;
    return (pl[p]! + (pl[p + 1]! - pl[p]!) * tx) * (1 - ty) + (pl[p + w]! + (pl[p + w + 1]! - pl[p + w]!) * tx) * ty;
  };
  const hOut = new Float64Array(5), vl = new Float64Array(3), vr = new Float64Array(3), fl = new Float64Array(3), fr = new Float64Array(3), f2 = new Float64Array(3);
  const evalHess = (pl: Float32Array, p: number, s: number, sr: number) => {
    const v0 = pl[p]!, dxx = pl[p + s]! - 2 * v0 + pl[p - s]!, dyy = pl[p + sr]! - 2 * v0 + pl[p - sr]!;
    const dxy = 0.25 * (pl[p + sr + s]! - pl[p + sr - s]! - pl[p - sr + s]! + pl[p - sr - s]!), tr = dxx + dyy, disc = Math.sqrt((dxx - dyy) * (dxx - dyy) + 4 * dxy * dxy);
    const lam1 = Math.abs(tr + disc) >= Math.abs(tr - disc) ? 0.5 * (tr + disc) : 0.5 * (tr - disc);
    hOut[0] = lam1; hOut[1] = tr - lam1; hOut[2] = dxx; hOut[3] = dyy; hOut[4] = dxy;
  };
  const diff3 = (out: Float64Array, c0: number, c1: number, c2: number, a0: Float32Array, a1: Float32Array, a2: Float32Array, fx: number, fy: number) => {
    const x = fx < 0 ? 0 : fx > maxFx ? maxFx : fx, y = fy < 0 ? 0 : fy > maxFy ? maxFy : fy, x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0, lp = y0 * w + x0;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    const d0 = c0 - (a0[lp]! * w00 + a0[lp + 1]! * w10 + a0[lp + w]! * w01 + a0[lp + w + 1]! * w11);
    const d1 = c1 - (a1[lp]! * w00 + a1[lp + 1]! * w10 + a1[lp + w]! * w01 + a1[lp + w + 1]! * w11);
    const d2 = c2 - (a2[lp]! * w00 + a2[lp + 1]! * w10 + a2[lp + w]! * w01 + a2[lp + w + 1]! * w11);
    out[0] = d0; out[1] = d1; out[2] = d2;
    return Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  };

  const sm0 = sm[0], sm1 = sm[1], sm2 = sm[2];
  const raw = new Float32Array(n), nxArr = new Float32Array(n), nyArr = new Float32Array(n), hw = new Float32Array(n), signArr = new Int8Array(n);
  const maxSigma = Math.max(2, 12.5 / shrink), minHess = shrink >= 4 ? 5.5 : shrink >= 3 ? 6.5 : 8.5, minC = shrink >= 4 ? 4.8 : shrink >= 3 ? 5.8 : 7.5;
  for (let sigma = 0.75; sigma <= maxSigma * 1.15; sigma = Math.max(sigma + 0.55, sigma * 1.65)) {
    for (let c = 0; c < 3; c += 1) {
      if (sigma < 1) {
        const src = ch[c]!, dst = sm[c]!;
        for (let y = 0; y < h; y += 1) for (let x = 0, r = y * w; x < w; x += 1) tmp[r + x] = 0.25 * src[r + (x > 0 ? x - 1 : 0)]! + 0.5 * src[r + x]! + 0.25 * src[r + (x + 1 < w ? x + 1 : w - 1)]!;
        for (let y = 0; y < h; y += 1) {
          const r = y * w, r0 = (y > 0 ? y - 1 : 0) * w, r2 = (y + 1 < h ? y + 1 : h - 1) * w;
          for (let x = 0; x < w; x += 1) dst[r + x] = 0.25 * tmp[r0 + x]! + 0.5 * tmp[r + x]! + 0.25 * tmp[r2 + x]!;
        }
      } else { blur(ch[c]!, sm[c]!, Math.max(1, Math.round(sigma * 0.9))); if (sigma >= 1.5) blur(sm[c]!, sm[c]!, Math.max(1, Math.round(sigma * 0.75))); }
    }
    const step = Math.max(1, Math.round(sigma * 0.95)), stepRow = step * w, sideD = Math.max(2, sigma * 2 + 1), farD = sideD + Math.max(2, sigma * 1.1), farD2 = farD + Math.max(2.6, sigma * 2.2), margin = Math.ceil(farD) + 1;
    const p0 = sigma >= 2 ? sm0 : ch[0], p1 = sigma >= 2 ? sm1 : ch[1], p2 = sigma >= 2 ? sm2 : ch[2];
    for (let y = margin; y < h - margin; y += 1) for (let x = margin, p = y * w + margin; x < w - margin; x += 1, p += 1) {
      if (!opaque[p]) continue;
      evalHess(sm0, p, step, stepRow);
      let lam1 = hOut[0]!, lam2 = hOut[1]!, dxx = hOut[2]!, dyy = hOut[3]!, dxy = hOut[4]!, bestMag = Math.abs(lam1), chSign = lam1 > 0 ? 1 : -1;
      if (bestMag < minHess * 2.2) {
        for (let c = 1; c <= 2; c += 1) {
          evalHess(c === 1 ? sm1 : sm2, p, step, stepRow);
          if (Math.abs(hOut[0]!) * 1.15 > bestMag) { lam1 = hOut[0]!; lam2 = hOut[1]!; dxx = hOut[2]!; dyy = hOut[3]!; dxy = hOut[4]!; bestMag = Math.abs(lam1) * 1.15; chSign = 2; }
        }
      }
      if (bestMag < minHess || Math.abs(lam2) > 0.46 * Math.abs(lam1)) continue;
      const vx = lam1 - dyy, vLen = Math.sqrt(vx * vx + dxy * dxy) || 1;
      const nx = Math.abs(dxy) > 1e-6 ? vx / vLen : Math.abs(dxx) >= Math.abs(dyy) ? 1 : 0, ny = Math.abs(dxy) > 1e-6 ? dxy / vLen : Math.abs(dxx) >= Math.abs(dyy) ? 0 : 1;
      const c0 = p0[p]!, c1 = p1[p]!, c2 = p2[p]!;
      const mL = diff3(vl, c0, c1, c2, p0, p1, p2, x - nx * sideD, y - ny * sideD);
      const mR = diff3(vr, c0, c1, c2, p0, p1, p2, x + nx * sideD, y + ny * sideD);
      const dot = vl[0]! * vr[0]! + vl[1]! * vr[1]! + vl[2]! * vr[2]!; if (dot <= 0) continue;
      const cos = dot / Math.max(1e-6, mL * mR); let resp = Math.min(mL, mR) * cos;
      if (cos < 0.35 || resp < minC) continue;
      let fmL = diff3(fl, c0, c1, c2, sm0, sm1, sm2, x - nx * farD, y - ny * farD);
      let fmR = diff3(fr, c0, c1, c2, sm0, sm1, sm2, x + nx * farD, y + ny * farD);
      if (sigma <= 1.8 && (fl[0]! * fr[0]! + fl[1]! * fr[1]! + fl[2]! * fr[2]! <= 0 || Math.min(fmL, fmR) < minC * 0.65)) {
        const fmL2 = diff3(f2, c0, c1, c2, sm0, sm1, sm2, x - nx * farD2, y - ny * farD2);
        if (f2[0]! * vl[0]! + f2[1]! * vl[1]! + f2[2]! * vl[2]! > 0 && fmL2 > fmL) { fl[0] = f2[0]!; fl[1] = f2[1]!; fl[2] = f2[2]!; fmL = fmL2; }
        const fmR2 = diff3(f2, c0, c1, c2, sm0, sm1, sm2, x + nx * farD2, y + ny * farD2);
        if (f2[0]! * vr[0]! + f2[1]! * vr[1]! + f2[2]! * vr[2]! > 0 && fmR2 > fmR) { fr[0] = f2[0]!; fr[1] = f2[1]!; fr[2] = f2[2]!; fmR = fmR2; }
      }
      if (fl[0]! * fr[0]! + fl[1]! * fr[1]! + fl[2]! * fr[2]! <= 0 || Math.min(fmL, fmR) < minC * 0.65) continue;
      const bd0 = fr[0]! - fl[0]!, bd1 = fr[1]! - fl[1]!, bd2 = fr[2]! - fl[2]!, bgD = Math.sqrt(bd0 * bd0 + bd1 * bd1 + bd2 * bd2);
      resp *= bgD <= resp * 0.7 ? 1 : Math.max(0.15, 1 - (bgD - resp * 0.7) / (resp * 1.4));
      if (resp < minC || (raw[p]! > 0 && resp <= raw[p]! * 1.05)) continue;
      raw[p] = resp; nxArr[p] = nx; nyArr[p] = ny; hw[p] = Math.max(0.5, sigma * 1.1);
      const lum = 0.5 * (vl[0]! + vr[0]!);
      signArr[p] = Math.abs(lum) >= resp * 0.45 ? (lum < 0 ? 1 : -1) : (chSign === 2 ? 2 : lum < 0 ? 1 : -1);
    }
    if (sigma >= maxSigma) break;
  }
  const nms = new Float32Array(n);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2, p = y * w + 2; x < w - 2; x += 1, p += 1) {
    const v = raw[p]!, s = Math.max(1, Math.min(2, hw[p]! * 0.6));
    if (v > 0 && v >= bil(raw, x + nxArr[p]! * s, y + nyArr[p]! * s) * 0.99 && v >= bil(raw, x - nxArr[p]! * s, y - nyArr[p]! * s) * 0.99) nms[p] = v;
  }
  return { work: { w, h, shrink, ch, opaque }, nms, raw, nx: nxArr, ny: nyArr, hw, sign: signArr };
}

function traceAndBridge(field: RidgeField): RawSegment[] {
  const { work: { w, h, shrink, ch }, nms, nx: nxA, ny: nyA, hw, sign } = field;
  const seedT = shrink >= 4 ? 9.5 : shrink >= 3 ? 11.5 : 15, followT = shrink >= 4 ? 5.2 : shrink >= 3 ? 6.5 : 8.5;
  const seeds: number[] = [];
  for (let p = 0; p < nms.length; p += 1) if (nms[p]! >= seedT) seeds.push(p);
  seeds.sort((a, b) => nms[b]! - nms[a]!);
  const visited = new Uint8Array(w * h), segments: RawSegment[] = [], minWorkLen = Math.max(10, Math.round(Math.max(w, h) * 0.016));
  const mark = (cx: number, cy: number, rad: number) => {
    const r = Math.max(1, Math.min(6, Math.round(rad)));
    for (let y = Math.max(0, Math.round(cy) - r); y <= Math.min(h - 1, Math.round(cy) + r); y += 1)
      for (let x = Math.max(0, Math.round(cx) - r); x <= Math.min(w - 1, Math.round(cx) + r); x += 1) visited[y * w + x] = 1;
  };
  for (const seed of seeds) {
    if (visited[seed]) continue;
    const sx = seed % w, sy = (seed - sx) / w, baseSign = sign[seed]!;
    const walk = (tx0: number, ty0: number): CablePoint[] => {
      const pts: CablePoint[] = []; let cx = sx, cy = sy, tx = tx0, ty = ty0, chw = hw[seed]!, gaps = 0;
      for (let it = 0; it < 3500; it += 1) {
        const stepD = Math.max(1.5, Math.min(3, chw * 0.9 + 1)), px = Math.round(cx + tx * stepD), py = Math.round(cy + ty * stepD);
        if (px < 2 || py < 2 || px >= w - 2 || py >= h - 2) break;
        const sr = Math.max(2, Math.min(4, Math.ceil(chw * 0.8 + 1))); let best = 0, bestP = -1, btx = tx, bty = ty;
        for (let yy = Math.max(2, py - sr); yy <= Math.min(h - 3, py + sr); yy += 1) for (let xx = Math.max(2, px - sr); xx <= Math.min(w - 3, px + sr); xx += 1) {
          const q = yy * w + xx;
          if (visited[q] || nms[q]! < followT || (baseSign !== 2 && sign[q]! !== 2 && sign[q]! !== baseSign)) continue;
          const mx = xx - cx, my = yy - cy, fwd = mx * tx + my * ty, lat = Math.abs(mx * -ty + my * tx);
          if (fwd < 0.8 || lat > Math.max(2, chw * 0.9 + 1) || hw[q]! > chw * 2.1 + 1.2 || chw > hw[q]! * 2.1 + 1.2) continue;
          let qtx = -nyA[q]!, qty = nxA[q]!, al = qtx * tx + qty * ty;
          if (al < 0) { qtx = -qtx; qty = -qty; al = -al; }
          const sc = al >= 0.8 ? nms[q]! * al / (1 + 0.35 * lat + 0.1 * Math.abs(fwd - stepD)) : 0;
          if (sc > best) { best = sc; bestP = q; btx = qtx; bty = qty; }
        }
        if (bestP >= 0) {
          const bx = bestP % w, by = (bestP - bx) / w, ml = Math.hypot(bx - cx, by - cy) || 1;
          const ntx = tx * 0.45 + btx * 0.35 + ((bx - cx) / ml) * 0.2, nty = ty * 0.45 + bty * 0.35 + ((by - cy) / ml) * 0.2, tl = Math.hypot(ntx, nty) || 1;
          tx = ntx / tl; ty = nty / tl; chw = chw * 0.75 + hw[bestP]! * 0.25; cx = bx; cy = by; gaps = 0; pts.push({ x: cx, y: cy }); mark(cx, cy, Math.max(1.5, chw * 1.15));
        } else { if (++gaps > 2) break; cx += tx * stepD; cy += ty * stepD; }
      }
      return pts;
    };
    mark(sx, sy, Math.max(1.5, hw[seed]! * 1.15));
    const tx0 = -nyA[seed]!, ty0 = nxA[seed]!, full = [...walk(-tx0, -ty0).reverse(), { x: sx, y: sy }, ...walk(tx0, ty0)];
    if (full.length < 4 || polyLen(full) < minWorkLen) continue;
    let sr = 0, s0 = 0, s1 = 0, s2 = 0;
    const hws = full.map((pt) => { const p = Math.max(0, Math.min(h - 1, Math.round(pt.y))) * w + Math.max(0, Math.min(w - 1, Math.round(pt.x))); sr += field.raw[p]!; s0 += ch[0][p]!; s1 += ch[1][p]!; s2 += ch[2][p]!; return hw[p]!; });
    segments.push({ points: full, gaps: [], sign: baseSign, hw: medianOf(hws), meanResp: sr / full.length, mean: [s0 / full.length, s1 / full.length, s2 / full.length] });
  }

  const maxGap = Math.max(32, Math.min(260, Math.round(Math.min(w, h) * 0.24)));
  const longMaxGap = Math.max(maxGap, Math.min(400, Math.round(Math.min(w, h) * 0.45)));
  const { opaque } = field.work;
  // Long bridges (> 24% short side) only join when the cable itself is actually seen along the bridge,
  // so a head or foreground object hiding the cable stays unjoined.
  const bridgeSeen = (ti: EndInfo, tj: EndInfo, gap: number, si: RawSegment, sj: RawSegment): boolean => {
    const steps = Math.max(4, Math.round(gap / 2)), bhw = 0.5 * (si.hw + sj.hw), sideD = Math.max(2, bhw * 1.8 + 1.2);
    const m0 = 0.5 * (si.mean[0] + sj.mean[0]), m1 = 0.5 * (si.mean[1] + sj.mean[1]), m2 = 0.5 * (si.mean[2] + sj.mean[2]);
    const bSign = si.sign !== 2 ? si.sign : sj.sign, minC = shrink >= 4 ? 7.5 : shrink >= 3 ? 9 : 10, maxCd = bhw <= 1 ? 45 : 35;
    let hits = 0, valid = 0;
    for (let k = 1; k < steps; k += 1) {
      const { x: bx, y: by, dx, dy } = hermiteAt(ti, tj, gap, k / steps);
      if (bx < 2 || by < 2 || bx >= w - 2 || by >= h - 2) continue;
      const dl = Math.hypot(dx, dy) || 1, nx = -dy / dl, ny = dx / dl;
      valid += 1;
      for (let o = -3; o <= 3; o += 1) {
        const cx = bx + nx * o, cy = by + ny * o, x = Math.round(cx), y = Math.round(cy);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const q = y * w + x; if (!opaque[q]) continue;
        const c0 = ch[0][q]!, c1 = ch[1][q]!, c2 = ch[2][q]!;
        if (Math.hypot(c0 - m0, c1 - m1, c2 - m2) > maxCd) continue;
        const lx = Math.round(cx - nx * sideD), ly = Math.round(cy - ny * sideD), rx = Math.round(cx + nx * sideD), ry = Math.round(cy + ny * sideD);
        if (lx < 0 || ly < 0 || lx >= w || ly >= h || rx < 0 || ry < 0 || rx >= w || ry >= h) continue;
        const ql = ly * w + lx, qr = ry * w + rx; if (!opaque[ql] || !opaque[qr]) continue;
        const ok = bSign !== 2
          ? bSign * (ch[0][ql]! - c0) >= minC && bSign * (ch[0][qr]! - c0) >= minC
          : twoSided(c0, c1, c2, [ch[0][ql]!, ch[1][ql]!, ch[2][ql]!], [ch[0][qr]!, ch[1][qr]!, ch[2][qr]!]) >= minC;
        if (ok) { hits += 1; break; }
      }
    }
    return valid >= 4 && hits / valid >= 0.35;
  };
  const ranked = segments.map((seg) => ({ seg, len: polyLen(seg.points) })).sort((a, b) => b.len * b.seg.meanResp - a.len * a.seg.meanResp).slice(0, 180);
  const active: (RawSegment | null)[] = ranked.map((r) => ({ ...r.seg, points: [...r.seg.points], gaps: [] })), lengths = ranked.map((r) => r.len), gapSums = ranked.map(() => 0);
  const ends: ([EndInfo, EndInfo] | null)[] = active.map((s) => [endTangent(s!.points, 0), endTangent(s!.points, 1)]);
  const nAct = active.length, seenCache = new Map<number, boolean>();
  for (let round = 0; round < 64; round += 1) {
    let bestCost = Infinity, bestPair: { i: number; j: number; eI: 0 | 1; eJ: 0 | 1; isLong: boolean } | null = null;
    for (let i = 0; i < nAct; i += 1) {
      const si = active[i], ei = ends[i]; if (!si || !ei) continue;
      for (let j = i + 1; j < nAct; j += 1) {
        const sj = active[j], ej = ends[j];
        if (!sj || !ej || (si.sign !== 2 && sj.sign !== 2 && si.sign !== sj.sign) || Math.max(si.hw, sj.hw) / Math.max(0.4, Math.min(si.hw, sj.hw)) > 1.8) continue;
        const colSq = (si.mean[0] - sj.mean[0]) ** 2 + (si.mean[1] - sj.mean[1]) ** 2 + (si.mean[2] - sj.mean[2]) ** 2; if (colSq > 3600) continue;
        for (const eI of [0, 1] as const) for (const eJ of [0, 1] as const) {
          const ti = ei[eI], tj = ej[eJ], gx = tj.pt.x - ti.pt.x, gy = tj.pt.y - ti.pt.y, gap = Math.hypot(gx, gy);
          if (gap < 2 || gap > longMaxGap || gap > (lengths[i]! + lengths[j]!) * 1.1) continue;
          const isLong = gap > maxGap;
          if (isLong) {
            // Keep merged gap ratio under evaluateCandidate's 0.32 limit so a long merge never discards valid halves.
            const newCnt = si.gaps.length + sj.gaps.length + 1, newGap = gapSums[i]! + gapSums[j]! + gap, newLen = lengths[i]! + lengths[j]! + gap;
            if (lengths[i]! < gap * 0.4 || lengths[j]! < gap * 0.4 || newCnt >= 5 || newGap > newLen * (newCnt >= 4 ? 0.13 : 0.31)) continue;
          }
          const alI = (ti.dx * gx + ti.dy * gy) / gap, alJ = -(tj.dx * gx + tj.dy * gy) / gap, minAl = isLong ? 0.97 : gap > 90 ? 0.93 : 0.89;
          if (alI < minAl || alJ < minAl || ti.dx * -tj.dx + ti.dy * -tj.dy < 0.84) continue;
          if (isLong) {
            const key = ((i * nAct + j) << 2) | (eI << 1) | eJ;
            let seen = seenCache.get(key);
            if (seen === undefined) { seen = bridgeSeen(ti, tj, gap, si, sj); seenCache.set(key, seen); }
            if (!seen) continue;
          } else if (gap > 16) {
            const st = Math.max(6, Math.round(gap / 4)); let mv = 0, p0 = 0, p1 = 0, p2 = 0;
            for (let k = 0; k <= st; k += 1) {
              const p = Math.max(0, Math.min(h - 1, Math.round(ti.pt.y + gy * (k / st)))) * w + Math.max(0, Math.min(w - 1, Math.round(ti.pt.x + gx * (k / st))));
              if (k > 0) mv = Math.max(mv, (ch[0][p]! - p0) ** 2 + (ch[1][p]! - p1) ** 2 + (ch[2][p]! - p2) ** 2);
              p0 = ch[0][p]!; p1 = ch[1][p]!; p2 = ch[2][p]!;
            }
            if (mv < 64) continue;
          }
          // Long bridges already proved the cable via bridgeSeen, so omit the extra 0.2*gap penalty that lets crooked eyebrow detours win on 24 MP portraits.
          const cost = gap * ((isLong ? 2.0 : 2.2) - alI - alJ) + 0.08 * gap + 0.18 * Math.sqrt(colSq);
          if (cost < bestCost) { bestCost = cost; bestPair = { i, j, eI, eJ, isLong }; }
        }
      }
    }
    if (!bestPair) break;
    const { i, j, eI, eJ, isLong } = bestPair, si = active[i]!, sj = active[j]!, ptsI = eI === 1 ? si.points : [...si.points].reverse(), ptsJ = eJ === 0 ? sj.points : [...sj.points].reverse();
    const p0 = ptsI.at(-1)!, p1 = ptsJ[0]!, t0 = endTangent(ptsI, 1), t1 = endTangent(ptsJ, 0), gap = Math.hypot(p1.x - p0.x, p1.y - p0.y), steps = Math.max(2, Math.round(gap / 2.5));
    const bridge = Array.from({ length: steps - 1 }, (_, k) => { const { x, y } = hermiteAt(t0, t1, gap, (k + 1) / steps); return { x, y }; });
    const lenI = lengths[i]!, lenJ = lengths[j]!, bSpan = polyLen([p0, ...bridge, p1]), wi = lenI / Math.max(1, lenI + lenJ), revG = (gs: RawGap[], L: number): RawGap[] => [...gs].reverse().map(([a, b, lg]) => [Math.max(0, L - b), Math.max(0, L - a), lg]);
    const pts = [...ptsI, ...bridge, ...ptsJ];
    active[i] = { points: pts, gaps: [...(eI === 1 ? si.gaps : revG(si.gaps, lenI)), [lenI, lenI + bSpan, isLong], ...(eJ === 0 ? sj.gaps : revG(sj.gaps, lenJ)).map(([a, b, lg]): RawGap => [a + lenI + bSpan, b + lenI + bSpan, lg])], sign: si.sign === 2 ? sj.sign : si.sign, hw: si.hw * wi + sj.hw * (1 - wi), meanResp: si.meanResp * wi + sj.meanResp * (1 - wi), mean: [si.mean[0] * wi + sj.mean[0] * (1 - wi), si.mean[1] * wi + sj.mean[1] * (1 - wi), si.mean[2] * wi + sj.mean[2] * (1 - wi)] };
    lengths[i] = lenI + lenJ + bSpan; gapSums[i] = gapSums[i]! + gapSums[j]! + bSpan; ends[i] = [endTangent(pts, 0), endTangent(pts, 1)]; active[j] = null; ends[j] = null;
    for (const k of seenCache.keys()) { const p = k >> 2, a = Math.floor(p / nAct), b = p % nAct; if (a === i || b === i || a === j || b === j) seenCache.delete(k); }
  }
  return active.filter((s): s is RawSegment => s !== null);
}

function fullLab(image: CableImage, fx: number, fy: number): readonly [number, number, number, boolean] {
  const x = Math.round(fx), y = Math.round(fy);
  if (x < 0 || y < 0 || x >= image.width || y >= image.height || image.data[(y * image.width + x) * 4 + 3]! < 245) return [0, 0, 0, false];
  const q = (y * image.width + x) * 4, r = image.data[q]!, g = image.data[q + 1]!, b = image.data[q + 2]!;
  return [0.299 * r + 0.587 * g + 0.114 * b, (r - g) * 0.7, (0.5 * (r + g) - b) * 0.6, true];
}
function sideLab(image: CableImage, x: number, y: number, nx: number, ny: number, dists: readonly number[]): readonly [number, number, number, number] {
  const ls: number[] = [], as: number[] = [], bs: number[] = [];
  for (const d of dists) { const p = fullLab(image, x + nx * d, y + ny * d); if (p[3]) { ls.push(p[0]); as.push(p[1]); bs.push(p[2]); } }
  return [medianOf(ls), medianOf(as), medianOf(bs), ls.length];
}
function twoSided(cL: number, cA: number, cB: number, bl: readonly [number, number, number, number?], br: readonly [number, number, number, number?]): number {
  const vl0 = cL - bl[0], vl1 = cA - bl[1], vl2 = cB - bl[2], vr0 = cL - br[0], vr1 = cA - br[1], vr2 = cB - br[2], dot = vl0 * vr0 + vl1 * vr1 + vl2 * vr2;
  return dot <= 0 ? 0 : Math.min(Math.hypot(vl0, vl1, vl2), Math.hypot(vr0, vr1, vr2)) * (dot / Math.max(1e-6, Math.hypot(vl0, vl1, vl2) * Math.hypot(vr0, vr1, vr2)));
}
function probeLine(image: CableImage, cx: number, cy: number, nx: number, ny: number, side: number) {
  const [l, a, b, ok] = fullLab(image, cx, cy); if (!ok) return { c: 0, one: 0, l: 0, a: 0, b: 0, dlL: 0, dlR: 0, ok: false };
  const ds = [side, side + Math.max(2, side * 0.35), side + 2 * Math.max(2, side * 0.35)], bl = sideLab(image, cx, cy, -nx, -ny, ds), br = sideLab(image, cx, cy, nx, ny, ds);
  const one = bl[3] > 0 && br[3] > 0 ? Math.max(Math.hypot(l - bl[0], a - bl[1], b - bl[2]), Math.hypot(l - br[0], a - br[1], b - br[2])) : 0;
  return { c: bl[3] > 0 && br[3] > 0 ? twoSided(l, a, b, bl, br) : 0, one, l, a, b, dlL: bl[3] > 0 ? l - bl[0] : 0, dlR: br[3] > 0 ? l - br[0] : 0, ok: true };
}
function mergeGaps(raw: readonly (readonly [number, number])[], total: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of raw.map(([u, v]): [number, number] => [Math.max(0, Math.min(total, u)), Math.max(0, Math.min(total, v))]).filter(([u, v]) => v - u >= 4).sort((x, y) => x[0] - y[0])) {
    const prev = out.at(-1); if (prev && a <= prev[1] + 6) prev[1] = Math.max(prev[1], b); else out.push([a, b]);
  }
  return out;
}

function refineAndExtend(image: CableImage, rough: readonly CablePoint[], estW: number, shrink: number) {
  const st = evenPoints(rough, Math.max(4, Math.round(polyLen(rough) / 140)), false), side = Math.max(4, estW * 0.8 + 3), reach = Math.max(4, Math.min(18, Math.ceil(shrink * 2.2 + 2)));
  let pts: CablePoint[] = [...rough];
  if (st.length >= 4) {
    const nms = normalsOf(st), offs = st.map((p, i) => {
      let best = 0, bo = 0;
      for (let o = -reach; o <= reach; o += 1) { const v = probeLine(image, p.x + nms[i]!.x * o, p.y + nms[i]!.y * o, nms[i]!.x, nms[i]!.y, side).c * (1 - 0.14 * (o / reach) ** 2); if (v > best) { best = v; bo = o; } }
      return best >= 8 ? bo : 0;
    });
    pts = calmLine(st.map((p, i) => { const o = medianOf(offs.slice(Math.max(0, i - 2), i + 3)); return { x: Math.max(0, Math.min(image.width - 1, p.x + nms[i]!.x * o)), y: Math.max(0, Math.min(image.height - 1, p.y + nms[i]!.y * o)) }; }), false, 2);
  }
  const refinedLen = polyLen(pts), maxReach = Math.max(24, Math.ceil(shrink * 14), Math.round(estW * 3));
  let prepended = 0;
  for (const atEnd of [0, 1] as const) {
    const { pt, dx, dy } = endTangent(pts, atEnd), nx = -dy, ny = dx;
    const refs = Array.from({ length: Math.min(pts.length - 1, 8) }, (_, k) => { const rp = atEnd === 0 ? pts[k + 1]! : pts[pts.length - 2 - k]!; return probeLine(image, rp.x, rp.y, nx, ny, side); }).filter((p) => p.ok && p.c >= 10);
    if (refs.length < 2) continue;
    const rL = medianOf(refs.map((r) => r.l)), rA = medianOf(refs.map((r) => r.a)), rB = medianOf(refs.map((r) => r.b)), rC = medianOf(refs.map((r) => r.c));
    const maxCD = Math.max(28, rC * 0.68), minC = Math.max(8, rC * 0.28), latLim = Math.min(3, Math.max(1, Math.round(estW * 0.35)));
    let cx = pt.x, cy = pt.y, misses = 0, lastGood = -1; const added: CablePoint[] = [];
    for (let d = 2; d <= maxReach; d += 2) {
      const px = cx + dx * 2, py = cy + dy * 2; if (px < 0 || py < 0 || px > image.width - 1 || py > image.height - 1) break;
      let bestOff = 0, bestS = -1;
      for (let o = -latLim; o <= latLim; o += 1) {
        const pr = probeLine(image, px + nx * o, py + ny * o, nx, ny, side), cd = Math.hypot(pr.l - rL, pr.a - rA, pr.b - rB);
        if (pr.ok && pr.c >= minC && cd <= maxCD && pr.c - cd * 0.35 - Math.abs(o) * 1.5 > bestS) { bestS = pr.c - cd * 0.35 - Math.abs(o) * 1.5; bestOff = o; }
      }
      if (bestS >= 0) { cx = px + nx * bestOff; cy = py + ny * bestOff; added.push({ x: cx, y: cy }); lastGood = added.length - 1; misses = 0; }
      else { cx = px; cy = py; added.push({ x: cx, y: cy }); if (++misses > 2) break; }
    }
    if (lastGood < 0) continue;
    const ver = added.slice(0, lastGood + 1), last = ver.at(-1)!;
    const de = Math.min(dx < -0.15 ? last.x / -dx : Infinity, dx > 0.15 ? (image.width - 1 - last.x) / dx : Infinity, dy < -0.15 ? last.y / -dy : Infinity, dy > 0.15 ? (image.height - 1 - last.y) / dy : Infinity);
    if (de > 0.5 && de <= Math.max(4, Math.ceil(estW * 0.5))) ver.push({ x: Math.max(0, Math.min(image.width - 1, last.x + dx * de)), y: Math.max(0, Math.min(image.height - 1, last.y + dy * de)) });
    if (atEnd === 0) { const rev = ver.reverse(); prepended = polyLen([...rev, pts[0]!]); pts.unshift(...rev); } else pts.push(...ver);
  }
  return { points: pts, refinedLen, prepended };
}

function refineGaps(image: CableImage, pts: CablePoint[], rawGaps: readonly RawGap[], medW: number, medC: number, mean: readonly [number, number, number], shrink: number, pol: -1 | 0 | 1): [number, number][] {
  const n = pts.length; if (n < 3) return [];
  const cum = new Float64Array(n);
  const recomputeCum = () => { cum[0] = 0; for (let i = 1; i < n; i += 1) cum[i] = cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y); };
  const locate = (d: number): readonly [number, number] => {
    const tgt = Math.max(0, Math.min(cum[n - 1]!, d)); let lo = 0, hi = n - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid]! <= tgt) lo = mid; else hi = mid; }
    return [lo, cum[hi]! > cum[lo]! ? (tgt - cum[lo]!) / (cum[hi]! - cum[lo]!) : 0];
  };
  recomputeCum();
  const side = Math.max(3.5, medW * 0.65 + 3), maxCD = Math.max(28, medC * 0.68), minC = Math.max(10, medC * 0.3), margin = Math.max(16, Math.round(medW * 1.4));
  const ownTol = Math.max(6, medC * 0.12), span = medW * 0.35, minGap = medW * 2, oneCD = Math.max(18, medC * 0.38);
  const trackCD = Math.min(maxCD, Math.max(24, medC * 0.45)), trackOneCD = Math.min(oneCD, 30);
  const polTwo = (dlL: number, dlR: number) => pol === 0 || (pol * dlL >= -2 && pol * dlR >= -2 && pol * (dlL + dlR) >= minC * 0.5);
  const polOne = (dlL: number, dlR: number) => pol === 0 || Math.max(pol * dlL, pol * dlR) >= minC * 0.4;
  let gapsNow: readonly RawGap[] = rawGaps;
  let longRanges = mergeGaps(rawGaps.filter((g) => g[2]).map(([a, b]): [number, number] => [a, b]), cum[n - 1]!);
  if (longRanges.length > 0) {
    // Save fractional vertex positions so all gap bounds remap accurately after vertices move.
    const gapParams = rawGaps.map(([a, b, lg]) => [locate(a), locate(b), lg] as const);
    const reach = Math.max(6, Math.min(18, Math.round(shrink * 3))), S = reach * 2 + 1, maxStep = 2;
    const origPts = [...pts], nms = normalsOf(origPts);
    for (const [g0, g1] of longRanges) {
      const lo = g0 - margin, hi = g1 + margin, idxs: number[] = [];
      for (let i = 1; i < n - 1; i += 1) if (cum[i]! >= lo && cum[i]! <= hi) idxs.push(i);
      const M = idxs.length; if (M === 0) continue;
      const back = new Uint8Array(M * S);
      let prev = new Float64Array(S), cur = new Float64Array(S);
      for (let k = 0; k < M; k += 1) {
        const i = idxs[k]!, p = origPts[i]!, nm = nms[i]!, endAnchor = k === 0 || k === M - 1;
        for (let s = 0; s < S; s += 1) {
          const o = s - reach, pr = probeLine(image, p.x + nm.x * o, p.y + nm.y * o, nm.x, nm.y, side);
          let sc = 0;
          if (pr.ok) {
            const cd = Math.hypot(pr.l - mean[0], pr.a - mean[1], pr.b - mean[2]);
            if (pr.c >= minC && cd <= trackCD && polTwo(pr.dlL, pr.dlR)) sc = 20 + Math.min(60, pr.c) - cd * 0.5;
            else if (pr.one >= minC && cd <= trackOneCD && polOne(pr.dlL, pr.dlR)) sc = 10 + Math.min(30, pr.one * 0.4) - cd * 0.5;
          }
          sc -= 0.35 * Math.abs(o) + (endAnchor ? 6 * o * o : 0);
          if (k === 0) { cur[s] = sc; continue; }
          let best = -Infinity, bs = s;
          for (let ps = Math.max(0, s - maxStep); ps <= Math.min(S - 1, s + maxStep); ps += 1) {
            const d = s - ps, v = prev[ps]! - 2.5 * d * d;
            if (v > best) { best = v; bs = ps; }
          }
          cur[s] = best + sc; back[k * S + s] = bs;
        }
        const tmp = prev; prev = cur; cur = tmp;
      }
      let bestS = reach;
      for (let s = 0; s < S; s += 1) if (prev[s]! > prev[bestS]!) bestS = s;
      const offs = new Array<number>(M);
      for (let k = M - 1; k >= 0; k -= 1) { offs[k] = bestS - reach; if (k > 0) bestS = back[k * S + bestS]!; }
      let anyMoved = false;
      for (let k = 0; k < M; k += 1) {
        const i = idxs[k]!, p = origPts[i]!, nm = nms[i]!, o = medianOf(offs.slice(Math.max(0, k - 2), k + 3));
        if (o !== 0) {
          pts[i] = { x: Math.max(0, Math.min(image.width - 1, p.x + nm.x * o)), y: Math.max(0, Math.min(image.height - 1, p.y + nm.y * o)) };
          anyMoved = true;
        }
      }
      if (anyMoved) {
        const s0 = Math.max(0, idxs[0]! - 2), s1 = Math.min(n - 1, idxs.at(-1)! + 2), smoothed = calmLine(pts.slice(s0, s1 + 1), false, 2);
        for (let k = 1; k < smoothed.length - 1; k += 1) pts[s0 + k] = smoothed[k]!;
      }
    }
    recomputeCum();
    const atParam = ([lo, t]: readonly [number, number]) => cum[lo]! + (cum[Math.min(n - 1, lo + 1)]! - cum[lo]!) * t;
    gapsNow = gapParams.map(([p0, p1, lg]): RawGap => [atParam(p0), atParam(p1), lg]);
    longRanges = mergeGaps(gapsNow.filter((g) => g[2]).map(([a, b]): [number, number] => [a, b]), cum[n - 1]!);
  }
  const total = cum[n - 1]!;
  const hitAt = (dist: number, strictPol: boolean) => {
    const [lo, t] = locate(dist), hi = Math.min(n - 1, lo + 1);
    const x = pts[lo]!.x + (pts[hi]!.x - pts[lo]!.x) * t, y = pts[lo]!.y + (pts[hi]!.y - pts[lo]!.y) * t;
    const ta = pts[Math.max(0, lo - 1)]!, tb = pts[Math.min(n - 1, hi + 1)]!, l = Math.hypot(tb.x - ta.x, tb.y - ta.y) || 1, nx = -(tb.y - ta.y) / l, ny = (tb.x - ta.x) / l;
    for (let o = -2; o <= 2; o += 1) {
      const cx = x + nx * o, cy = y + ny * o, pr = probeLine(image, cx, cy, nx, ny, side);
      if (!pr.ok) continue;
      const cd = Math.hypot(pr.l - mean[0], pr.a - mean[1], pr.b - mean[2]);
      if ((pr.c >= minC && cd <= maxCD && (!strictPol || polTwo(pr.dlL, pr.dlR))) || (pr.one >= minC && cd <= oneCD && (!strictPol || polOne(pr.dlL, pr.dlR)))) return true;
      if (cd <= ownTol) {
        const sL = fullLab(image, cx - nx * span, cy - ny * span), sR = fullLab(image, cx + nx * span, cy + ny * span);
        if (sL[3] && sR[3]
          && Math.hypot(sL[0] - mean[0], sL[1] - mean[1], sL[2] - mean[2]) <= ownTol
          && Math.hypot(sR[0] - mean[0], sR[1] - mean[1], sR[2] - mean[2]) <= ownTol) return true;
      }
    }
    return false;
  };
  const isLongRange = (g0: number, g1: number) => longRanges.some(([a, b]) => g0 <= b + 6 && g1 >= a - 6);
  return mergeGaps(mergeGaps(gapsNow.map(([a, b]): [number, number] => [a, b]), total).flatMap(([g0, g1]): [number, number][] => {
    const isLong = isLongRange(g0, g1);
    const lo = Math.max(0, g0 - margin), hi = Math.min(total, g1 + margin), cnt = Math.max(2, Math.floor((hi - lo) / 2) + 1), pres = Uint8Array.from({ length: cnt }, (_, k) => (hitAt(lo + k * 2, isLong) ? 1 : 0));
    if (isLong) {
      const runs: [number, number][] = [];
      for (let k = 0; k < cnt; k += 1) {
        if (pres[k]) continue;
        const s = k; while (k + 1 < cnt && !pres[k + 1]) k += 1;
        const a = Math.max(0, lo + s * 2 - 1), b = Math.min(total, lo + k * 2 + 1);
        if (b >= g0 - 4 && a <= g1 + 4) runs.push([a, b]);
      }
      return runs;
    }
    let f = -1, l = -1; const m = Math.floor((0.5 * (g0 + g1) - lo) / 2);
    for (let k = Math.max(0, m); k >= 0; k -= 1) { if (!pres[k]) f = k; else if (f >= 0) break; }
    for (let k = Math.max(0, m); k < cnt; k += 1) { if (!pres[k]) l = k; else if (l >= 0) break; }
    if (f < 0 || l < 0) for (let k = 0; k < cnt; k += 1) if (lo + k * 2 >= g0 - 4 && lo + k * 2 <= g1 + 4 && !pres[k]) { if (f < 0) f = k; l = k; }
    return f >= 0 && l >= f ? [[Math.max(0, lo + f * 2 - 1), Math.min(total, lo + l * 2 + 1)]] : [];
  }), total).filter(([a, b]) => b - a >= minGap);
}

function evaluateCandidate(image: CableImage, field: RidgeField, seg: RawSegment, index: number): RefinedCandidate | null {
  const { width: W, height: H } = image, { shrink } = field.work, maxDim = Math.max(W, H), minLen = Math.max(40, maxDim * 0.05);
  const fullRough = seg.points.map((p) => ({ x: (p.x + 0.5) * shrink, y: (p.y + 0.5) * shrink }));
  if (polyLen(fullRough) < minLen * 0.78) return null;
  const estW = Math.max(2, Math.min(24, seg.hw * 2 * shrink)), workLen = polyLen(seg.points);
  const { points: pts, refinedLen, prepended } = refineAndExtend(image, fullRough, estW, shrink), length = polyLen(pts);
  if (length < minLen) return null;

  const sGap = workLen > 0 ? refinedLen / workLen : shrink, rawGaps: RawGap[] = seg.gaps.map(([a, b, lg]) => [a * sGap + prepended, b * sGap + prepended, lg]);
  const totGap = rawGaps.reduce((s, [a, b]) => s + Math.max(0, b - a), 0);
  if (rawGaps.length >= 5 || (rawGaps.length >= 4 && totGap > length * 0.14) || totGap > length * 0.32) return null;

  const evalCable = scorePolyline(image, field, pts, rawGaps, estW, seg.sign, index);
  if (evalCable) return { eval: evalCable, sign: seg.sign, ...refineCableSides(image, evalCable.find) };
  // An interior pale round cable's single shaded rim fails initial scoring because its opposite rim looks like parallel clutter.
  if (estW < 10) {
    const outPts = calmLine(evenPoints(pts, Math.max(6, Math.min(24, length / 90)), false), false, 2);
    const rough: CableFind = { id: `cable-${index}`, points: outPts, widths: outPts.map(() => estW), width: estW, length: Math.round(polyLen(outPts)), score: 0.4 };
    const res = refineCableSides(image, rough);
    if (res.paired) return { eval: null, sign: seg.sign, ...res };
  }
  return null;
}

function scorePolyline(
  image: CableImage, field: RidgeField, pts: readonly CablePoint[], rawGaps: readonly RawGap[],
  estW: number, segSign: number, index: number,
  rescore?: { readonly paired: boolean; readonly gaps?: readonly (readonly [number, number])[] },
): EvalCable | null {
  const { width: W, height: H } = image, { shrink } = field.work, maxDim = Math.max(W, H), minLen = Math.max(40, maxDim * 0.05);
  const length = polyLen(pts);
  if (length < minLen) return null;

  const st = evenPoints(pts, Math.max(4, Math.round(length / 84)), false), n = st.length; if (n < 6) return null;
  const sDist = new Float64Array(n), nms = normalsOf(st);
  for (let i = 1; i < n; i += 1) sDist[i] = sDist[i - 1]! + Math.hypot(st[i]!.x - st[i - 1]!.x, st[i]!.y - st[i - 1]!.y);

  const mW: number[] = [], cArr: number[] = [], rcArr: number[] = [], symA: number[] = [], wSymA: number[] = [], shA: number[] = [];
  const eSymA: number[] = [], dipA: number[] = [], bgPA: number[] = [], bgAnyA: number[] = [], pkA: number[] = [], spA: number[] = [], lLs: number[] = [], lAs: number[] = [], lBs: number[] = [], bgLs: number[] = [];
  let clean = 0, strong = 0, valid = 0, parSum = 0, anyParSum = 0;

  const half = Math.max(1.5, estW * 0.5), nearD = [0, 1, 2, 3, 4].map((k) => half + Math.max(3, estW * 0.45) + (Math.max(8, estW * 1.4) * k) / 4);
  // Allow edge scan to cross a 24 px shaded cable even when the peak contrast sits near one rim.
  const wideD = [0, 1, 2, 3, 4].map((k) => Math.max(22, Math.min(64, estW * 3.8 + 14)) * (0.55 + 0.2 * k)), pkSearch = Math.min(3, Math.max(1, Math.round(half * 0.5))), maxScan = Math.min(26, Math.ceil(estW * 1.4 + 4));
  const rimScan = rescore?.paired ? Math.ceil(half) + 1 : 0;

  for (let i = 1; i < n - 1; i += 1) {
    if (rawGaps.some(([a, b]) => sDist[i]! >= a - 2 && sDist[i]! <= b + 2) || !fullLab(image, st[i]!.x, st[i]!.y)[3]) continue;
    valid += 1;
    const p = st[i]!, nm = nms[i]!, bl = sideLab(image, p.x, p.y, -nm.x, -nm.y, nearD), br = sideLab(image, p.x, p.y, nm.x, nm.y, nearD);
    if (bl[3] < 2 || br[3] < 2) continue;
    let bL = 0, bA = 0, bB = 0, bC = -1, bOffL = 0, bOffR = 0;
    for (let o = -pkSearch; o <= pkSearch; o += 1) { const cp = fullLab(image, p.x + nm.x * o, p.y + nm.y * o); if (cp[3]) { const v = twoSided(cp[0], cp[1], cp[2], bl, br); if (v > bC) { bC = v; bL = cp[0]; bA = cp[1]; bB = cp[2]; bOffL = o; bOffR = o; } } }
    const bgM = [0.5 * (bl[0] + br[0]), 0.5 * (bl[1] + br[1]), 0.5 * (bl[2] + br[2])] as const;
    if (rimScan > 0) {
      // A pale round cable on a pale wall carries its signal in its two symmetric shaded rims inside [-half..+half].
      let cL = -1, oL = 0, l0 = 0, l1 = 0, l2 = 0, cR = -1, oR = 0, r0 = 0, r1 = 0, r2 = 0;
      for (let o = -rimScan; o <= 0; o += 1) { const cp = fullLab(image, p.x + nm.x * o, p.y + nm.y * o); if (cp[3]) { const v = twoSided(cp[0], cp[1], cp[2], bl, br); if (v > cL) { cL = v; oL = o; l0 = cp[0]; l1 = cp[1]; l2 = cp[2]; } } }
      for (let o = 0; o <= rimScan; o += 1) { const cp = fullLab(image, p.x + nm.x * o, p.y + nm.y * o); if (cp[3]) { const v = twoSided(cp[0], cp[1], cp[2], bl, br); if (v > cR) { cR = v; oR = o; r0 = cp[0]; r1 = cp[1]; r2 = cp[2]; } } }
      const sameRimPol = (l0 - bgM[0]) * (r0 - bgM[0]) + (l1 - bgM[1]) * (r1 - bgM[1]) + (l2 - bgM[2]) * (r2 - bgM[2]) > 0;
      const rimC = sameRimPol ? Math.min(cL, cR) : -1;
      if (rimC > bC) { bC = rimC; bL = 0.5 * (l0 + r0); bA = 0.5 * (l1 + r1); bB = 0.5 * (l2 + r2); bOffL = oL; bOffR = oR; }
    }
    if (bC <= 0) { symA.push(2); wSymA.push(2); dipA.push(1); continue; }
    const sym = Math.hypot(bl[0] - br[0], bl[1] - br[1], bl[2] - br[2]) / Math.max(1, bC);
    symA.push(sym); cArr.push(bC); rcArr.push(bC / Math.max(45, bgM[0]));

    const wl = sideLab(image, p.x, p.y, -nm.x, -nm.y, wideD), wr = sideLab(image, p.x, p.y, nm.x, nm.y, wideD);
    if (wl[3] >= 2 && wr[3] >= 2) {
      wSymA.push(twoSided(bL, bA, bB, wl, wr) < bC * 0.25 ? 1.8 : Math.hypot(wl[0] - wr[0], wl[1] - wr[1], wl[2] - wr[2]) / Math.max(1, bC));
      const ls = bL < bgM[0] ? -1 : 1; shA.push(0.5 * (Math.max(0, ((bl[0] - wl[0]) * ls) / Math.max(1, bC)) + Math.max(0, ((br[0] - wr[0]) * ls) / Math.max(1, bC))));
    }
    const dM = Math.hypot(bL - bgM[0], bA - bgM[1], bB - bgM[2]) || 1, u0 = (bL - bgM[0]) / dM, u1 = (bA - bgM[1]) / dM, u2 = (bB - bgM[2]) / dM;
    const edges: [number, number] = [0.5, 0.5], grads: [number, number] = [0, 0], opps: [number, number] = [0, 0];
    for (const si of [0, 1] as const) {
      const dir = si === 0 ? -1 : 1, startOff = si === 0 ? bOffL : bOffR; let prev = dM;
      for (let d = 1; d <= maxScan; d += 1) {
        const sp = fullLab(image, p.x + nm.x * (startOff + dir * d), p.y + nm.y * (startOff + dir * d)); if (!sp[3]) break;
        const proj = (sp[0] - bgM[0]) * u0 + (sp[1] - bgM[1]) * u1 + (sp[2] - bgM[2]) * u2;
        grads[si] = Math.max(grads[si], prev - proj);
        if (proj < dM * 0.42) { edges[si] = d - 1 + clamp01(prev > proj ? (prev - dM * 0.42) / (prev - proj) : 0.5); break; }
        prev = proj; edges[si] = d;
      }
      const bg = si === 0 ? bl : br;
      for (let e = 1; e <= Math.max(3, Math.round((edges[0] + edges[1] + bOffR - bOffL) * 0.55)); e += 1) {
        const sp = fullLab(image, p.x + nm.x * (startOff + dir * (edges[si] + e)), p.y + nm.y * (startOff + dir * (edges[si] + e)));
        if (sp[3]) opps[si] = Math.max(opps[si], -((sp[0] - bg[0]) * u0 + (sp[1] - bg[1]) * u1 + (sp[2] - bg[2]) * u2));
      }
    }
    const wHere = edges[0] + edges[1] + (bOffR - bOffL), dip = Math.max(Math.min(...opps) * 1.4, Math.max(...opps) * 0.72) / Math.max(1, dM);
    mW.push(wHere); eSymA.push(Math.min(...grads) / Math.max(...grads, 1)); dipA.push(dip);

    const wx = p.x / shrink, wy = p.y / shrink, clB = Math.max(2, (wHere * 0.5 + 3) / shrink), nOut = clB + Math.max(8, Math.min(28, (wHere * 3.5 + 18) / shrink)), wOut = clB + Math.max(24, Math.min(84, (wHere * 8 + 56) / shrink)), maxFwhm = Math.max(4.5, (wHere * 1.6 + 3) / shrink), nSt = Math.floor(wOut - clB) + 1;
    let dHits = 0, aHits = 0, nTot = 0, mBgD = 0, mBgA = 0, totPk = 0, sMax = 0;
    for (const side of [-1, 1] as const) {
      let sPk = 0; const pR = new Float32Array(nSt), pS = new Int8Array(nSt), pN = new Uint8Array(nSt), pM = new Uint8Array(nSt);
      for (let k = 0; k < nSt; k += 1) {
        const d = clB + k, sx = Math.round(wx + nm.x * side * d), sy = Math.round(wy + nm.y * side * d);
        if (sx < 1 || sy < 1 || sx >= field.work.w - 1 || sy >= field.work.h - 1) continue;
        if (d <= nOut) { nTot += 1; pN[k] = 1; }
        const q = sy * field.work.w + sx, rv = field.raw[q]!;
        // Ignore a wide cable's own rim highlight when measuring parallel background clutter.
        if (rv > 6 && Math.abs(field.nx[q]! * nm.x + field.ny[q]! * nm.y) > 0.78) { pR[k] = rv; pS[k] = field.sign[q]!; if (d <= nOut && (wHere < 8 || d > clB + Math.max(1, (wHere * 0.35) / shrink)) && rv > mBgA) mBgA = rv; }
      }
      for (let k = 0; k < nSt; k += 1) {
        const v = pR[k]!;
        if (v < Math.max(15, bC * 0.45) || (k > 0 && v <= pR[k - 1]!) || (k + 1 < nSt && v < pR[k + 1]!) || (segSign !== 2 && pS[k]! !== 2 && pS[k]! !== segSign)) continue;
        let lo = k, hi = k;
        while (lo > 0 && pR[lo - 1]! >= v * 0.5 && pR[lo - 1]! <= pR[lo]! * 1.02) lo -= 1;
        while (hi + 1 < nSt && pR[hi + 1]! >= v * 0.5 && pR[hi + 1]! <= pR[hi]! * 1.02) hi += 1;
        if (hi - lo + 1 > maxFwhm) continue;
        totPk += 1; sPk += 1; let sL = k, sH = k;
        while (sL > 0 && pR[sL - 1]! > 0 && pR[sL - 1]! <= pR[sL]! * 1.05) sL -= 1;
        while (sH + 1 < nSt && pR[sH + 1]! > 0 && pR[sH + 1]! <= pR[sH]! * 1.05) sH += 1;
        pM.fill(1, sL, sH + 1);
      }
      for (let k = 0; k < nSt; k += 1) if (pN[k] && pR[k]! > 0) { if (pR[k]! > Math.max(9, bC * 0.28)) { aHits += 1; if (!pM[k]) dHits += 1; } if (!pM[k] && pR[k]! > mBgD) mBgD = pR[k]!; }
      sMax = Math.max(sMax, sPk);
    }
    if (nTot > 0) { parSum += dHits / nTot; anyParSum += aHits / nTot; }
    pkA.push(totPk); spA.push(sMax); bgPA.push(mBgD / Math.max(1, bC)); bgAnyA.push(mBgA / Math.max(1, bC));
    if (bC >= 14 && sym < 0.7 && dip < 0.62) { clean += 1; lLs.push(bL); lAs.push(bA); lBs.push(bB); bgLs.push(bgM[0]); }
    if (bC >= 24 && sym < 0.52) strong += 1;
  }

  if (valid < 5 || mW.length < 4) return null;
  const medW = medianOf(mW), aspect = length / medW, cleanFrac = clean / valid;
  if (medW < 1.4 || medW > 24.5 || aspect < 8 || cleanFrac < 0.42) return null;

  const medC = medianOf(cArr), medRelC = medianOf(rcArr), medSym = medianOf(symA), medWide = wSymA.length >= 2 ? medianOf(wSymA) : medSym;
  const medSh = shA.length >= 2 ? medianOf(shA) : 0, medES = eSymA.length >= 4 ? medianOf(eSymA) : 0.6, medDip = medianOf(dipA);
  const medBgP = bgPA.length >= 4 ? medianOf(bgPA) : 0, medBgA = bgAnyA.length >= 4 ? medianOf(bgAnyA) : 0, medPk = pkA.length >= 4 ? medianOf(pkA) : 0, medSp = spA.length >= 4 ? medianOf(spA) : 0;
  const wMad = medianOf(mW.map((v) => Math.abs(v - medW))) / Math.max(1.5, medW), mean: readonly [number, number, number] = [medianOf(lLs), medianOf(lAs), medianOf(lBs)];
  const colSpr = lLs.length > 0 ? lLs.reduce((s, v, k) => s + Math.hypot(v - mean[0], lAs[k]! - mean[1], lBs[k]! - mean[2]), 0) / lLs.length : 40;

  let kinks = 0, totTurn = 0, sTurn = 0; const tSt = Math.max(2, Math.round(n / 18));
  for (let i = tSt; i < n - tSt; i += tSt) {
    const a = st[i - tSt]!, b = st[i]!, c = st[i + tSt]!, v1x = b.x - a.x, v1y = b.y - a.y, v2x = c.x - b.x, v2y = c.y - b.y, m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
    if (m1 < 2 || m2 < 2) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2))));
    totTurn += ang; sTurn += v1x * v2y - v1y * v2x >= 0 ? ang : -ang; if (ang > 0.72) kinks += 1;
  }
  const turnD = totTurn / Math.max(1, length / (maxDim * 0.25)), straight = Math.hypot(pts.at(-1)!.x - pts[0]!.x, pts.at(-1)!.y - pts[0]!.y) / Math.max(1, length);
  if (kinks >= 3 || turnD > 3.2 || straight < 0.45) return null;

  const angle = ((Math.atan2(pts.at(-1)!.y - pts[0]!.y, pts.at(-1)!.x - pts[0]!.x) % Math.PI) + Math.PI) % Math.PI;
  const rigid = Math.min(angle, Math.abs(angle - Math.PI / 2), Math.PI - angle) < 0.03 && straight > 0.996, bMarg = Math.max(8, medW * 0.65), bSides: string[] = [];
  let bEnds = 0, sameEnds = 0, perpJ = 0;
  for (const atEnd of [0, 1] as const) {
    const { pt, dx, dy } = endTangent(pts, atEnd), onH = pt.x <= bMarg ? 'L' : pt.x >= W - 1 - bMarg ? 'R' : '', onV = pt.y <= bMarg ? 'T' : pt.y >= H - 1 - bMarg ? 'B' : '';
    if (onH || onV) { bEnds += 1; bSides.push(onH || onV); continue; }
    const pnx = -dy, pny = dx, spW = Math.max(4, medW * 1.6), rR = Math.max(8, medW * 2); let sc = 0, sn = 0, rh = 0, rt = 0, ph = 0;
    for (let ah = Math.max(3, medW * 0.8); ah <= Math.max(12, medW * 2.8); ah += Math.max(2, medW * 0.5)) for (let s = -2; s <= 2; s += 1) {
      const sp = fullLab(image, pt.x + dx * ah + pnx * s * spW * 0.5, pt.y + dy * ah + pny * s * spW * 0.5);
      if (sp[3]) { sn += 1; if (Math.hypot(sp[0] - mean[0], sp[1] - mean[1], sp[2] - mean[2]) < Math.max(22, medC * 0.52)) sc += 1; }
    }
    for (let k = -5; k <= 5; k += 1) {
      const ang = (k / 5) * Math.PI * 0.72, sp = fullLab(image, pt.x + (dx * Math.cos(ang) - dy * Math.sin(ang)) * rR, pt.y + (dx * Math.sin(ang) + dy * Math.cos(ang)) * rR);
      if (sp[3]) { rt += 1; if (Math.hypot(sp[0] - mean[0], sp[1] - mean[1], sp[2] - mean[2]) < Math.max(20, medC * 0.48)) rh += 1; }
    }
    if ((sn >= 6 && sc / sn >= 0.4) || (rt >= 6 && rh >= 3)) sameEnds += 1;
    const wx = Math.round((pt.x + dx * Math.max(3, medW)) / shrink), wy = Math.round((pt.y + dy * Math.max(3, medW)) / shrink);
    for (let s = -4; s <= 4; s += 1) {
      const sx = Math.round(wx + pnx * s), sy = Math.round(wy + pny * s), q = sy * field.work.w + sx;
      if (sx >= 1 && sy >= 1 && sx < field.work.w - 1 && sy < field.work.h - 1 && field.raw[q]! > Math.max(10, medC * 0.35) && Math.abs(field.nx[q]! * dx + field.ny[q]! * dy) > 0.78) ph += 1;
    }
    if (ph >= 4) perpJ += 1;
  }

  const effB = bSides.length === 2 && ((bSides[0] === 'L' || bSides[0] === 'R') !== (bSides[1] === 'L' || bSides[1] === 'R')) && length < maxDim * 0.3 ? 1 : bEnds;
  const bundle = bEnds >= 1 && medW <= 10 && medPk <= 4 && medWide < 0.45, effBgP = bundle ? medBgP : medBgA, effCl = (bundle ? parSum : anyParSum) / valid;
  if (medWide > 1.15 || (medWide > 0.85 && effB < 2) || medSh > 0.22 || (medSh > 0.16 && effB < 2) || medSym > 0.76 || medDip > 0.65) return null;
  if ((bEnds === 0 && length < maxDim * 0.32 && Math.abs(sTurn) > 0.48 && straight < 0.985) || (sameEnds === 2 && aspect < 42)) return null;
  if ((rigid && bEnds === 0 && (perpJ >= 1 || sameEnds >= 1 || length < maxDim * 0.4)) || (rigid && bEnds <= 1 && medW >= 12 && aspect < 18)) return null;
  if (effCl > 0.34 || effBgP > 0.68 || medPk >= 5 || (!bundle && medSp >= 2) || (bEnds === 0 && (medPk >= 3 || medBgA > 0.68)) || (medES < 0.34 && bEnds === 0)) return null;

  const sW = 1 - ramp(medWide, 0.28, 0.8), sCl = (1 - ramp(effCl, 0.1, 0.34)) * (1 - 0.65 * ramp(effBgP, 0.28, 0.68));
  const cTerm = rescore?.paired ? ramp(medC, 12, 34) : ramp(medC, 16, 52);
  const rcTerm = rescore?.paired ? ramp(medRelC, 0.08, 0.22) : ramp(medRelC, 0.24, 0.52);
  let score = (0.15 * cTerm + 0.15 * rcTerm + 0.16 * ramp(cleanFrac, 0.42, 0.85) + 0.12 * (1 - ramp(medSym, 0.22, 0.7))
    + 0.15 * sW + 0.06 * (1 - ramp(medDip, 0.3, 0.65)) + 0.05 * (1 - ramp(wMad, 0.22, 0.52)) + 0.04 * (1 - ramp(colSpr, 16, 48)) + 0.12 * ramp(aspect, 12, 36))
    * (0.35 + 0.65 * clamp01(sCl)) * (0.4 + 0.6 * (1 - ramp(medSh, 0.05, 0.18))) * (0.55 + 0.45 * sW)
    * (0.75 + 0.25 * (0.5 + 0.5 * ramp(strong / valid, 0.25, 0.72))) * (0.45 + 0.55 * ramp(medES, 0.3, 0.68)) * clamp01(1 - ramp(kinks, 0.5, 2.5) * 0.5 - ramp(turnD, 1.8, 3.2) * 0.3);
  score += effB === 2 ? 0.18 : effB === 1 ? (length >= maxDim * 0.16 ? 0.09 : -0.06) : -(length < maxDim * 0.16 ? 0.28 : length < maxDim * 0.34 ? 0.18 : aspect < 34 ? 0.1 : 0);
  score -= (sameEnds === 2 ? 0.36 : sameEnds === 1 ? (bEnds === 0 ? 0.24 : 0.08) : 0) + (perpJ >= 2 ? 0.32 : perpJ === 1 && bEnds === 0 ? 0.2 : 0);
  if (rigid) score -= bEnds === 0 ? 0.2 : bEnds === 1 && medW >= 10 && aspect < 24 ? 0.35 : bEnds === 1 && aspect < 38 ? 0.1 : 0;
  score = clamp01(score); if (score < 0.18) return null;

  const lumD = mean[0] - (bgLs.length > 0 ? medianOf(bgLs) : mean[0]), pol: -1 | 0 | 1 = Math.abs(lumD) >= medC * 0.35 ? (lumD < 0 ? -1 : 1) : 0;
  if (rescore) {
    const rw = Math.round(estW * 10) / 10, gaps = rescore.gaps;
    return {
      find: { id: `cable-${index}`, points: pts, widths: pts.map(() => rw), width: rw, length: Math.round(length), score, ...(gaps && gaps.length > 0 ? { gaps } : {}) },
      angle, mid: pts[pts.length >> 1]!, straight, bEnds, medC, pol, mean, sign: segSign,
    };
  }
  const outPts = calmLine(evenPoints(pts, Math.max(6, Math.min(24, length / 90)), false), false, 2), rw = Math.round(medW * 10) / 10, scale = polyLen(outPts) / length;
  const gaps = rawGaps.length > 0 ? refineGaps(image, outPts, rawGaps.map(([a, b, lg]): RawGap => [a * scale, b * scale, lg]), medW, medC, mean, shrink, pol) : [];
  const outLen = polyLen(outPts);
  return { find: { id: `cable-${index}`, points: outPts, widths: outPts.map(() => rw), width: rw, length: Math.round(outLen), score, ...(gaps.length > 0 ? { gaps } : {}) }, angle, mid: outPts[outPts.length >> 1]!, straight, bEnds, medC, pol, mean, sign: segSign };
}

function halfImage({ width: W, height: H, data: D }: CableImage): CableImage {
  const w = W >> 1, h = H >> 1, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0, dst = y * w * 4, q0 = y * 2 * W * 4, q1 = q0 + W * 4; x < w; x += 1, dst += 4, q0 += 8, q1 += 8) {
      out[dst] = (D[q0]! + D[q0 + 4]! + D[q1]! + D[q1 + 4]! + 2) >> 2;
      out[dst + 1] = (D[q0 + 1]! + D[q0 + 5]! + D[q1 + 1]! + D[q1 + 5]! + 2) >> 2;
      out[dst + 2] = (D[q0 + 2]! + D[q0 + 6]! + D[q1 + 2]! + D[q1 + 6]! + 2) >> 2;
      out[dst + 3] = (D[q0 + 3]! + D[q0 + 7]! + D[q1 + 3]! + D[q1 + 7]! + 2) >> 2;
    }
  }
  return { width: w, height: h, data: out };
}

interface RefinedCandidate { readonly eval: EvalCable | null; readonly sign: number; readonly find: CableFind; readonly paired: boolean; readonly trimmed: boolean }

/** Join a paired pale cable with its collinear continuation across a wall-brightness flip (e.g. dark-rim half meeting bright-body half). */
function joinPairedContinuations(items: readonly RefinedCandidate[]): RefinedCandidate[] {
  const active: (RefinedCandidate | null)[] = [...items];
  for (let round = 0; round < active.length; round += 1) {
    let bestGap = Infinity, best: { i: number; j: number; eI: 0 | 1; eJ: 0 | 1 } | null = null;
    for (let i = 0; i < active.length; i += 1) {
      const a = active[i]; if (!a) continue;
      for (let j = i + 1; j < active.length; j += 1) {
        const b = active[j]; if (!b || (!a.paired && !b.paired)) continue;
        const maxW = Math.max(a.find.width, b.find.width), minW = Math.min(a.find.width, b.find.width);
        if (maxW > 24.5 || maxW / Math.max(1, minW) > 1.65) continue;
        const limit = Math.max(40, maxW * 3);
        for (const eI of [0, 1] as const) for (const eJ of [0, 1] as const) {
          const ti = endTangent(a.find.points, eI), tj = endTangent(b.find.points, eJ);
          const gx = tj.pt.x - ti.pt.x, gy = tj.pt.y - ti.pt.y, gap = Math.hypot(gx, gy);
          if (gap > limit) continue;
          const dirOk = gap < 2 ? ti.dx * -tj.dx + ti.dy * -tj.dy >= 0.92 : (ti.dx * gx + ti.dy * gy) / gap >= 0.92 && -(tj.dx * gx + tj.dy * gy) / gap >= 0.92 && ti.dx * -tj.dx + ti.dy * -tj.dy >= 0.9;
          if (dirOk && gap < bestGap) { bestGap = gap; best = { i, j, eI, eJ }; }
        }
      }
    }
    if (!best) break;
    const { i, j, eI, eJ } = best, a = active[i]!, b = active[j]!;
    const ptsI = eI === 1 ? [...a.find.points] : [...a.find.points].reverse();
    const ptsJ = eJ === 0 ? [...b.find.points] : [...b.find.points].reverse();
    const lenI = polyLen(ptsI), lenJ = polyLen(ptsJ), bridgeLen = Math.hypot(ptsJ[0]!.x - ptsI.at(-1)!.x, ptsJ[0]!.y - ptsI.at(-1)!.y);
    const revG = (gs: readonly (readonly [number, number])[] | undefined, L: number): [number, number][] =>
      (gs ?? []).slice().reverse().map(([u, v]) => [Math.max(0, L - v), Math.max(0, L - u)]);
    const gapsI = eI === 1 ? (a.find.gaps ?? []).map(([u, v]): [number, number] => [u, v]) : revG(a.find.gaps, lenI);
    const gapsJ = (eJ === 0 ? (b.find.gaps ?? []).map(([u, v]): [number, number] => [u, v]) : revG(b.find.gaps, lenJ))
      .map(([u, v]): [number, number] => [u + lenI + bridgeLen, v + lenI + bridgeLen]);
    const pts = [...ptsI, ...ptsJ], gaps = [...gapsI, ...gapsJ], w = Math.max(a.find.width, b.find.width);
    active[i] = {
      eval: a.eval ?? b.eval,
      sign: a.sign,
      find: { ...a.find, points: pts, width: w, widths: pts.map(() => w), length: Math.round(polyLen(pts)), ...(gaps.length > 0 ? { gaps } : {}) },
      paired: true,
      trimmed: true,
    };
    active[j] = null;
  }
  return active.filter((x): x is RefinedCandidate => x !== null);
}

function evaluatePass(image: CableImage): EvalCable[] {
  const field = buildRidgeField(image), { w, h } = field.work;
  const shortlist = traceAndBridge(field).filter((s) => polyLen(s.points) >= Math.max(w, h) * 0.036).sort((a, b) => polyLen(b.points) * b.meanResp ** 2 - polyLen(a.points) * a.meanResp ** 2).slice(0, 48);
  const refined = shortlist
    .map((s, i) => evaluateCandidate(image, field, s, i))
    .filter((r): r is RefinedCandidate => r !== null);
  const out: EvalCable[] = [];
  joinPairedContinuations(refined).forEach((item, idx) => {
    if (!item.paired && !item.trimmed && item.eval) {
      out.push({ ...item.eval, find: item.find, mid: item.find.points[item.find.points.length >> 1]! });
      return;
    }
    const rawGaps: RawGap[] = (item.find.gaps ?? []).map(([a, b]) => [a, b]);
    const rescored = scorePolyline(image, field, item.find.points, rawGaps, item.find.width, item.sign, idx, { paired: item.paired, gaps: item.find.gaps });
    if (!rescored) return;
    // Trimming an end cleans up overshoot but must not promote a low-confidence false line above its pre-trim score.
    if (!item.paired && item.eval && rescored.find.score > item.eval.find.score) {
      out.push({ ...rescored, find: { ...rescored.find, score: item.eval.find.score } });
    } else {
      out.push(rescored);
    }
  });
  return out;
}

function scaleEval(c: EvalCable, maxW: number, maxH: number): EvalCable {
  const points = c.find.points.map((p) => ({ x: Math.min(maxW - 1, p.x * 2 + 0.5), y: Math.min(maxH - 1, p.y * 2 + 0.5) }));
  return {
    ...c,
    mid: points[points.length >> 1]!,
    find: {
      ...c.find,
      points,
      widths: c.find.widths.map((w) => Math.round(w * 20) / 10),
      width: Math.round(c.find.width * 20) / 10,
      length: Math.round(c.find.length * 2),
      ...(c.find.gaps ? { gaps: c.find.gaps.map(([a, b]): readonly [number, number] => [a * 2, b * 2]) } : {}),
    },
  };
}

function overlapFrac(a: readonly CablePoint[], b: readonly CablePoint[], th: number): number {
  const st = Math.max(1, Math.floor(a.length / 20));
  let near = 0, tot = 0;
  for (let i = 0; i < a.length; i += st) { tot += 1; if (distToPoly(a[i]!, b) <= th) near += 1; }
  return tot > 0 ? near / tot : 0;
}

function dedupCables(candidates: readonly EvalCable[]): EvalCable[] {
  const usual = leastCableScore(USUAL_CABLE_CERTAINTY);
  const kept: EvalCable[] = [];
  for (const c of [...candidates].sort((a, b) => b.find.score - a.find.score || b.find.length - a.find.length)) {
    const covered = kept.some((p) => {
      const th = c.pol !== 0 && p.pol !== 0 && c.pol !== p.pol && c.medC < p.medC * 0.78 ? Math.max(12, (c.find.width + p.find.width) * 1.6) : Math.max(5, (c.find.width + p.find.width) * 0.7);
      return overlapFrac(c.find.points, p.find.points, th) >= 0.42;
    });
    if (covered) continue;
    const swallowed = kept.filter((p) => overlapFrac(p.find.points, c.find.points, Math.max(5, (c.find.width + p.find.width) * 0.7)) >= 0.42);
    if (swallowed.length > 0) {
      const canSupersede = swallowed.every((p) =>
        (c.pol === 0 || p.pol === 0 || c.pol === p.pol)
        && c.find.length > p.find.length * 1.35
        && (c.find.score >= usual || (p.find.score < usual && c.find.score >= p.find.score - 0.15)),
      );
      if (!canSupersede) continue;
      for (const p of swallowed) kept.splice(kept.indexOf(p), 1);
    }
    kept.push(c);
  }
  return kept;
}

export function findCables(image: CableImage): CableSearch {
  if (image.width < 64 || image.height < 64) return { finds: [] };
  const first = evaluatePass(image);
  // Second pass at half resolution catches thick cables (24-49 px) without loosening first-pass limits.
  const second = Math.max(image.width, image.height) < 2400 ? []
    : evaluatePass(halfImage(image)).map((c) => scaleEval(c, image.width, image.height)).filter((c) => c.find.width > 24 && c.find.width <= 49);
  const kept = dedupCables([...first, ...second]);
  const maxDim = Math.max(image.width, image.height), rowH = Math.max(1, image.height / 8), minScore = leastCableScore(100);
  const scored = kept.length < 3 ? kept : kept.map((ci, i) => {
    let cp = 0, bi = 0, pa = 0, cl = 0;
    for (let j = 0; j < kept.length; j += 1) if (i !== j) {
      const cj = kept[j]!, ang = Math.min(Math.abs(ci.angle - cj.angle), Math.PI - Math.abs(ci.angle - cj.angle)), col = Math.hypot(ci.mean[0] - cj.mean[0], ci.mean[1] - cj.mean[1], ci.mean[2] - cj.mean[2]), wr = Math.max(ci.find.width, cj.find.width) / Math.max(1, Math.min(ci.find.width, cj.find.width));
      if (ang < 0.2 && wr < 2.4 && col < 65) { const pd = Math.abs((cj.mid.x - ci.mid.x) * -Math.sin(ci.angle) + (cj.mid.y - ci.mid.y) * Math.cos(ci.angle)); if (pd < Math.max(36, ci.find.width * 9)) cp += 1; if (ci.bEnds === 0 && cj.bEnds === 0 && pd < maxDim * 0.25) bi += 1; }
      else if (Math.abs(ang - Math.PI / 2) < 0.2 && wr < 2.5 && col < 65 && Math.min(distToPoly(ci.mid, cj.find.points), distToPoly(cj.mid, ci.find.points)) < Math.max(ci.find.length, cj.find.length) * 0.65) pa += 1;
      if (ci.bEnds === 0 && cj.bEnds === 0 && ci.find.length < maxDim * 0.28 && cj.find.length < maxDim * 0.28 && Math.hypot(cj.mid.x - ci.mid.x, cj.mid.y - ci.mid.y) < maxDim * 0.16) cl += 1;
    }
    const pen = Math.max(ci.bEnds >= 1 ? (cp >= 5 ? 0.55 : 0) : (cp >= 2 ? 0.42 : 0), bi >= 3 ? 0.55 : 0, cl >= 3 ? 0.5 : 0, pa >= 2 && ci.straight > 0.985 ? 0.48 : pa >= 1 && ci.straight > 0.992 && ci.bEnds === 0 ? 0.3 : 0);
    return pen <= 0 ? ci : { ...ci, find: { ...ci.find, score: clamp01(ci.find.score - pen) } };
  });
  return {
    finds: scored
      .filter((c) => c.find.score >= minScore)
      .sort((a, b) => b.find.score - a.find.score)
      .slice(0, MAX_CABLES)
      .sort((a, b) => Math.floor(a.mid.y / rowH) - Math.floor(b.mid.y / rowH) || a.mid.x - b.mid.x)
      .map((c, idx) => ({ ...c.find, id: `cable-${idx + 1}` })),
  };
}

export function snapManualCableChunks(chunks: readonly ManualCableChunkInput[], size: { readonly width: number; readonly height: number }, roughFallback: readonly CablePoint[], id: string, reachPx = 14): CableFind | null {
  const rawLen = polyLen(roughFallback); if (rawLen < 8) return null;
  const scale = Math.max(1, Math.min(4, Math.max(size.width, size.height) / 1024));
  const reach = Math.max(6, Math.min(28, Math.round(reachPx))), stitched: CablePoint[] = [], widths: number[] = [];
  for (const c of chunks) {
    if (c.points.length < 2 || c.rect.w < 4 || c.rect.h < 4) continue;
    const local = c.points.map((p) => ({ x: p.x - c.rect.x, y: p.y - c.rect.y })); if (polyLen(local) < 4) continue;
    const crop = { width: c.rect.w, height: c.rect.h, data: c.data };
    let line = local, widest = 24, r2 = reach, close = false, every: number | undefined;
    if (scale > 1.6) {
      const small = shrunk(crop, { x: 0, y: 0, w: c.rect.w, h: c.rect.h }, scale), kx = c.rect.w / small.width, ky = c.rect.h / small.height;
      const first = snapToLine(small, local.map((p) => ({ x: p.x / kx, y: p.y / ky })), { reach: Math.max(4, Math.round(reach / scale)), widest: 24 });
      if (first.sure >= 0.28 && first.points.length >= 2) {
        line = first.points.map((p) => ({ x: p.x * kx, y: p.y * ky }));
        widest = Math.ceil(Math.min(24, 1.5 * Math.max(...first.widths) + 2) * scale);
        r2 = Math.ceil(scale * 1.5) + 2; every = Math.max(2, Math.round(scale)); close = true;
      }
    }
    const sn = snapToLine(crop, line, { reach: r2, widest, every, close }), use = sn.sure >= 0.28 && sn.points.length >= 2;
    (use ? sn.points : local).forEach((p, i) => { stitched.push({ x: p.x + c.rect.x, y: p.y + c.rect.y }); if (use && i < sn.widths.length) widths.push(sn.widths[i]!); });
  }
  const outPts = calmLine(evenPoints((stitched.length >= 2 ? stitched : roughFallback).map((p) => ({ x: Math.max(0, Math.min(size.width - 1, p.x)), y: Math.max(0, Math.min(size.height - 1, p.y)) })), Math.max(5, Math.min(20, rawLen / 80)), false), false, 2);
  if (outPts.length < 2) return null;
  const width = Math.round(Math.max(2, Math.min(Math.ceil(24 * scale), widths.length > 0 ? medianOf(widths) : 5)) * 10) / 10;
  return { id, points: outPts, widths: outPts.map(() => width), width, length: Math.round(polyLen(outPts)), score: 1, manual: true };
}

export const snapManualCable = (image: CableImage, rough: readonly CablePoint[], id: string, reachPx = 14): CableFind | null =>
  snapManualCableChunks([{ rect: { x: 0, y: 0, w: image.width, h: image.height }, data: image.data instanceof Uint8Array ? image.data : new Uint8Array(image.data), points: rough }], image, rough, id, reachPx);
