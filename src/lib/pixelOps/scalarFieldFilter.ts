/**
 * Shared O(W·H) scalar-field filters and bilinear working-copy interpolation used by the light-repair,
 * page-cleanup, and detail-density pixel ops (`dehaze.ts`, `photoDehaze.ts`, `evenLighting.ts`, `pageClean.ts`,
 * `lowPolyDetail.ts`, `stippleDots.ts`).
 *
 * Kept free of any WASM or image-kernel import so callers in different workers pull only the scalar math they use.
 */

/**
 * Separable min-filter (grayscale erosion) over a (2r+1)² window, replicate borders.
 * Two O(W·H) van Herk / Gil-Werman passes independent of `radius`.
 */
export function minFilterSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0 || width < 1 || height < 1) return src.slice();

  const total = width * height;
  const tmp = new Float32Array(total);

  // Horizontal pass via van Herk prefix/suffix blocks (3 comparisons/pixel, branch-light).
  if (r >= width - 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let m = src[row]!;
      for (let x = 1; x < width; x += 1) {
        const v = src[row + x]!;
        if (v < m) m = v;
      }
      tmp.fill(m, row, row + width);
    }
  } else {
    const win = 2 * r + 1;
    const padLen = width + 2 * r;
    const buf = new Float32Array(padLen);
    const pre = new Float32Array(padLen);
    const suf = new Float32Array(padLen);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      buf.fill(src[row]!, 0, r);
      buf.set(src.subarray(row, row + width), r);
      buf.fill(src[row + width - 1]!, r + width, padLen);
      for (let b = 0; b < padLen; b += win) {
        const end = b + win < padLen ? b + win : padLen;
        let m = buf[b]!;
        pre[b] = m;
        for (let k = b + 1; k < end; k += 1) {
          const v = buf[k]!;
          if (v < m) m = v;
          pre[k] = m;
        }
        m = buf[end - 1]!;
        suf[end - 1] = m;
        for (let k = end - 2; k >= b; k -= 1) {
          const v = buf[k]!;
          if (v < m) m = v;
          suf[k] = m;
        }
      }
      const off = win - 1;
      for (let x = 0; x < width; x += 1) {
        const a = suf[x]!;
        const b = pre[x + off]!;
        tmp[row + x] = a < b ? a : b;
      }
    }
  }

  // Vertical pass via row-major L1-tiled van Herk blocks (no column transpose needed).
  const out = new Float32Array(total);
  if (r >= height - 1) {
    const minRow = tmp.slice(0, width);
    for (let y = 1; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const v = tmp[row + x]!;
        if (v < minRow[x]!) minRow[x] = v;
      }
    }
    for (let y = 0; y < height; y += 1) {
      out.set(minRow, y * width);
    }
    return out;
  }

  const win = 2 * r + 1;
  const maxY = height - 1;
  const tileCap = Math.min(256, Math.max(16, Math.floor(8192 / win)));
  const sufBlock = new Float32Array(win * tileCap);
  const preRow = new Float32Array(tileCap);

  for (let yStart = 0; yStart < height; yStart += win) {
    const blockRows = yStart + win < height ? win : height - yStart;
    for (let xBase = 0; xBase < width; xBase += tileCap) {
      const tileW = xBase + tileCap < width ? tileCap : width - xBase;

      let ry = yStart + win - 1 - r;
      if (ry < 0) ry = 0;
      else if (ry > maxY) ry = maxY;
      let srcOff = ry * width + xBase;
      const lastOff = (win - 1) * tileW;
      for (let j = 0; j < tileW; j += 1) sufBlock[lastOff + j] = tmp[srcOff + j]!;

      for (let k = win - 2; k >= 0; k -= 1) {
        ry = yStart + k - r;
        if (ry < 0) ry = 0;
        else if (ry > maxY) ry = maxY;
        srcOff = ry * width + xBase;
        const prevOff = (k + 1) * tileW;
        const curOff = k * tileW;
        for (let j = 0; j < tileW; j += 1) {
          const a = sufBlock[prevOff + j]!;
          const b = tmp[srcOff + j]!;
          sufBlock[curOff + j] = a < b ? a : b;
        }
      }

      const firstOut = yStart * width + xBase;
      for (let j = 0; j < tileW; j += 1) out[firstOut + j] = sufBlock[j]!;

      for (let k = 1; k < blockRows; k += 1) {
        ry = yStart + win + k - 1 - r;
        if (ry < 0) ry = 0;
        else if (ry > maxY) ry = maxY;
        srcOff = ry * width + xBase;
        if (k === 1) {
          for (let j = 0; j < tileW; j += 1) preRow[j] = tmp[srcOff + j]!;
        } else {
          for (let j = 0; j < tileW; j += 1) {
            const v = tmp[srcOff + j]!;
            if (v < preRow[j]!) preRow[j] = v;
          }
        }
        const outOff = (yStart + k) * width + xBase;
        const sufOff = k * tileW;
        for (let j = 0; j < tileW; j += 1) {
          const a = sufBlock[sufOff + j]!;
          const b = preRow[j]!;
          out[outOff + j] = a < b ? a : b;
        }
      }
    }
  }
  return out;
}

