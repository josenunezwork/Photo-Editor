/** Surface detection at a press: round cylinder, verified 4 straight edges, or 4 draggable corners as wide as the thing. */
import { applyHomography, homographyFromUnitSquare, isRenderableQuad } from '@/lib/homography';

import { fitLinearOls, tryDetectCylinder, tryDetectCylinderFromEdges } from './detectCylinder';
import { clamp, linearLuma, pointInQuad, SRGB8_TO_LINEAR, type RgbaBuffer, type SurfaceCylinder, type SurfaceEdgeGrid, type SurfaceMaskBox, type SurfacePoint, type SurfaceQuad } from './surfaceMath';

export interface DetectedSurface {
  readonly mode: 'cylinder' | 'quad';
  /** Found when the mode says so; else what "Wrap Around It" starts from, as wide as the thing. */
  readonly cylinder: SurfaceCylinder; readonly corners: SurfaceQuad;
  readonly snappedEdges: boolean; readonly planarFrameOnly: boolean; readonly mask: Uint8Array; readonly spanPx: number;
}

export function buildEdgeGrid(photo: RgbaBuffer): SurfaceEdgeGrid {
  const { width, height, data } = photo, total = width * height;
  const ch = [new Float32Array(total), new Float32Array(total), new Float32Array(total), new Float32Array(total)] as const;
  for (let i = 0; i < total; i += 1) { const p = i * 4; ch[0][i] = 0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!; ch[1][i] = data[p]!; ch[2][i] = data[p + 1]!; ch[3][i] = data[p + 2]!; }
  const smooth = (src: Float32Array) => {
    const tmp = new Float32Array(total), out = new Float32Array(total);
    for (let y = 0; y < height; y += 1) for (let x = 0, r = y * width; x < width; x += 1) tmp[r + x] = (src[r + Math.max(0, x - 1)]! + 2 * src[r + x]! + src[r + Math.min(width - 1, x + 1)]!) * 0.25;
    for (let y = 0; y < height; y += 1) for (let x = 0, ym = Math.max(0, y - 1) * width, yc = y * width, yp = Math.min(height - 1, y + 1) * width; x < width; x += 1) out[yc + x] = (tmp[ym + x]! + 2 * tmp[yc + x]! + tmp[yp + x]!) * 0.25;
    return out;
  };
  const sm = [smooth(ch[0]), smooth(ch[1]), smooth(ch[2]), smooth(ch[3])] as const;
  const gx = new Float32Array(total), gy = new Float32Array(total), mag = new Float32Array(total);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1, r0 = (y - 1) * width, r1 = y * width, r2 = (y + 1) * width; x < width - 1; x += 1) {
    let bx = 0, by = 0, bm = 0;
    for (let c = 0; c < 4; c += 1) {
      const a = sm[c]!, w = c === 0 ? 1 : 0.78;
      const ex = (-a[r0 + x - 1]! + a[r0 + x + 1]! - 2 * a[r1 + x - 1]! + 2 * a[r1 + x + 1]! - a[r2 + x - 1]! + a[r2 + x + 1]!) * 0.25 * w;
      const ey = (-a[r0 + x - 1]! - 2 * a[r0 + x]! - a[r0 + x + 1]! + a[r2 + x - 1]! + 2 * a[r2 + x]! + a[r2 + x + 1]!) * 0.25 * w;
      const m = Math.hypot(ex, ey); if (m > bm) { bm = m; bx = ex; by = ey; }
    }
    const rawM = Math.hypot((ch[0][r1 + x + 1]! - ch[0][r1 + x - 1]!) * 0.5, (ch[0][r2 + x]! - ch[0][r0 + x]!) * 0.5) * 0.85;
    gx[r1 + x] = bx; gy[r1 + x] = by; mag[r1 + x] = Math.max(bm, rawM);
  }
  return { width, height, luma: sm[0], gx, gy, mag };
}

