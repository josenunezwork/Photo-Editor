import { segmentBusySceneSubject } from '@/lib/marketplace/busySceneCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { cutoutEdgeTiles, type CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import { refineHair, type HairStroke } from '@/lib/selection/hairBand';
import { findSubjectAcrossSurfaces } from '@/lib/selection/subjectAcrossSurfaces';
import { findSubjectByHue } from '@/lib/selection/subjectByHue';
import { findSubjectByOutline } from '@/lib/selection/subjectByOutline';
import { settleSubjectEdge, WHOLE } from '@/lib/selection/subjectEdge';
import { clearSubjectOpenings, findSubjectOpenings } from '@/lib/selection/subjectOpenings';
import { fitSubjectOutline } from '@/lib/selection/subjectOutline';
import { thingUnderClick } from '@/lib/selection/thingUnderClick';
import { createSelectionFromNormalizedMask, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';

import { maskPixelBounds } from '@/lib/layer/placedPhotoGeometry';
import type { RgbPixels } from '@/lib/layer/placedPhotoLight';

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function downsampleBytes(src: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array {
  if (srcW === dstW && srcH === dstH) return src.slice();
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / dstH));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / dstW));
      out[y * dstW + x] = src[sy * srcW + sx]!;
    }
  }
  return out;
}

function upsampleMaskBilinearU8(src: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array {
  if (srcW === dstW && srcH === dstH) return src.slice();
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y += 1) {
    const gy = clamp(((y + 0.5) * srcH) / dstH - 0.5, 0, srcH - 1.0001);
    const y0 = Math.floor(gy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = gy - y0;
    const r0 = y0 * srcW;
    const r1 = y1 * srcW;
    for (let x = 0; x < dstW; x += 1) {
      const gx = clamp(((x + 0.5) * srcW) / dstW - 0.5, 0, srcW - 1.0001);
      const x0 = Math.floor(gx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = gx - x0;
      const top = src[r0 + x0]! * (1 - fx) + src[r0 + x1]! * fx;
      const bot = src[r1 + x0]! * (1 - fx) + src[r1 + x1]! * fx;
      out[y * dstW + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }
  return out;
}

function downsampleRgba(photo: RgbPixels, maxEdge: number): { width: number; height: number; data: Uint8Array } {
  const { width, height, data } = photo;
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return {
      width,
      height,
      data: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const dstW = Math.max(1, Math.round(width * scale));
  const dstH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / dstH));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / dstW));
      const s = (sy * width + sx) * 4;
      const d = (y * dstW + x) * 4;
      out[d] = data[s]!;
      out[d + 1] = data[s + 1]!;
      out[d + 2] = data[s + 2]!;
      out[d + 3] = data[s + 3]!;
    }
  }
  return { width: dstW, height: dstH, data: out };
}

function connectedComponentU8(mask: Uint8Array, width: number, height: number, seedX: number, seedY: number, threshold = 128): Uint8Array | null {
  let start = -1;
  for (let r = 0; r <= 4 && start < 0; r += 1) {
    for (let dy = -r; dy <= r && start < 0; dy += 1) {
      for (let dx = -r; dx <= r && start < 0; dx += 1) {
        const nx = seedX + dx;
        const ny = seedY + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && mask[ny * width + nx]! >= threshold) {
          start = ny * width + nx;
        }
      }
    }
  }
  if (start < 0) return null;
  const seen = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  seen[start] = 1;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++]!;
    out[idx] = mask[idx]!;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0 && !seen[idx - 1] && mask[idx - 1]! >= threshold) { seen[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (x + 1 < width && !seen[idx + 1] && mask[idx + 1]! >= threshold) { seen[idx + 1] = 1; queue[tail++] = idx + 1; }
    if (y > 0 && !seen[idx - width] && mask[idx - width]! >= threshold) { seen[idx - width] = 1; queue[tail++] = idx - width; }
    if (y + 1 < height && !seen[idx + width] && mask[idx + width]! >= threshold) { seen[idx + width] = 1; queue[tail++] = idx + width; }
  }
  return out;
}

function maskCoverageStats(mask: Uint8Array, width: number, height: number): { coverage: number; borderTouches: number } {
  let count = 0;
  let top = false, bottom = false, left = false, right = false;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < 128) continue;
      count += 1;
      if (y === 0) top = true;
      if (y === height - 1) bottom = true;
      if (x === 0) left = true;
      if (x === width - 1) right = true;
    }
  }
  return {
    coverage: count / Math.max(1, width * height),
    borderTouches: Number(top) + Number(bottom) + Number(left) + Number(right),
  };
}

/** Fills small enclosed holes (e.g. a dog's dark nose or eyes) without closing open loops like mug handles. */
function fillEnclosedHolesU8(mask: Uint8Array, width: number, height: number, maxHoleShare = 0.025): Uint8Array {
  const total = width * height;
  let fgCount = 0;
  for (let i = 0; i < total; i += 1) if (mask[i]! >= 128) fgCount += 1;
  if (fgCount === 0) return mask;
  const maxHole = Math.max(24, Math.round(fgCount * maxHoleShare));
  const out = mask.slice();
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start += 1) {
    if (seen[start] || out[start]! >= 128) continue;
    let head = 0, tail = 0;
    let touchesEdge = false;
    seen[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) touchesEdge = true;
      if (x > 0 && !seen[idx - 1] && out[idx - 1]! < 128) { seen[idx - 1] = 1; queue[tail++] = idx - 1; }
      if (x + 1 < width && !seen[idx + 1] && out[idx + 1]! < 128) { seen[idx + 1] = 1; queue[tail++] = idx + 1; }
      if (y > 0 && !seen[idx - width] && out[idx - width]! < 128) { seen[idx - width] = 1; queue[tail++] = idx - width; }
      if (y + 1 < height && !seen[idx + width] && out[idx + width]! < 128) { seen[idx + width] = 1; queue[tail++] = idx + width; }
    }
    if (!touchesEdge && tail <= maxHole) {
      for (let k = 0; k < tail; k += 1) out[queue[k]!] = 255;
    }
  }
  return out;
}

/**
 * Clears enclosed background openings (mug handles, basket handles) and trapped flat-wall bays
 * (gaps between foliage leaves) without punching holes into shadowed object interiors.
 */
function clearOpeningsOnMask(mask: Uint8Array, photo: RgbPixels, clickX?: number, clickY?: number): Uint8Array {
  let out = mask;
  const openings = findSubjectOpenings(out, photo);
  if (openings.length > 0) {
    out = clearSubjectOpenings(out, photo, openings, photo.width, photo.height);
  }
  out = clearBackdropHandleLoops(out, photo, clickX, clickY);
  out = clearTrappedBackdropBays(out, photo, clickX, clickY);
  return out;
}

/**
 * Computes a local exterior backdrop model (mean RGB and spread) from clean outside pixels
 * in tiles around the photo, falling back to an expanding tile neighborhood near `(x, y)`.
 */
function buildLocalBackdropField(mask: Uint8Array, photo: RgbPixels): (x: number, y: number) => readonly [number, number, number, number] | null {
  const { width, height, data } = photo;
  const tile = Math.max(24, Math.round(Math.max(width, height) / 28));
  const tw = Math.ceil(width / tile);
  const th = Math.ceil(height / tile);
  const sum = new Float64Array(tw * th * 5);

  for (let y = 2; y < height - 2; y += 2) {
    const row = y * width;
    const ty = Math.floor(y / tile) * tw;
    for (let x = 2; x < width - 2; x += 2) {
      const i = row + x;
      if (mask[i]! > 8 || mask[i - 2]! > 8 || mask[i + 2]! > 8 || mask[i - width * 2]! > 8 || mask[i + width * 2]! > 8) continue;
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      const t = (ty + Math.floor(x / tile)) * 5;
      sum[t]! += r;
      sum[t + 1]! += g;
      sum[t + 2]! += b;
      sum[t + 3]! += lum * lum;
      sum[t + 4]! += 1;
    }
  }

  const cache = new Map<number, readonly [number, number, number, number] | null>();
  return (x: number, y: number) => {
    const cx = clamp(Math.floor(x / tile), 0, tw - 1);
    const cy = clamp(Math.floor(y / tile), 0, th - 1);
    const key = cy * tw + cx;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;

    const minCount = Math.max(18, Math.round((tile * tile) / 14));
    for (let radius = 1; radius <= Math.max(tw, th); radius *= 2) {
      let r = 0, g = 0, b = 0, q = 0, c = 0;
      const y0 = Math.max(0, cy - radius);
      const y1 = Math.min(th - 1, cy + radius);
      const x0 = Math.max(0, cx - radius);
      const x1 = Math.min(tw - 1, cx + radius);
      for (let ty = y0; ty <= y1; ty += 1) {
        const row = ty * tw;
        for (let tx = x0; tx <= x1; tx += 1) {
          const t = (row + tx) * 5;
          r += sum[t]!; g += sum[t + 1]!; b += sum[t + 2]!; q += sum[t + 3]!; c += sum[t + 4]!;
        }
      }
      if (c >= minCount) {
        const mr = r / c, mg = g / c, mb = b / c;
        const ml = (mr + mg + mb) / 3;
        const std = Math.sqrt(Math.max(0, q / c - ml * ml));
        const value = [mr, mg, mb, std] as const;
        cache.set(key, value);
        return value;
      }
    }
    cache.set(key, null);
    return null;
  };
}