/** Separable max-filter (grayscale dilation) over a (2r+1)² window, replicate borders. */
export function maxFilterSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const neg = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 1) neg[i] = -src[i]!;
  const out = minFilterSeparable(neg, width, height, radius);
  for (let i = 0; i < out.length; i += 1) out[i] = -out[i]!;
  return out;
}

/** Separable O(W·H) box blur of a scalar field with truncated border windows. */
export function boxBlurSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.floor(radius);
  if (r <= 0 || width < 1 || height < 1) return src.slice();

  const tmp = new Float32Array(width * height);
  const prefix = new Float64Array(Math.max(width, height) + 1);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    prefix[0] = 0;
    for (let x = 0; x < width; x += 1) {
      prefix[x + 1] = prefix[x]! + src[row + x]!;
    }
    for (let x = 0; x < width; x += 1) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r > width - 1 ? width - 1 : x + r;
      tmp[row + x] = (prefix[x1 + 1]! - prefix[x0]!) / (x1 - x0 + 1);
    }
  }

  const out = new Float32Array(width * height);
  const colSums = new Float64Array(width);
  const initY1 = r > height - 1 ? height - 1 : r;
  for (let y = 0; y <= initY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      colSums[x] = colSums[x]! + tmp[row + x]!;
    }
  }
  const initInv = 1 / (initY1 + 1);
  for (let x = 0; x < width; x += 1) {
    out[x] = colSums[x]! * initInv;
  }

  for (let y = 1; y < height; y += 1) {
    const prevY0 = y - 1 - r < 0 ? 0 : y - 1 - r;
    const prevY1 = y - 1 + r > height - 1 ? height - 1 : y - 1 + r;
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r > height - 1 ? height - 1 : y + r;
    if (y0 > prevY0) {
      const subRow = prevY0 * width;
      for (let x = 0; x < width; x += 1) colSums[x] = colSums[x]! - tmp[subRow + x]!;
    }
    if (y1 > prevY1) {
      const addRow = y1 * width;
      for (let x = 0; x < width; x += 1) colSums[x] = colSums[x]! + tmp[addRow + x]!;
    }
    const inv = 1 / (y1 - y0 + 1);
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = colSums[x]! * inv;
    }
  }
  return out;
}

/**
 * Separable box blur with linear-extrapolated borders (`2 * edge - interior`).
 *
 * A truncated border pulls a falling slope at the edge toward the interior, leaving a faint shade along the frame of a
 * vignetted sweep; linear extrapolation preserves constant planes and linear ramps up to pixels 0 and w - 1.
 */