function growSurfaceRegion(photo: RgbaBuffer, edges: SurfaceEdgeGrid, seed: SurfacePoint): { readonly mask: Uint8Array; readonly box: SurfaceMaskBox } {
  const { width, height, data } = photo, total = width * height, sx = clamp(Math.round(seed.x), 1, width - 2), sy = clamp(Math.round(seed.y), 1, height - 2);
  let sr = 0, sg = 0, sb = 0, sN = 0, noise = 0;
  for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
    const x = clamp(sx + dx, 0, width - 1), y = clamp(sy + dy, 0, height - 1), p = (y * width + x) * 4;
    sr += SRGB8_TO_LINEAR[data[p]!]!; sg += SRGB8_TO_LINEAR[data[p + 1]!]!; sb += SRGB8_TO_LINEAR[data[p + 2]!]!; noise += edges.mag[y * width + x]!; sN += 1;
  }
  sr /= sN; sg /= sN; sb /= sN; noise /= sN;
  const seedSum = sr + sg + sb, seedL = linearLuma(sr, sg, sb), seedCr = seedSum > 0.015 ? sr / seedSum : 1 / 3, seedCg = seedSum > 0.015 ? sg / seedSum : 1 / 3;
  const chromaTol = Math.hypot(seedCr - 1 / 3, seedCg - 1 / 3) < 0.03 ? 0.09 : 0.055, edgeStop = clamp(noise * 1.6 + 9, 12, 22);
  const mask = new Uint8Array(total), seen = new Uint8Array(total), q = new Int32Array(total), L = edges.luma;
  let head = 0, tail = 0, minX = sx, maxX = sx, minY = sy, maxY = sy, area = 0;
  seen[sy * width + sx] = 1; mask[sy * width + sx] = 255; q[tail++] = sy * width + sx;
  while (head < tail) {
    const idx = q[head++]!, x = idx % width, y = (idx - x) / width;
    area += 1; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    for (const ni of [x > 0 ? idx - 1 : -1, x + 1 < width ? idx + 1 : -1, y > 0 ? idx - width : -1, y + 1 < height ? idx + width : -1]) {
      if (ni < 0 || seen[ni]) continue;
      seen[ni] = 1;
      if (edges.mag[ni]! > edgeStop) continue;
      const nx = ni % width, ny = (ni - nx) / width;
      // Narrow 2-px dark groove barrier stops region growing cleanly at box lid overhangs, pocket lips, and book gutters.
      if (nx >= 2 && nx < width - 2 && ny >= 2 && ny < height - 2) {
        const c = L[ni]!;
        if (Math.max(Math.min(L[ni - 2]!, L[ni + 2]!) - c, Math.min(L[ni - 2 * width]!, L[ni + 2 * width]!) - c) > 8.5) continue;
      }
      const p = ni * 4, r = SRGB8_TO_LINEAR[data[p]!]!, g = SRGB8_TO_LINEAR[data[p + 1]!]!, b = SRGB8_TO_LINEAR[data[p + 2]!]!;
      const sum = r + g + b, lr = (linearLuma(r, g, b) + 0.025) / (seedL + 0.025);
      if (lr < 0.24 || lr > 4.0 || (sum > 0.015 && seedSum > 0.015 && Math.abs(r / sum - seedCr) + Math.abs(g / sum - seedCg) > chromaTol)) continue;
      mask[ni] = 255; q[tail++] = ni;
    }
  }
  return { mask, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, area } };
}

function lineIntersect(a1: SurfacePoint, a2: SurfacePoint, b1: SurfacePoint, b2: SurfacePoint): SurfacePoint | null {
  const d = (a1.x - a2.x) * (b1.y - b2.y) - (a1.y - a2.y) * (b1.x - b2.x);
  if (Math.abs(d) < 1e-6) return null;
  const k1 = a1.x * a2.y - a1.y * a2.x, k2 = b1.x * b2.y - b1.y * b2.x;
  return { x: (k1 * (b1.x - b2.x) - (a1.x - a2.x) * k2) / d, y: (k1 * (b1.y - b2.y) - (a1.y - a2.y) * k2) / d };
}

