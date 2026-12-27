/** Round-surface (cylinder) detection: mask silhouette + rim/shading fit, and edge-based fit for glossy/metallic vessels. */
import { clamp, CYLINDER_MAX_WRAP_THETA, linearLuma, SRGB8_TO_LINEAR, type RgbaBuffer, type SurfaceCylinder, type SurfaceEdgeGrid, type SurfaceMaskBox, type SurfacePoint } from './surfaceMath';

export function fitLinearOls(xs: readonly number[], ys: readonly number[]): { readonly a: number; readonly b: number } | null {
  const n = xs.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i += 1) { sx += xs[i]!; sy += ys[i]!; sxx += xs[i]! * xs[i]!; sxy += xs[i]! * ys[i]!; }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-9) return null;
  const b = (n * sxy - sx * sy) / den;
  return { a: (sy - b * sx) / n, b };
}

function fit3Normal(vals: readonly number[], f1: readonly number[], f2: readonly number[]) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  for (let i = 0; i < vals.length; i += 1) { const row = [1, f1[i]!, f2[i]!]; for (let p = 0; p < 3; p += 1) { r[p]! += row[p]! * vals[i]!; for (let q = 0; q < 3; q += 1) m[p]![q]! += row[p]! * row[q]!; } }
  for (let col = 0; col < 3; col += 1) {
    let piv = col;
    for (let row = col + 1; row < 3; row += 1) if (Math.abs(m[row]![col]!) > Math.abs(m[piv]![col]!)) piv = row;
    if (Math.abs(m[piv]![col]!) < 1e-12) return null;
    [m[col], m[piv]] = [m[piv]!, m[col]!]; [r[col], r[piv]] = [r[piv]!, r[col]!];
    for (let row = 0; row < 3; row += 1) if (row !== col) { const f = m[row]![col]! / m[col]![col]!; for (let q = 0; q < 3; q += 1) m[row]![q]! -= f * m[col]![q]!; r[row]! -= f * r[col]!; }
  }
  const c = [r[0]! / m[0]![0]!, r[1]! / m[1]![1]!, r[2]! / m[2]![2]!] as const;
  return { c, sse: vals.reduce((s, v, i) => s + (v - c[0] - c[1] * f1[i]! - c[2] * f2[i]!) ** 2, 0) };
}

function fitCurvedLambert(ys: readonly number[], xs: readonly number[], cosA: readonly number[], strict: boolean): { readonly ok: boolean; readonly limb: boolean } {
  const minY = Math.min(...ys), maxY = Math.max(...ys), rangeY = maxY - minY;
  if (maxY <= 0.02 || rangeY / maxY < (strict ? 0.22 : 0.24) || (!strict && rangeY < 0.055)) return { ok: false, limb: false };
  const linear = fitLinearOls(xs, ys), lambert = fit3Normal(ys, cosA, xs);
  if (!linear || !lambert) return { ok: false, limb: false };
  const linSse = ys.reduce((s, v, i) => s + (v - linear.a - linear.b * xs[i]!) ** 2, 0);
  if (strict) {
    const mean = ys.reduce((s, v) => s + v, 0) / ys.length, totV = ys.reduce((s, v) => s + (v - mean) ** 2, 0);
    return { ok: totV > 1e-6 && 1 - lambert.sse / totV >= 0.78 && lambert.sse <= linSse * 0.55 && lambert.c[1] >= Math.max(0.015, 0.08 * Math.max(0.05, lambert.c[0])), limb: false };
  }
  const interiorMax = Math.max(...ys.slice(3, -3));
  const limb = interiorMax > Math.min(ys[0]!, ys.at(-1)!) + rangeY * 0.35 && interiorMax > Math.max(ys[0]!, ys.at(-1)!) + rangeY * 0.10;
  return { ok: lambert.sse <= linSse * 0.72 || limb, limb };
}

