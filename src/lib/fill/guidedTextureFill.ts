/**
 * Guided full-resolution texture fill: pairs MI-GAN's 512 px structural layout with
 * full-resolution photo texture synthesis and Poisson seam closure.
 *
 * Pure and deterministic (same input + seed -> identical bytes). Writes ONLY `FILL_HOLE`
 * RGB bytes; every known/ignored pixel and every alpha byte stays untouched.
 */
import { evenSeams, FILL_HOLE, FILL_IGNORED, FILL_KNOWN, spanSurface, type FillProgress, type TextureFillImage } from './textureFill';
import type { TextureFillNative } from './textureFillWasm';

/** Colour-and-energy reach from the hole's immediate ring beyond which a patch belongs to an unrelated foreground object. */
const SURROUND_REACH = 26;
const SURROUND_RING_RADIUS = 3;

/**
 * Filters clean 7x7 source patches to those whose colour and texture energy resemble the hole's immediate surround
 * (mirroring `surroundSources` in `textureFill.ts`), preventing unrelated foreground objects (e.g. books/bowls
 * elsewhere in the crop) from being pasted into a background fill.
 */
function filterSurroundSources(
  ww: number,
  wh: number,
  half: number,
  wState: Uint8Array,
  wPhoto: Float32Array,
  wEnergy: Float32Array,
  clean: Uint8Array,
): Uint8Array {
  const ring: number[] = [];
  for (let y = 0; y < wh; y += 1) {
    for (let x = 0; x < ww; x += 1) {
      const p = y * ww + x;
      if (wState[p] !== FILL_KNOWN) continue;
      let near = false;
      for (let j = -SURROUND_RING_RADIUS; j <= SURROUND_RING_RADIUS && !near; j += 1) {
        const v = y + j;
        if (v < 0 || v >= wh) continue;
        for (let i = -SURROUND_RING_RADIUS; i <= SURROUND_RING_RADIUS; i += 1) {
          const u = x + i;
          if (u >= 0 && u < ww && wState[v * ww + u] === FILL_HOLE) { near = true; break; }
        }
      }
      if (near) ring.push(p);
    }
  }
  if (ring.length === 0) return clean;

  const across = Math.ceil(256 / SURROUND_REACH) + 2;
  const cellOf = (p: number): number => ((((wPhoto[p * 3]! / SURROUND_REACH) | 0) + 1) * across * across)
    + ((((wPhoto[p * 3 + 1]! / SURROUND_REACH) | 0) + 1) * across)
    + (((wPhoto[p * 3 + 2]! / SURROUND_REACH) | 0) + 1);
  const cells: number[][] = Array.from({ length: across ** 3 }, () => []);
  for (const q of ring) cells[cellOf(q)]!.push(q);
  const around: number[] = [0];
  for (let r = -1; r <= 1; r += 1) {
    for (let g = -1; g <= 1; g += 1) {
      for (let b = -1; b <= 1; b += 1) {
        const step = r * across * across + g * across + b;
        if (step !== 0) around.push(step);
      }
    }
  }

  const limit = SURROUND_REACH * SURROUND_REACH;
  const alike = new Uint8Array(ww * wh);
  for (let p = 0; p < alike.length; p += 1) {
    if (wState[p] !== FILL_KNOWN) continue;
    const own = cellOf(p);
    const r = wPhoto[p * 3]!;
    const g = wPhoto[p * 3 + 1]!;
    const b = wPhoto[p * 3 + 2]!;
    const e0 = wEnergy[p * 2]!;
    const e1 = wEnergy[p * 2 + 1]!;
    let ok = false;
    for (let a = 0; a < around.length && !ok; a += 1) {
      const cell = cells[own + around[a]!]!;
      for (let n = 0; n < cell.length; n += 1) {
        const q = cell[n]!;
        const dr = r - wPhoto[q * 3]!;
        const dg = g - wPhoto[q * 3 + 1]!;
        const db = b - wPhoto[q * 3 + 2]!;
        const de0 = e0 - wEnergy[q * 2]!;
        const de1 = e1 - wEnergy[q * 2 + 1]!;
        if (dr * dr + dg * dg + db * db + de0 * de0 + de1 * de1 <= limit) { ok = true; break; }
      }
    }
    if (ok) alike[p] = 1;
  }

  const allowed = new Uint8Array(ww * wh);
  let count = 0;
  for (let y = half; y < wh - half; y += 1) {
    for (let x = half; x < ww - half; x += 1) {
      const p = y * ww + x;
      if (!clean[p]) continue;
      let other = 0;
      for (let j = -half; j <= half && other <= 2; j += 1) {
        for (let i = -half; i <= half; i += 1) {
          if (!alike[p + j * ww + i]) other += 1;
        }
      }
      if (other <= 2) { allowed[p] = 1; count += 1; }
    }
  }
  return count >= 24 ? allowed : clean;
}

