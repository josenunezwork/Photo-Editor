/**
 * Pure image resampling, Oklab conversion, distance transform, and full-RGB
 * Fast Guided Filter primitives shared by `skyMask.ts` (worker and main thread).
 */

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Fast sRGB [0..1] -> Oklab [L, a, b]. */
export function rgbToOklab(r: number, g: number, b: number, out: Float32Array, offset: number): void {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[offset] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  out[offset + 1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  out[offset + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
}

export function oklabDist(lab: Float32Array, i: number, j: number): number {
  const oi = i * 3;
  const oj = j * 3;
  const dL = lab[oi]! - lab[oj]!;
  const da = (lab[oi + 1]! - lab[oj + 1]!) * 1.45;
  const db = (lab[oi + 2]! - lab[oj + 2]!) * 1.45;
  return Math.hypot(dL, da, db);
}

export function oklabDistTo(lab: Float32Array, i: number, L: number, a: number, b: number): number {
  const oi = i * 3;
  const dL = lab[oi]! - L;
  const da = (lab[oi + 1]! - a) * 1.45;
  const db = (lab[oi + 2]! - b) * 1.45;
  return Math.hypot(dL, da, db);
}

/** O(W*H) separable box blur with clamped borders. */
export function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0 || width < 1 || height < 1) return src.slice();

  const tmp = new Float32Array(width * height);
  const prefix = new Float64Array(width + 1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    prefix[0] = 0;
    for (let x = 0; x < width; x += 1) prefix[x + 1] = prefix[x]! + src[row + x]!;
    for (let x = 0; x < width; x += 1) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r >= width ? width - 1 : x + r;
      tmp[row + x] = (prefix[x1 + 1]! - prefix[x0]!) / (x1 - x0 + 1);
    }
  }

  const out = new Float32Array(width * height);
  const colSums = new Float64Array(width);
  const initY1 = r >= height ? height - 1 : r;
  for (let y = 0; y <= initY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) colSums[x]! += tmp[row + x]!;
  }
  const initInv = 1 / (initY1 + 1);
  for (let x = 0; x < width; x += 1) out[x] = colSums[x]! * initInv;

  for (let y = 1; y < height; y += 1) {
    const prevY0 = y - 1 - r < 0 ? 0 : y - 1 - r;
    const prevY1 = y - 1 + r >= height ? height - 1 : y - 1 + r;
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r >= height ? height - 1 : y + r;
    if (y0 > prevY0) {
      const subRow = prevY0 * width;
      for (let x = 0; x < width; x += 1) colSums[x]! -= tmp[subRow + x]!;
    }
    if (y1 > prevY1) {
      const addRow = y1 * width;
      for (let x = 0; x < width; x += 1) colSums[x]! += tmp[addRow + x]!;
    }
    const inv = 1 / (y1 - y0 + 1);
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) out[dstRow + x] = colSums[x]! * inv;
  }
  return out;
}

/** Area-average downsample of RGBA8 to normalized sRGB [0..1] planar channels. */
export function downsampleRgb(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const n = dstW * dstH;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  if (srcW === dstW && srcH === dstH) {
    for (let i = 0; i < n; i += 1) {
      const o = i * 4;
      r[i] = rgba[o]! / 255;
      g[i] = rgba[o + 1]! / 255;
      b[i] = rgba[o + 2]! / 255;
    }
    return { r, g, b };
  }
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((y + 1) * scaleY)));
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((x + 1) * scaleX)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        let o = (sy * srcW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx += 1, o += 4) {
          sr += rgba[o]!;
          sg += rgba[o + 1]!;
          sb += rgba[o + 2]!;
          count += 1;
        }
      }
      const inv = 1 / (count * 255);
      r[dstRow + x] = sr * inv;
      g[dstRow + x] = sg * inv;
      b[dstRow + x] = sb * inv;
    }
  }
  return { r, g, b };
}