function measureRimSag(mask: Uint8Array, w: number, h: number, box: SurfaceMaskBox, ox: number, oy: number, ax: number, ay: number, radius: number, spanEnd: number, end: 1 | -1): number | null {
  const n = clamp(Math.round(radius), 9, 35), ts: number[] = [], sq: number[] = [], startH = end > 0 ? spanEnd : 0, reach = Math.max(5, radius * 1.1);
  for (let j = 0; j < n; j += 1) {
    const s = (-0.82 + (1.64 * j) / (n - 1)) * radius;
    let found: number | null = null;
    for (let step = 0; step <= reach * 3; step += 1) {
      const hv = startH + end * (step / 3 - 2), ix = Math.floor(ox + s * ay + hv * ax), iy = Math.floor(oy - s * ax + hv * ay);
      if (ix < box.x || ix >= box.x + box.w || iy < box.y || iy >= box.y + box.h || ix < 0 || iy < 0 || ix >= w || iy >= h || mask[iy * w + ix]! < 128) { found = hv; break; }
    }
    if (found === null) return null;
    ts.push(found); sq.push(Math.sqrt(Math.max(0, 1 - (s / radius) ** 2)));
  }
  const fit = fitLinearOls(sq, ts);
  if (!fit) return null;
  const rms = Math.sqrt(ts.reduce((s, v, i) => s + (v - fit.a - fit.b * sq[i]!) ** 2, 0) / ts.length), sag = fit.b * end;
  return sag >= Math.max(1.5, 0.045 * radius) && sag <= 0.85 * radius && rms <= Math.max(1.1, 0.14 * sag) && Math.abs(fit.a - startH) <= Math.max(4, 0.18 * radius) ? (end > 0 ? sag : -sag) : null;
}

export function tryDetectCylinder(photo: RgbaBuffer, mask: Uint8Array, box: SurfaceMaskBox, seed: SurfacePoint): SurfaceCylinder | null {
  if (box.w < 24 || box.h < 28 || Number(box.x <= 4) + Number(box.y <= 4) + Number(box.x + box.w >= photo.width - 4) + Number(box.y + box.h >= photo.height - 4) >= 3) return null;
  const seedCol = clamp(Math.round(seed.x), box.x, box.x + box.w - 1), rows: { y: number; left: number; right: number; w: number }[] = [];
  for (let y = box.y; y < box.y + box.h; y += 1) {
    const r = y * photo.width;
    let anchor = mask[r + seedCol]! >= 128 ? seedCol : -1;
    for (let d = 1; anchor < 0 && d <= Math.min(48, box.w >> 1); d += 1) {
      if (seedCol - d >= box.x && mask[r + seedCol - d]! >= 128) anchor = seedCol - d;
      else if (seedCol + d < box.x + box.w && mask[r + seedCol + d]! >= 128) anchor = seedCol + d;
    }
    if (anchor < 0) continue;
    let first = anchor, last = anchor;
    while (first > box.x && mask[r + first - 1]! >= 128) first -= 1;
    while (last + 1 < box.x + box.w && mask[r + last + 1]! >= 128) last += 1;
    if (last - first >= 16) rows.push({ y: y + 0.5, left: first, right: last + 1, w: last - first + 1 });
  }
  if (rows.length < 20) return null;
  const hist = new Map<number, number>();
  for (const row of rows) { const b = Math.round(row.w / 3) * 3; hist.set(b, (hist.get(b) ?? 0) + 1); }
  let modeW = 0, modeC = 0;
  for (const [k] of hist) { let c = 0; for (let d = -6; d <= 6; d += 3) c += hist.get(k + d) ?? 0; if (c > modeC) { modeC = c; modeW = k; } }
  let run = modeW >= 22 ? rows.filter((row) => Math.abs(row.w - modeW) <= Math.max(4, modeW * 0.11)) : [];
  if (run.length < Math.max(18, box.h * 0.34)) return null;
  let leftL: { a: number; b: number } | null = null, rightL: { a: number; b: number } | null = null;
  for (let pass = 0; pass < 3; pass += 1) {
    leftL = fitLinearOls(run.map((r) => r.y), run.map((r) => r.left)); rightL = fitLinearOls(run.map((r) => r.y), run.map((r) => r.right));
    if (!leftL || !rightL) return null;
    const lim = Math.max(2.5, modeW * 0.04), kept = run.filter((r) => Math.abs(r.left - leftL!.a - leftL!.b * r.y) <= lim && Math.abs(r.right - rightL!.a - rightL!.b * r.y) <= lim);
    if (kept.length === run.length || kept.length < 16) break;
    run = kept;
  }
  if (!leftL || !rightL || run.length < Math.max(16, box.h * 0.30)) return null;
  const sse = run.reduce((s, r) => s + (r.left - leftL!.a - leftL!.b * r.y) ** 2 + (r.right - rightL!.a - rightL!.b * r.y) ** 2, 0), slope = (leftL.b + rightL.b) * 0.5;
  if (Math.sqrt(sse / (2 * run.length)) > Math.max(2.8, modeW * 0.025) || Math.abs(leftL.b - rightL.b) > 0.18 || Math.abs(slope) > 0.49) return null;
  const norm = Math.hypot(slope, 1), axisX = slope / norm, axisY = 1 / norm, y0 = run[0]!.y, y1 = run.at(-1)!.y;
  const radius = Math.max(10, ((rightL.a - leftL.a) + (rightL.b - leftL.b) * (y0 + y1) * 0.5) * 0.5 / norm), spanEnd = (y1 - y0) * norm;
  const originX = (leftL.a + rightL.a) * 0.5 + slope * y0, originY = y0;
  if (spanEnd < radius * 0.65) return null;
  const botRim = measureRimSag(mask, photo.width, photo.height, box, originX, originY, axisX, axisY, radius, spanEnd, 1);
  const topRim = measureRimSag(mask, photo.width, photo.height, box, originX, originY, axisX, axisY, radius, spanEnd, -1);
  if (botRim === null && topRim === null) {
    const bins = 20, lists: number[][] = Array.from({ length: bins }, () => []);
    for (let y = box.y; y < box.y + box.h; y += 1) for (let x = box.x, row = y * photo.width; x < box.x + box.w; x += 1) {
      if (mask[row + x]! < 128) continue;
      const dx = x + 0.5 - originX, dy = y + 0.5 - originY, hv = dx * axisX + dy * axisY, ratio = (dx * axisY - dy * axisX) / radius;
      if (hv >= 0 && hv <= spanEnd && ratio > -0.94 && ratio < 0.94) { const p = (row + x) * 4; lists[Math.floor(((ratio + 0.94) / 1.88) * bins)]!.push(linearLuma(SRGB8_TO_LINEAR[photo.data[p]!]!, SRGB8_TO_LINEAR[photo.data[p + 1]!]!, SRGB8_TO_LINEAR[photo.data[p + 2]!]!)); }
    }
    const lum: number[] = [], cosA: number[] = [], sinA: number[] = [];
    for (let k = 0; k < bins; k += 1) if (lists[k]!.length >= 3) { lists[k]!.sort((a, b) => a - b); const r = -0.94 + ((k + 0.5) * 1.88) / bins; lum.push(lists[k]![lists[k]!.length >> 1]!); cosA.push(Math.sqrt(Math.max(0, 1 - r * r))); sinA.push(r); }
    if (lum.length < 14 || !fitCurvedLambert(lum, sinA, cosA, true).ok) return null;
  }
  const rimCurve = clamp((botRim ?? (topRim !== null ? -topRim : radius * 0.12)) * 0.62, -radius * 0.20, radius * 0.20);
  const wrapH = clamp(Math.min(spanEnd * 0.72, radius * 1.45), spanEnd * 0.42, spanEnd * 0.86);
  const centerH = clamp((seed.x - originX) * axisX + (seed.y - originY) * axisY, wrapH * 0.52, spanEnd - wrapH * 0.52), halfT = clamp(0.78, 0.48, CYLINDER_MAX_WRAP_THETA * 0.78);
  return { originX, originY, axisX, axisY, radius, spanStart: 0, spanEnd, theta0: -halfT, theta1: halfT, h0: centerH - wrapH * 0.5, h1: centerH + wrapH * 0.5, rimCurve };
}