export interface MiganContextRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GuidedTextureFillOptions {
  readonly seed?: number;
  readonly native?: TextureFillNative | null;
  readonly onProgress?: FillProgress;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Picks a nearly-square context crop around the hole for MI-GAN's 512x512 input:
 * wide enough (~2.4x the hole's longer edge) to see surrounding structures like sofa
 * seams, horizon lines and shelves, without stretching aspect ratio past 1.45:1.
 */
export function miganContextRect(
  regionW: number,
  regionH: number,
  hx0: number,
  hy0: number,
  hx1: number,
  hy1: number,
): MiganContextRect {
  const hw = Math.max(1, hx1 - hx0);
  const hh = Math.max(1, hy1 - hy0);
  const cx = (hx0 + hx1) / 2;
  const cy = (hy0 + hy1) / 2;
  const side = Math.max(512, Math.round(Math.max(hw, hh) * 2.4));
  let cw = Math.min(regionW, side);
  let ch = Math.min(regionH, side);
  if (cw > ch * 1.45) cw = Math.max(hw + 32, Math.round(ch * 1.45));
  if (ch > cw * 1.45) ch = Math.max(hh + 32, Math.round(cw * 1.45));
  cw = Math.min(regionW, Math.max(cw, hw + 16));
  ch = Math.min(regionH, Math.max(ch, hh + 16));
  let x0 = clamp(Math.round(cx - cw / 2), 0, Math.max(0, regionW - cw));
  let y0 = clamp(Math.round(cy - ch / 2), 0, Math.max(0, regionH - ch));
  if (x0 > hx0) x0 = hx0;
  if (y0 > hy0) y0 = hy0;
  if (x0 + cw < hx1) cw = Math.min(regionW - x0, hx1 - x0);
  if (y0 + ch < hy1) ch = Math.min(regionH - y0, hy1 - y0);
  return { x: x0, y: y0, w: cw, h: ch };
}

/**
 * Places MI-GAN's upscaled crop inside the hole and aligns its low-frequency tone/color
 * to the known surround via a harmonic Poisson membrane so guide search sees exact surround lighting.
 */
export function alignGuideToBoundary(
  regionData: Uint8ClampedArray,
  upscaledCropRgba: Uint8Array,
  ctxRect: MiganContextRect,
  roles: Uint8Array,
  regionW: number,
  regionH: number,
  hx0: number,
  hy0: number,
  hx1: number,
  hy1: number,
  native: TextureFillNative | null = null,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(regionData);
  for (let y = 0; y < ctxRect.h; y += 1) {
    const rRow = (ctxRect.y + y) * regionW + ctxRect.x;
    for (let x = 0; x < ctxRect.w; x += 1) {
      const p = rRow + x;
      if (roles[p] !== FILL_HOLE) continue;
      const s = (y * ctxRect.w + x) * 4;
      out[p * 4] = upscaledCropRgba[s]!;
      out[p * 4 + 1] = upscaledCropRgba[s + 1]!;
      out[p * 4 + 2] = upscaledCropRgba[s + 2]!;
    }
  }

  const bx0 = Math.max(0, hx0 - 1);
  const by0 = Math.max(0, hy0 - 1);
  const bx1 = Math.min(regionW - 1, hx1);
  const by1 = Math.min(regionH - 1, hy1);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const shrink = Math.max(1, Math.ceil(Math.max(bw, bh) / 256));
  const sw = Math.ceil(bw / shrink);
  const sh = Math.ceil(bh / shrink);
  const membrane = new Float64Array(sw * sh * 3);
  const free = new Uint8Array(sw * sh).fill(1);
  const edgeSum = new Float64Array(sw * sh * 3);
  const edgeCnt = new Uint16Array(sw * sh);

  for (let y = by0; y <= by1; y += 1) {
    for (let x = bx0; x <= bx1; x += 1) {
      const p = y * regionW + x;
      if (roles[p] !== FILL_HOLE) continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= regionW || ny >= regionH) continue;
        const q = ny * regionW + nx;
        if (roles[q] !== FILL_KNOWN) continue;
        const cx = Math.min(sw - 1, Math.floor((nx - bx0) / shrink));
        const cy = Math.min(sh - 1, Math.floor((ny - by0) / shrink));
        const cell = cy * sw + cx;
        for (let c = 0; c < 3; c += 1) {
          edgeSum[cell * 3 + c] = edgeSum[cell * 3 + c]! + regionData[q * 4 + c]! - out[p * 4 + c]!;
        }
        edgeCnt[cell] = edgeCnt[cell]! + 1;
      }
    }
  }