function chromaApart(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  return Math.abs((r1 - g1) - (r2 - g2)) + Math.abs((g1 - b1) - (g2 - b2));
}

/**
 * Finds enclosed interior loops (mug handles, basket handles) inside `mask` whose flat interior
 * closely matches both the local exterior backdrop and the exterior pixels immediately across the thin rim.
 * Tight luminance, flatness, and across-the-rim checks prevent shadowed object interiors (sneaker tongues,
 * dog noses) from ever being punched through.
 */
function clearBackdropHandleLoops(mask: Uint8Array, photo: RgbPixels, clickX?: number, clickY?: number): Uint8Array {
  const { width, height, data } = photo;
  const n = width * height;
  let fgN = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 128) fgN += 1;
  if (fgN < 256) return mask;

  const localBg = buildLocalBackdropField(mask, photo);
  const match = new Uint8Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      if (mask[i]! < 128) continue;
      const bg = localBg(x, y);
      // Allow calm wall/table gradients (up to std 24) while relying on pocket flatness, strict lower ratio (>=0.80),
      // and across-the-rim color agreement to prevent holes in textured/shadowed subjects.
      if (!bg || bg[3] > 24) continue;
      const [br, bgG, bb, std] = bg;
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const bgLum = Math.max(12, (br + bgG + bb) / 3);
      const lum = (r + g + b) / 3;
      const ratio = lum / bgLum;
      // Keep strict lower floor (0.80) so dark shadowed sneaker tongues/noses never match,
      // while allowing studio-backlit handle openings (up to 1.48x) to clear cleanly.
      if (ratio < 0.80 || ratio > 1.48) continue;
      const shadedDist = Math.hypot(r - br * ratio, g - bgG * ratio, b - bb * ratio);
      const directDist = Math.hypot(r - br, g - bgG, b - bb);
      const chroma = chromaApart(r, g, b, br, bgG, bb);
      const tol = Math.max(18, std * 1.4 + 8);
      if ((directDist <= tol && chroma <= 10) || (shadedDist <= 10 && chroma <= 9 && ratio >= 0.82 && ratio <= 1.46)) {
        match[i] = 1;
      }
    }
  }

  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const out = mask.slice();
  const minHole = Math.max(48, Math.round(fgN * 0.0022));
  const maxHole = Math.round(fgN * 0.22);
  let changed = false;

  const stepAcross = (x: number, y: number, dx: number, dy: number): number => {
    const p1 = (y * width + x) * 4;
    let best = 0;
    for (let k = 1; k <= 3; k += 1) {
      const tx = clamp(x + dx * k, 0, width - 1);
      const ty = clamp(y + dy * k, 0, height - 1);
      const p2 = (ty * width + tx) * 4;
      const d = Math.hypot(data[p1]! - data[p2]!, data[p1 + 1]! - data[p2 + 1]!, data[p1 + 2]! - data[p2 + 2]!);
      if (d > best) best = d;
    }
    return best;
  };

  for (let start = 0; start < n; start += 1) {
    if (!match[start] || seen[start]) continue;
    let head = 0, tail = 0;
    let touchesOutside = false;
    let outsideContacts = 0;
    let containsClick = false;
    let rimCount = 0, sharpRim = 0;
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0, sumLum2 = 0;
    let cx = 0, cy = 0;
    seen[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (clickX !== undefined && clickY !== undefined && Math.abs(x - clickX) <= 3 && Math.abs(y - clickY) <= 3) {
        containsClick = true;
      }
      const p = idx * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      sumR += r; sumG += g; sumB += b; sumLum += lum; sumLum2 += lum * lum;
      cx += x; cy += y;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) { touchesOutside = true; outsideContacts += 1; continue; }
        const j = ny * width + nx;
        if (mask[j]! < 128) { touchesOutside = true; outsideContacts += 1; continue; }
        if (match[j]) {
          if (!seen[j]) { seen[j] = 1; queue[tail++] = j; }
        } else {
          rimCount += 1;
          if (stepAcross(x, y, dx, dy) >= 20) sharpRim += 1;
        }
      }
    }
    if (containsClick || tail < minHole || tail > maxHole || rimCount === 0) continue;
    // Allow fully enclosed loops (touchesOutside === false) OR mostly-enclosed handle bays where a lower
    // shadow opening was already cleared (outsideContacts < 45% of rim), never open sides of a subject.
    if (touchesOutside && outsideContacts > rimCount * 0.45) continue;

    const bg = localBg(cx / tail, cy / tail);
    if (!bg) continue;
    const meanR = sumR / tail, meanG = sumG / tail, meanB = sumB / tail;
    const meanLum = sumLum / tail;
    const bgLum = Math.max(12, (bg[0] + bg[1] + bg[2]) / 3);
    const meanRatio = meanLum / bgLum;
    const pocketStd = Math.sqrt(Math.max(0, sumLum2 / tail - meanLum * meanLum));
    const meanChroma = chromaApart(meanR, meanG, meanB, bg[0], bg[1], bg[2]);
    const meanDist = Math.hypot(meanR - bg[0], meanG - bg[1], meanB - bg[2]);

    // Require an evenly lit, flat backdrop opening matching the nearby wall closely in tone and hue.
    if (pocketStd > 10) continue;
    const meanShadedDist = Math.hypot(meanR - bg[0] * meanRatio, meanG - bg[1] * meanRatio, meanB - bg[2] * meanRatio);
    if (meanRatio < 0.80 || meanRatio > 1.48 || meanChroma > 10) continue;
    if (meanShadedDist > 14 && meanDist > 26) continue;
    if (sharpRim < rimCount * 0.50) continue;

    // Confirm the loop sits behind a thin rim/handle AND the exterior pixels right across that rim
    // match the pocket's own color (a mug handle sees the same wall right outside it; a sneaker tongue does not).
    // Check all 4 cardinal directions and keep the closest matching exterior color so a table-shadow floor
    // below a handle never hides the matching wall directly across the thin handle.
    const reach = Math.max(16, Math.round(Math.max(width, height) * 0.22));
    let sampledRim = 0;
    let nearOutsideRim = 0;
    const acrossDists: number[] = [];
    const acrossChromas: number[] = [];
    const boundaryPixels: number[] = [];
    for (let k = 0; k < tail; k += 1) {
      const idx = queue[k]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (
        (x > 0 && !match[idx - 1])
        || (x + 1 < width && !match[idx + 1])
        || (y > 0 && !match[idx - width])
        || (y + 1 < height && !match[idx + width])
      ) {
        boundaryPixels.push(idx);
      }
    }
    const raySource = boundaryPixels.length >= 8 ? boundaryPixels : queue.subarray(0, tail);
    const rayStride = Math.max(1, Math.floor(raySource.length / 100));
    for (let k = 0; k < raySource.length; k += rayStride) {
      const idx = raySource[k]!;
      const x = idx % width;
      const y = (idx - x) / width;
      sampledRim += 1;
      let reaches = false;
      let bestDist = Infinity;
      let bestChroma = Infinity;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (let step = 4; step <= reach; step += 3) {
          const tx = x + dx * step;
          const ty = y + dy * step;
          if (tx < 0 || ty < 0 || tx >= width || ty >= height) { reaches = true; break; }
          if (mask[ty * width + tx]! < 128) {
            reaches = true;
            const ox = clamp(tx + dx * 3, 0, width - 1);
            const oy = clamp(ty + dy * 3, 0, height - 1);
            if (mask[oy * width + ox]! < 16) {
              const op = (oy * width + ox) * 4;
              const or = data[op]!, og = data[op + 1]!, ob = data[op + 2]!;
              const d = Math.hypot(meanR - or, meanG - og, meanB - ob);
              if (d < bestDist) {
                bestDist = d;
                bestChroma = chromaApart(meanR, meanG, meanB, or, og, ob);
              }
            }
            break;
          }
        }
      }
      if (reaches) {
        nearOutsideRim += 1;
        if (bestDist < Infinity) {
          acrossDists.push(bestDist);
          acrossChromas.push(bestChroma);
        }
      }
    }
    if (sampledRim === 0 || nearOutsideRim < sampledRim * 0.35 || acrossDists.length < 4) continue;
    acrossDists.sort((a, b) => a - b);
    acrossChromas.sort((a, b) => a - b);
    // Allow brighter studio spotlight behind a handle (e.g. bright mug handle opening vs slightly vignetted edge)
    // as long as the chromaticity across the thin handle matches closely.
    const maxAcrossDist = meanRatio > 1.12 ? 56 : 28;
    if (acrossDists[acrossDists.length >> 1]! > maxAcrossDist || acrossChromas[acrossChromas.length >> 1]! > 14) continue;

    for (let k = 0; k < tail; k += 1) out[queue[k]!] = 0;
    changed = true;
  }

  return changed ? out : mask;
}

/**
 * Clears smooth flat wall bays trapped along the outer boundary of open shapes (such as flat wall pockets
 * bridged between plant leaves) by comparing each smooth bay directly to the clean exterior wall right
 * outside its own opening.
 */
