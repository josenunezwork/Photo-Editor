import { srgbToLinearChannel } from '@/lib/color/color';

/** One IEC 61966-2-1 decode per byte, matching `subjectMattePreparation.ts` and `@/lib/marketplace/color`. */
const SRGB8_TO_LINEAR: Float64Array = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

/**
 * 1D clamped triangle blur of radius `R` (weights `R + 1 - |d|`, normalized by `(R + 1)^2`),
 * implemented in O(N) via two running-sum box passes of width `R + 1`.
 *
 * Extending the left box sum `L[k]` to `k = 0 .. length - 1 + R` with clamped right input keeps
 * the right boundary algebraically identical to the direct clamped triangle kernel even when
 * `length <= R + 1`.
 */
function triangleBlur1D(
  src: Float32Array | Float64Array,
  srcOffset: number,
  length: number,
  radius: number,
  boxBuf: Float64Array,
  dst: Float32Array | Float64Array,
  dstOffset: number,
): void {
  const w = radius + 1;
  const invW2 = 1 / (w * w);
  const s0 = src[srcOffset]!;
  const sLast = src[srcOffset + length - 1]!;
  let acc = s0 * w;
  boxBuf[0] = acc;

  if (length > w) {
    for (let k = 1; k <= radius; k += 1) {
      acc += src[srcOffset + k]! - s0;
      boxBuf[k] = acc;
    }
    for (let k = w; k < length; k += 1) {
      acc += src[srcOffset + k]! - src[srcOffset + k - w]!;
      boxBuf[k] = acc;
    }
    const total = length + radius;
    for (let k = length; k < total; k += 1) {
      acc += sLast - src[srcOffset + k - w]!;
      boxBuf[k] = acc;
    }
  } else {
    const total = length + radius;
    const lastIdx = length - 1;
    for (let k = 1; k < total; k += 1) {
      const add = src[srcOffset + (k < length ? k : lastIdx)]!;
      const subIdx = k - w;
      const sub = src[srcOffset + (subIdx > 0 ? subIdx : 0)]!;
      acc += add - sub;
      boxBuf[k] = acc;
    }
  }

  let rAcc = 0;
  for (let m = 0; m <= radius; m += 1) {
    rAcc += boxBuf[m]!;
  }
  dst[dstOffset] = rAcc * invW2;
  for (let x = 1; x < length; x += 1) {
    rAcc += boxBuf[x + radius]! - boxBuf[x - 1]!;
    dst[dstOffset + x] = rAcc * invW2;
  }
}

/**
 * In-place row-major vertical triangle blur on `field` (`ph x pw`) using an `(R + 2)`-row input
 * ring buffer and an `(R + 1)`-row left-sum ring buffer (`lRing`). Both box passes execute in a
 * single row-major sweep with O(R * pw) scratch instead of a second full-ROI plane.
 */
function triangleBlurVerticalInPlace(
  field: Float32Array,
  pw: number,
  ph: number,
  radius: number,
  lRing: readonly Float64Array[],
  colL: Float64Array,
  colR: Float64Array,
): void {
  const w = radius + 1;
  const invW2 = 1 / (w * w);
  const inCap = radius + 2;
  const lCap = w;

  const inRing: Float32Array[] = [];
  for (let i = 0; i < inCap; i += 1) inRing.push(new Float32Array(pw));

  const in0 = inRing[0]!;
  const l0 = lRing[0]!;
  for (let x = 0; x < pw; x += 1) {
    const v = field[x]!;
    in0[x] = v;
    const lv = v * w;
    colL[x] = lv;
    l0[x] = lv;
    colR[x] = lv;
  }

  const total = ph + radius;
  // Once `k >= ph`, `inRing` is never written again, so `(ph - 1) % inCap` retains the original last row.
  const lastInSlot = inRing[(ph - 1) % inCap]!;
  for (let k = 1; k < total; k += 1) {
    let addBuf: Float32Array;
    if (k < ph) {
      addBuf = inRing[k % inCap]!;
      addBuf.set(field.subarray(k * pw, (k + 1) * pw));
    } else {
      addBuf = lastInSlot;
    }
    const subRow = k > w ? k - w : 0;
    const subBuf = inRing[subRow % inCap]!;

    if (k < radius) {
      const lSlot = lRing[k]!;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + addBuf[x]! - subBuf[x]!;
        colL[x] = lv;
        lSlot[x] = lv;
        colR[x] = colR[x]! + lv;
      }
    } else if (k === radius) {
      const lSlot = lRing[radius]!;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + addBuf[x]! - subBuf[x]!;
        colL[x] = lv;
        lSlot[x] = lv;
        const rv = colR[x]! + lv;
        colR[x] = rv;
        field[x] = rv * invW2;
      }
    } else {
      const lSlot = lRing[k % lCap]!;
      const outOff = (k - radius) * pw;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + addBuf[x]! - subBuf[x]!;
        colL[x] = lv;
        const rv = colR[x]! + lv - lSlot[x]!;
        colR[x] = rv;
        lSlot[x] = lv;
        field[outOff + x] = rv * invW2;
      }
    }
  }
}

