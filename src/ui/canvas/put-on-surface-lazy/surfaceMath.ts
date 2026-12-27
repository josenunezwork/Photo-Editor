/** Linear-light LUTs, box-Gaussian blur, cylinder projection/wrapping, and trimmed quad projection. */
import { linearLuma709, linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { boxBlurExtrapolated } from '@/lib/pixelOps/scalarFieldFilter';

export interface SurfacePoint { readonly x: number; readonly y: number }
export type SurfaceQuad = readonly [SurfacePoint, SurfacePoint, SurfacePoint, SurfacePoint];
export interface RgbaBuffer { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface SurfaceMaskBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly area: number }
export interface SurfaceEdgeGrid { readonly width: number; readonly height: number; readonly luma: Float32Array; readonly gx: Float32Array; readonly gy: Float32Array; readonly mag: Float32Array }
export interface SurfaceCylinder {
  readonly originX: number; readonly originY: number; readonly axisX: number; readonly axisY: number;
  readonly radius: number; readonly spanStart: number; readonly spanEnd: number;
  readonly theta0: number; readonly theta1: number; readonly h0: number; readonly h1: number; readonly rimCurve: number;
}
export interface CylinderPlacement { readonly cx: number; readonly cy: number; readonly scale: number }
export interface SurfaceArtworkCrop { readonly cropX: number; readonly cropY: number; readonly trimmedWidth: number; readonly trimmedHeight: number; readonly originalWidth: number; readonly originalHeight: number }
export interface WarpedCylinder { readonly rgba: Uint8Array; readonly columns: number; readonly rows: number; readonly bounds: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }; readonly isWhole: boolean }

export const CYLINDER_MAX_WRAP_THETA = 1.18;
export const linearLuma = linearLuma709;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const SRGB8_TO_LINEAR: Float32Array = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const LINEAR_LUT_N = 4096;
const LINEAR_TO_SRGB8: Uint8Array = Uint8Array.from({ length: LINEAR_LUT_N + 1 }, (_, i) => clamp(Math.round(linearToSrgb(i / LINEAR_LUT_N) * 255), 0, 255));
export const encodeLinearToSrgb8 = (linear: number): number => (!(linear > 0) ? 0 : linear >= 1 ? 255 : LINEAR_TO_SRGB8[Math.round(linear * LINEAR_LUT_N)]!);

/** 3-pass extrapolated separable box-Gaussian blur (Kovesi 2010), O(W·H) regardless of sigma. */
export function blurScalarFieldGaussian(field: Float32Array, width: number, height: number, sigma: number): Float32Array {
  if (sigma < 0.5) return field.slice();
  let wl = Math.floor(Math.sqrt((12 * sigma * sigma) / 3 + 1));
  if ((wl & 1) === 0) wl -= 1;
  wl = Math.max(1, wl);
  const wu = wl + 2, m = clamp(Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4)), 0, 3);
  let cur = field, ran = false;
  for (let i = 0; i < 3; i += 1) { const r = ((i < m ? wl : wu) - 1) >> 1; if (r > 0) { cur = boxBlurExtrapolated(cur, width, height, r); ran = true; } }
  return ran ? cur : field.slice();
}

export function trimTransparentArtwork(source: RgbaBuffer, padPx = 2): { readonly rgba: RgbaBuffer; readonly crop: SurfaceArtworkCrop; readonly isOpaqueRect: boolean } {
  const { width, height, data } = source;
  let minX = width, minY = height, maxX = -1, maxY = -1, opaque = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0, row = y * width; x < width; x += 1) {
    const a = data[(row + x) * 4 + 3]!;
    if (a > 2) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; if (a >= 240) opaque += 1; }
  }
  const total = Math.max(1, width * height), full = { cropX: 0, cropY: 0, trimmedWidth: width, trimmedHeight: height, originalWidth: width, originalHeight: height };
  if (maxX < minX || maxY < minY) return { rgba: source, crop: full, isOpaqueRect: false };
  const x0 = Math.max(0, minX - padPx), y0 = Math.max(0, minY - padPx), x1 = Math.min(width, maxX + 1 + padPx), y1 = Math.min(height, maxY + 1 + padPx);
  const w = x1 - x0, h = y1 - y0, isOpaqueRect = opaque / total >= 0.94 && (w * h) / total >= 0.94;
  if (w === width && h === height) return { rgba: source, crop: full, isOpaqueRect };
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) out.set(data.subarray(((y0 + row) * width + x0) * 4, ((y0 + row) * width + x0 + w) * 4), row * w * 4);
  return { rgba: { width: w, height: h, data: out }, crop: { cropX: x0, cropY: y0, trimmedWidth: w, trimmedHeight: h, originalWidth: width, originalHeight: height }, isOpaqueRect };
}