  let m0 = 0, m1 = 0, m2 = 0, mn = 0;
  for (let k = 0; k < sw * sh; k += 1) {
    if (edgeCnt[k]! > 0) {
      free[k] = 0;
      for (let c = 0; c < 3; c += 1) membrane[k * 3 + c] = clamp(edgeSum[k * 3 + c]! / edgeCnt[k]!, -48, 48);
      m0 += membrane[k * 3]!;
      m1 += membrane[k * 3 + 1]!;
      m2 += membrane[k * 3 + 2]!;
      mn += 1;
    }
  }
  if (mn > 0) {
    m0 /= mn; m1 /= mn; m2 /= mn;
    for (let k = 0; k < sw * sh; k += 1) {
      if (free[k]) { membrane[k * 3] = m0; membrane[k * 3 + 1] = m1; membrane[k * 3 + 2] = m2; }
    }
    spanSurface(membrane, free, sw, sh, native);
    for (let y = by0; y <= by1; y += 1) {
      const gy = clamp((y - by0 + 0.5) / shrink - 0.5, 0, sh - 1);
      const iy = gy | 0;
      const jy = Math.min(iy + 1, sh - 1);
      const fy = gy - iy;
      for (let x = bx0; x <= bx1; x += 1) {
        const p = y * regionW + x;
        if (roles[p] !== FILL_HOLE) continue;
        const gx = clamp((x - bx0 + 0.5) / shrink - 0.5, 0, sw - 1);
        const ix = gx | 0;
        const jx = Math.min(ix + 1, sw - 1);
        const fx = gx - ix;
        for (let c = 0; c < 3; c += 1) {
          const top = membrane[(iy * sw + ix) * 3 + c]! * (1 - fx) + membrane[(iy * sw + jx) * 3 + c]! * fx;
          const bot = membrane[(jy * sw + ix) * 3 + c]! * (1 - fx) + membrane[(jy * sw + jx) * 3 + c]! * fx;
          out[p * 4 + c] = clamp(Math.round(out[p * 4 + c]! + top * (1 - fy) + bot * fy), 0, 255);
        }
      }
    }
  }
  return out;
}

/**
 * Fills `FILL_HOLE` pixels of `image` using `guideData` (MI-GAN's boundary-aligned layout)
 * to guide patch matching from real known pixels, refines patch seams at full resolution,
 * and closes perimeter + internal patch seams with the existing Poisson membrane solver.
 */