function clearTrappedBackdropBays(mask: Uint8Array, photo: RgbPixels, clickX?: number, clickY?: number): Uint8Array {
  const { width, height, data } = photo;
  const n = width * height;
  let fgN = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 128) fgN += 1;
  if (fgN < 256) return mask;

  // Mark smooth low-gradient pixels inside `mask` (flat wall trapped between dark leaves).
  const smooth = new Uint8Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      if (mask[i]! < 128) continue;
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const pR = (i + 1) * 4, pL = (i - 1) * 4, pD = (i + width) * 4, pU = (i - width) * 4;
      const maxStep = Math.max(
        Math.abs(r - data[pR]!) + Math.abs(g - data[pR + 1]!) + Math.abs(b - data[pR + 2]!),
        Math.abs(r - data[pL]!) + Math.abs(g - data[pL + 1]!) + Math.abs(b - data[pL + 2]!),
        Math.abs(r - data[pD]!) + Math.abs(g - data[pD + 1]!) + Math.abs(b - data[pD + 2]!),
        Math.abs(r - data[pU]!) + Math.abs(g - data[pU + 1]!) + Math.abs(b - data[pU + 2]!),
      );
      if (maxStep <= 24) smooth[i] = 1;
    }
  }

  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const out = mask.slice();
  const maxBay = Math.round(fgN * 0.36);
  let changed = false;

  for (let start = 0; start < n; start += 1) {
    if (!smooth[start] || seen[start]) continue;
    let head = 0, tail = 0;
    let containsClick = false;
    let rimCount = 0, sharpRim = 0, outsideContacts = 0;
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0, sumLum2 = 0;
    let extR = 0, extG = 0, extB = 0, extLum = 0, extLum2 = 0, extN = 0;
    seen[start] = 1;
    queue[tail++] = start;
    const pStart = start * 4;
    const seedR = data[pStart]!, seedG = data[pStart + 1]!, seedB = data[pStart + 2]!;

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (clickX !== undefined && clickY !== undefined && Math.abs(x - clickX) <= 3 && Math.abs(y - clickY) <= 3) {
        containsClick = true;
      }
      const p = idx * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      sumR += r; sumG += g; sumB += b; sumLum += lum; sumLum2 += lum * lum;

      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (mask[j]! < 128) {
          outsideContacts += 1;
          // Sample the clean exterior surface 5..9px outward from this opening.
          for (const dist of [5, 9]) {
            const ox = x + dx * dist, oy = y + dy * dist;
            if (ox >= 0 && ox < width && oy >= 0 && oy < height && mask[oy * width + ox]! < 16) {
              const op = (oy * width + ox) * 4;
              const or = data[op]!, og = data[op + 1]!, ob = data[op + 2]!;
              const olum = (or + og + ob) / 3;
              extR += or; extG += og; extB += ob; extLum += olum; extLum2 += olum * olum; extN += 1;
              break;
            }
          }
          continue;
        }
        if (smooth[j]) {
          const jp = j * 4;
          const dr = Math.abs(data[jp]! - seedR) + Math.abs(data[jp + 1]! - seedG) + Math.abs(data[jp + 2]! - seedB);
          if (dr <= 48) {
            if (!seen[j]) { seen[j] = 1; queue[tail++] = j; }
            continue;
          }
        }
        // Non-smooth or different-color neighbor inside `mask` -> foreground rim (e.g. leaves around the wall pocket).
        rimCount += 1;
        let maxStep = 0;
        for (let k = 1; k <= 3; k += 1) {
          const tx = clamp(x + dx * k, 0, width - 1);
          const ty = clamp(y + dy * k, 0, height - 1);
          const tp = (ty * width + tx) * 4;
          const d = Math.hypot(r - data[tp]!, g - data[tp + 1]!, b - data[tp + 2]!);
          if (d > maxStep) maxStep = d;
        }
        if (maxStep >= 24) sharpRim += 1;
      }
    }

    if (containsClick || tail < 32 || tail > maxBay || rimCount < 8) continue;
    const meanR = sumR / tail, meanG = sumG / tail, meanB = sumB / tail;
    const meanLum = sumLum / tail;
    const bayStd = Math.sqrt(Math.max(0, sumLum2 / tail - meanLum * meanLum));
    if (bayStd > 10) continue;

    let eR = 0, eG = 0, eB = 0, extStd = 99;
    let isEnclosed = false;
    if (outsideContacts >= 4 && extN >= 6) {
      eR = extR / extN; eG = extG / extN; eB = extB / extN;
      const eLum = extLum / extN;
      extStd = Math.sqrt(Math.max(0, extLum2 / extN - eLum * eLum));
    } else if (outsideContacts === 0 && tail <= fgN * 0.14) {
      // Enclosed flat wall gap (e.g. trapped between dense foliage leaves): sample the clean wall right
      // outside the mask horizontally on the same rows as this pocket.
      isEnclosed = true;
      let sumCy = 0;
      for (let k = 0; k < tail; k += 1) sumCy += Math.floor(queue[k]! / width);
      const midY = clamp(Math.round(sumCy / tail), 2, height - 3);
      let wr = 0, wg = 0, wb = 0, wl = 0, wl2 = 0, wc = 0;
      for (let dy = -6; dy <= 6; dy += 2) {
        const sy = clamp(midY + dy, 0, height - 1);
        const sRow = sy * width;
        for (let x = 2; x < width - 2; x += 3) {
          if (mask[sRow + x]! > 8) continue;
          // Sample calm exterior near the pocket horizontally (within 25% of photo width).
          const p0 = (sRow + x) * 4;
          const r0 = data[p0]!, g0 = data[p0 + 1]!, b0 = data[p0 + 2]!;
          const d = Math.hypot(r0 - meanR, g0 - meanG, b0 - meanB);
          if (d <= 28) {
            const l0 = (r0 + g0 + b0) / 3;
            wr += r0; wg += g0; wb += b0; wl += l0; wl2 += l0 * l0; wc += 1;
          }
        }
      }
      if (wc < 18) continue;
      eR = wr / wc; eG = wg / wc; eB = wb / wc;
      const el = wl / wc;
      extStd = Math.sqrt(Math.max(0, wl2 / wc - el * el));
    } else {
      continue;
    }

    const distToExt = Math.hypot(meanR - eR, meanG - eG, meanB - eB);
    const chromaToExt = chromaApart(meanR, meanG, meanB, eR, eG, eB);

    if (extStd > 14 || distToExt > 24 || chromaToExt > 14) continue;
    if (sharpRim < rimCount * (isEnclosed ? 0.68 : 0.56)) continue;

    // Also clear the 1px transition fringe right around the smooth bay so no grey halo stays on leaves.
    for (let k = 0; k < tail; k += 1) {
      const idx = queue[k]!;
      out[idx] = 0;
      const x = idx % width, y = (idx - x) / width;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (out[j]! >= 128) {
          const jp = j * 4;
          const jd = Math.hypot(data[jp]! - eR, data[jp + 1]! - eG, data[jp + 2]! - eB);
          if (jd <= 22 && chromaApart(data[jp]!, data[jp + 1]!, data[jp + 2]!, eR, eG, eB) <= 10) {
            out[j] = 0;
          }
        }
      }
    }
    changed = true;
  }

  return changed ? out : mask;
}

/**
 * Strips flat studio tabletop reflections and cast-shadow puddles attached to the lower base of a cutout
 * (e.g. a bright sweep glare beside a mug or a soft cast shadow beside a candle base) by comparing lower-half
 * smooth exterior regions against the clean tabletop on the same row and requiring a sharper inner object edge
 * than the soft outer edge fading into the table.
 */