export function cylinderPointAt(cyl: SurfaceCylinder, theta: number, h: number): SurfacePoint {
  const s = cyl.radius * Math.sin(theta), hb = h + cyl.rimCurve * (Math.cos(theta) - Math.cos((cyl.theta1 - cyl.theta0) * 0.5));
  return { x: cyl.originX + s * cyl.axisY + hb * cyl.axisX, y: cyl.originY - s * cyl.axisX + hb * cyl.axisY };
}

export function cylinderDocToUv(cyl: SurfaceCylinder, px: number, py: number): SurfacePoint | null {
  const dx = px - cyl.originX, dy = py - cyl.originY, ratio = (dx * cyl.axisY - dy * cyl.axisX) / cyl.radius;
  if (!(ratio > -0.999 && ratio < 0.999)) return null;
  const theta = Math.asin(ratio), h = (dx * cyl.axisX + dy * cyl.axisY) - cyl.rimCurve * (Math.cos(theta) - Math.cos((cyl.theta1 - cyl.theta0) * 0.5));
  const spanT = cyl.theta1 - cyl.theta0, spanH = cyl.h1 - cyl.h0;
  return Math.abs(spanT) < 1e-6 || Math.abs(spanH) < 1e-6 ? null : { x: (theta - cyl.theta0) / spanT, y: (h - cyl.h0) / spanH };
}

export function cylinderMetrics(cyl: SurfaceCylinder, placement: CylinderPlacement, artAspect: number) {
  const surfW = Math.max(8, cyl.radius * Math.abs(cyl.theta1 - cyl.theta0)), surfH = Math.max(8, Math.abs(cyl.h1 - cyl.h0));
  const safeA = Number.isFinite(artAspect) && artAspect > 0.02 && artAspect < 50 ? artAspect : 1;
  const baseH = surfW / surfH >= safeA ? surfH : surfW / safeA;
  return { artW: baseH * safeA * placement.scale, artH: baseH * placement.scale, surfW, surfH };
}

export function cylinderArtworkPoint(cyl: SurfaceCylinder, placement: CylinderPlacement, artAspect: number, au: number, av: number): SurfacePoint | null {
  const { artW, artH, surfW, surfH } = cylinderMetrics(cyl, placement, artAspect);
  const theta = cyl.theta0 + (cyl.theta1 - cyl.theta0) * (placement.cx + ((au - 0.5) * artW) / surfW);
  return Math.abs(theta) >= Math.PI * 0.495 ? null : cylinderPointAt(cyl, theta, cyl.h0 + (cyl.h1 - cyl.h0) * (placement.cy + ((av - 0.5) * artH) / surfH));
}

export function cylinderArtworkCorners(cyl: SurfaceCylinder, placement: CylinderPlacement, artAspect: number): SurfaceQuad | null {
  const pts = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([u, v]) => cylinderArtworkPoint(cyl, placement, artAspect, u, v));
  return pts.every((p): p is SurfacePoint => p !== null) ? [pts[0]!, pts[1]!, pts[2]!, pts[3]!] : null;
}

export function cylinderArtworkOutline(cyl: SurfaceCylinder, placement: CylinderPlacement, artAspect: number, steps = 16): SurfacePoint[] {
  const out: SurfacePoint[] = [];
  for (const [u0, v0, u1, v1] of [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]] as const) {
    for (let i = 0; i < steps; i += 1) { const p = cylinderArtworkPoint(cyl, placement, artAspect, u0 + (u1 - u0) * (i / steps), v0 + (v1 - v0) * (i / steps)); if (p) out.push(p); }
  }
  return out;
}

export function moveOnCylinder(cyl: SurfaceCylinder, placement: CylinderPlacement, fromDoc: SurfacePoint, toDoc: SurfacePoint): CylinderPlacement {
  const uv0 = cylinderDocToUv(cyl, fromDoc.x, fromDoc.y), uv1 = cylinderDocToUv(cyl, toDoc.x, toDoc.y);
  return uv0 && uv1 ? { ...placement, cx: clamp(placement.cx + (uv1.x - uv0.x), -0.5, 1.5), cy: clamp(placement.cy + (uv1.y - uv0.y), -0.5, 1.5) } : placement;
}