export function bilinearUpsample(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Float32Array(dw * dh);
  const x0 = new Int32Array(dw);
  const x1 = new Int32Array(dw);
  const wx = new Float32Array(dw);
  for (let x = 0; x < dw; x += 1) {
    const gx = Math.max(0, Math.min(sw - 1, ((x + 0.5) * sw) / dw - 0.5));
    const ix = Math.floor(gx);
    x0[x] = ix;
    x1[x] = Math.min(sw - 1, ix + 1);
    wx[x] = gx - ix;
  }
  for (let y = 0; y < dh; y += 1) {
    const gy = Math.max(0, Math.min(sh - 1, ((y + 0.5) * sh) / dh - 0.5));
    const iy = Math.floor(gy);
    const iy1 = Math.min(sh - 1, iy + 1);
    const wy = gy - iy;
    const r0 = iy * sw;
    const r1 = iy1 * sw;
    const dst = y * dw;
    for (let x = 0; x < dw; x += 1) {
      const a0 = x0[x]!;
      const a1 = x1[x]!;
      const tx = wx[x]!;
      const top = src[r0 + a0]! * (1 - tx) + src[r0 + a1]! * tx;
      const bot = src[r1 + a0]! * (1 - tx) + src[r1 + a1]! * tx;
      out[dst + x] = top * (1 - wy) + bot * wy;
    }
  }
  return out;
}

/**
 * Full-RGB 3×3 covariance Guided Filter coefficients (He, Sun & Tang 2013).
 * Returns smoothed linear model coefficients (meanAR, meanAG, meanAB, meanB)
 * on the guide grid so they can be evaluated at full native resolution.
 */
export function guidedFilterRgbCoefficients(
  Ir: Float32Array,
  Ig: Float32Array,
  Ib: Float32Array,
  p: Float32Array,
  width: number,
  height: number,
  radius: number,
  eps: number,
): { aR: Float32Array; aG: Float32Array; aB: Float32Array; b: Float32Array } {
  const n = width * height;
  const meanR = boxBlur(Ir, width, height, radius);
  const meanG = boxBlur(Ig, width, height, radius);
  const meanB = boxBlur(Ib, width, height, radius);
  const meanP = boxBlur(p, width, height, radius);

  const mul = (u: Float32Array, v: Float32Array): Float32Array => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = u[i]! * v[i]!;
    return out;
  };

  const covRP = boxBlur(mul(Ir, p), width, height, radius);
  const covGP = boxBlur(mul(Ig, p), width, height, radius);
  const covBP = boxBlur(mul(Ib, p), width, height, radius);
  for (let i = 0; i < n; i += 1) {
    covRP[i] = covRP[i]! - meanR[i]! * meanP[i]!;
    covGP[i] = covGP[i]! - meanG[i]! * meanP[i]!;
    covBP[i] = covBP[i]! - meanB[i]! * meanP[i]!;
  }

  const varRR = boxBlur(mul(Ir, Ir), width, height, radius);
  const varRG = boxBlur(mul(Ir, Ig), width, height, radius);
  const varRB = boxBlur(mul(Ir, Ib), width, height, radius);
  const varGG = boxBlur(mul(Ig, Ig), width, height, radius);
  const varGB = boxBlur(mul(Ig, Ib), width, height, radius);
  const varBB = boxBlur(mul(Ib, Ib), width, height, radius);

  const rawAR = new Float32Array(n);
  const rawAG = new Float32Array(n);
  const rawAB = new Float32Array(n);
  const rawB = new Float32Array(n);

  for (let i = 0; i < n; i += 1) {
    const mr = meanR[i]!;
    const mg = meanG[i]!;
    const mb = meanB[i]!;
    const sRR = varRR[i]! - mr * mr + eps;
    const sRG = varRG[i]! - mr * mg;
    const sRB = varRB[i]! - mr * mb;
    const sGG = varGG[i]! - mg * mg + eps;
    const sGB = varGB[i]! - mg * mb;
    const sBB = varBB[i]! - mb * mb + eps;

    // Symmetric 3×3 inverse via cofactors.
    const c00 = sGG * sBB - sGB * sGB;
    const c01 = sRB * sGB - sRG * sBB;
    const c02 = sRG * sGB - sRB * sGG;
    const c11 = sRR * sBB - sRB * sRB;
    const c12 = sRG * sRB - sRR * sGB;
    const c22 = sRR * sGG - sRG * sRG;
    const det = sRR * c00 + sRG * c01 + sRB * c02;
    const invDet = det > 1e-12 ? 1 / det : 0;

    const cr = covRP[i]!;
    const cg = covGP[i]!;
    const cb = covBP[i]!;
    const ar = (c00 * cr + c01 * cg + c02 * cb) * invDet;
    const ag = (c01 * cr + c11 * cg + c12 * cb) * invDet;
    const ab = (c02 * cr + c12 * cg + c22 * cb) * invDet;

    rawAR[i] = ar;
    rawAG[i] = ag;
    rawAB[i] = ab;
    rawB[i] = meanP[i]! - ar * mr - ag * mg - ab * mb;
  }

  return {
    aR: boxBlur(rawAR, width, height, radius),
    aG: boxBlur(rawAG, width, height, radius),
    aB: boxBlur(rawAB, width, height, radius),
    b: boxBlur(rawB, width, height, radius),
  };
}