function trimBaseShadowAndGlare(mask: Uint8Array, photo: RgbPixels, clickX: number, clickY: number): Uint8Array {
  const { width, height, data } = photo;
  const bounds = maskPixelBounds(mask, width, height, 128);
  if (!bounds || bounds.h < 24 || bounds.w < 24) return mask;
  const n = width * height;
  let fgN = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 128) fgN += 1;
  if (fgN < 256) return mask;

  const lowerStartY = Math.max(1, Math.floor(bounds.y + bounds.h * 0.48));
  const lowerEndY = Math.min(height - 2, bounds.y + bounds.h);

  // Measure left and right clean exterior tabletop colors SEPARATELY on each row so directional lighting
  // (brighter table on the left, softer on the right) is modeled linearly across the row without inflating std.
  const leftR = new Float32Array(height), leftG = new Float32Array(height), leftB = new Float32Array(height);
  const rightR = new Float32Array(height), rightG = new Float32Array(height), rightB = new Float32Array(height);
  const rowHasExt = new Uint8Array(height);

  for (let y = lowerStartY; y < lowerEndY; y += 1) {
    const row = y * width;
    let lr = 0, lg = 0, lb = 0, ll = 0, ll2 = 0, lc = 0;
    let rr = 0, rg = 0, rb = 0, rl = 0, rl2 = 0, rc = 0;
    for (let x = 2; x < bounds.x - 4; x += 2) {
      if (mask[row + x]! > 8 || mask[row + x - 2]! > 8 || mask[row + x + 2]! > 8) continue;
      const p = (row + x) * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      lr += r; lg += g; lb += b; ll += lum; ll2 += lum * lum; lc += 1;
    }
    for (let x = bounds.x + bounds.w + 4; x < width - 2; x += 2) {
      if (mask[row + x]! > 8 || mask[row + x - 2]! > 8 || mask[row + x + 2]! > 8) continue;
      const p = (row + x) * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      rr += r; rg += g; rb += b; rl += lum; rl2 += lum * lum; rc += 1;
    }
    const lOk = lc >= 6 && Math.sqrt(Math.max(0, ll2 / lc - (ll / lc) ** 2)) <= 18;
    const rOk = rc >= 6 && Math.sqrt(Math.max(0, rl2 / rc - (rl / rc) ** 2)) <= 18;
    if (!lOk && !rOk) continue;
    leftR[y] = lOk ? lr / lc : rr / rc;
    leftG[y] = lOk ? lg / lc : rg / rc;
    leftB[y] = lOk ? lb / lc : rb / rc;
    rightR[y] = rOk ? rr / rc : lr / lc;
    rightG[y] = rOk ? rg / rc : lg / lc;
    rightB[y] = rOk ? rb / rc : lb / lc;
    rowHasExt[y] = 1;
  }

  const extAt = (x: number, y: number): readonly [number, number, number] => {
    const t = clamp((x - bounds.x) / Math.max(1, bounds.w), 0, 1);
    return [
      leftR[y]! * (1 - t) + rightR[y]! * t,
      leftG[y]! * (1 - t) + rightG[y]! * t,
      leftB[y]! * (1 - t) + rightB[y]! * t,
    ];
  };

  // Split tabletop shadows (darker than table, ratio 0.35..0.90) from bright specular glare puddles
  // (brighter than table, ratio 1.07..1.42) so a cast shadow can never merge into a neutral white/beige object.
  const shadowLike = new Uint8Array(n);
  const glareLike = new Uint8Array(n);
  for (let y = lowerStartY; y < lowerEndY; y += 1) {
    if (!rowHasExt[y]) continue;
    const row = y * width;
    for (let x = Math.max(1, bounds.x); x < Math.min(width - 1, bounds.x + bounds.w); x += 1) {
      const i = row + x;
      if (mask[i]! < 128) continue;
      const [er, eg, eb] = extAt(x, y);
      const eLum = Math.max(12, (er + eg + eb) / 3);
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lum = (r + g + b) / 3;
      const ratio = lum / eLum;
      if (ratio < 0.35 || ratio > 1.42) continue;
      const chroma = chromaApart(r, g, b, er, eg, eb);
      const shadedDist = Math.hypot(r - er * ratio, g - eg * ratio, b - eb * ratio);
      if (chroma > 13 || shadedDist > 14) continue;
      // Smooth tabletop check (reject textured wicker/knit/fur).
      const pR = (i + 1) * 4, pD = (i + width) * 4;
      const step = Math.max(
        Math.hypot(r - data[pR]!, g - data[pR + 1]!, b - data[pR + 2]!),
        Math.hypot(r - data[pD]!, g - data[pD + 1]!, b - data[pD + 2]!),
      );
      if (step > 16) continue;
      if (ratio <= 0.89) shadowLike[i] = 1;
      else if (ratio >= 1.07) glareLike[i] = 1;
    }
  }

  const out = mask.slice();
  let changed = false;

  const edgeStep = (x: number, y: number, dx: number, dy: number): number => {
    const x1 = clamp(x - dx, 0, width - 1), y1 = clamp(y - dy, 0, height - 1);
    const x2 = clamp(x + dx * 2, 0, width - 1), y2 = clamp(y + dy * 2, 0, height - 1);
    const p1 = (y1 * width + x1) * 4, p2 = (y2 * width + x2) * 4;
    return Math.hypot(data[p1]! - data[p2]!, data[p1 + 1]! - data[p2 + 1]!, data[p1 + 2]! - data[p2 + 2]!);
  };

  for (const candidateMap of [shadowLike, glareLike]) {
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    for (let start = lowerStartY * width; start < lowerEndY * width; start += 1) {
      if (!candidateMap[start] || seen[start]) continue;
      let head = 0, tail = 0;
      let containsClick = false;
      let outerSum = 0, outerCnt = 0;
      let innerSum = 0, innerCnt = 0;
      let distExtSum = 0;
      seen[start] = 1;
      queue[tail++] = start;
      while (head < tail) {
        const idx = queue[head++]!;
        const x = idx % width;
        const y = (idx - x) / width;
        if (Math.abs(x - clickX) <= 4 && Math.abs(y - clickY) <= 4) containsClick = true;
        const p = idx * 4;
        const [exR, exG, exB] = extAt(x, y);
        distExtSum += Math.hypot(data[p]! - exR, data[p + 1]! - exG, data[p + 2]! - exB);
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (mask[j]! < 128) {
            outerSum += edgeStep(x, y, dx, dy);
            outerCnt += 1;
          } else if (candidateMap[j]) {
            if (!seen[j]) { seen[j] = 1; queue[tail++] = j; }
          } else {
            innerSum += edgeStep(x, y, dx, dy);
            innerCnt += 1;
          }
        }
      }
      if (containsClick || tail < 24 || tail > fgN * 0.28 || outerCnt < 4 || innerCnt < 4) continue;
      const outerMean = outerSum / outerCnt;
      const innerMean = innerSum / innerCnt;
      const meanDistExt = distExtSum / tail;
      // Strip cast shadow / bright glare puddle when it sits smoothly against the table but meets a crisp object edge.
      if (innerMean >= 18 && (outerMean < innerMean * 0.94 || (meanDistExt <= 20 && innerMean >= 24))) {
        for (let k = 0; k < tail; k += 1) {
          const idx = queue[k]!;
          out[idx] = 0;
          // Also clear 1px boundary pixels along the puddle's rim so no thin tabletop fringe remains.
          const x = idx % width, y = (idx - x) / width;
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const j = ny * width + nx;
            if (out[j]! >= 128 && rowHasExt[ny]) {
              const jp = j * 4;
              const [er, eg, eb] = extAt(nx, ny);
              const elum = Math.max(12, (er + eg + eb) / 3);
              const r = data[jp]!, g = data[jp + 1]!, b = data[jp + 2]!;
              const ratio = (r + g + b) / (3 * elum);
              if (
                ((candidateMap === shadowLike && ratio >= 0.35 && ratio <= 0.93)
                  || (candidateMap === glareLike && ratio >= 1.05 && ratio <= 1.42))
                && chromaApart(r, g, b, er, eg, eb) <= 12
                && Math.hypot(r - er * ratio, g - eg * ratio, b - eb * ratio) <= 14
              ) {
                out[j] = 0;
              }
            }
          }
        }
        changed = true;
      }
    }
  }
  // Second pass: catch thin cast-shadow tongues sticking out horizontally along the bottom 35% of the object
  // (e.g. a cast shadow beside a stone candle saucer or a floor sliver beside a wicker basket) even on grainy tables.
  const baseStartY = Math.max(1, Math.floor(bounds.y + bounds.h * 0.62));
  const workScale = Math.min(1, 240 / Math.max(width, height));
  const gw = Math.max(32, Math.round(width * workScale));
  const gh = Math.max(32, Math.round(height * workScale));
  const smallOut = downsampleBytes(out, width, height, gw, gh);
  const smallSel = createSelectionFromNormalizedMask(gw, gh, Float32Array.from(smallOut, (v) => (v >= 128 ? 1 : 0)));
  const openR = clamp(Math.round((bounds.h * workScale) * 0.155), 5, 22);
  const bodySmall = growSelection(shrinkSelection(smallSel, openR), openR + 1).data;
  const bodyFull = upsampleMaskBilinearU8(
    Uint8Array.from(bodySmall, (v) => (v >= 0.5 ? 255 : 0)),
    gw,
    gh,
    width,
    height,
  );
  const tongueMask = new Uint8Array(n);
  for (let y = baseStartY; y < lowerEndY; y += 1) {
    if (!rowHasExt[y]) continue;
    const row = y * width;
    for (let x = Math.max(1, bounds.x); x < Math.min(width - 1, bounds.x + bounds.w); x += 1) {
      const i = row + x;
      if (out[i]! < 128 || bodyFull[i]! >= 128) continue;
      // Only include pixels matching the row's shaded tabletop color inside the thin protrusion,
      // so the cast shadow separates cleanly at the object's base rim without touching a stone saucer.
      const [er, eg, eb] = extAt(x, y);
      const elum = Math.max(12, (er + eg + eb) / 3);
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const ratio = (r + g + b) / (3 * elum);
      const ch = chromaApart(r, g, b, er, eg, eb);
      const sd = Math.hypot(r - er * ratio, g - eg * ratio, b - eb * ratio);
      if (ratio >= 0.35 && ratio <= 0.94 && ch <= 13 && sd <= 14) tongueMask[i] = 1;
    }
  }
  const seenT = new Uint8Array(n);
  const qT = new Int32Array(n);
  for (let start = baseStartY * width; start < lowerEndY * width; start += 1) {
    if (!tongueMask[start] || seenT[start]) continue;
    let head = 0, tail = 0, touchesOutside = false, containsClick = false;
    seenT[start] = 1;
    qT[tail++] = start;
    while (head < tail) {
      const idx = qT[head++]!;
      const x = idx % width, y = (idx - x) / width;
      if (Math.abs(x - clickX) <= 4 && Math.abs(y - clickY) <= 4) containsClick = true;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) { touchesOutside = true; continue; }
        const j = ny * width + nx;
        if (out[j]! < 128) { touchesOutside = true; continue; }
        if (tongueMask[j] && !seenT[j]) { seenT[j] = 1; qT[tail++] = j; }
      }
    }
    if (touchesOutside && !containsClick && tail >= 48 && tail <= fgN * 0.22) {
      for (let k = 0; k < tail; k += 1) out[qT[k]!] = 0;
      changed = true;
    }
  }

  if (!changed) return mask;
  return connectedComponentU8(out, width, height, clickX, clickY, 128) ?? out;
}