function edgeSupport(edges: SurfaceEdgeGrid, a: SurfacePoint, b: SurfacePoint, minMag: number): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 16) return 0;
  const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len, steps = Math.max(12, Math.floor(len) - 6);
  let hits = 0;
  for (let i = 0; i < steps; i += 1) {
    const t = (3 + (i / Math.max(1, steps - 1)) * (len - 6)) / len, bx = a.x + (b.x - a.x) * t, by = a.y + (b.y - a.y) * t;
    for (let dn = -2.5; dn <= 2.5; dn += 0.85) {
      const idx = clamp(Math.round(by + ny * dn), 1, edges.height - 2) * edges.width + clamp(Math.round(bx + nx * dn), 1, edges.width - 2), m = edges.mag[idx]!;
      if (m >= minMag && Math.abs(edges.gx[idx]! * nx + edges.gy[idx]! * ny) >= m * 0.86) { hits += 1; break; }
    }
  }
  return hits / steps;
}

const quadArea = (q: SurfaceQuad) => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % 4]!; return s + a.x * b.y - b.x * a.y; }, 0)) * 0.5;
function orderCorners(pts: readonly SurfacePoint[]): SurfaceQuad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let tl = 0;
  for (let i = 1; i < 4; i += 1) if (sorted[i]!.x + sorted[i]!.y < sorted[tl]!.x + sorted[tl]!.y) tl = i;
  return [sorted[tl]!, sorted[(tl + 1) % 4]!, sorted[(tl + 2) % 4]!, sorted[(tl + 3) % 4]!];
}

function anglesOk(q: SurfaceQuad): boolean {
  for (let i = 0; i < 4; i += 1) {
    const p = q[(i + 3) % 4]!, c = q[i]!, n = q[(i + 1) % 4]!;
    const v1x = p.x - c.x, v1y = p.y - c.y, v2x = n.x - c.x, v2y = n.y - c.y;
    const cos = (v1x * v2x + v1y * v2y) / Math.max(1e-4, Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y));
    if (Math.abs(cos) > 0.50) return false; // requires interior angles within [60°, 120°]
  }
  return true;
}

function fitMaskStraightQuad(edges: SurfaceEdgeGrid, mask: Uint8Array, box: SurfaceMaskBox, seed: SurfacePoint): SurfaceQuad | null {
  if (box.w < 32 || box.h < 28 || box.area < box.w * box.h * 0.45
    || Number(box.x <= 4) + Number(box.y <= 4) + Number(box.x + box.w >= edges.width - 4) + Number(box.y + box.h >= edges.height - 4) >= 3) return null;
  const pts: SurfacePoint[] = [];
  for (let y = box.y; y < box.y + box.h; y += 1) for (let x = box.x, r = y * edges.width; x < box.x + box.w; x += 1) {
    if (mask[r + x]! >= 128 && (x === box.x || x === box.x + box.w - 1 || y === box.y || y === box.y + box.h - 1
      || mask[r + x - 1]! < 128 || mask[r + x + 1]! < 128 || mask[r - edges.width + x]! < 128 || mask[r + edges.width + x]! < 128)) pts.push({ x, y });
  }
  if (pts.length < 32) return null;
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: SurfacePoint, a: SurfacePoint, b: SurfacePoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: SurfacePoint[] = [], hi: SurfacePoint[] = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo.at(-2)!, lo.at(-1)!, p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i -= 1) { const p = pts[i]!; while (hi.length >= 2 && cross(hi.at(-2)!, hi.at(-1)!, p) <= 0) hi.pop(); hi.push(p); }
  const hull = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  while (hull.length > 4) {
    let best = 0, minA = Infinity;
    for (let i = 0; i < hull.length; i += 1) { const a = Math.abs(cross(hull[(i + hull.length - 1) % hull.length]!, hull[i]!, hull[(i + 1) % hull.length]!)); if (a < minA) { minA = a; best = i; } }
    hull.splice(best, 1);
  }
  if (hull.length !== 4) return null;
  const rough = orderCorners(hull);
  const fitted = [0, 1, 2, 3].map((i): readonly [SurfacePoint, SurfacePoint] => {
    const a = rough[i]!, b = rough[(i + 1) % 4]!, len = Math.hypot(b.x - a.x, b.y - a.y), tol = Math.max(3, len * 0.04);
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len, xs: number[] = [], ys: number[] = [];
    for (const p of pts) {
      const proj = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len;
      if (proj >= len * 0.08 && proj <= len * 0.92 && Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny) <= tol) { xs.push(p.x); ys.push(p.y); }
    }
    const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y), fit = horiz ? fitLinearOls(xs, ys) : fitLinearOls(ys, xs);
    return !fit ? [a, b] : horiz ? [{ x: a.x, y: fit.a + fit.b * a.x }, { x: b.x, y: fit.a + fit.b * b.x }] : [{ x: fit.a + fit.b * a.y, y: a.y }, { x: fit.a + fit.b * b.y, y: b.y }];
  });
  const corners = [0, 1, 2, 3].map((i) => lineIntersect(fitted[(i + 3) % 4]![0], fitted[(i + 3) % 4]![1], fitted[i]![0], fitted[i]![1]));
  if (corners.some((c) => !c)) return null;
  const quad = orderCorners(corners as SurfacePoint[]);
  if (!isRenderableQuad(quad) || !pointInQuad(seed, quad) || !anglesOk(quad) || Math.min(box.area, quadArea(quad)) / Math.max(box.area, quadArea(quad), 1) < 0.80) return null;
  return [0, 1, 2, 3].every((i) => edgeSupport(edges, quad[i]!, quad[(i + 1) % 4]!, 9) >= 0.68) ? quad : null;
}