/** 2D distance transform (approximate L1/Chamfer BFS up to maxDist) from a binary mask. */
export function distanceFromMask(mask: Uint8Array, w: number, h: number, maxDist: number): Uint16Array {
  const dist = new Uint16Array(w * h);
  dist.fill(65535);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (mask[i]) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cd = dist[cur]!;
    if (cd >= maxDist) continue;
    const x = cur % w;
    const y = (cur - x) / w;
    const nd = cd + 1;
    if (x > 0 && dist[cur - 1]! > nd) { dist[cur - 1] = nd; queue[tail++] = cur - 1; }
    if (x + 1 < w && dist[cur + 1]! > nd) { dist[cur + 1] = nd; queue[tail++] = cur + 1; }
    if (y > 0 && dist[cur - w]! > nd) { dist[cur - w] = nd; queue[tail++] = cur - w; }
    if (y + 1 < h && dist[cur + w]! > nd) { dist[cur + w] = nd; queue[tail++] = cur + w; }
  }
  return dist;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** 0 up to `from`, 1 past `to`, and a soft rise between them. */
export function ramp(from: number, to: number, value: number): number {
  return smoothstep01((value - from) / (to - from));
}

/**
 * Computes grain-smoothed sRGB + Oklab and a resolution-independent edge
 * strength (`gradPer1Pct`: Oklab change per 1% of the grid's long side).
 * Smoothing at grain scale ensures rain streaks and ISO noise are not edges.
 */
export function buildGrainSmoothedLab(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  w: number,
  h: number,
): {
  smoothR: Float32Array;
  smoothG: Float32Array;
  smoothB: Float32Array;
  smoothLab: Float32Array;
  gradPer1Pct: Float32Array;
} {
  const longSide = Math.max(w, h);
  const rGrain = Math.max(1, Math.round(longSide * 0.0038));
  const smoothR = boxBlur(r, w, h, rGrain);
  const smoothG = boxBlur(g, w, h, rGrain);
  const smoothB = boxBlur(b, w, h, rGrain);
  const n = w * h;
  const smoothLab = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    rgbToOklab(smoothR[i]!, smoothG[i]!, smoothB[i]!, smoothLab, i * 3);
  }
  const gradPer1Pct = new Float32Array(n);
  const normScale = longSide * 0.01;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const yPrev = y > 0 ? row - w : row;
    const yNext = y + 1 < h ? row + w : row;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      const xL = x > 0 ? idx - 1 : idx;
      const xR = x + 1 < w ? idx + 1 : idx;
      const dx = 0.5 * oklabDist(smoothLab, xL, xR);
      const dy = 0.5 * oklabDist(smoothLab, yPrev + x, yNext + x);
      gradPer1Pct[idx] = Math.hypot(dx, dy) * normScale;
    }
  }
  return { smoothR, smoothG, smoothB, smoothLab, gradPer1Pct };
}

/**
 * Edge-stopping Domain Transform recursive filter (Gastal & Oliveira 2011)
 * with thresholded gradient conductance:
 * - Below `gradFloorPer1Pct` (slow glow, mist, haze), step distance is 1 so the
 *   filter blurs at full Gaussian radius `sigmaSpatial`.
 * - Above `gradFloorPer1Pct` (real photo edges: walls, roofs, mountains, trees,
 *   hair), step distance grows steeply so diffusion stops cleanly at the edge.
 */