/**
 * Completes shaded parts and braided handles of strongly textured subjects (such as woven wicker baskets)
 * sitting against smooth walls/floors when color-only segmentation drops the shadowed side.
 */
function expandTexturedSubjectParts(mask: Uint8Array, photo: RgbPixels, clickX: number, clickY: number): Uint8Array {
  const { width, height, data } = photo;
  const bounds = maskPixelBounds(mask, width, height, 128);
  if (!bounds || bounds.w < 32 || bounds.h < 32) return mask;

  // Compute local gradient energy on a downsampled ~240px grid so texture detection is fast (~3 ms).
  const scale = Math.min(1, 240 / Math.max(width, height));
  const gw = Math.max(32, Math.round(width * scale));
  const gh = Math.max(32, Math.round(height * scale));
  const gn = gw * gh;
  const gradSum = new Float32Array(gn);
  const gradCnt = new Uint32Array(gn);
  const gMask = new Uint8Array(gn);

  for (let y = 1; y < height - 1; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / height));
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / width));
      const gi = gy * gw + gx;
      const idx = row + x;
      if (mask[idx]! >= 128) gMask[gi] = 1;
      const p = idx * 4, pR = (idx + 1) * 4, pD = (idx + width) * 4;
      const g =
        Math.abs(data[p]! - data[pR]!) + Math.abs(data[p + 1]! - data[pR + 1]!) + Math.abs(data[p + 2]! - data[pR + 2]!)
        + Math.abs(data[p]! - data[pD]!) + Math.abs(data[p + 1]! - data[pD + 1]!) + Math.abs(data[p + 2]! - data[pD + 2]!);
      gradSum[gi]! += g / 6;
      gradCnt[gi]! += 1;
    }
  }
  const tex = new Float32Array(gn);
  const rimVals: number[] = [];
  let fgTexSum = 0, fgTexCnt = 0;
  const rimX = Math.max(4, Math.round(gw * 0.14));
  const rimY = Math.max(4, Math.round(gh * 0.14));
  for (let i = 0; i < gn; i += 1) {
    const v = gradSum[i]! / Math.max(1, gradCnt[i]!);
    tex[i] = v;
    const gx = i % gw, gy = (i - gx) / gw;
    if (gMask[i]) {
      fgTexSum += v;
      fgTexCnt += 1;
    } else if (
      gx >= 2 && gx < gw - 2 && gy >= 2 && gy < gh - 2
      && (gx < rimX || gx >= gw - rimX || gy < rimY || gy >= gh - rimY)
    ) {
      // Sample exterior texture from the outer frame rim so an unmasked shaded half of the same object
      // never pollutes the background smoothness estimate.
      rimVals.push(v);
    }
  }
  if (fgTexCnt < 32 || rimVals.length < 48) return mask;
  rimVals.sort((a, b) => a - b);
  const bgMed = rimVals[rimVals.length >> 1]!;
  const bgP80 = rimVals[Math.floor(rimVals.length * 0.8)]!;
  const fgTex = fgTexSum / fgTexCnt;

  // Only fire on strongly textured subjects against genuinely smooth walls/floors (e.g., woven basket vs wall/floor).
  if (fgTex < 10.5 || bgMed > 4.0 || bgP80 > 6.5 || fgTex < bgP80 * 2.2) return mask;

  // Smooth the texture field with a 3x3 box so individual weave strands form a solid connected region.
  const smoothTex = new Float32Array(gn);
  for (let y = 1; y < gh - 1; y += 1) {
    for (let x = 1; x < gw - 1; x += 1) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) s += tex[(y + dy) * gw + (x + dx)]!;
      smoothTex[y * gw + x] = s / 9;
    }
  }

  const texThreshold = Math.max(bgP80 * 1.9, fgTex * 0.34, 6.2);
  const marginX = Math.max(3, Math.round(gw * 0.04));
  const marginY = Math.max(3, Math.round(gh * 0.04));
  const grown = gMask.slice();
  const q = new Int32Array(gn);
  let head = 0, tail = 0;
  for (let i = 0; i < gn; i += 1) if (grown[i]) q[tail++] = i;
  let addedCells = 0;
  while (head < tail) {
    const idx = q[head++]!;
    const gx = idx % gw, gy = (idx - gx) / gw;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = gx + dx, ny = gy + dy;
      if (nx < marginX || nx >= gw - marginX || ny < marginY || ny >= gh - marginY) continue;
      const j = ny * gw + nx;
      if (grown[j] || smoothTex[j]! < texThreshold) continue;
      grown[j] = 1;
      addedCells += 1;
      q[tail++] = j;
    }
  }
  if (addedCells < fgTexCnt * 0.08 || addedCells > fgTexCnt * 1.35) return mask;

  const seed = new Uint8Array(gn);
  for (let i = 0; i < gn; i += 1) seed[i] = grown[i] ? 255 : 0;
  const fitted = fitSubjectOutline(seed, gw, gh, photo, 5);
  const stats = maskCoverageStats(fitted, width, height);
  if (stats.coverage > 0.72 || stats.borderTouches >= 3) return mask;
  const comp = connectedComponentU8(fitted, width, height, clickX, clickY, 96);
  if (!comp) return mask;
  const opened = clearOpeningsOnMask(fillEnclosedHolesU8(comp, width, height, 0.04), photo, clickX, clickY);
  return trimBaseShadowAndGlare(opened, photo, clickX, clickY);
}

/**
 * Completes concave interior pockets surrounded on >= 5 of 8 directions by `mask` (such as creamy
 * candle wax inside an amber jar rim, or a dog's dark nose/forehead notch along a horizon line)
 * when those pixels clearly differ from the local exterior backdrop.
 */
function completeSurroundedInterior(mask: Uint8Array, photo: RgbPixels): Uint8Array {
  const bounds = maskPixelBounds(mask, photo.width, photo.height, 128);
  if (!bounds) return mask;
  const { width, height, data } = photo;
  const localBg = buildLocalBackdropField(mask, photo);

  const dirs: readonly (readonly [number, number])[] = [
    [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1],
  ];
  // Use a tight reach for open concavities (nose/forehead notches) so wide open bays like the gap
  // between a dog's tail and head are never bridged, and a wider reach only for >=7/8-enclosed interiors (candle wax).
  const tightStep = Math.max(18, Math.round(Math.max(bounds.w, bounds.h) * 0.14));
  const wideStep = Math.max(24, Math.round(Math.max(bounds.w, bounds.h) * 0.36));
  const out = mask.slice();
  let added = 0;
  const x0 = Math.max(1, bounds.x);
  const y0 = Math.max(1, bounds.y);
  const x1 = Math.min(width - 2, bounds.x + bounds.w - 1);
  const y1 = Math.min(height - 2, bounds.y + bounds.h - 1);

  for (let y = y0; y <= y1; y += 1) {
    const row = y * width;
    for (let x = x0; x <= x1; x += 1) {
      const i = row + x;
      if (mask[i]! >= 128) continue;
      const bg = localBg(x, y);
      if (!bg) continue;
      const p = i * 4;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const bgDist = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
      const chroma = chromaApart(r, g, b, bg[0], bg[1], bg[2]);

      let hitsTight = 0;
      let cardinalTight = 0;
      let hitsWide = 0;
      for (let d = 0; d < dirs.length; d += 1) {
        const [dx, dy] = dirs[d]!;
        let hitAt = 0;
        for (let step = 2; step <= wideStep; step += 3) {
          const nx = x + dx * step;
          const ny = y + dy * step;
          if (nx < bounds.x || ny < bounds.y || nx >= bounds.x + bounds.w || ny >= bounds.y + bounds.h) break;
          if (mask[ny * width + nx]! >= 128) {
            hitAt = step;
            break;
          }
        }
        if (hitAt > 0) {
          hitsWide += 1;
          if (hitAt <= tightStep) {
            hitsTight += 1;
            if (d < 4) cardinalTight += 1;
          }
        }
      }
      if (
        hitsTight >= 7
        || (hitsWide >= 7 && (bgDist >= 20 || chroma >= 14))
        || (hitsTight >= 6 && (bgDist >= 32 || chroma >= 20))
        || (hitsTight >= 5 && cardinalTight >= 3 && (bgDist >= 46 || chroma >= 26))
      ) {
        out[i] = 255;
        added += 1;
      }
    }
  }
  if (added === 0) return mask;
  // Keep only pixels connected to the main subject so isolated dark background specks inside bbox are discarded.
  const cx = clamp(bounds.x + (bounds.w >> 1), 0, width - 1);
  const cy = clamp(bounds.y + (bounds.h >> 1), 0, height - 1);
  let seedIdx = -1;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]! >= 128) { seedIdx = i; break; }
  }
  const sx = seedIdx >= 0 ? seedIdx % width : cx;
  const sy = seedIdx >= 0 ? (seedIdx - sx) / width : cy;
  return connectedComponentU8(out, width, height, sx, sy, 128) ?? out;
}