export function fillGuidedTexture(
  image: TextureFillImage,
  guideData: Uint8ClampedArray,
  roles: Uint8Array,
  options: GuidedTextureFillOptions = {},
): Uint8ClampedArray | null {
  const { width: regionW, height: regionH, data: regionData } = image;
  const native = options.native ?? null;
  const progress = options.onProgress ?? (() => undefined);

  let hx0 = regionW, hy0 = regionH, hx1 = -1, hy1 = -1;
  let holeCount = 0;
  for (let y = 0, p = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1, p += 1) {
      if (roles[p] !== FILL_HOLE) continue;
      holeCount += 1;
      if (x < hx0) hx0 = x;
      if (x > hx1) hx1 = x;
      if (y < hy0) hy0 = y;
      if (y > hy1) hy1 = y;
    }
  }
  if (holeCount === 0) return new Uint8ClampedArray(regionData);
  hx1 += 1;
  hy1 += 1;

  // Keep 512 working quality for normal photos; cap to 384 on very large (>6 MP) regions so 24 MP finishes well under 2 s.
  const longEdge = Math.max(regionW, regionH);
  const workCap = regionW * regionH > 6_000_000 ? 384 : 512;
  const scale = longEdge > workCap ? workCap / longEdge : 1;
  const ww = Math.max(16, Math.round(regionW * scale));
  const wh = Math.max(16, Math.round(regionH * scale));
  const half = 3;

  const wPhoto = new Float32Array(ww * wh * 3);
  const wGuide = new Float32Array(ww * wh * 3);
  const wState = new Uint8Array(ww * wh);
  const wEnergy = new Float32Array(ww * wh * 2);

  for (let y = 0; y < wh; y += 1) {
    const sy0 = Math.floor((y * regionH) / wh);
    const sy1 = Math.max(sy0 + 1, Math.min(regionH, Math.ceil(((y + 1) * regionH) / wh)));
    const stepY = Math.max(1, (sy1 - sy0) >> 1);
    for (let x = 0; x < ww; x += 1) {
      const sx0 = Math.floor((x * regionW) / ww);
      const sx1 = Math.max(sx0 + 1, Math.min(regionW, Math.ceil(((x + 1) * regionW) / ww)));
      const stepX = Math.max(1, (sx1 - sx0) >> 1);
      let pr = 0, pg = 0, pb = 0, gr = 0, gg = 0, gb = 0, kn = 0, hn = 0;
      let gx = 0, gy = 0, gn = 0;
      for (let sy = sy0; sy < sy1; sy += stepY) {
        for (let sx = sx0; sx < sx1; sx += stepX) {
          const p = sy * regionW + sx;
          const st = roles[p];
          if (st === FILL_HOLE) {
            hn += 1;
            gr += guideData[p * 4]!; gg += guideData[p * 4 + 1]!; gb += guideData[p * 4 + 2]!;
          } else if (st === FILL_KNOWN) {
            kn += 1;
            pr += regionData[p * 4]!; pg += regionData[p * 4 + 1]!; pb += regionData[p * 4 + 2]!;
            gr += regionData[p * 4]!; gg += regionData[p * 4 + 1]!; gb += regionData[p * 4 + 2]!;
            if (sx + 1 < regionW && sy + 1 < regionH && roles[p + 1] === FILL_KNOWN && roles[p + regionW] === FILL_KNOWN) {
              const l0 = regionData[p * 4]! + 2 * regionData[p * 4 + 1]! + regionData[p * 4 + 2]!;
              const lx = regionData[(p + 1) * 4]! + 2 * regionData[(p + 1) * 4 + 1]! + regionData[(p + 1) * 4 + 2]!;
              const ly = regionData[(p + regionW) * 4]! + 2 * regionData[(p + regionW) * 4 + 1]! + regionData[(p + regionW) * 4 + 2]!;
              gx += Math.abs(lx - l0) * 0.25;
              gy += Math.abs(ly - l0) * 0.25;
              gn += 1;
            }
          }
        }
      }
      const q = y * ww + x;
      if (hn > 0) {
        wState[q] = FILL_HOLE;
        const denom = kn + hn;
        wGuide[q * 3] = gr / denom; wGuide[q * 3 + 1] = gg / denom; wGuide[q * 3 + 2] = gb / denom;
        wPhoto[q * 3] = wGuide[q * 3]!; wPhoto[q * 3 + 1] = wGuide[q * 3 + 1]!; wPhoto[q * 3 + 2] = wGuide[q * 3 + 2]!;
      } else if (kn > 0) {
        wState[q] = FILL_KNOWN;
        wPhoto[q * 3] = pr / kn; wPhoto[q * 3 + 1] = pg / kn; wPhoto[q * 3 + 2] = pb / kn;
        wGuide[q * 3] = wPhoto[q * 3]!; wGuide[q * 3 + 1] = wPhoto[q * 3 + 1]!; wGuide[q * 3 + 2] = wPhoto[q * 3 + 2]!;
        if (gn > 0) {
          wEnergy[q * 2] = Math.min(12, gx / gn) * 4;
          wEnergy[q * 2 + 1] = Math.min(12, gy / gn) * 4;
        }
      } else {
        wState[q] = FILL_IGNORED;
      }
    }
  }

  // One gentle smoothing pass aligns high-frequency photo grain (woven rug, linen, sand, wood)
  // to MI-GAN's smooth 512 px guide without blurring away structural edges like sofa bases or table edges.
  const smooth3 = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(src.length);
    const dst = new Float32Array(src.length);
    for (let y = 0; y < wh; y += 1) {
      const r = y * ww;
      for (let x = 0; x < ww; x += 1) {
        const x0 = x > 0 ? x - 1 : 0;
        const x2 = x + 1 < ww ? x + 1 : ww - 1;
        const o = (r + x) * 3, o0 = (r + x0) * 3, o2 = (r + x2) * 3;
        tmp[o] = (src[o0]! + src[o]! * 2 + src[o2]!) * 0.25;
        tmp[o + 1] = (src[o0 + 1]! + src[o + 1]! * 2 + src[o2 + 1]!) * 0.25;
        tmp[o + 2] = (src[o0 + 2]! + src[o + 2]! * 2 + src[o2 + 2]!) * 0.25;
      }
    }
    for (let y = 0; y < wh; y += 1) {
      const y0 = (y > 0 ? y - 1 : 0) * ww;
      const y1 = y * ww;
      const y2 = (y + 1 < wh ? y + 1 : wh - 1) * ww;
      for (let x = 0; x < ww; x += 1) {
        const o = (y1 + x) * 3, o0 = (y0 + x) * 3, o2 = (y2 + x) * 3;
        dst[o] = (tmp[o0]! + tmp[o]! * 2 + tmp[o2]!) * 0.25;
        dst[o + 1] = (tmp[o0 + 1]! + tmp[o + 1]! * 2 + tmp[o2 + 1]!) * 0.25;
        dst[o + 2] = (tmp[o0 + 2]! + tmp[o + 2]! * 2 + tmp[o2 + 2]!) * 0.25;
      }
    }
    return dst;
  };
  const wPhotoSmooth = smooth3(wPhoto);
  const wGuideSmooth = smooth3(wGuide);

  const clean = new Uint8Array(ww * wh);
  for (let y = half; y < wh - half; y += 1) {
    for (let x = half; x < ww - half; x += 1) {
      let ok = true;
      for (let dy = -half; dy <= half && ok; dy += 1) {
        for (let dx = -half; dx <= half; dx += 1) {
          if (wState[(y + dy) * ww + (x + dx)] !== FILL_KNOWN) { ok = false; break; }
        }
      }
      if (ok) clean[y * ww + x] = 1;
    }
  }
  const allowed = filterSurroundSources(ww, wh, half, wState, wPhoto, wEnergy, clean);
  const sources: number[] = [];
  for (let p = 0; p < allowed.length; p += 1) {
    if (allowed[p]) sources.push(p);
  }
  if (sources.length < 16) return null;

  const isTarget = new Uint8Array(ww * wh);
  const targets: number[] = [];
  for (let y = half; y < wh - half; y += 1) {
    for (let x = half; x < ww - half; x += 1) {
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (wState[(y + dy) * ww + (x + dx)] === FILL_HOLE) { near = true; break; }
        }
      }
      if (near && wState[y * ww + x] !== FILL_IGNORED) {
        const p = y * ww + x;
        isTarget[p] = 1;
        targets.push(p);
      }
    }
  }
  for (let y = 0; y < wh; y += 1) {
    for (let x = 0; x < ww; x += 1) {
      const p = y * ww + x;
      if (wState[p] === FILL_HOLE && !isTarget[p]) { isTarget[p] = 1; targets.push(p); }
    }
  }

  let seed = (options.seed ?? 1337) | 0;
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const usesW = (ww >> 2) + 1;
  const uses = new Uint16Array(usesW * ((wh >> 2) + 1));
  const cellOf = (s: number): number => (((s / ww) | 0) >> 2) * usesW + ((s % ww) >> 2);
  const spatialWeight = 0.008 * ((512 / Math.max(ww, wh)) ** 2);

  const SHIFT_MAX = 12;
  const SHIFT_PENALTY = 0.6;
  // Precompute max possible patch weight for exact branch-and-bound early exit (zero change to winning matches).
  const patchCost = (p: number, s: number, guideWeight: number, cohWeight: number, energyWeight: number, cutoff = Infinity): number => {
    const px = p % ww;
    const py = (p / ww) | 0;
    const sx = s % ww;
    const sy = (s / ww) | 0;
    const dxp = px - sx;
    const dyp = py - sy;
    const spatial = spatialWeight * (dxp * dxp + dyp * dyp);
    if (spatial >= cutoff) return Infinity;
    const cWeight = cohWeight > 0 ? cohWeight : 0.35;
    const budget = cutoff - spatial;
    const fullN = (2 * half + 1) * (2 * half + 1);
    const maxShiftGain = 3 * SHIFT_MAX * SHIFT_MAX;
    let sumG = 0, r1G = 0, g1G = 0, b1G = 0;
    let sumC = 0, n = 0, nC = 0;
    for (let dy = -half; dy <= half; dy += 1) {
      const ty = py + dy;
      if (ty < 0 || ty >= wh) continue;
      const tRow = ty * ww;
      const sRow = (sy + dy) * ww;
      for (let dx = -half; dx <= half; dx += 1) {
        const tx = px + dx;
        if (tx < 0 || tx >= ww) continue;
        const tp = tRow + tx;
        const st = wState[tp];
        if (st === FILL_IGNORED) continue;
        const sp = sRow + sx + dx;
        const w = st === FILL_KNOWN ? 2.5 : 1.0;
        const tp3 = tp * 3;
        const sp3 = sp * 3;
        const drG = wGuideSmooth[tp3]! - wPhotoSmooth[sp3]!;
        const dgG = wGuideSmooth[tp3 + 1]! - wPhotoSmooth[sp3 + 1]!;
        const dbG = wGuideSmooth[tp3 + 2]! - wPhotoSmooth[sp3 + 2]!;
        r1G += w * drG; g1G += w * dgG; b1G += w * dbG;
        sumG += w * (drG * drG + dgG * dgG + dbG * dbG);
        n += w;
        if (cohWeight > 0 || st === FILL_KNOWN) {
          const drC = wPhoto[tp3]! - wPhoto[sp3]!;
          const dgC = wPhoto[tp3 + 1]! - wPhoto[sp3 + 1]!;
          const dbC = wPhoto[tp3 + 2]! - wPhoto[sp3 + 2]!;
          const de0 = wEnergy[tp * 2]! - wEnergy[sp * 2]!;
          const de1 = wEnergy[tp * 2 + 1]! - wEnergy[sp * 2 + 1]!;
          sumC += w * (drC * drC + dgC * dgC + dbC * dbC + energyWeight * (de0 * de0 + de1 * de1));
          nC += w;
        }
      }
      // Exact safe lower bound: shifting color can reduce distG by at most (r1^2+g1^2+b1^2)/n (bounded by maxShiftGain).
      if (cutoff < Infinity && n > 0) {
        const minG = Math.max(0, sumG - Math.min((r1G * r1G + g1G * g1G + b1G * b1G) / n, n * maxShiftGain));
        const lower = (guideWeight * minG + cWeight * sumC) / (fullN * 2.5);
        if (lower > budget) return Infinity;
      }
    }
    if (n <= 0) return Infinity;
    const inv = 1 / (n * (1 + SHIFT_PENALTY));
    const sr = clamp(r1G * inv, -SHIFT_MAX, SHIFT_MAX);
    const sg = clamp(g1G * inv, -SHIFT_MAX, SHIFT_MAX);
    const sb = clamp(b1G * inv, -SHIFT_MAX, SHIFT_MAX);
    const distG = (sumG - 2 * (sr * r1G + sg * g1G + sb * b1G)) / n + (1 + SHIFT_PENALTY) * (sr * sr + sg * sg + sb * sb);
    const distC = nC > 0 ? sumC / nC : 0;
    return guideWeight * distG + cWeight * distC + spatial;
  };

  const srcOf = new Int32Array(ww * wh);
  const costOf = new Float32Array(ww * wh).fill(Infinity);
  for (const p of targets) {
    const s = sources[(rand() * sources.length) | 0]!;
    srcOf[p] = s;
    uses[cellOf(s)] = uses[cellOf(s)]! + 1;
  }

  progress(0.1);
  const maxRad = Math.max(ww, wh);
  const totalIters = regionW * regionH > 6_000_000 ? 4 : 6;
  for (let iter = 0; iter < totalIters; iter += 1) {
    const gW = iter < 2 ? 1.0 : iter < 4 ? 0.8 : 0.7;
    const cW = iter < 2 ? 0.0 : iter < 4 ? 0.35 : 0.45;
    const eW = iter < 2 ? 0.6 : 0.5;
    const splitCost = iter < 2 ? 16 : iter < 4 ? 45 : 75;
    let costSum = 0;
    for (const p of targets) {
      costOf[p] = patchCost(p, srcOf[p]!, gW, cW, eW);
      costSum += costOf[p]!;
    }
    const repeatPrice = 0.25 * (costSum / Math.max(1, targets.length)) + 1;
    const repeatOf = (s: number): number => {
      const over = uses[cellOf(s)]! / 16 - 1;
      return over > 0 ? repeatPrice * Math.min(over, 3) : 0;
    };

    const rev = iter % 2 === 1;
    const step = rev ? -1 : 1;
    for (let ti = rev ? targets.length - 1 : 0; ti >= 0 && ti < targets.length; ti += step) {
      const p = targets[ti]!;
      const px = p % ww;
      const py = (p / ww) | 0;
      let bestS = srcOf[p]!;
      const splitsFor = (s: number): number => {
        let sp = 0;
        const off = s - p;
        if (px > 0 && isTarget[p - 1] && srcOf[p - 1]! - (p - 1) !== off) sp += 1;
        if (px + 1 < ww && isTarget[p + 1] && srcOf[p + 1]! - (p + 1) !== off) sp += 1;
        if (py > 0 && isTarget[p - ww] && srcOf[p - ww]! - (p - ww) !== off) sp += 1;
        if (py + 1 < wh && isTarget[p + ww] && srcOf[p + ww]! - (p + ww) !== off) sp += 1;
        return sp;
      };
      let bestC = costOf[p]! + splitCost * splitsFor(bestS) + repeatOf(bestS);

      const dirs = iter >= 2 ? [-1, 1, -ww, ww] : [-step, -step * ww];
      for (const d of dirs) {
        const q = p + d;
        if (q < 0 || q >= ww * wh || !isTarget[q]) continue;
        const cand = srcOf[q]! - d;
        if (cand === bestS || cand < 0 || cand >= ww * wh || !allowed[cand]) continue;
        const extra = splitCost * splitsFor(cand) + repeatOf(cand);
        if (extra >= bestC) continue;
        const rawC = patchCost(p, cand, gW, cW, eW, bestC - extra);
        if (rawC + extra < bestC) { bestC = rawC + extra; bestS = cand; costOf[p] = rawC; }
      }
      const startRad = iter < 2 ? maxRad : Math.min(48, maxRad);
      const bsx = bestS % ww;
      const bsy = (bestS / ww) | 0;
      for (let r = startRad; r >= 1; r >>= 1) {
        const rx = clamp(bsx + Math.round((rand() * 2 - 1) * r), half, ww - 1 - half);
        const ry = clamp(bsy + Math.round((rand() * 2 - 1) * r), half, wh - 1 - half);
        const cand = ry * ww + rx;
        if (cand === bestS || !allowed[cand]) continue;
        const extra = splitCost * splitsFor(cand) + repeatOf(cand);
        if (extra >= bestC) continue;
        const rawC = patchCost(p, cand, gW, cW, eW, bestC - extra);
        if (rawC + extra < bestC) { bestC = rawC + extra; bestS = cand; costOf[p] = rawC; }
      }
      if (bestS !== srcOf[p]) {
        const oldCell = cellOf(srcOf[p]!);
        const newCell = cellOf(bestS);
        uses[oldCell] = uses[oldCell]! - 1;
        srcOf[p] = bestS;
        uses[newCell] = uses[newCell]! + 1;
      }
    }

    for (const p of targets) {
      if (wState[p] !== FILL_HOLE) continue;
      const s = srcOf[p]!;
      wPhoto[p * 3] = wPhoto[s * 3]!;
      wPhoto[p * 3 + 1] = wPhoto[s * 3 + 1]!;
      wPhoto[p * 3 + 2] = wPhoto[s * 3 + 2]!;
      wEnergy[p * 2] = wEnergy[s * 2]!;
      wEnergy[p * 2 + 1] = wEnergy[s * 2 + 1]!;
    }
    progress(0.1 + ((iter + 1) / totalIters) * 0.55);
  }

  // Upscale offset field to full resolution, requiring interior 3x3 FILL_KNOWN sources so Poisson gradients never read hole pixels or wrap rows.
  const fullOffset = new Int32Array(regionW * regionH);
  const invScaleX = regionW / ww;
  const invScaleY = regionH / wh;
  const isClean3x3 = (x: number, y: number): boolean => {
    if (x < 1 || y < 1 || x >= regionW - 1 || y >= regionH - 1) return false;
    const r0 = (y - 1) * regionW + x;
    const r1 = y * regionW + x;
    const r2 = (y + 1) * regionW + x;
    return roles[r0 - 1] === FILL_KNOWN && roles[r0] === FILL_KNOWN && roles[r0 + 1] === FILL_KNOWN
      && roles[r1 - 1] === FILL_KNOWN && roles[r1] === FILL_KNOWN && roles[r1 + 1] === FILL_KNOWN
      && roles[r2 - 1] === FILL_KNOWN && roles[r2] === FILL_KNOWN && roles[r2 + 1] === FILL_KNOWN;
  };
  let anyKnown = 0;
  let anyCleanKnown = -1;
  for (let y = 0, i = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1, i += 1) {
      if (roles[i] === FILL_KNOWN) {
        if (anyKnown === 0 && roles[0] !== FILL_KNOWN) anyKnown = i;
        if (anyCleanKnown < 0 && isClean3x3(x, y)) anyCleanKnown = i;
      }
    }
  }
  const fallbackKnown = anyCleanKnown >= 0 ? anyCleanKnown : anyKnown;
  const out = new Uint8ClampedArray(regionData);
  for (let y = hy0; y < hy1; y += 1) {
    const wy = Math.min(wh - 1, Math.floor((y * wh) / regionH));
    for (let x = hx0; x < hx1; x += 1) {
      const p = y * regionW + x;
      if (roles[p] !== FILL_HOLE) continue;
      const wx = Math.min(ww - 1, Math.floor((x * ww) / regionW));
      const wp = wy * ww + wx;
      const ws = srcOf[wp]!;
      const sx = clamp(Math.round(x + ((ws % ww) - wx) * invScaleX), 1, Math.max(1, regionW - 2));
      const sy = clamp(Math.round(y + (((ws / ww) | 0) - wy) * invScaleY), 1, Math.max(1, regionH - 2));
      let sp = sy * regionW + sx;
      if (!isClean3x3(sx, sy)) {
        let found = -1;
        for (let r = 1; r <= 64 && found < 0; r *= 2) {
          for (const [ox, oy] of [[-r, 0], [r, 0], [0, -r], [0, r], [-r, -r], [r, r], [-r, r], [r, -r]] as const) {
            const nx = clamp(sx + ox, 1, Math.max(1, regionW - 2));
            const ny = clamp(sy + oy, 1, Math.max(1, regionH - 2));
            if (isClean3x3(nx, ny)) { found = ny * regionW + nx; break; }
          }
        }
        sp = found >= 0 ? found : fallbackKnown;
      }
      fullOffset[p] = sp - p;
      out[p * 4] = regionData[sp * 4]!;
      out[p * 4 + 1] = regionData[sp * 4 + 1]!;
      out[p * 4 + 2] = regionData[sp * 4 + 2]!;
    }
  }
  progress(0.72);

  // Full-resolution seam refinement only on pixels adjacent to an offset join (eliminates stair-stepping).
  const seamList: number[] = [];
  for (let y = hy0; y < hy1; y += 1) {
    for (let x = hx0; x < hx1; x += 1) {
      const p = y * regionW + x;
      if (roles[p] !== FILL_HOLE) continue;
      const own = fullOffset[p]!;
      if ((x > 0 && roles[p - 1] === FILL_HOLE && fullOffset[p - 1] !== own)
        || (x + 1 < regionW && roles[p + 1] === FILL_HOLE && fullOffset[p + 1] !== own)
        || (y > 0 && roles[p - regionW] === FILL_HOLE && fullOffset[p - regionW] !== own)
        || (y + 1 < regionH && roles[p + regionW] === FILL_HOLE && fullOffset[p + regionW] !== own)) {
        seamList.push(p);
      }
    }
  }
  const fHalf = 2;
  const around = [-1, 1, -regionW, regionW] as const;
  const fullPatchErr = (p: number, off: number): number => {
    const px = p % regionW;
    const py = (p / regionW) | 0;
    const s = p + off;
    const sx = s % regionW;
    const sy = (s / regionW) | 0;
    if (sx < fHalf || sy < fHalf || sx >= regionW - fHalf || sy >= regionH - fHalf) return Infinity;
    let err = 0, n = 0;
    for (let dy = -fHalf; dy <= fHalf; dy += 1) {
      const ty = py + dy;
      if (ty < 0 || ty >= regionH) continue;
      const tr = ty * regionW;
      const sr = (sy + dy) * regionW;
      for (let dx = -fHalf; dx <= fHalf; dx += 1) {
        const tx = px + dx;
        if (tx < 0 || tx >= regionW) continue;
        const sp = sr + sx + dx;
        if (roles[sp] !== FILL_KNOWN) return Infinity;
        const tp = tr + tx;
        if (roles[tp] === FILL_IGNORED) continue;
        const dr = out[tp * 4]! - regionData[sp * 4]!;
        const dg = out[tp * 4 + 1]! - regionData[sp * 4 + 1]!;
        const db = out[tp * 4 + 2]! - regionData[sp * 4 + 2]!;
        err += dr * dr + dg * dg + db * db;
        n += 1;
      }
    }
    return n > 0 ? err / n : Infinity;
  };

  const holeArea = (hx1 - hx0) * (hy1 - hy0);
  const padBand = holeArea > 1_200_000 ? 1 : 2;
  const seamPasses = holeArea > 1_200_000 ? 2 : 3;
  const activeSet = new Uint8Array(regionW * regionH);
  const activeSeams: number[] = [];
  for (const p of seamList) {
    const px = p % regionW;
    const py = (p / regionW) | 0;
    for (let dy = -padBand; dy <= padBand; dy += 1) {
      for (let dx = -padBand; dx <= padBand; dx += 1) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx < hx0 || nx >= hx1 || ny < hy0 || ny >= hy1) continue;
        const np = ny * regionW + nx;
        if (roles[np] === FILL_HOLE && !activeSet[np]) { activeSet[np] = 1; activeSeams.push(np); }
      }
    }
  }
  for (let pass = 0; pass < seamPasses; pass += 1) {
    const rev = pass % 2 === 1;
    for (let i = rev ? activeSeams.length - 1 : 0; i >= 0 && i < activeSeams.length; i += rev ? -1 : 1) {
      const p = activeSeams[i]!;
      const own = fullOffset[p]!;
      const cands = [own];
      let splitsOwn = 0;
      for (const d of around) {
        const q = p + d;
        if (q < 0 || q >= roles.length || roles[q] !== FILL_HOLE) continue;
        const qOff = fullOffset[q]!;
        if (qOff !== own) {
          splitsOwn += 1;
          if (!cands.includes(qOff)) cands.push(qOff);
        }
      }
      if (splitsOwn === 0) continue;
      let bestOff = own;
      const ownErr = fullPatchErr(p, own);
      const keepPen = 0.2 * (Number.isFinite(ownErr) ? ownErr : 200) + 12;
      let bestScore = ownErr + splitsOwn * keepPen;
      for (let ci = 1; ci < cands.length; ci += 1) {
        const cand = cands[ci]!;
        let sp = 0;
        for (const d of around) {
          const q = p + d;
          if (q >= 0 && q < roles.length && roles[q] === FILL_HOLE && fullOffset[q] !== cand) sp += 1;
        }
        const e = fullPatchErr(p, cand);
        if (e + sp * keepPen < bestScore) { bestScore = e + sp * keepPen; bestOff = cand; }
      }
      if (bestOff !== own) {
        fullOffset[p] = bestOff;
        const s = p + bestOff;
        out[p * 4] = regionData[s * 4]!;
        out[p * 4 + 1] = regionData[s * 4 + 1]!;
        out[p * 4 + 2] = regionData[s * 4 + 2]!;
      }
    }
  }
  progress(0.84);

  // Share `textureFill.ts`'s multigrid Poisson seam closure (`steadyOutline`, fixed-corner averaging, and `solveByteHealMembrane`).
  evenSeams(image, out, roles, fullOffset, null, native);

  progress(1);
  return out;
}