export function edgePreservingSmooth(
  src: Float32Array,
  smoothLab: Float32Array,
  w: number,
  h: number,
  sigmaSpatial: number,
  gradFloorPer1Pct: number,
  edgeRange: number,
  iterations = 3,
): Float32Array {
  const n = w * h;
  const longSide = Math.max(w, h);
  const stepFloor = gradFloorPer1Pct / Math.max(1e-4, longSide * 0.01);
  const scale = sigmaSpatial / Math.max(1e-6, edgeRange);

  const dH = new Float32Array(n);
  const dV = new Float32Array(n);
  dH.fill(1);
  dV.fill(1);

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 1; x < w; x += 1) {
      const idx = row + x;
      const d = oklabDist(smoothLab, idx - 1, idx);
      if (d > stepFloor) dH[idx] = 1 + scale * (d - stepFloor);
    }
  }
  for (let y = 1; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      const d = oklabDist(smoothLab, idx - w, idx);
      if (d > stepFloor) dV[idx] = 1 + scale * (d - stepFloor);
    }
  }

  const out = src.slice();
  const denom = Math.sqrt(Math.pow(4, iterations) - 1);
  const sqrt3 = Math.sqrt(3);
  for (let it = 0; it < iterations; it += 1) {
    const sigmaH = (sigmaSpatial * sqrt3 * Math.pow(2, iterations - 1 - it)) / denom;
    const negInvSigmaH = -Math.SQRT2 / Math.max(0.5, sigmaH);
    const a1 = Math.exp(negInvSigmaH);

    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 1; x < w; x += 1) {
        const idx = row + x;
        const d = dH[idx]!;
        const v = d === 1 ? a1 : Math.exp(negInvSigmaH * d);
        out[idx] = out[idx]! + v * (out[idx - 1]! - out[idx]!);
      }
      for (let x = w - 2; x >= 0; x -= 1) {
        const idx = row + x;
        const d = dH[idx + 1]!;
        const v = d === 1 ? a1 : Math.exp(negInvSigmaH * d);
        out[idx] = out[idx]! + v * (out[idx + 1]! - out[idx]!);
      }
    }
    for (let y = 1; y < h; y += 1) {
      const row = y * w;
      const prev = row - w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        const d = dV[idx]!;
        const v = d === 1 ? a1 : Math.exp(negInvSigmaH * d);
        out[idx] = out[idx]! + v * (out[prev + x]! - out[idx]!);
      }
    }
    for (let y = h - 2; y >= 0; y -= 1) {
      const row = y * w;
      const next = row + w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        const d = dV[next + x]!;
        const v = d === 1 ? a1 : Math.exp(negInvSigmaH * d);
        out[idx] = out[idx]! + v * (out[next + x]! - out[idx]!);
      }
    }
  }
  return out;
}

/**
 * Last-safety edge-aware border softening for all skies:
 * Wherever the mask's border does NOT lie on a real photo edge (slow gradient
 * such as a lamp glow, sun haze, mist, or city light pollution), softens the
 * transition widely (~4.5% of the photo's long side) while stopping at real
 * edges so sharp borders (trees, mountains, hair, roofs, walls) stay untouched.
 */