/** Tests whether a grid seed (0 or 255) covers `(xNorm, yNorm)` and spans a coherent foreground object. */
function fitSeedAtClick(
  seed: Uint8Array,
  seedW: number,
  seedH: number,
  photo: RgbPixels,
  xNorm: number,
  yNorm: number,
  halfEdge?: number,
): Uint8Array | null {
  const gx = clamp(Math.floor(xNorm * seedW), 0, seedW - 1);
  const gy = clamp(Math.floor(yNorm * seedH), 0, seedH - 1);
  if (seed[gy * seedW + gx]! < 128) return null;
  const fitted = fitSubjectOutline(seed, seedW, seedH, photo, halfEdge);
  const stats = maskCoverageStats(fitted, photo.width, photo.height);
  if (stats.coverage < 0.002 || stats.coverage > 0.72 || stats.borderTouches >= 3) return null;
  const cx = clamp(Math.floor(xNorm * photo.width), 0, photo.width - 1);
  const cy = clamp(Math.floor(yNorm * photo.height), 0, photo.height - 1);
  const comp = connectedComponentU8(fitted, photo.width, photo.height, cx, cy, 96);
  if (!comp) return null;
  // Whole-subject detectors (`findSubjectAcrossSurfaces` / `findSubjectByOutline`) already open handle loops,
  // so only fill tiny pinholes (<= 0.8%) instead of re-closing mug handles.
  const filled = fillEnclosedHolesU8(comp, photo.width, photo.height, 0.008);
  const opened = clearOpeningsOnMask(filled, photo, cx, cy);
  return trimBaseShadowAndGlare(opened, photo, cx, cy);
}

/** Local adaptive color-connected patch around `(xNorm, yNorm)` for click-beside additive refinement. */
function findLocalAdditivePatch(
  photo: RgbPixels,
  xNorm: number,
  yNorm: number,
  currentMask: Uint8Array | null,
): Uint8Array | null {
  const { width, height } = photo;
  const work = downsampleRgba(photo, 640);
  const workBuffer: PixelBuffer = { width: work.width, height: work.height, data: work.data };
  const workCx = clamp(Math.floor(xNorm * work.width), 0, work.width - 1);
  const workCy = clamp(Math.floor(yNorm * work.height), 0, work.height - 1);
  const smallCurrent = currentMask
    ? downsampleBytes(currentMask, width, height, work.width, work.height)
    : null;

  let best: Uint8Array | null = null;
  let bestScore = Infinity;
  const idealCoverage = 0.03;

  for (const threshold of [14, 20, 28, 36]) {
    const sel = fuzzySelect(workBuffer, workCx, workCy, {
      threshold,
      criterion: 'composite',
      antialias: true,
      diagonal: true,
    });
    const raw = Uint8Array.from(sel.data, (v) => Math.round(clamp(v, 0, 1) * 255));
    const comp = connectedComponentU8(raw, work.width, work.height, workCx, workCy, 96);
    if (!comp) continue;
    const stats = maskCoverageStats(comp, work.width, work.height);
    if (stats.coverage < 0.0003 || stats.coverage > 0.28 || stats.borderTouches >= 3) continue;
    if (smallCurrent) {
      let added = 0, total = 0;
      for (let i = 0; i < comp.length; i += 1) {
        if (comp[i]! < 128) continue;
        total += 1;
        if (smallCurrent[i]! < 128) added += 1;
      }
      if (added < 12 || added < total * 0.25) continue;
    }
    const score = Math.abs(Math.log(stats.coverage / idealCoverage)) + stats.borderTouches * 0.5;
    if (score < bestScore) {
      bestScore = score;
      best = comp;
    }
  }
  if (!best) return null;
  const up = upsampleMaskBilinearU8(best, work.width, work.height, width, height);
  const cx = clamp(Math.floor(xNorm * width), 0, width - 1);
  const cy = clamp(Math.floor(yNorm * height), 0, height - 1);
  return clearOpeningsOnMask(fillEnclosedHolesU8(up, width, height, 0.04), photo, cx, cy);
}

/**
 * Finds the thing under `(xNorm, yNorm)` completely on-device without needing any external download.
 * Uses the editor's own subject-cutout detectors (hue separation for textured grounds, across-surfaces
 * and outline detectors for pale rims, geodesic `thingUnderClick` for individual items in multi-object
 * scenes, texture completion for shaded woven subjects, and `findSubjectOpenings` for mug/basket handles).
 * When `addingBeside` (or `currentMask`) is provided, prefers a focused local region around the click
 * unless the click clearly landed on a separate unmasked object.
 */
export function findLocalThingAtClick(
  photo: RgbPixels,
  xNorm: number,
  yNorm: number,
  addingBeside: boolean | Uint8Array | null = false,
): Uint8Array | null {
  const { width, height } = photo;
  if (width < 16 || height < 16) return null;
  const cx = clamp(Math.floor(xNorm * width), 0, width - 1);
  const cy = clamp(Math.floor(yNorm * height), 0, height - 1);
  const currentMask = addingBeside instanceof Uint8Array && addingBeside.length === width * height
    ? addingBeside
    : null;
  const isAdding = Boolean(addingBeside);

  if (isAdding) {
    // Prefer a focused local additive patch around the click so refining an existing selection
    // (adding a missed handle, ear, pot, or part) never re-runs full-object selection over what is already selected.
    const localPatch = findLocalAdditivePatch(photo, xNorm, yNorm, currentMask);
    // Still allow clicking a genuinely separate unmasked object (e.g. second sneaker beside the first):
    // only accept `thingUnderClick` if it barely overlaps `currentMask` (< 25%) and adds a coherent whole object.
    if (!localPatch || (currentMask && maskCoverageStats(localPatch, width, height).coverage < 0.015)) {
      const directOther = thingUnderClick(photo, xNorm, yNorm);
      if (directOther) {
        const fitted = fitSubjectOutline(directOther.seed, directOther.width, directOther.height, photo);
        const stats = maskCoverageStats(fitted, width, height);
        if (stats.coverage >= 0.001 && stats.coverage <= 0.4 && stats.borderTouches <= 2) {
          const comp = connectedComponentU8(fitted, width, height, cx, cy, 96);
          if (comp) {
            let area = 0, overlap = 0;
            for (let i = 0; i < comp.length; i += 1) {
              if (comp[i]! < 128) continue;
              area += 1;
              if (currentMask && currentMask[i]! >= 128) overlap += 1;
            }
            if (!currentMask || (area > 32 && overlap < area * 0.25)) {
              const filled = fillEnclosedHolesU8(completeSurroundedInterior(comp, photo), width, height, 0.12);
              return trimBaseShadowAndGlare(clearOpeningsOnMask(filled, photo, cx, cy), photo, cx, cy);
            }
          }
        }
      }
    }
    if (localPatch) return localPatch;
    // Last-resort local additive dab so clicking beside always responds visibly even on high-texture spots.
    const radius = Math.max(8, Math.round(Math.min(width, height) * 0.032));
    const dab = new Uint8Array(width * height);
    for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y += 1) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x += 1) {
        if (Math.hypot(x - cx, y - cy) <= radius) dab[y * width + x] = 255;
      }
    }
    return dab;
  }

  // 1. Hue-separated product on textured ground (e.g. amber candle on pink fur, colored shoe on studio ground).
  const hue = findSubjectByHue(photo);
  if (hue) {
    const hueMask = fitSeedAtClick(hue.seed, hue.width, hue.height, photo, xNorm, yNorm, 6);
    if (hueMask) return hueMask;
  }

  // 2. Geodesic + color-model + edge-consensus single-object isolator (great for multi-object scenes & mugs).
  const direct = thingUnderClick(photo, xNorm, yNorm);
  let directMask: Uint8Array | null = null;
  let directInteriorFillShare = 0;
  if (direct) {
    const fitted = fitSubjectOutline(direct.seed, direct.width, direct.height, photo);
    const stats = maskCoverageStats(fitted, width, height);
    if (stats.coverage >= 0.0006 && stats.coverage <= 0.72) {
      const comp = connectedComponentU8(fitted, width, height, cx, cy, 96) ?? fitted;
      const completed = completeSurroundedInterior(comp, photo);
      let beforeFill = 0, afterFill = 0;
      for (let i = 0; i < comp.length; i += 1) {
        if (comp[i]! >= 128) beforeFill += 1;
        if (completed[i]! >= 128) afterFill += 1;
      }
      directInteriorFillShare = beforeFill > 0 ? Math.max(0, afterFill - beforeFill) / beforeFill : 0;
      const filled = fillEnclosedHolesU8(completed, width, height, 0.12);
      const opened = clearOpeningsOnMask(filled, photo, cx, cy);
      directMask = trimBaseShadowAndGlare(opened, photo, cx, cy);
    }
  }

  // 4. Busy-scene foreground/background graph-cut with click hint (great for dogs, baskets, specular rims, neutral tabletops).
  const runBusyScene = (): Uint8Array | null => {
    const work = downsampleRgba(photo, 640);
    const workBuffer: PixelBuffer = { width: work.width, height: work.height, data: work.data };
    const busy = segmentBusySceneSubject(workBuffer, null, { point: { x: xNorm, y: yNorm } });
    if (busy?.status !== 'cutout') return null;
    const wx = clamp(Math.floor(xNorm * work.width), 0, work.width - 1);
    const wy = clamp(Math.floor(yNorm * work.height), 0, work.height - 1);
    if (busy.alpha[wy * work.width + wx]! < 96) return null;
    const comp = connectedComponentU8(busy.alpha, work.width, work.height, wx, wy, 96) ?? busy.alpha;
    const stats = maskCoverageStats(comp, work.width, work.height);
    if (stats.coverage < 0.001 || stats.coverage > 0.75 || stats.borderTouches > 3) return null;
    const closedSel = shrinkSelection(
      growSelection(createSelectionFromNormalizedMask(work.width, work.height, Float32Array.from(comp, (v) => v / 255)), 4),
      4,
    );
    const closedU8 = Uint8Array.from(closedSel.data, (v) => (v >= 0.5 ? 255 : 0));
    const gridW = Math.min(240, work.width);
    const gridH = Math.min(240, work.height);
    const seed = downsampleBytes(closedU8, work.width, work.height, gridW, gridH);
    for (let i = 0; i < seed.length; i += 1) seed[i] = seed[i]! >= 128 ? 255 : 0;
    const snapped = fitSubjectOutline(seed, gridW, gridH, photo);
    const cleaned = connectedComponentU8(snapped, width, height, cx, cy, 96) ?? snapped;
    const opened = clearOpeningsOnMask(fillEnclosedHolesU8(cleaned, width, height, 0.06), photo, cx, cy);
    const trimmed = trimBaseShadowAndGlare(opened, photo, cx, cy);
    return expandTexturedSubjectParts(trimmed, photo, cx, cy);
  };

  // 3. Whole-subject detectors across wall+table surfaces or faint pale outlines.
  // Prefer them over a partial `thingUnderClick` cut only when they genuinely complete missing parts
  // (`across.completes` rejects merely adding cast shadow/backdrop onto an already-clean `directMask`).
  const across = findSubjectAcrossSurfaces(photo);
  const acrossMask = across ? fitSeedAtClick(across.seed, across.width, across.height, photo, xNorm, yNorm) : null;
  const outline = !acrossMask ? findSubjectByOutline(photo) : null;
  const outlineMask = outline ? fitSeedAtClick(outline.seed, outline.width, outline.height, photo, xNorm, yNorm, 6) : null;
  const wholeCandidate = acrossMask ?? outlineMask;
  if (wholeCandidate) {
    if (!directMask) return expandTexturedSubjectParts(wholeCandidate, photo, cx, cy);
    const allowedToReplace = acrossMask
      ? across!.completes(directMask, width, height)
      : true;
    if (allowedToReplace) {
      let directArea = 0, wholeArea = 0, overlap = 0;
      for (let i = 0; i < directMask.length; i += 1) {
        const d = directMask[i]! >= 128;
        const w = wholeCandidate[i]! >= 128;
        if (d) directArea += 1;
        if (w) wholeArea += 1;
        if (d && w) overlap += 1;
      }
      if (overlap >= directArea * 0.86 && wholeArea > directArea * 1.12 && wholeArea <= directArea * 2.1) {
        return expandTexturedSubjectParts(wholeCandidate, photo, cx, cy);
      }
    }
  }

  if (directMask) {
    // When `thingUnderClick` had to fill a large bright/wax cavity (e.g. a glossy candle jar rim catching
    // backdrop glare), check if `segmentBusySceneSubject` completes the notched rim cleanly without leaking.
    if (directInteriorFillShare >= 0.08) {
      const busyMask = runBusyScene();
      if (busyMask) {
        let dArea = 0, bArea = 0, overlap = 0;
        for (let i = 0; i < directMask.length; i += 1) {
          const d = directMask[i]! >= 128;
          const b = busyMask[i]! >= 128;
          if (d) dArea += 1;
          if (b) bArea += 1;
          if (d && b) overlap += 1;
        }
        const bStats = maskCoverageStats(busyMask, width, height);
        if (bStats.borderTouches <= 1 && overlap >= dArea * 0.90 && bArea >= dArea * 1.03 && bArea <= dArea * 1.32) {
          return busyMask;
        }
      }
    }
    return expandTexturedSubjectParts(directMask, photo, cx, cy);
  }

  const busyMask = runBusyScene();
  if (busyMask) return busyMask;

  // 5. Adaptive local color-connected patch fallback.
  return findLocalAdditivePatch(photo, xNorm, yNorm, null);
}