export function boxBlurExtrapolated(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.floor(radius);
  if (r <= 0 || w < 1 || h < 1) return src.slice();

  const inv = 1 / (2 * r + 1);
  const line = new Float64Array(Math.max(w, h) + 2 * r);
  const pass = (input: Float32Array, len: number, lines: number, step: number, next: number): Float32Array => {
    const out = new Float32Array(w * h);
    for (let l = 0; l < lines; l += 1) {
      const base = l * next;
      const first = input[base]!;
      const last = input[base + (len - 1) * step]!;
      for (let k = 0; k < len + 2 * r; k += 1) {
        const idx = k - r;
        line[k] = idx < 0
          ? 2 * first - input[base + Math.min(len - 1, -idx) * step]!
          : idx >= len
            ? 2 * last - input[base + Math.max(0, 2 * (len - 1) - idx) * step]!
            : input[base + idx * step]!;
      }
      let sum = 0;
      for (let k = 0; k < 2 * r + 1; k += 1) sum += line[k]!;
      out[base] = sum * inv;
      for (let i = 1; i < len; i += 1) {
        sum += line[i + 2 * r]! - line[i - 1]!;
        out[base + i * step] = sum * inv;
      }
    }
    return out;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}

/** Fast Guided Filter: linear coefficients (slope, intercept) predicting `field` from `guide` under `blur`. */
export function fitGuidedField(
  guide: Float32Array,
  field: Float32Array,
  eps: number,
  blur: (values: Float32Array) => Float32Array,
): { readonly slopes: Float32Array; readonly bases: Float32Array } {
  const n = guide.length;
  const meanI = blur(guide);
  const meanP = blur(field);
  const ii = new Float32Array(n);
  const ip = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const g = guide[i]!;
    ii[i] = g * g;
    ip[i] = g * field[i]!;
  }
  const meanII = blur(ii);
  const meanIP = blur(ip);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const mI = meanI[i]!;
    const mP = meanP[i]!;
    const varI = Math.max(0, meanII[i]! - mI * mI);
    const slope = (meanIP[i]! - mI * mP) / (varI + eps);
    a[i] = slope;
    b[i] = mP - slope * mI;
  }
  return { slopes: blur(a), bases: blur(b) };
}

/** Precomputed horizontal bilinear taps from working width `w` to full width `width`. */
export function buildHorizontalTaps(width: number, w: number): { readonly left: Int32Array; readonly frac: Float32Array } {
  const left = new Int32Array(width);
  const frac = new Float32Array(width);
  if (w <= 1) return { left, frac };
  for (let x = 0; x < width; x += 1) {
    const at = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5));
    const x0 = Math.min(w - 2, Math.floor(at));
    left[x] = x0;
    frac[x] = at - x0;
  }
  return { left, frac };
}

/** Vertically interpolates working-grid `slopes` and `bases` at full-res row `y` into `rowSlope` and `rowBase`. */
export function loadBilinearRowPair(
  slopes: Float32Array,
  bases: Float32Array,
  w: number,
  h: number,
  height: number,
  y: number,
  rowSlope: Float32Array,
  rowBase: Float32Array,
  slopeDivisor = 1,
): void {
  if (h <= 1) {
    for (let cx = 0; cx < w; cx += 1) {
      rowSlope[cx] = slopeDivisor === 1 ? slopes[cx]! : slopes[cx]! / slopeDivisor;
      rowBase[cx] = bases[cx]!;
    }
    return;
  }
  const at = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5));
  const y0 = Math.min(h - 2, Math.floor(at));
  const fy = at - y0;
  const top = y0 * w;
  const bot = top + w;
  for (let cx = 0; cx < w; cx += 1) {
    const s = slopes[top + cx]! * (1 - fy) + slopes[bot + cx]! * fy;
    rowSlope[cx] = slopeDivisor === 1 ? s : s / slopeDivisor;
    rowBase[cx] = bases[top + cx]! * (1 - fy) + bases[bot + cx]! * fy;
  }
}

/** Raises every dark interior cell to the lightest level it can be left at without a path to the frame that is as dark. */
export function fillSurrounded(level: Float32Array, w: number, h: number): Float32Array {
  const filled = new Float32Array(level.length).fill(Infinity);
  for (let x = 0; x < w; x += 1) {
    filled[x] = level[x]!;
    filled[x + (h - 1) * w] = level[x + (h - 1) * w]!;
  }
  for (let y = 0; y < h; y += 1) {
    filled[y * w] = level[y * w]!;
    filled[y * w + w - 1] = level[y * w + w - 1]!;
  }
  // Sweeps forward and back until nothing sinks; a dozen passes is far more than a photo needs.
  for (let sweep = 0, sank = true; sank && sweep < 16; sweep += 1) {
    sank = false;
    const down = sweep % 2 === 0;
    const by = down ? 1 : -1;
    for (let y = down ? 1 : h - 2; y > 0 && y < h - 1; y += by) {
      for (let x = down ? 1 : w - 2; x > 0 && x < w - 1; x += by) {
        const c = y * w + x;
        const way = Math.max(
          level[c]!,
          Math.min(filled[c - by]!, filled[c - by * w]!, filled[c + by]!, filled[c + by * w]!),
        );
        if (way < filled[c]!) {
          filled[c] = way;
          sank = true;
        }
      }
    }
  }
  return filled;
}
