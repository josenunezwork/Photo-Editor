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