/**
 * Takes away the unwanted part at `(xNorm, yNorm)` from `currentMask` (Option-click).
 * Keeps subtraction strictly inside `currentMask` and prunes tiny detached crumbs afterward.
 */
export function subtractLocalRegionAtClick(
  photo: RgbPixels,
  currentMask: Uint8Array,
  xNorm: number,
  yNorm: number,
  modelCandidate?: Uint8Array | null,
): Uint8Array {
  const { width, height } = photo;
  const cx = clamp(Math.floor(xNorm * width), 0, width - 1);
  const cy = clamp(Math.floor(yNorm * height), 0, height - 1);

  let currentArea = 0;
  for (let i = 0; i < currentMask.length; i += 1) if (currentMask[i]! >= 128) currentArea += 1;
  if (currentArea === 0) return currentMask;

  // If the model (or local object finder) returned a distinct sub-object that overlaps currentMask
  // and does not erase almost the entire mask, subtract it cleanly.
  const applySub = (removeMask: Uint8Array): Uint8Array => {
    const next = currentMask.slice();
    for (let i = 0; i < next.length; i += 1) {
      if (removeMask[i]! > 0) next[i] = Math.max(0, next[i]! - removeMask[i]!);
    }
    return pruneTinyIslands(next, width, height);
  };

  if (modelCandidate && modelCandidate.length === currentMask.length) {
    let overlap = 0;
    for (let i = 0; i < currentMask.length; i += 1) {
      if (currentMask[i]! >= 128 && modelCandidate[i]! >= 128) overlap += 1;
    }
    if (overlap > 8 && overlap < currentArea * 0.85) {
      return applySub(modelCandidate);
    }
  }

  // Otherwise, try subtracting a coherent color-connected region inside `currentMask` around the click.
  const buffer: PixelBuffer = { width, height, data: photo.data };
  let chosen: Uint8Array | null = null;
  for (const threshold of [16, 24, 34]) {
    const sel = fuzzySelect(buffer, cx, cy, {
      threshold,
      criterion: 'composite',
      antialias: true,
      diagonal: true,
    });
    const clipped = new Uint8Array(width * height);
    for (let i = 0; i < clipped.length; i += 1) {
      if (currentMask[i]! >= 48 && sel.data[i]! >= 0.45) clipped[i] = 255;
    }
    const comp = connectedComponentU8(clipped, width, height, cx, cy, 128);
    if (!comp) continue;
    let count = 0;
    for (let i = 0; i < comp.length; i += 1) if (comp[i]! >= 128) count += 1;
    if (count >= 8 && count <= currentArea * 0.65) {
      chosen = comp;
      if (count >= currentArea * 0.015) break;
    }
  }

  if (chosen) {
    return applySub(chosen);
  }

  // Last resort: soft circular erase dab at the Option-click so Option-click always visibly responds.
  const radius = Math.max(6, Math.round(Math.min(width, height) * 0.035));
  const dab = new Uint8Array(width * height);
  const y0 = Math.max(0, cy - radius);
  const y1 = Math.min(height - 1, cy + radius);
  const x0 = Math.max(0, cx - radius);
  const x1 = Math.min(width - 1, cx + radius);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= radius) {
        const weight = clamp((radius - dist) / Math.max(2, radius * 0.25), 0, 1);
        dab[y * width + x] = Math.round(weight * 255);
      }
    }
  }
  return applySub(dab);
}

/** Unions `addition` into `current` (taking max per pixel). */
export function unionMasksU8(current: Uint8Array | null, addition: Uint8Array): Uint8Array {
  if (!current || current.length !== addition.length) return addition.slice();
  const out = current.slice();
  for (let i = 0; i < out.length; i += 1) {
    if (addition[i]! > out[i]!) out[i] = addition[i]!;
  }
  return out;
}

/** Removes tiny disconnected crumbs (< 1% of the largest remaining piece). */
function pruneTinyIslands(mask: Uint8Array, width: number, height: number): Uint8Array {
  const solid = Uint8Array.from(mask, (v) => (v >= 128 ? 1 : 0));
  const { labels, components } = labelComponents(solid, width, height);
  if (components.length <= 1) return mask;
  const maxPixels = components.reduce((best, c) => Math.max(best, c.pixels), 0);
  const minKeep = Math.max(12, Math.round(maxPixels * 0.01));
  const keep = new Set(components.filter((c) => c.pixels >= minKeep).map((c) => c.id));
  const out = mask.slice();
  for (let i = 0; i < out.length; i += 1) {
    const label = labels[i]!;
    if (label > 0 && !keep.has(label)) out[i] = 0;
  }
  return out;
}

/**
 * Detects soft/furry boundary segments (hair, animal fur, knitted fabric, foliage) around the mask
 * and refines those bands with `refineHair` so wisps and strands remain genuinely soft while crisp
 * solid edges stay razor-clean.
 */