export function scaleOnCylinder(cyl: SurfaceCylinder, placement: CylinderPlacement, artAspect: number, startDoc: SurfacePoint, currentDoc: SurfacePoint): CylinderPlacement {
  const uv0 = cylinderDocToUv(cyl, startDoc.x, startDoc.y), uv1 = cylinderDocToUv(cyl, currentDoc.x, currentDoc.y);
  if (!uv0 || !uv1) return placement;
  const { surfW, surfH } = cylinderMetrics(cyl, placement, artAspect);
  const d0 = Math.hypot((uv0.x - placement.cx) * surfW, (uv0.y - placement.cy) * surfH), d1 = Math.hypot((uv1.x - placement.cx) * surfW, (uv1.y - placement.cy) * surfH);
  return d0 < 4 ? placement : { ...placement, scale: clamp(placement.scale * (d1 / d0), 0.12, 3.2) };
}

export const scaleCylinder = (cyl: SurfaceCylinder, sx: number, sy: number): SurfaceCylinder => {
  const s = (sx + sy) * 0.5;
  return { ...cyl, originX: cyl.originX * sx, originY: cyl.originY * sy, radius: cyl.radius * s, spanStart: cyl.spanStart * s, spanEnd: cyl.spanEnd * s, h0: cyl.h0 * s, h1: cyl.h1 * s, rimCurve: cyl.rimCurve * s };
};

/** Projects corners of trimmed content back to the layer's full source rectangle so text/logos stay live quads. */
export function projectTrimmedQuadToSourceQuad(crop: SurfaceArtworkCrop | null, trimmed: SurfaceQuad): SurfaceQuad | null {
  if (!crop || (crop.cropX === 0 && crop.cropY === 0 && crop.trimmedWidth === crop.originalWidth && crop.trimmedHeight === crop.originalHeight)) return isRenderableQuad(trimmed) ? trimmed : null;
  const [tl, tr, br, bl] = trimmed, flat = Math.hypot(tl.x + br.x - tr.x - bl.x, tl.y + br.y - tr.y - bl.y) < 1e-6;
  const bent = flat ? null : homographyFromRect(crop.trimmedWidth, crop.trimmedHeight, trimmed);
  if (!flat && !bent) return null;
  const pts = [{ x: -crop.cropX, y: -crop.cropY }, { x: crop.originalWidth - crop.cropX, y: -crop.cropY }, { x: crop.originalWidth - crop.cropX, y: crop.originalHeight - crop.cropY }, { x: -crop.cropX, y: crop.originalHeight - crop.cropY }]
    .map((pt) => bent ? applyHomography(bent, pt) : { x: tl.x + (pt.x / crop.trimmedWidth) * (tr.x - tl.x) + (pt.y / crop.trimmedHeight) * (bl.x - tl.x), y: tl.y + (pt.x / crop.trimmedWidth) * (tr.y - tl.y) + (pt.y / crop.trimmedHeight) * (bl.y - tl.y) });
  return pts.every((p): p is SurfacePoint => p !== null) && isRenderableQuad(pts) ? [pts[0]!, pts[1]!, pts[2]!, pts[3]!] : null;
}

export function pointInQuad(p: SurfacePoint, quad: SurfaceQuad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i]!, b = quad[(i + 1) % 4]!, c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(c) < 1e-5) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return sign !== 0;
}

const cubicW = (d: number) => { const a = Math.abs(d); return a < 1 ? (1.5 * a - 2.5) * a * a + 1 : a < 2 ? ((-0.5 * a + 2.5) * a - 4) * a + 2 : 0; };

function sampleArtwork(art: RgbaBuffer, fx: number, fy: number, bicubic: boolean, out: Float64Array): void {
  const { width, height, data } = art;
  if (fx < -0.5 || fy < -0.5 || fx > width - 0.5 || fy > height - 0.5) { out.fill(0); return; }
  const ix = Math.floor(fx), iy = Math.floor(fy), lo = bicubic ? -1 : 0, hi = bicubic ? 2 : 1, tx = fx - ix, ty = fy - iy;
  let r = 0, g = 0, b = 0, a = 0;
  for (let dy = lo; dy <= hi; dy += 1) {
    const yy = bicubic ? clamp(iy + dy, 0, height - 1) : iy + dy;
    if (!bicubic && (yy < 0 || yy >= height)) continue;
    const wy = bicubic ? cubicW(iy + dy - fy) : (dy === 0 ? 1 - ty : ty), row = yy * width;
    for (let dx = lo; dx <= hi; dx += 1) {
      const xx = bicubic ? clamp(ix + dx, 0, width - 1) : ix + dx;
      if (!bicubic && (xx < 0 || xx >= width)) continue;
      const p = (row + xx) * 4, pa = data[p + 3]! * (1 / 255);
      if (pa <= 0) continue;
      const wa = wy * (bicubic ? cubicW(ix + dx - fx) : (dx === 0 ? 1 - tx : tx)) * pa;
      r += SRGB8_TO_LINEAR[data[p]!]! * wa; g += SRGB8_TO_LINEAR[data[p + 1]!]! * wa; b += SRGB8_TO_LINEAR[data[p + 2]!]! * wa; a += wa;
    }
  }
  const ca = clamp(a, 0, 1);
  out[0] = clamp(r, 0, ca); out[1] = clamp(g, 0, ca); out[2] = clamp(b, 0, ca); out[3] = ca;
}