export function computeEdgeAwareBorderSoftening(input: Readonly<{
  snapped: Uint8Array;
  alphaGuide: Float32Array;
  smoothLab: Float32Array;
  gradPer1Pct: Float32Array;
  /** Close to 1 where the border was measured, like a horizon: it stays sharp however faint it is. */
  measured: Float32Array | null;
  w: number;
  h: number;
}>): { alphaWide: Float32Array; softZone: Float32Array } | null {
  const { snapped, alphaGuide, smoothLab, gradPer1Pct, measured, w, h } = input;
  const n = w * h;
  const longSide = Math.max(w, h);
  const rSearch = Math.max(2, Math.round(longSide * 0.005));
  const edgeLo = 0.024;
  const edgeHi = 0.056;

  const softBorderSeeds: number[] = [];
  const softBorderScores = new Float32Array(n);

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      const cur = snapped[idx]!;
      const isBorder =
        (x > 0 && snapped[idx - 1]! !== cur) ||
        (x + 1 < w && snapped[idx + 1]! !== cur) ||
        (y > 0 && snapped[idx - w]! !== cur) ||
        (y + 1 < h && snapped[idx + w]! !== cur);
      if (!isBorder || (measured && measured[idx]! > 0.5)) continue;

      let maxEdge = 0;
      const y0 = y - rSearch < 0 ? 0 : y - rSearch;
      const y1 = y + rSearch >= h ? h - 1 : y + rSearch;
      const x0 = x - rSearch < 0 ? 0 : x - rSearch;
      const x1 = x + rSearch >= w ? w - 1 : x + rSearch;
      for (let yy = y0; yy <= y1; yy += 1) {
        const rr = yy * w;
        for (let xx = x0; xx <= x1; xx += 1) {
          const g = gradPer1Pct[rr + xx]!;
          if (g > maxEdge) maxEdge = g;
        }
      }
      if (maxEdge >= edgeHi) continue;
      const score = smoothstep01((edgeHi - maxEdge) / (edgeHi - edgeLo));
      if (score > 0.04) {
        softBorderScores[idx] = score;
        softBorderSeeds.push(idx);
      }
    }
  }

  if (softBorderSeeds.length === 0) return null;

  // Radius ~4.5% of the photo's long side (within the 3–6% range).
  const sigmaSoft = Math.max(4, Math.round(longSide * 0.045));
  const alphaWide = edgePreservingSmooth(alphaGuide, smoothLab, w, h, sigmaSoft, 0.032, 0.012, 3);

  // Spread the soft-border zone outward only through non-edge pixels so real
  // walls/trees/mountains nearby (including T-junctions) never get softened.
  const rZone = Math.max(sigmaSoft + 2, Math.round(sigmaSoft * 2.2));
  const dist = new Uint16Array(n).fill(65535);
  const originScore = new Float32Array(n);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < softBorderSeeds.length; i += 1) {
    const idx = softBorderSeeds[i]!;
    dist[idx] = 0;
    originScore[idx] = softBorderScores[idx]!;
    queue[qt++] = idx;
  }

  while (qh < qt) {
    const cur = queue[qh++]!;
    const cd = dist[cur]!;
    if (cd >= rZone) continue;
    const sc = originScore[cur]!;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    const nd = cd + 1;

    if (cx > 0) {
      const nb = cur - 1;
      if (dist[nb]! > nd && gradPer1Pct[nb]! < edgeHi) { dist[nb] = nd; originScore[nb] = sc; queue[qt++] = nb; }
    }
    if (cx + 1 < w) {
      const nb = cur + 1;
      if (dist[nb]! > nd && gradPer1Pct[nb]! < edgeHi) { dist[nb] = nd; originScore[nb] = sc; queue[qt++] = nb; }
    }
    if (cy > 0) {
      const nb = cur - w;
      if (dist[nb]! > nd && gradPer1Pct[nb]! < edgeHi) { dist[nb] = nd; originScore[nb] = sc; queue[qt++] = nb; }
    }
    if (cy + 1 < h) {
      const nb = cur + w;
      if (dist[nb]! > nd && gradPer1Pct[nb]! < edgeHi) { dist[nb] = nd; originScore[nb] = sc; queue[qt++] = nb; }
    }
  }

  const plateau = sigmaSoft * 1.1;
  const falloffSpan = Math.max(1, rZone - plateau);
  const rawZone = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = dist[i]!;
    if (d > rZone) continue;
    const sc = originScore[i]!;
    rawZone[i] = d <= plateau ? sc : sc * (1 - smoothstep01((d - plateau) / falloffSpan));
  }

  const softZone = edgePreservingSmooth(
    rawZone,
    smoothLab,
    w,
    h,
    Math.max(2, Math.round(sigmaSoft * 0.35)),
    0.032,
    0.012,
    2,
  );
  return { alphaWide, softZone };
}

/**
 * Wide, soft glow attenuation around lamps / burnt-out light sources inside
 * dark night skies so warm lamp glow stays warm and fades smoothly without a
 * hard line. Uses sky-masked normalized blurring so bright signs behind walls
 * never bleed across building edges into the sky.
 */