function refineFuzzyBoundaryStrands(mask: Uint8Array, photo: RgbPixels): Uint8Array {
  const { width, height, data } = photo;
  const long = Math.max(width, height);
  const gridScale = Math.min(1, 180 / long);
  const gw = Math.max(16, Math.round(width * gridScale));
  const gh = Math.max(16, Math.round(height * gridScale));
  const n = gw * gh;

  const on = new Uint8Array(n);
  const light = new Float32Array(n);
  const light2 = new Float32Array(n);
  const count = new Uint32Array(n);

  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / height));
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / width));
      const gi = gy * gw + gx;
      const idx = row + x;
      const p = idx * 4;
      const v = (data[p]! + data[p + 1]! + data[p + 2]!) / 3;
      light[gi]! += v;
      light2[gi]! += v * v;
      if (mask[idx]! >= 128) on[gi] = 1;
      count[gi]! += 1;
    }
  }
  const cellStd = (i: number): number => {
    const c = Math.max(1, count[i]!);
    const mean = light[i]! / c;
    return Math.sqrt(Math.max(0, light2[i]! / c - mean * mean));
  };

  // Identify boundary cells where fine texture/variance right along the contour is clearly higher than nearby clean ground.
  // Stride by 2 so strokes overlap cleanly (~50%) instead of piling on every adjacent cell.
  const strokes: HairStroke[] = [];
  for (let gy = 2; gy < gh - 2; gy += 2) {
    for (let gx = 2; gx < gw - 2; gx += 2) {
      const i = gy * gw + gx;
      if (!on[i]) continue;
      const boundary = !on[i - 1] || !on[i + 1] || !on[i - gw] || !on[i + gw];
      if (!boundary) continue;
      const edgeStd = cellStd(i);
      let bgStdSum = 0, bgCount = 0;
      for (let dy = -3; dy <= 3; dy += 1) {
        for (let dx = -3; dx <= 3; dx += 1) {
          if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
          const nx = gx + dx, ny = gy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const ni = ny * gw + nx;
          if (!on[ni]) {
            bgStdSum += cellStd(ni);
            bgCount += 1;
          }
        }
      }
      if (bgCount < 4) continue;
      const bgStd = bgStdSum / bgCount;
      // Only run strand refinement where the background is genuinely calm (not textured fur/fabric like a rug)
      // and the edge itself has fine hair/fur strands.
      if (edgeStd > Math.max(16, bgStd * 2.0 + 8) && bgStd < 9.5) {
        strokes.push({
          points: [((gx + 0.5) * width) / gw, ((gy + 0.5) * height) / gh],
          size: Math.max(8, Math.round(long * 0.022)),
          take: false,
        });
      }
    }
  }
  if (strokes.length < 4) return mask;

  const sel = createSelectionFromNormalizedMask(
    width,
    height,
    Float32Array.from(mask, (v) => v / 255),
    0,
  );
  const refined = refineHair(sel, photo, strokes);
  // Protect deep solid interior (> 4px inside `mask`) so strand refinement softens outer wisps
  // without ever punching holes into dark noses, eyes, or pale candle wax.
  const deepInterior = shrinkSelection(sel, Math.max(3, Math.round(long * 0.0045))).data;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i += 1) {
    const r = Math.round(clamp(refined.data[i]!, 0, 1) * 255);
    out[i] = deepInterior[i]! >= 0.5 ? Math.max(mask[i]!, r) : r;
  }
  return out;
}

export interface FinishedCutout {
  /** Full-resolution mask (0..255), soft on hair/fur, crisp on smooth solid edges. */
  readonly maskU8: Uint8Array;
  /**
   * Decontaminated edge tiles from `cutoutEdgeTiles`: only rim pixels that carried the old background's color
   * are updated, keeping every interior and exterior pixel of the original photo intact.
   */
  readonly edgeTiles: readonly CutoutEdgeTile[];
  /** Tight mask bounding box in full-resolution source coordinates. */
  readonly bounds: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
}

/**
 * Turns a preview-resolution clicked mask into a production full-resolution layer mask + edge decontamination:
 * 1. Snaps the edge cleanly to the photo via `fitSubjectOutline` + `settleSubjectEdge`.
 * 2. Preserves soft hair, fur, and feathery wisps automatically via `refineHair`.
 * 3. Strips light/dark color seams from the old background via `cutoutEdgeTiles`, leaving all other pixels intact.
 *
 * For large photos (> 1.8 MP, including 24 MP), all settling, opening clearing, and hair refinement run at the
 * working copy (~1400 px) with a single final upsample to full resolution so memory stays bounded.
 */
export function finishFullResolutionCutout(
  fullPhoto: RgbPixels,
  previewMask: Uint8Array,
  previewWidth: number,
  previewHeight: number,
): FinishedCutout {
  const { width, height } = fullPhoto;

  // Build an aligned clean contour on a medium working copy for `settleSubjectEdge`.
  const smallPhoto = downsampleRgba(fullPhoto, 1400);
  const seedW = Math.min(360, smallPhoto.width);
  const seedH = Math.min(360, smallPhoto.height);
  const smallSeed = downsampleBytes(previewMask, previewWidth, previewHeight, seedW, seedH);
  for (let i = 0; i < smallSeed.length; i += 1) smallSeed[i] = smallSeed[i]! >= 128 ? 255 : 0;

  const fittedLine = fitSubjectOutline(smallSeed, seedW, seedH, smallPhoto);
  const line = { width: smallPhoto.width, height: smallPhoto.height, data: fittedLine };

  const FAST_SETTLE_MAX = Math.min(WHOLE, 1_800_000);
  let maskU8: Uint8Array;

  if (width * height <= FAST_SETTLE_MAX) {
    const upMask = upsampleMaskBilinearU8(previewMask, previewWidth, previewHeight, width, height);
    let settled = settleSubjectEdge(upMask, fullPhoto, line, false);
    const smallForOpenings = downsampleBytes(settled, width, height, smallPhoto.width, smallPhoto.height);
    const openings = findSubjectOpenings(smallForOpenings, smallPhoto);
    if (openings.length > 0) {
      settled = clearSubjectOpenings(settled, fullPhoto, openings, smallPhoto.width, smallPhoto.height);
    }
    const smallCleared = clearTrappedBackdropBays(clearBackdropHandleLoops(smallForOpenings, smallPhoto), smallPhoto);
    if (smallCleared !== smallForOpenings) {
      const upCleared = upsampleMaskBilinearU8(smallCleared, smallPhoto.width, smallPhoto.height, width, height);
      for (let i = 0; i < settled.length; i += 1) {
        if (upCleared[i]! < settled[i]!) settled[i] = upCleared[i]!;
      }
    }
    if (width * height <= 960 * 960) {
      maskU8 = refineFuzzyBoundaryStrands(settled, fullPhoto);
    } else {
      const furPhoto = downsampleRgba(fullPhoto, 960);
      const furSeed = downsampleBytes(settled, width, height, furPhoto.width, furPhoto.height);
      const furRefined = refineFuzzyBoundaryStrands(furSeed, furPhoto);
      maskU8 = furRefined === furSeed
        ? settled
        : upsampleMaskBilinearU8(furRefined, furPhoto.width, furPhoto.height, width, height);
    }
  } else {
    // Large photos (12–24 MP): perform settling, opening clearing, and hair refinement at working size,
    // then upsample ONCE to full resolution to avoid multiple 24 MB intermediate buffers.
    const smallMask = upsampleMaskBilinearU8(previewMask, previewWidth, previewHeight, smallPhoto.width, smallPhoto.height);
    let smallSettled = settleSubjectEdge(smallMask, smallPhoto, line, false);
    const openings = findSubjectOpenings(smallSettled, smallPhoto);
    if (openings.length > 0) {
      smallSettled = clearSubjectOpenings(smallSettled, smallPhoto, openings, smallPhoto.width, smallPhoto.height);
    }
    smallSettled = clearTrappedBackdropBays(clearBackdropHandleLoops(smallSettled, smallPhoto), smallPhoto);

    const furPhoto = downsampleRgba(smallPhoto, 960);
    const furSeed = downsampleBytes(smallSettled, smallPhoto.width, smallPhoto.height, furPhoto.width, furPhoto.height);
    const furRefined = refineFuzzyBoundaryStrands(furSeed, furPhoto);
    const smallFinal = furRefined === furSeed
      ? smallSettled
      : upsampleMaskBilinearU8(furRefined, furPhoto.width, furPhoto.height, smallPhoto.width, smallPhoto.height);

    maskU8 = upsampleMaskBilinearU8(smallFinal, smallPhoto.width, smallPhoto.height, width, height);
  }

  // Unmix any old background color from semi-transparent & rim pixels (removes light and dark seams!).
  const edgeTiles = cutoutEdgeTiles({
    width,
    height,
    rgba: fullPhoto.data,
    kept: maskU8,
  });

  return {
    maskU8,
    edgeTiles,
    bounds: maskPixelBounds(maskU8, width, height, 64),
  };
}

/** Mutates `targetRgba` in-place with `edgeTiles` (used in the worker to avoid a 96 MB clone at 24 MP). */
export function applyDecontaminationTilesInPlace(
  targetRgba: Uint8Array,
  width: number,
  height: number,
  tiles: readonly CutoutEdgeTile[],
): Uint8Array {
  for (const { rect, pixels } of tiles) {
    const maxRows = Math.min(rect.h, height - rect.y);
    for (let row = 0; row < maxRows; row += 1) {
      const srcOffset = row * rect.w * 4;
      const dstOffset = ((rect.y + row) * width + rect.x) * 4;
      targetRgba.set(pixels.subarray(srcOffset, srcOffset + rect.w * 4), dstOffset);
    }
  }
  return targetRgba;
}

/** Applies `edgeTiles` onto a fresh copy of `sourceRgba`, keeping every other pixel of the original photo intact. */
export function applyDecontaminationTiles(
  sourceRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  tiles: readonly CutoutEdgeTile[],
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  out.set(sourceRgba);
  return applyDecontaminationTilesInPlace(out, width, height, tiles);
}