/** Linear-light inverse cylindrical wrap clipped cleanly to the cylinder's silhouette and body span. */
export function warpArtworkToCylinder(artwork: RgbaBuffer, cyl: SurfaceCylinder, placement: CylinderPlacement, docWidth: number, docHeight: number, maxOutEdge: number): WarpedCylinder | null {
  const artAspect = artwork.width / Math.max(1, artwork.height), { artW, artH, surfW, surfH } = cylinderMetrics(cyl, placement, artAspect);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i <= 24; i += 1) for (const [u, v] of [[i / 24, 0], [i / 24, 1], [0, i / 24], [1, i / 24]] as const) {
    const p = cylinderArtworkPoint(cyl, placement, artAspect, u, v);
    if (p) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, Math.floor(minX) - 2), y0 = Math.max(0, Math.floor(minY) - 2), x1 = Math.min(docWidth, Math.ceil(maxX) + 2), y1 = Math.min(docHeight, Math.ceil(maxY) + 2);
  const bw = x1 - x0, bh = y1 - y0;
  if (bw < 2 || bh < 2) return null;
  const scale = maxOutEdge > 0 && Math.max(bw, bh) > maxOutEdge ? maxOutEdge / Math.max(bw, bh) : 1;
  const columns = Math.max(2, Math.round(bw * scale)), rows = Math.max(2, Math.round(bh * scale)), stepX = bw / columns, stepY = bh / rows;
  const down = artwork.width > artW * 1.15 || artwork.height > artH * 1.15, ss = down ? [-0.25, 0.25] : [0], ssW = 1 / (ss.length * ss.length);
  const edgeCos = Math.cos((cyl.theta1 - cyl.theta0) * 0.5), invT = 1 / (cyl.theta1 - cyl.theta0), invH = 1 / (cyl.h1 - cyl.h0);
  const invR = 1 / cyl.radius, invAW = 1 / Math.max(1e-4, artW), invAH = 1 / Math.max(1e-4, artH);
  const rgba = new Uint8Array(columns * rows * 4), tap = new Float64Array(4);
  for (let ry = 0; ry < rows; ry += 1) for (let rx = 0, pyB = y0 + (ry + 0.5) * stepY, rowOff = ry * columns; rx < columns; rx += 1) {
    const pxB = x0 + (rx + 0.5) * stepX;
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (const oy of ss) for (const ox of ss) {
      const dx = pxB + ox * stepX - cyl.originX, dy = pyB + oy * stepY - cyl.originY, ratio = (dx * cyl.axisY - dy * cyl.axisX) * invR;
      if (!(ratio > -0.996 && ratio < 0.996)) continue;
      const theta = Math.asin(ratio), h = (dx * cyl.axisX + dy * cyl.axisY) - cyl.rimCurve * (Math.cos(theta) - edgeCos);
      if (h < cyl.spanStart || h > cyl.spanEnd) continue;
      const au = (((theta - cyl.theta0) * invT - placement.cx) * surfW) * invAW + 0.5, av = (((h - cyl.h0) * invH - placement.cy) * surfH) * invAH + 0.5;
      if (au < -0.02 || au > 1.02 || av < -0.02 || av > 1.02) continue;
      sampleArtwork(artwork, au * artwork.width - 0.5, av * artwork.height - 0.5, down, tap);
      const fade = clamp((0.996 - Math.abs(ratio)) * 35, 0, 1) * clamp(Math.min(h - cyl.spanStart, cyl.spanEnd - h) * 0.7, 0, 1) * ssW;
      sr += tap[0]! * fade; sg += tap[1]! * fade; sb += tap[2]! * fade; sa += tap[3]! * fade;
    }
    if (sa <= 1e-4) continue;
    const p = (rowOff + rx) * 4;
    rgba[p] = encodeLinearToSrgb8(sr / sa); rgba[p + 1] = encodeLinearToSrgb8(sg / sa); rgba[p + 2] = encodeLinearToSrgb8(sb / sa); rgba[p + 3] = Math.round(clamp(sa, 0, 1) * 255);
  }
  return { rgba, columns, rows, bounds: { x: x0, y: y0, w: bw, h: bh }, isWhole: scale === 1 };
}