export function computeNightLampFade(input: Readonly<{
  skyWeight: Float32Array;
  smoothR: Float32Array;
  smoothB: Float32Array;
  smoothLab: Float32Array;
  w: number;
  h: number;
}>): Float32Array | null {
  const { skyWeight, smoothR, smoothB, smoothLab, w, h } = input;
  const n = w * h;
  const sampleL: number[] = [];
  const sampleWarm: number[] = [];
  const stride = n > 80_000 ? 3 : 1;
  for (let i = 0; i < n; i += stride) {
    if (skyWeight[i]! < 0.5) continue;
    sampleL.push(smoothLab[i * 3]!);
    sampleWarm.push(Math.max(0, smoothR[i]! - smoothB[i]!));
  }
  if (sampleL.length < 16) return null;
  sampleL.sort((a, b) => a - b);
  sampleWarm.sort((a, b) => a - b);
  // 30th percentile pins the true unlit dark ambient sky even when a street lamp
  // illuminates a large fraction of a narrow urban sky canyon.
  const skyBaseL = sampleL[Math.floor(sampleL.length * 0.30)]!;
  const skyBaseWarm = sampleWarm[Math.floor(sampleWarm.length * 0.30)]!;

  const rawGlow = new Float32Array(n);
  const glowSupport = new Float32Array(n);
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  let maxRawGlow = 0;

  for (let i = 0; i < n; i += 1) {
    const sw = skyWeight[i]!;
    const dL = Math.max(0, smoothLab[i * 3]! - skyBaseL);
    const dWarm = Math.max(0, Math.max(0, smoothR[i]! - smoothB[i]!) - skyBaseWarm);
    const g = dL + 0.45 * dWarm;
    rawGlow[i] = g;
    if (sw > 0.001) {
      glowSupport[i] = sw;
      if (g > maxRawGlow) maxRawGlow = g;
      if (sw >= 0.35 && dL >= 0.05) {
        visited[i] = 1;
        queue[qt++] = i;
      }
    }
  }

  // Extend glow support uphill into any bright lamp/sun core directly touching the lit sky glow
  // (never crossing dark walls) so the hot lamp bulb itself drives the wide, seamless halo ramp.
  const lampCoreMinL = skyBaseL + 0.08;
  const maxLampReach = Math.max(10, Math.round(Math.max(w, h) * 0.12));
  const lampDist = new Uint16Array(n).fill(65535);
  for (let i = 0; i < qt; i += 1) lampDist[queue[i]!] = 0;
  while (qh < qt) {
    const cur = queue[qh++]!;
    const cd = lampDist[cur]!;
    if (cd >= maxLampReach) continue;
    const curL = smoothLab[cur * 3]!;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    const nd = cd + 1;
    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx + 1 < w ? cur + 1 : -1,
      cy > 0 ? cur - w : -1,
      cy + 1 < h ? cur + w : -1,
    ];
    for (const nb of neighbors) {
      if (nb < 0 || visited[nb]) continue;
      const nbL = smoothLab[nb * 3]!;
      if (nbL < lampCoreMinL || nbL < curL - 0.008) continue;
      visited[nb] = 1;
      lampDist[nb] = nd;
      if (glowSupport[nb]! < 1) glowSupport[nb] = 1;
      if (rawGlow[nb]! > maxRawGlow) maxRawGlow = rawGlow[nb]!;
      queue[qt++] = nb;
    }
  }

  const excessStart = 0.032;
  const excessEnd = 0.155;
  if (maxRawGlow <= excessStart) return null;

  const weightedGlow = new Float32Array(n);
  for (let i = 0; i < n; i += 1) weightedGlow[i] = rawGlow[i]! * glowSupport[i]!;

  // Two-pass box blur of radius ~4.4% of long side produces a wide, smooth Gaussian
  // halo (~6% effective radius) completely free of rain streaks or steps.
  const rLamp = Math.max(4, Math.round(Math.max(w, h) * 0.044));
  const num = boxBlur(boxBlur(weightedGlow, w, h, rLamp), w, h, rLamp);
  const den = boxBlur(boxBlur(glowSupport, w, h, rLamp), w, h, rLamp);

  const fade = new Float32Array(n);
  let minFade = 1;
  for (let i = 0; i < n; i += 1) {
    const wide = den[i]! > 1e-4 ? num[i]! / den[i]! : 0;
    const local = rawGlow[i]!;
    // Smooth-max keeps both the wide radial halo and any compact burnt-out lamp core smoothly attenuated.
    const excess = 0.5 * (wide + local + Math.hypot(wide - local, 0.03)) - 0.015;
    const f = 1 - smoothstep01((excess - excessStart) / (excessEnd - excessStart));
    fade[i] = f;
    if (f < minFade) minFade = f;
  }

  return minFade < 0.995 ? fade : null;
}