/** Finds an enclosing straight-edged frame around `seed` (posters, canvases, screens), refining vertical edges to the exact outer border. */
function fitEnclosingFrame(edges: SurfaceEdgeGrid, seed: SurfacePoint, outsetPx: number): SurfaceQuad | null {
  const { width, height } = edges, sx = Math.round(seed.x), sy = Math.round(seed.y);
  const hLines: { y: number; x0: number; x1: number; score: number }[] = [];
  for (let y = 6; y < height - 6; y += 1) {
    let x0 = sx, x1 = sx, hits = 0;
    for (const dir of [-1, 1] as const) {
      let miss = 0;
      for (let x = sx + (dir > 0 ? 1 : 0); x >= 4 && x < width - 4; x += dir) {
        let ok = false;
        for (let dy = -1; dy <= 1 && !ok; dy += 1) { const i = (y + dy) * width + x; ok = Math.abs(edges.gy[i]!) >= 9 && Math.abs(edges.gy[i]!) > Math.abs(edges.gx[i]!) * 2.0; }
        if (ok) { if (dir < 0) x0 = x; else x1 = x; hits += 1; miss = 0; } else if ((miss += 1) > 5) break;
      }
    }
    if (x1 - x0 >= 44 && hits / (x1 - x0 + 1) >= 0.76 && Math.abs(edges.gy[y * width + sx]!) + hits > 30) hLines.push({ y, x0, x1, score: hits });
  }
  const topN = (arr: typeof hLines) => {
    const out: typeof hLines = [];
    for (const l of [...arr].sort((a, b) => b.score - a.score)) if (out.every((o) => Math.abs(o.y - l.y) > 8) && out.length < 6) out.push(l);
    return out;
  };
  const refineCol = (approxX: number, y0: number, y1: number, dir: -1 | 1): number => {
    let bestX = approxX, bestS = -1;
    for (let dx = -8; dx <= 8; dx += 1) {
      const cx = clamp(Math.round(approxX) + dx, 2, width - 3);
      let s = 0;
      for (let y = y0 + 4; y <= y1 - 4; y += 2) { const i = y * width + cx, ax = Math.abs(edges.gx[i]!); if (ax >= 8 && ax > Math.abs(edges.gy[i]!) * 1.8) s += ax; }
      if (s > bestS) { bestS = s; bestX = cx; }
    }
    return bestX + dir * outsetPx;
  };
  let best: SurfaceQuad | null = null, bestArea = 0;
  for (const top of topN(hLines.filter((l) => l.y < sy - 16))) for (const bot of topN(hLines.filter((l) => l.y > sy + 16))) {
    const w = (top.x1 + bot.x1 - top.x0 - bot.x0) * 0.5, h = bot.y - top.y;
    if (w < 44 || h < 44 || w > width * 0.9 || h > height * 0.9 || Math.abs(top.x0 - bot.x0) > w * 0.22 || Math.abs(top.x1 - bot.x1) > w * 0.22) continue;
    const xL = refineCol((top.x0 + bot.x0) * 0.5, top.y, bot.y, -1), xR = refineCol((top.x1 + bot.x1) * 0.5, top.y, bot.y, 1);
    const cand: SurfaceQuad = [{ x: xL, y: top.y - outsetPx }, { x: xR, y: top.y - outsetPx }, { x: xR, y: bot.y + outsetPx }, { x: xL, y: bot.y + outsetPx }];
    if (isRenderableQuad(cand) && pointInQuad(seed, cand) && [0, 1, 2, 3].every((i) => edgeSupport(edges, cand[i]!, cand[(i + 1) % 4]!, 9) >= 0.72)) {
      const area = quadArea(cand);
      if (area > bestArea) { bestArea = area; best = cand; }
    }
  }
  return best;
}

