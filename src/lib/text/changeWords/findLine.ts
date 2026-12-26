import type { Point } from '@/model/types';
import {
  dilateBinary,
  estimateLocalSurfaceLab,
  medianOf,
  percentileOf,
  rgbToLabInto,
} from './strokeMask';
import type { LineFindResult, PixelBox, Quad4 } from './types';

interface GlyphComp {
  readonly id: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly area: number;
}

const MAX_SEARCH_PIXELS = 900_000;

/** Box-averages an RGBA image down to `dstW × dstH` so huge 24 MP search crops stay fast and crisp. */
export function downsampleRgbaBox(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((dy + 1) * scaleY)));
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((dx + 1) * scaleX)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (row + sx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!;
          n += 1;
        }
      }
      const dp = (dy * dstW + dx) * 4;
      const inv = 1 / Math.max(1, n);
      out[dp] = Math.round(r * inv);
      out[dp + 1] = Math.round(g * inv);
      out[dp + 2] = Math.round(b * inv);
      out[dp + 3] = Math.round(a * inv);
    }
  }
  return out;
}

/**
 * Given a single click at document point `clickDoc` inside `cropRect`, finds the connected line
 * of words under or immediately beside the click and returns an oriented box enclosing it.
 * Large crops are automatically box-downsampled so 24 MP headlines stay fast and un-truncated.
 */