/** Edge-based cylinder finder for glossy/metallic bottles and glazed mugs split by highlights or handles. */
export function tryDetectCylinderFromEdges(photo: RgbaBuffer, edges: SurfaceEdgeGrid, seed: SurfacePoint): SurfaceCylinder | null {
  const { width, height } = edges, sx = clamp(Math.round(seed.x), 8, width - 9), sy = clamp(Math.round(seed.y), 8, height - 9);
  const bHalf = clamp(Math.round(height * 0.085), 18, 64), yB0 = Math.max(4, sy - bHalf), yB1 = Math.min(height - 5, sy + bHalf), bRows = yB1 - yB0 + 1;
  if (bRows < 20) return null;
  const colScore = new Float32Array(width);
  for (let x = 4; x < width - 4; x += 1) {
    let sup = 0, sum = 0;
    for (let y = yB0; y <= yB1; y += 1) { let best = 0; for (let dx = -1; dx <= 1; dx += 1) { const i = y * width + x + dx, ax = Math.abs(edges.gx[i]!); if (ax >= 8 && ax > Math.abs(edges.gy[i]!) * 1.45 && ax > best) best = ax; } if (best > 0) { sup += 1; sum += Math.min(best, 80); } }
    if (sup >= bRows * 0.5) colScore[x] = (sum / bRows) * (sup / bRows);
  }
  const minHW = Math.max(18, Math.round(width * 0.04)), maxHW = Math.round(width * 0.30);
  const peaks = (dir: -1 | 1) => {
    const out: { x: number; s: number }[] = [];
    for (let x = sx + dir * minHW, end = clamp(sx + dir * maxHW, 4, width - 5); dir < 0 ? x >= end : x <= end; x += dir) { const s = colScore[x]!; if (s >= 8 && s >= colScore[x - 1]! && s >= colScore[x + 1]! && s >= colScore[x - 2]! && s >= colScore[x + 2]!) out.push({ x, s }); }
    const strongest = [...out].sort((a, b) => b.s - a.s).slice(0, 4);
    return [...new Set([...strongest, ...out.slice(-3)].map((c) => c.x))];
  };
  const lefts = peaks(-1), rights = peaks(1);
  if (!lefts.length || !rights.length) return null;
  const meanRgb = (x0: number, x1: number, y0: number, y1: number, stepY = 2): readonly [number, number, number] | null => {
    const ax0 = clamp(x0, 0, width - 1), ax1 = clamp(x1, 0, width - 1);
    if (ax1 <= ax0) return null;
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let y = y0; y <= y1; y += stepY) for (let x = ax0; x <= ax1; x += 2) { const p = (y * width + x) * 4; sr += SRGB8_TO_LINEAR[photo.data[p]!]!; sg += SRGB8_TO_LINEAR[photo.data[p + 1]!]!; sb += SRGB8_TO_LINEAR[photo.data[p + 2]!]!; n += 1; }
    return n > 2 ? [sr / n, sg / n, sb / n] : null;
  };
  const stepDiff = (a: readonly [number, number, number], b: readonly [number, number, number]) => {
    const sa = a[0] + a[1] + a[2], sb = b[0] + b[1] + b[2];
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= 0.085 || (sa > 0.02 && sb > 0.02 && Math.abs(a[0] / sa - b[0] / sb) + Math.abs(a[1] / sa - b[1] / sb) >= 0.05);
  };

  let bestCyl: SurfaceCylinder | null = null, bestScore = -1;
  for (const xL of lefts) for (const xR of rights) {
    const spanW = xR - xL, rel = (sx - xL) / Math.max(1, spanW);
    if (spanW < 36 || spanW > width * 0.52 || rel < 0.12 || rel > 0.88) continue;
    const seedRgb = meanRgb(Math.round(xL + spanW * 0.22), Math.round(xR - spanW * 0.22), sy, sy, 1);
    if (!seedRgb) continue;
    const sSum = seedRgb[0] + seedRgb[1] + seedRgb[2], sCr = sSum > 0.02 ? seedRgb[0] / sSum : 1 / 3, sCg = sSum > 0.02 ? seedRgb[1] / sSum : 1 / 3;
    const maxDrift = Math.max(4, Math.round(spanW * 0.11)), maxGap = Math.max(22, Math.round(spanW * 0.24));
    const nearE = (col: number, base: number, y: number): number | null => {
      let bx: number | null = null, ba = 0;
      for (let dx = -2; dx <= 2; dx += 1) { const cx = clamp(col + dx, 1, width - 2); if (Math.abs(cx - base) > maxDrift) continue; const i = y * width + cx, ax = Math.abs(edges.gx[i]!); if (ax >= 7 && ax > Math.abs(edges.gy[i]!) * 1.35 && ax > ba) { ba = ax; bx = cx; } }
      return bx;
    };
    const trace = (step: -1 | 1): number => {
      let cL = xL, cR = xR, last = sy, missB = 0, mL = 0, mR = 0, matM = 0;
      for (let y = sy; y >= 4 && y < height - 4; y += step) {
        const rgb = meanRgb(Math.round(cL + (cR - cL) * 0.22), Math.round(cR - (cR - cL) * 0.22), y, y, 1);
        if (rgb) { const sum = rgb[0] + rgb[1] + rgb[2], lr = (sum + 0.04) / (sSum + 0.04), cD = sum > 0.02 && sSum > 0.02 ? Math.abs(rgb[0] / sum - sCr) + Math.abs(rgb[1] / sum - sCg) : 0; if (cD > 0.075 || lr < 0.28 || lr > 3.2) { if ((matM += 1) >= 4) break; } else matM = 0; }
        const hL = nearE(cL, xL, y), hR = nearE(cR, xR, y);
        if (hL !== null) { cL = hL; mL = 0; } else mL += 1; if (hR !== null) { cR = hR; mR = 0; } else mR += 1;
        if ((hL !== null && hR !== null) || (hL !== null && mR <= maxGap) || (hR !== null && mL <= maxGap)) { last = y; missB = 0; } else if ((missB += 1) > 10) break;
      }
      return last;
    };
    const topY = trace(-1), botY = trace(1), bodyH = botY - topY;
    if (bodyH < spanW * 0.58 || bodyH > height * 0.88 || (botY >= height - 8 && bodyH < spanW * 1.15)) continue;
    const bins = 20, lSum = new Float64Array(bins), lSq = new Float64Array(bins), cnt = new Uint32Array(bins);
    for (let y = topY + Math.round(bodyH * 0.15); y <= botY - Math.round(bodyH * 0.15); y += 2) for (let x = xL + 3; x <= xR - 3; x += 1) {
      const b = Math.min(bins - 1, Math.floor(((x - xL) / spanW) * bins)), p = (y * width + x) * 4;
      const lv = linearLuma(SRGB8_TO_LINEAR[photo.data[p]!]!, SRGB8_TO_LINEAR[photo.data[p + 1]!]!, SRGB8_TO_LINEAR[photo.data[p + 2]!]!);
      lSum[b]! += lv; lSq[b]! += lv * lv; cnt[b]! += 1;
    }
    const xs: number[] = [], ys: number[] = [], cosA: number[] = [];
    let withinV = 0, totN = 0;
    for (let b = 0; b < bins; b += 1) if (cnt[b]! >= 4) { const m = lSum[b]! / cnt[b]!, u = -0.9 + ((b + 0.5) * 1.8) / bins; xs.push(u); ys.push(m); cosA.push(Math.sqrt(Math.max(0, 1 - u * u))); withinV += Math.max(0, lSq[b]! - cnt[b]! * m * m); totN += cnt[b]!; }
    if (ys.length < 14 || totN < 64) continue;
    const gMean = ys.reduce((a, b) => a + b, 0) / ys.length, betweenV = ys.reduce((a, v) => a + (v - gMean) ** 2, 0) / ys.length;
    const fit = fitCurvedLambert(ys, xs, cosA, false);
    if (betweenV / (betweenV + withinV / totN + 1e-9) < 0.52 || !fit.ok) continue;
    const y0c = topY + Math.round(bodyH * 0.2), y1c = botY - Math.round(bodyH * 0.2);
    const outL = meanRgb(xL - 16, xL - 5, y0c, y1c), inL = meanRgb(xL + 5, xL + 16, y0c, y1c), inR = meanRgb(xR - 16, xR - 5, y0c, y1c), outR = meanRgb(xR + 5, xR + 16, y0c, y1c);
    if (!outL || !inL || !inR || !outR || !stepDiff(outL, inL) || !stepDiff(inR, outR)) continue;
    let straightH = 0;
    for (const cy of [topY, botY]) {
      let hits = 0;
      for (let x = xL + 4; x < xR - 4; x += 1) for (let dy = -2; dy <= 2; dy += 1) { const i = clamp(cy + dy, 1, height - 2) * width + x; if (Math.abs(edges.gy[i]!) >= 10 && Math.abs(edges.gy[i]!) > Math.abs(edges.gx[i]!) * 2.5) { hits += 1; break; } }
      if (hits / Math.max(1, xR - xL - 8) >= 0.62) straightH += 1;
    }
    if (straightH === 2) continue;
    // The outer outline before a rib or a highlight inside it.
    const score = (colScore[xL]! + colScore[xR]!) * spanW * (fit.limb ? 1.5 : 1);
    if (score > bestScore) {
      bestScore = score;
      const radius = spanW * 0.5, wrapH = clamp(Math.min(bodyH * 0.68, radius * 1.45), bodyH * 0.38, bodyH * 0.82), centerH = clamp(sy - topY, wrapH * 0.52, bodyH - wrapH * 0.52);
      bestCyl = { originX: (xL + xR) * 0.5, originY: topY, axisX: 0, axisY: 1, radius, spanStart: 0, spanEnd: bodyH, theta0: -0.78, theta1: 0.78, h0: centerH - wrapH * 0.5, h1: centerH + wrapH * 0.5, rimCurve: clamp(radius * 0.08, 2, 18) };
    }
  }
  return bestCyl;
}