function fitArtworkIntoQuad(quad: SurfaceQuad, artAspect: number, isOpaqueRect: boolean): SurfaceQuad {
  if (isOpaqueRect) return quad;
  const h = homographyFromUnitSquare(quad);
  if (!h) return quad;
  const [tl, tr, br, bl] = quad, safeA = clamp(artAspect, 0.08, 12);
  const qw = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(br.x - bl.x, br.y - bl.y)) * 0.5;
  const qh = (Math.hypot(bl.x - tl.x, bl.y - tl.y) + Math.hypot(br.x - tr.x, br.y - tr.y)) * 0.5;
  const uH = qw / Math.max(1, qh) >= safeA ? clamp((0.44 * qh * safeA) / Math.max(1, qw), 0.12, 0.45) : 0.44;
  const vH = qw / Math.max(1, qh) >= safeA ? 0.44 : clamp((0.44 * qw / safeA) / Math.max(1, qh), 0.12, 0.45);
  const pts = ([[0.5 - uH, 0.5 - vH], [0.5 + uH, 0.5 - vH], [0.5 + uH, 0.5 + vH], [0.5 - uH, 0.5 + vH]] as const).map(([u, v]) => applyHomography(h, { x: u, y: v }));
  return pts.every((p): p is SurfacePoint => p !== null) && isRenderableQuad(pts) ? [pts[0]!, pts[1]!, pts[2]!, pts[3]!] : quad;
}

function fallbackQuad(w: number, h: number, box: SurfaceMaskBox, seed: SurfacePoint, artAspect: number): SurfaceQuad {
  const minD = Math.min(w, h), safeA = clamp(artAspect, 0.15, 8);
  const bounded = box.w >= minD * 0.16 && box.w <= w * 0.72 && box.h >= minD * 0.14 && box.h <= h * 0.78;
  let bw = clamp(bounded ? box.w * 0.80 : minD * 0.36, minD * 0.20, w * 0.66), bh = bw / safeA;
  const maxH = bounded ? Math.max(minD * 0.16, box.h * 0.82) : h * 0.54;
  if (bh > maxH) { bh = maxH; bw = Math.min(w * 0.72, bh * safeA); }
  const cx = clamp(bounded ? box.x + box.w * 0.5 : seed.x, bw * 0.5 + 8, w - bw * 0.5 - 8);
  const cy = clamp(bounded ? clamp(seed.y, box.y + bh * 0.5, box.y + box.h - bh * 0.5) : seed.y, bh * 0.5 + 8, h - bh * 0.5 - 8);
  return [{ x: cx - bw * 0.5, y: cy - bh * 0.5 }, { x: cx + bw * 0.5, y: cy - bh * 0.5 }, { x: cx + bw * 0.5, y: cy + bh * 0.5 }, { x: cx - bw * 0.5, y: cy + bh * 0.5 }];
}