export function findTextLineAtPoint(
  rgba: Uint8Array | Uint8ClampedArray,
  cropRect: PixelBox,
  clickDoc: Point,
): LineFindResult {
  const { w: rawWidth, h: rawHeight, x: ox, y: oy } = cropRect;
  const rawCount = rawWidth * rawHeight;
  const none: LineFindResult = { found: false, quad: null, touchedEdge: false, glyphCount: 0 };
  if (rawWidth < 12 || rawHeight < 12 || rgba.length !== rawCount * 4) return none;

  let pixels: Uint8Array | Uint8ClampedArray = rgba;
  let width = rawWidth;
  let height = rawHeight;
  let scaleX = 1;
  let scaleY = 1;
  if (rawCount > MAX_SEARCH_PIXELS) {
    const scale = Math.sqrt(MAX_SEARCH_PIXELS / rawCount);
    width = Math.max(12, Math.round(rawWidth * scale));
    height = Math.max(12, Math.round(rawHeight * scale));
    scaleX = width / rawWidth;
    scaleY = height / rawHeight;
    pixels = downsampleRgbaBox(rgba, rawWidth, rawHeight, width, height);
  }
  const count = width * height;

  const lx = Math.max(0, Math.min(width - 1, Math.round((clickDoc.x - ox) * scaleX)));
  const ly = Math.max(0, Math.min(height - 1, Math.round((clickDoc.y - oy) * scaleY)));

  const lab = new Float32Array(count * 3);
  const opaque = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    if (pixels[p + 3]! >= 128) opaque[i] = 1;
    rgbToLabInto(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!, lab, i * 3);
  }

  const cell = Math.max(12, Math.min(36, Math.round(Math.min(width, height) / 9)));
  const surface = estimateLocalSurfaceLab(lab, width, height, opaque, cell);

  // Locate the strongest contrasting stroke pixel near the click (handles clicking inside 'O' or between letters).
  const searchRadius = Math.min(56, Math.max(18, Math.round(Math.min(width, height) * 0.12)));
  let bestSeed = -1;
  let bestSeedScore = 0;
  for (let dy = -searchRadius; dy <= searchRadius; dy += 1) {
    const y = ly + dy;
    if (y < 1 || y >= height - 1) continue;
    for (let dx = -searchRadius; dx <= searchRadius; dx += 1) {
      const x = lx + dx;
      if (x < 1 || x >= width - 1) continue;
      const dist = Math.hypot(dx, dy);
      if (dist > searchRadius) continue;
      const i = y * width + x;
      if (!opaque[i]) continue;
      const off = i * 3;
      const de = Math.hypot(lab[off]! - surface[off]!, lab[off + 1]! - surface[off + 1]!, lab[off + 2]! - surface[off + 2]!);
      if (de < 14) continue;
      // Prefer strong contrast pixels close to the click that have similar neighbors (not isolated grain specks).
      let similarNeighbors = 0;
      for (const nIdx of [i - 1, i + 1, i - width, i + width]) {
        const noff = nIdx * 3;
        if (Math.hypot(lab[noff]! - lab[off]!, lab[noff + 1]! - lab[off + 1]!, lab[noff + 2]! - lab[off + 2]!) < 16) {
          similarNeighbors += 1;
        }
      }
      if (similarNeighbors < 2) continue;
      const score = de / (1 + dist * 0.14);
      if (score > bestSeedScore) {
        bestSeedScore = score;
        bestSeed = i;
      }
    }
  }
  if (bestSeed < 0) return none;

  // Refine seed ink color from pixels around the seed that agree with it.
  const sx = bestSeed % width;
  const sy = (bestSeed - sx) / width;
  const sOff = bestSeed * 3;
  let inkL = lab[sOff]!;
  let inkA = lab[sOff + 1]!;
  let inkB = lab[sOff + 2]!;
  {
    let sl = 0, sa = 0, sb = 0, n = 0;
    const r = 14;
    for (let dy = -r; dy <= r; dy += 1) {
      const y = sy + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -r; dx <= r; dx += 1) {
        const x = sx + dx;
        if (x < 0 || x >= width) continue;
        const i = y * width + x;
        if (!opaque[i]) continue;
        const off = i * 3;
        const deSurf = Math.hypot(lab[off]! - surface[off]!, lab[off + 1]! - surface[off + 1]!, lab[off + 2]! - surface[off + 2]!);
        if (deSurf < 12) continue;
        if (Math.hypot(lab[off]! - inkL, lab[off + 1]! - inkA, lab[off + 2]! - inkB) <= 18) {
          sl += lab[off]!; sa += lab[off + 1]!; sb += lab[off + 2]!; n += 1;
        }
      }
    }
    if (n > 0) { inkL = sl / n; inkA = sa / n; inkB = sb / n; }
  }

  // Segment pixels matching the seed ink against local surface.
  const seg = (surf: Float32Array) => {
    const mask = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      if (!opaque[i]) continue;
      const off = i * 3;
      const kl = inkL - surf[off]!;
      const ka = inkA - surf[off + 1]!;
      const kb = inkB - surf[off + 2]!;
      const span2 = kl * kl + ka * ka + kb * kb;
      if (span2 < 144) continue;
      const span = Math.sqrt(span2);
      const pl = lab[off]! - surf[off]!;
      const pa = lab[off + 1]! - surf[off + 1]!;
      const pb = lab[off + 2]! - surf[off + 2]!;
      const t = (pl * kl + pa * ka + pb * kb) / span2;
      if (t < 0.46) continue;
      const perp = Math.hypot(pl - t * kl, pa - t * ka, pb - t * kb);
      if (perp <= Math.max(13, 0.38 * span)) mask[i] = 1;
    }
    return mask;
  };

  let mask = seg(surface);
  // One-pass surface refinement excluding provisional foreground so thick letters stay clean.
  const dil = dilateBinary(mask, width, height, 2);
  const bg = new Uint8Array(count);
  let bgN = 0;
  for (let i = 0; i < count; i += 1) {
    if (opaque[i] && !dil[i]) { bg[i] = 1; bgN += 1; }
  }
  if (bgN > count * 0.25) {
    const surface2 = estimateLocalSurfaceLab(lab, width, height, bg, cell);
    mask = seg(surface2);
  }

  // Extract 8-connected glyph candidates.
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const comps: GlyphComp[] = [];
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (!mask[start] || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    let sumX = 0, sumY = 0, area = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      const px = idx % width;
      const py = (idx - px) / width;
      area += 1;
      sumX += px;
      sumY += py;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (mask[next] && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // Drop noise specks and full-crop background slabs while letting tall headline letters survive.
    if (area < 5 || (w > width * 0.88 && h > height * 0.65) || h > height * 0.92) continue;
    comps.push({ id, x0, y0, x1, y1, cx: sumX / area, cy: sumY / area, w, h, area });
  }
  if (comps.length === 0) return none;

  // Find the seed component containing or nearest to the click/seed pixel.
  const seedLabel = labels[bestSeed]!;
  let seedComp = comps.find((c) => c.id === seedLabel) ?? null;
  if (!seedComp) {
    let bestD = Infinity;
    for (const c of comps) {
      const dx = Math.max(0, Math.max(c.x0 - sx, sx - c.x1));
      const dy = Math.max(0, Math.max(c.y0 - sy, sy - c.y1));
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; seedComp = c; }
    }
    if (!seedComp || bestD > Math.max(24, seedComp.h * 1.5)) return none;
  }

  // Chain glyphs along the line (supporting angled text up to +/-42 degrees).
  const chainList: GlyphComp[] = [seedComp];
  let refH = Math.max(8, seedComp.h);
  let dirX = 1;
  let dirY = 0;

  const updateLineModel = () => {
    const major = chainList.filter((c) => c.h >= refH * 0.42);
    if (major.length >= 2) {
      const heights = major.map((c) => c.h).sort((a, b) => a - b);
      refH = Math.max(8, percentileOf(heights, 0.72));
      // Weighted linear fit of component vertical centers (clamped to +/-42 deg).
      let meanX = 0, meanY = 0;
      for (const c of major) { meanX += c.cx; meanY += c.cy; }
      meanX /= major.length; meanY /= major.length;
      let sxx = 0, sxy = 0;
      for (const c of major) {
        const dx = c.cx - meanX;
        const dy = c.cy - meanY;
        sxx += dx * dx;
        sxy += dx * dy;
      }
      if (sxx > refH * refH * 0.35) {
        const slope = Math.max(-0.9, Math.min(0.9, sxy / sxx));
        const len = Math.hypot(1, slope);
        dirX = 1 / len;
        dirY = slope / len;
      }
    }
  };

  // Seed initial direction if a very close neighbor glyph exists (handles tilted lines right from glyph #2).
  {
    let nearest: GlyphComp | null = null;
    let nearestD = Infinity;
    for (const c of comps) {
      if (c.id === seedComp.id) continue;
      if (c.h < refH * 0.4 || c.h > refH * 2.2) continue;
      const dx = c.cx - seedComp.cx;
      const dy = c.cy - seedComp.cy;
      const d = Math.hypot(dx, dy);
      if (d > refH * 2.4 || Math.abs(dx) < Math.abs(dy) * 1.1) continue;
      if (d < nearestD) { nearestD = d; nearest = c; }
    }
    if (nearest) {
      const dx = nearest.cx - seedComp.cx;
      const dy = nearest.cy - seedComp.cy;
      const sign = dx >= 0 ? 1 : -1;
      const len = Math.hypot(dx, dy) || 1;
      const slope = (dy * sign) / Math.max(1, dx * sign);
      if (Math.abs(slope) <= 0.9) {
        dirX = (dx * sign) / len;
        dirY = (dy * sign) / len;
      }
    }
  }

  // Pre-filter candidates by size compatibility with the clicked glyph so busy wood/fabric grain never blows up chaining.
  const maxLineGlyphs = 120;
  const pool = comps.filter((c) => {
    if (c.id === seedComp.id) return false;
    const isTinyDot = c.h < refH * 0.42 && c.w < refH * 0.45 && c.area >= 4;
    return isTinyDot || (c.h >= refH * 0.3 && c.h <= refH * 2.5 && c.w <= refH * 6.5);
  });

  // O(N) BFS frontier chaining along the detected line axis (never O(N^3) on textured photos).
  const remaining = new Set<GlyphComp>(pool);
  for (let q = 0; q < chainList.length && chainList.length < maxLineGlyphs; q += 1) {
    if (q === 0 || q === 1 || q === 3 || q === 7 || q % 8 === 0) updateLineModel();
    const existing = chainList[q]!;
    const normX = -dirY;
    const normY = dirX;
    const major = chainList.filter((c) => c.h >= refH * 0.42);
    const lineV = medianOf((major.length ? major : chainList).map((c) => c.cx * normX + c.cy * normY));
    const maxGap = Math.max(16, refH * 1.85);
    const maxPerp = Math.max(8, refH * 0.72);

    for (const cand of remaining) {
      if (chainList.length >= maxLineGlyphs) break;
      const isTinyDot = cand.h < refH * 0.4 && cand.w < refH * 0.45 && cand.area >= 4;
      if (!isTinyDot && (cand.h < refH * 0.34 || cand.h > refH * 2.35)) continue;

      const cv = cand.cx * normX + cand.cy * normY;
      if (Math.abs(cv - lineV) > (isTinyDot ? refH * 0.85 : maxPerp)) continue;

      const gapX = Math.max(0, Math.max(cand.x0 - existing.x1, existing.x0 - cand.x1));
      const gapY = Math.max(0, Math.max(cand.y0 - existing.y1, existing.y0 - cand.y1));
      const gap = Math.hypot(gapX, gapY);
      const near = isTinyDot
        ? gap <= refH * 0.48 && cand.x1 >= existing.x0 - refH * 0.2 && cand.x0 <= existing.x1 + refH * 0.2
        : gap <= maxGap;
      if (near) {
        chainList.push(cand);
        remaining.delete(cand);
      }
    }
  }

  updateLineModel();
  const normX = -dirY;
  const normY = dirX;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  let touchedEdge = false;
  // A word space can land right at the crop border, so signal `touchedEdge` whenever another word
  // could still sit within chaining distance past the crop boundary.
  const reachX = Math.max(6, Math.min(Math.round(width * 0.2), Math.round(refH * 1.45)));
  const reachY = Math.max(4, Math.min(Math.round(height * 0.2), Math.round(refH * 0.45)));
  for (const c of chainList) {
    if (c.x0 <= reachX || c.x1 >= width - 1 - reachX || c.y0 <= reachY || c.y1 >= height - 1 - reachY) {
      touchedEdge = true;
    }
    const corners: readonly Point[] = [
      { x: c.x0, y: c.y0 },
      { x: c.x1 + 1, y: c.y0 },
      { x: c.x1 + 1, y: c.y1 + 1 },
      { x: c.x0, y: c.y1 + 1 },
    ];
    for (const p of corners) {
      const u = p.x * dirX + p.y * dirY;
      const v = p.x * normX + p.y * normY;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }

  const lineH = Math.max(10, maxV - minV);
  const padU = Math.max(8, Math.round(lineH * 0.28));
  const padV = Math.max(6, Math.round(lineH * 0.22));
  const u0 = minU - padU;
  const u1 = maxU + padU;
  const v0 = minV - padV;
  const v1 = maxV + padV;

  const toDoc = (u: number, v: number): Point => ({
    x: ox + (u * dirX + v * normX) / scaleX,
    y: oy + (u * dirY + v * normY) / scaleY,
  });
  const quad: Quad4 = [toDoc(u0, v0), toDoc(u1, v0), toDoc(u1, v1), toDoc(u0, v1)];

  return {
    found: true,
    quad,
    touchedEdge,
    glyphCount: chainList.length,
  };
}