/**
 * Second vertical triangle pass fused with `0..185` (`>= 4`) alpha quantization directly into the
 * output ROI. Reading `field` read-only avoids both the input ring buffer and a full-frame scan.
 */
function triangleBlurVerticalToAlpha8(
  field: Float32Array,
  pw: number,
  ph: number,
  radius: number,
  lRing: readonly Float64Array[],
  colL: Float64Array,
  colR: Float64Array,
  out: Uint8Array,
  width: number,
  px0: number,
  py0: number,
): boolean {
  const w = radius + 1;
  const scale255 = 255 / (w * w);
  const lCap = w;

  const l0 = lRing[0]!;
  for (let x = 0; x < pw; x += 1) {
    const lv = field[x]! * w;
    colL[x] = lv;
    l0[x] = lv;
    colR[x] = lv;
  }

  let anyShadow = false;
  const total = ph + radius;
  const lastRowOff = (ph - 1) * pw;
  for (let k = 1; k < total; k += 1) {
    const addOff = k < ph ? k * pw : lastRowOff;
    const subOff = k > w ? (k - w) * pw : 0;

    if (k < radius) {
      const lSlot = lRing[k]!;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + field[addOff + x]! - field[subOff + x]!;
        colL[x] = lv;
        lSlot[x] = lv;
        colR[x] = colR[x]! + lv;
      }
    } else if (k === radius) {
      const lSlot = lRing[radius]!;
      const outOff = py0 * width + px0;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + field[addOff + x]! - field[subOff + x]!;
        colL[x] = lv;
        lSlot[x] = lv;
        const rv = colR[x]! + lv;
        colR[x] = rv;
        const scaled = rv * scale255;
        if (scaled >= 3.5) {
          out[outOff + x] = scaled >= 185 ? 185 : Math.round(scaled);
          anyShadow = true;
        }
      }
    } else {
      const lSlot = lRing[k % lCap]!;
      const outOff = (py0 + k - radius) * width + px0;
      for (let x = 0; x < pw; x += 1) {
        const lv = colL[x]! + field[addOff + x]! - field[subOff + x]!;
        colL[x] = lv;
        const rv = colR[x]! + lv - lSlot[x]!;
        colR[x] = rv;
        lSlot[x] = lv;
        const scaled = rv * scale255;
        if (scaled >= 3.5) {
          out[outOff + x] = scaled >= 185 ? 185 : Math.round(scaled);
          anyShadow = true;
        }
      }
    }
  }
  return anyShadow;
}

/**
 * ROI-scoped implementation of `extractGroundedContactShadowAlpha8`.
 * Scans subject bounds from the edges, samples only the two flanking surface intervals, allocates
 * working buffers strictly at the shadow zone / `2 * blurR`-padded ROI, and runs the two separable
 * triangle blur passes as O(1) running-sum box filters (row-fused horizontal + ring-buffered
 * row-major vertical).
 */