function uprightCylinder(quad: SurfaceQuad, box: SurfaceMaskBox, w: number, h: number): SurfaceCylinder {
  const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), mid = (Math.min(...ys) + Math.max(...ys)) * 0.5;
  const fits = box.w >= x1 - x0 && box.w <= w * 0.72 && box.h <= h * 0.78;
  const radius = (fits ? box.w : (x1 - x0) * 1.2) * 0.5, top = fits ? box.y : Math.max(0, mid - radius * 1.2), end = fits ? box.y + box.h : Math.min(h, mid + radius * 1.2);
  const wrapH = Math.min(end - top, radius * 1.45), at = clamp(mid - top, wrapH * 0.5, end - top - wrapH * 0.5);
  return { originX: fits ? box.x + box.w * 0.5 : (x0 + x1) * 0.5, originY: top, axisX: 0, axisY: 1, radius, spanStart: 0, spanEnd: end - top, theta0: -0.78, theta1: 0.78, h0: at - wrapH * 0.5, h1: at + wrapH * 0.5, rimCurve: radius * 0.12 };
}

export function detectSurfaceAtPress(photo: RgbaBuffer, seed: SurfacePoint, artAspect: number, isOpaqueRect: boolean): DetectedSurface {
  const edges = buildEdgeGrid(photo), { mask, box } = growSurfaceRegion(photo, edges, seed);
  const cyl = tryDetectCylinder(photo, mask, box, seed) ?? tryDetectCylinderFromEdges(photo, edges, seed);
  if (cyl) {
    const body = new Uint8Array(photo.width * photo.height);
    for (let y = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1) {
      const dx = x - cyl.originX, dy = y - cyl.originY;
      if (Math.abs(dx * cyl.axisY - dy * cyl.axisX) <= cyl.radius * 0.96 && dx * cyl.axisX + dy * cyl.axisY >= cyl.spanStart && dx * cyl.axisX + dy * cyl.axisY <= cyl.spanEnd) body[y * photo.width + x] = 255;
    }
    const corners: SurfaceQuad = [{ x: cyl.originX - cyl.radius, y: cyl.originY + cyl.h0 }, { x: cyl.originX + cyl.radius, y: cyl.originY + cyl.h0 }, { x: cyl.originX + cyl.radius, y: cyl.originY + cyl.h1 }, { x: cyl.originX - cyl.radius, y: cyl.originY + cyl.h1 }];
    return { mode: 'cylinder', cylinder: cyl, corners, snappedEdges: false, planarFrameOnly: false, mask: body, spanPx: Math.max(cyl.radius * 2, cyl.spanEnd - cyl.spanStart) };
  }
  const frame = fitEnclosingFrame(edges, seed, isOpaqueRect ? 1.0 : 0), detected = frame ?? fitMaskStraightQuad(edges, mask, box, seed);
  if (detected) {
    const qMask = new Uint8Array(photo.width * photo.height);
    const x0 = clamp(Math.floor(Math.min(...detected.map((p) => p.x))), 0, photo.width - 1), x1 = clamp(Math.ceil(Math.max(...detected.map((p) => p.x))), 0, photo.width - 1);
    const y0 = clamp(Math.floor(Math.min(...detected.map((p) => p.y))), 0, photo.height - 1), y1 = clamp(Math.ceil(Math.max(...detected.map((p) => p.y))), 0, photo.height - 1);
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) if (pointInQuad({ x, y }, detected)) qMask[y * photo.width + x] = 255;
    const span = Math.max(32, Math.hypot(detected[1].x - detected[0].x, detected[1].y - detected[0].y), Math.hypot(detected[3].x - detected[0].x, detected[3].y - detected[0].y));
    return { mode: 'quad', cylinder: uprightCylinder(detected, box, photo.width, photo.height), corners: fitArtworkIntoQuad(detected, artAspect, isOpaqueRect), snappedEdges: true, planarFrameOnly: frame !== null, mask: qMask, spanPx: span };
  }
  const corners = fallbackQuad(photo.width, photo.height, box, seed, artAspect);
  return { mode: 'quad', cylinder: uprightCylinder(corners, box, photo.width, photo.height), corners, snappedEdges: false, planarFrameOnly: false, mask, spanPx: Math.max(32, Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y)) };
}
