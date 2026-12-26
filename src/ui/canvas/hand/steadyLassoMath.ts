/** Pure math for Steady Lasso: wraps `snapToEdge` (`snapPath.ts`) & `snapToLine` (`snapLine.ts`) with a contrast and closest-edge barrier guard. */
import { snapToLine } from '@/lib/hand/snapLine';
import { evenPoints, eyeColor, normalsOf, snapToEdge, type HandPhoto, type HandPoint } from '@/lib/hand/snapPath';

export const STEADY_LASSO_REACH_SCREEN_PX = 12;
export const STEADY_LASSO_STATION_STEP = 2;
export interface SteadyLassoResult { readonly points: HandPoint[]; readonly weights: Float32Array; readonly moved: number; readonly maxMove: number }
export interface SnapClosedLassoOptions { readonly reach?: number; readonly closed?: boolean; readonly stationStep?: number }

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0: number, e1: number, x: number): number => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const dist3 = (a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): number => Math.hypot(a0 - b0, a1 - b1, a2 - b2);

export function snapClosedLasso(photo: HandPhoto, rough: readonly HandPoint[], options: SnapClosedLassoOptions = {}): SteadyLassoResult | null {
  const closed = options.closed ?? true, reach = clamp(Math.round(options.reach ?? STEADY_LASSO_REACH_SCREEN_PX), 2, 32);
  const step = Math.max(STEADY_LASSO_STATION_STEP, Math.round(options.stationStep ?? STEADY_LASSO_STATION_STEP));
  if (rough.length < 3) return null;
  const base = evenPoints(rough, step, closed), n = base.length;
  if (n < 6) return null;

  const edgePts = snapToEdge(photo, base, { closed, reach }).points, normals = normalsOf(base, closed, 6);
  const half = reach + 4, k = half * 2 + 1, line = new Float32Array(k * 3), offsets = new Float32Array(n), rawWeights = new Float32Array(n);
  let weakCount = 0;
  const pick = (i: number) => base[closed ? ((i % n) + n) % n : clamp(i, 0, n - 1)]!;
  const stepAt = (offset: number) => {
    const o = clamp(half + offset, 2, k - 3), l1 = (o - 1) * 3, l2 = (o - 2) * 3, r1 = (o + 1) * 3, r2 = (o + 2) * 3;
    const n0 = line[l1]! * 0.62 + line[l2]! * 0.38, n1 = line[l1 + 1]! * 0.62 + line[l2 + 1]! * 0.38, n2 = line[l1 + 2]! * 0.62 + line[l2 + 2]! * 0.38;
    const p0 = line[r1]! * 0.62 + line[r2]! * 0.38, p1 = line[r1 + 1]! * 0.62 + line[r2 + 1]! * 0.38, p2 = line[r1 + 2]! * 0.62 + line[r2 + 2]! * 0.38;
    const jump = dist3(n0, n1, n2, p0, p1, p2);
    const vN = Math.sqrt(((line[l1]! - n0) ** 2 + (line[l1 + 1]! - n1) ** 2 + (line[l1 + 2]! - n2) ** 2 + (line[l2]! - n0) ** 2 + (line[l2 + 1]! - n1) ** 2 + (line[l2 + 2]! - n2) ** 2) * 0.5);
    const vP = Math.sqrt(((line[r1]! - p0) ** 2 + (line[r1 + 1]! - p1) ** 2 + (line[r1 + 2]! - p2) ** 2 + (line[r2]! - p0) ** 2 + (line[r2 + 1]! - p1) ** 2 + (line[r2 + 2]! - p2) ** 2) * 0.5);
    return { jump, snr: jump / (vN + vP + 0.02) };
  };

  for (let i = 0; i < n; i += 1) {
    const p = base[i]!, nm = normals[i]!, prev = pick(i - 4), next = pick(i + 4);
    const ax = p.x - prev.x, ay = p.y - prev.y, bx = next.x - p.x, by = next.y - p.y;
    const corner = smoothstep(0.15, 0.78, (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1)));
    const sp = edgePts[edgePts.length === n ? i : Math.min(edgePts.length - 1, Math.round((i * edgePts.length) / n))]!;
    let disp = clamp((sp.x - p.x) * nm.x + (sp.y - p.y) * nm.y, -reach, reach), dSnap = Math.round(disp);
    for (let o = 0; o < k; o += 1) eyeColor(photo, p.x + nm.x * (o - half), p.y + nm.y * (o - half), line, o * 3);

    if (Math.abs(dSnap) >= 2) {
      const dir = dSnap > 0 ? 1 : -1;
      for (let dist = 0, found = false; dist < Math.abs(dSnap) && !found; dist += 1) {
        for (const d of dist === 0 ? [0] : Math.abs(dSnap) >= 4 && dist <= 3 ? [dist * dir, -dist * dir] : [dist * dir]) {
          if (Math.abs(d) > reach) continue;
          const cur = stepAt(d); if (cur.jump < 0.048 || cur.snr < 1.65) continue;
          const before = stepAt(d - 1).jump, after = stepAt(d + 1).jump;
          if (cur.jump >= before && cur.jump >= after) { const bend = before - 2 * cur.jump + after; disp = d + (Math.abs(bend) > 1e-6 ? clamp(0.5 * (before - after) / bend, -0.5, 0.5) : 0); dSnap = d; found = true; break; }
        }
      }
    }
    if (Math.abs(dSnap) >= 3) {
      const dir = dSnap > 0 ? 1 : -1, c0 = half * 3, cF = clamp(half + dSnap + dir, 0, k - 1) * 3;
      const ab0 = line[cF]! - line[c0]!, ab1 = line[cF + 1]! - line[c0 + 1]!, ab2 = line[cF + 2]! - line[c0 + 2]!, abLen = Math.hypot(ab0, ab1, ab2);
      for (let s = 1; s < Math.abs(dSnap); s += 1) {
        const cm = (half + s * dir) * 3, m0 = line[cm]! - line[c0]!, m1 = line[cm + 1]! - line[c0 + 1]!, m2 = line[cm + 2]! - line[c0 + 2]!;
        if (Math.hypot(m0, m1, m2) > 0.095 && dist3(line[cm]!, line[cm + 1]!, line[cm + 2]!, line[cF]!, line[cF + 1]!, line[cF + 2]!) > 0.095) { disp = 0; dSnap = 0; break; }
        if (abLen > 0.05) { const along = (m0 * ab0 + m1 * ab1 + m2 * ab2) / abLen; if (along < -0.045 || along > abLen + 0.045 || Math.hypot(m0 - along * ab0 / abLen, m1 - along * ab1 / abLen, m2 - along * ab2 / abLen) > 0.06) { disp = 0; dSnap = 0; break; } }
      }
    }
    const prof = stepAt(dSnap), w = smoothstep(0.042, 0.09, prof.jump) * smoothstep(1.25, 1.95, prof.snr) * corner;
    offsets[i] = disp; rawWeights[i] = w; if (w < 0.35) weakCount += 1;
  }

  if (weakCount >= n * 0.25) {
    const lr = snapToLine(photo, base, { closed, reach, widest: 7 });
    if (lr.sure >= 0.38 && lr.points.length === n) for (let i = 0; i < n; i += 1) if (rawWeights[i]! < 0.35 && (lr.widths[i] ?? 8) <= 6) {
      const p = base[i]!, nm = normals[i]!, lp = lr.points[i]!;
      offsets[i] = clamp((lp.x - p.x) * nm.x + (lp.y - p.y) * nm.y, -reach, reach); rawWeights[i] = 0.85;
    }
  }

  const weights = new Float32Array(n), eff = new Float32Array(n), win = new Float32Array(5), points: HandPoint[] = new Array(n);
  for (let i = 0; i < n; i += 1) { weights[i] = rawWeights[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]! * 0.25 + rawWeights[i]! * 0.5 + rawWeights[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]! * 0.25; eff[i] = offsets[i]! * weights[i]!; }
  let totalMove = 0, maxMove = 0;
  for (let i = 0; i < n; i += 1) {
    for (let t = -2; t <= 2; t += 1) win[t + 2] = eff[closed ? ((i + t) % n + n) % n : clamp(i + t, 0, n - 1)]!;
    win.sort();
    const d = clamp(eff[i]!, win[2]! - 1.5, win[2]! + 1.5);
    totalMove += Math.abs(d); if (Math.abs(d) > maxMove) maxMove = Math.abs(d);
    points[i] = { x: clamp(base[i]!.x + normals[i]!.x * d, 0, photo.width), y: clamp(base[i]!.y + normals[i]!.y * d, 0, photo.height) };
  }
  const moved = totalMove / n;
  return maxMove < 0.75 || moved < 0.2 ? null : { points, weights, moved, maxMove };
}