export function extractGroundedContactShadowAlpha8Roi(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
  options?: Readonly<{ hasFace?: boolean }>,
  srgb8ToLinear: Float64Array = SRGB8_TO_LINEAR,
): Uint8Array | null {
  if (
    options?.hasFace === true
    || width < 16
    || height < 16
    || rgba.length !== width * height * 4
    || subjectAlpha.length !== width * height
  ) {
    return null;
  }

  // Scan top and bottom rows first so edge-cropped/empty masks reject without touching the interior.
  let minY = -1;
  for (let y = 0; y < height && minY < 0; y += 1) {
    for (let i = y * width, end = i + width; i < end; i += 1) {
      if (subjectAlpha[i]! >= 128) {
        minY = y;
        break;
      }
    }
  }
  if (minY < 0 || minY < Math.floor(height * 0.015)) return null;

  let maxY = -1;
  for (let y = height - 1; y >= minY && maxY < 0; y -= 1) {
    for (let i = y * width, end = i + width; i < end; i += 1) {
      if (subjectAlpha[i]! >= 128) {
        maxY = y;
        break;
      }
    }
  }
  // Waist-up portraits and edge-cropped objects touch the bottom edge; grounded tabletop products sit inside the frame.
  if (maxY < minY || maxY >= height - Math.max(2, Math.floor(height * 0.025))) return null;
  const objH = maxY - minY + 1;
  if (objH < 6) return null;

  let minX = width;
  let maxX = -1;
  for (let y = minY; y <= maxY; y += 1) {
    const row = y * width;
    for (let x = 0; x < minX; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        minX = x;
        break;
      }
    }
    for (let x = width - 1; x > maxX; x -= 1) {
      if (subjectAlpha[row + x]! >= 128) {
        maxX = x;
        break;
      }
    }
    if (minX === 0 && maxX === width - 1) break;
  }
  if (maxX < minX) return null;
  const objW = maxX - minX + 1;
  if (objW < 6) return null;

  // Preserve the `subjectPixels < 16` guard with an early-exit scan over the bounding box.
  let subjectPixels = 0;
  for (let y = minY; y <= maxY && subjectPixels < 16; y += 1) {
    const row = y * width;
    for (let x = minX; x <= maxX; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        subjectPixels += 1;
        if (subjectPixels >= 16) break;
      }
    }
  }
  if (subjectPixels < 16) return null;

  // Measure the surrounding studio/tabletop surface strictly inside the two flanking intervals.
  const refY0 = Math.max(0, minY + Math.floor(objH * 0.62));
  const refY1 = Math.min(height - 1, maxY + Math.max(4, Math.round(objH * 0.14)));
  const marginInner = Math.max(3, Math.round(objW * 0.10));
  const marginOuter = Math.max(marginInner + 4, Math.round(objW * 0.35));

  const lx0 = Math.max(0, minX - marginOuter);
  const lx1 = Math.min(width - 1, minX - marginInner);
  const rx0 = Math.max(0, maxX + marginInner);
  const rx1 = Math.min(width - 1, maxX + marginOuter);

  let sumR = 0, sumG = 0, sumB = 0, sumY = 0, sumY2 = 0, bgSamples = 0;
  for (let y = refY0; y <= refY1; y += 1) {
    const row = y * width;
    for (let x = lx0; x <= lx1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = srgb8ToLinear[rgba[o]!]!;
      const g = srgb8ToLinear[rgba[o + 1]!]!;
      const b = srgb8ToLinear[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
    for (let x = rx0; x <= rx1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = srgb8ToLinear[rgba[o]!]!;
      const g = srgb8ToLinear[rgba[o + 1]!]!;
      const b = srgb8ToLinear[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
  }
  if (bgSamples < 20) return null;
  const meanR = sumR / bgSamples;
  const meanG = sumG / bgSamples;
  const meanB = sumB / bgSamples;
  const meanY = sumY / bgSamples;
  const stdY = Math.sqrt(Math.max(0, sumY2 / bgSamples - meanY * meanY));
  // Dark backdrops (`meanY < 0.14`, ~sRGB 105) or textured scenes (`stdY > 0.09`) do not have a clean studio shadow to lift.
  if (meanY < 0.14 || stdY > 0.09) return null;

  const baseChromaR = meanR / meanY;
  const baseChromaG = meanG / meanY;
  const baseChromaB = meanB / meanY;

  const zoneX0 = Math.max(2, minX - Math.max(3, Math.round(objW * 0.12)));
  const zoneX1 = Math.min(width - 3, maxX + Math.max(3, Math.round(objW * 0.12)));
  const zoneY0 = Math.max(2, minY + Math.floor(objH * 0.72));
  const zoneY1 = Math.min(height - 3, maxY + Math.max(4, Math.round(objH * 0.12)));
  if (zoneX0 > zoneX1 || zoneY0 > zoneY1) return null;

  const blurR = Math.max(1, Math.min(8, Math.round(Math.min(width, height) * 0.006)));
  // Pad by 2 * blurR so interior ROI borders stay zero across both blur passes while image-touching borders clamp identically.
  const pad = blurR * 2;
  const px0 = Math.max(0, zoneX0 - pad);
  const px1 = Math.min(width - 1, zoneX1 + pad);
  const py0 = Math.max(0, zoneY0 - pad);
  const py1 = Math.min(height - 1, zoneY1 + pad);
  const pw = px1 - px0 + 1;
  const ph = py1 - py0 + 1;
  const zw = zoneX1 - zoneX0 + 1;
  const zh = zoneY1 - zoneY0 + 1;
  const offX = zoneX0 - px0;
  const offY = zoneY0 - py0;

  // `state`: 0 = not candidate, 1 = candidate (not yet connected), 2 = connected to subject base.
  // Candidate strengths write directly into `field`; unconnected `state === 1` entries are zeroed after BFS.
  const state = new Uint8Array(zw * zh);
  const field = new Float32Array(pw * ph);
  for (let zy = 0; zy < zh; zy += 1) {
    const imgRow = (zoneY0 + zy) * width + zoneX0;
    const zRow = zy * zw;
    const fRow = (zy + offY) * pw + offX;
    for (let zx = 0; zx < zw; zx += 1) {
      const idx = imgRow + zx;
      if (subjectAlpha[idx]! >= 220) continue;
      const o = idx * 4;
      const r = srgb8ToLinear[rgba[o]!]!;
      const g = srgb8ToLinear[rgba[o + 1]!]!;
      const b = srgb8ToLinear[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkening = 1 - luma / meanY;
      if (darkening < 0.05 || darkening > 0.68) continue;
      if (luma > 0.015) {
        const chromaDiff = Math.max(
          Math.abs(r / luma - baseChromaR),
          Math.abs(g / luma - baseChromaG),
          Math.abs(b / luma - baseChromaB),
        );
        if (chromaDiff > 0.28) continue;
      }
      state[zRow + zx] = 1;
      field[fRow + zx] = Math.min(0.68, (darkening - 0.03) * 0.95);
    }
  }

  // Retain only shadow components directly connected to the lower base of the subject silhouette.
  const queue = new Int32Array(zw * zh);
  let head = 0, tail = 0;
  for (let zy = 0; zy < zh; zy += 1) {
    const y = zoneY0 + zy;
    const zRow = zy * zw;
    for (let zx = 0; zx < zw; zx += 1) {
      const zIdx = zRow + zx;
      if (state[zIdx] !== 1) continue;
      const x = zoneX0 + zx;
      let touchesBase = false;
      // zoneX0 >= 2, zoneX1 <= width - 3, zoneY0 >= 2, zoneY1 <= height - 3 keep the 5x5 neighborhood in bounds.
      for (let dy = -2; dy <= 2 && !touchesBase; dy += 1) {
        const nrow = (y + dy) * width + x;
        for (let dx = -2; dx <= 2; dx += 1) {
          if (subjectAlpha[nrow + dx]! >= 180) {
            touchesBase = true;
            break;
          }
        }
      }
      if (touchesBase) {
        state[zIdx] = 2;
        queue[tail++] = zIdx;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const zx = cur % zw;
    const zy = (cur - zx) / zw;
    if (zx > 0 && state[cur - 1] === 1) { state[cur - 1] = 2; queue[tail++] = cur - 1; }
    if (zx < zw - 1 && state[cur + 1] === 1) { state[cur + 1] = 2; queue[tail++] = cur + 1; }
    if (zy > 0 && state[cur - zw] === 1) { state[cur - zw] = 2; queue[tail++] = cur - zw; }
    if (zy < zh - 1 && state[cur + zw] === 1) { state[cur + zw] = 2; queue[tail++] = cur + zw; }
  }
  if (tail < Math.max(6, Math.round(objW * 0.08))) return null;

  // Clear unconnected candidates and track which zone rows contain any connected shadow pixel.
  const rowHasShadow = new Uint8Array(zh);
  for (let zy = 0; zy < zh; zy += 1) {
    const zRow = zy * zw;
    const fRow = (zy + offY) * pw + offX;
    let anyInRow = 0;
    for (let zx = 0; zx < zw; zx += 1) {
      const s = state[zRow + zx]!;
      if (s === 1) {
        field[fRow + zx] = 0;
      } else if (s === 2) {
        anyInRow = 1;
      }
    }
    rowHasShadow[zy] = anyInRow;
  }

  // Commute H0->V0->H1->V1 into (H0->H1) fused per row in L1 cache followed by (V0->V1) row-major
  // with ring buffers. Rows outside `[offY .. offY + zh - 1]` (or with no connected pixels) are
  // identically zero before V0 and need no horizontal blur.
  const boxBuf = new Float64Array(pw + blurR);
  const rowMid = new Float64Array(pw);
  for (let zy = 0; zy < zh; zy += 1) {
    if (!rowHasShadow[zy]) continue;
    const rowOff = (zy + offY) * pw;
    triangleBlur1D(field, rowOff, pw, blurR, boxBuf, rowMid, 0);
    triangleBlur1D(rowMid, 0, pw, blurR, boxBuf, field, rowOff);
  }

  const lRing: Float64Array[] = [];
  for (let i = 0; i <= blurR; i += 1) lRing.push(new Float64Array(pw));
  const colL = new Float64Array(pw);
  const colR = new Float64Array(pw);

  triangleBlurVerticalInPlace(field, pw, ph, blurR, lRing, colL, colR);

  const out = new Uint8Array(width * height);
  const anyShadow = triangleBlurVerticalToAlpha8(field, pw, ph, blurR, lRing, colL, colR, out, width, px0, py0);
  return anyShadow ? out : null;
}
