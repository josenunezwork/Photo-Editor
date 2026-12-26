/**
 * Seamless group-photo patch blending:
 * 1. Closed-loop polar dynamic programming seam so the border runs where the two aligned shots agree.
 * 2. Linear-light robust per-channel gain/bias matching along the border band.
 * 3. Coarse-to-fine harmonic membrane (equivalent to Poisson image cloning) cancelling residual lighting gradients
 *    along the seam so no border shows at 100%, while keeping 100% real pixel detail of the chosen shot inside.
 */

export interface PatchEdgeTouch {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

export interface SeamBlendResult {
  readonly patchRgba: Uint8Array;
  readonly maskAlpha8: Uint8Array;
  /** Polar radii around `(cx, cy)` at evenly spaced angles `[0, 2*pi)`, for subtle outline display. */
  readonly seamRadii: Float32Array;
}

const SEAM_ANGLES = 144;
const SEAM_RADIAL_STEPS = 40;

// Exact sRGB <-> linear-light lookup tables (fast, zero precision loss for 8-bit sRGB channels).
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

const LINEAR_LUT_SIZE = 4096;
const LINEAR_TO_SRGB8 = new Uint8Array(LINEAR_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_LUT_SIZE; i += 1) {
  const l = i / LINEAR_LUT_SIZE;
  const s = l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  LINEAR_TO_SRGB8[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
}

function linearToSrgbByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(v * LINEAR_LUT_SIZE)]!;
}

/**
 * Robust IRLS per-channel linear-light affine match (`gain * src + bias ≈ base`) on a supplied sample set.
 * Ridge-regularized toward ratio scaling when the band is low-contrast so flat areas never amplify noise.
 */
function fitChannelGainBias(
  srcVals: readonly number[],
  baseVals: readonly number[],
): { readonly gain: number; readonly bias: number } {
  const n = srcVals.length;
  if (n < 12) return { gain: 1, bias: 0 };
  let sumS = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) { sumS += srcVals[i]!; sumB += baseVals[i]!; }
  const mS = sumS / n;
  const mB = sumB / n;
  let gain = mS > 0.02 ? Math.max(0.55, Math.min(1.85, mB / mS)) : 1;
  let bias = Math.max(-0.12, Math.min(0.12, mB - gain * mS));

  const sigma = 0.045;
  const s2 = sigma * sigma;
  // Soft prior pulling toward pure exposure scaling (`bias = 0`, `gain = ratio`) when samples are nearly constant.
  const priorGain = gain;
  const priorWeight = 4;

  for (let iter = 0; iter < 4; iter += 1) {
    let wSS = priorWeight;
    let wS = 0;
    let wSum = priorWeight * 0.25;
    let wSB = priorWeight * priorGain;
    let wB = 0;
    for (let i = 0; i < n; i += 1) {
      const sv = srcVals[i]!;
      const bv = baseVals[i]!;
      const r = gain * sv + bias - bv;
      const w = 1 / (1 + (r * r) / s2);
      wSS += w * sv * sv;
      wS += w * sv;
      wSum += w;
      wSB += w * sv * bv;
      wB += w * bv;
    }
    const det = wSS * wSum - wS * wS;
    if (Math.abs(det) < 1e-10) break;
    const ng = (wSB * wSum - wS * wB) / det;
    const nb = (wSS * wB - wS * wSB) / det;
    gain = Math.max(0.55, Math.min(1.85, ng));
    bias = Math.max(-0.12, Math.min(0.12, nb));
  }
  return { gain, bias };
}

/**
 * Finds the optimal closed-loop polar seam around `(cx, cy)` inside `[0.55 * radius, 1.45 * radius]` where the two
 * aligned shots agree most closely in both color and local gradient.
 */
export function findOptimalSeamRadii(
  baseRgba: Uint8Array | Uint8ClampedArray,
  srcRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  touchingEdges?: PatchEdgeTouch,
): Float32Array {
  const rMin = Math.max(4, radius * 0.55);
  const rMax = Math.max(rMin + 4, radius * 1.45);
  const dr = (rMax - rMin) / (SEAM_RADIAL_STEPS - 1);

  const cosT = new Float64Array(SEAM_ANGLES);
  const sinT = new Float64Array(SEAM_ANGLES);
  for (let a = 0; a < SEAM_ANGLES; a += 1) {
    const phi = (a * 2 * Math.PI) / SEAM_ANGLES;
    cosT[a] = Math.cos(phi);
    sinT[a] = Math.sin(phi);
  }

  // First estimate quick pre-match gain/bias on the annulus so a global exposure shift doesn't distort seam costs.
  const preSrcR: number[] = [];
  const preBaseR: number[] = [];
  const preSrcG: number[] = [];
  const preBaseG: number[] = [];
  const preSrcB: number[] = [];
  const preBaseB: number[] = [];
  for (let a = 0; a < SEAM_ANGLES; a += 2) {
    for (let j = Math.floor(SEAM_RADIAL_STEPS * 0.25); j < SEAM_RADIAL_STEPS; j += 3) {
      const r = rMin + j * dr;
      const x = Math.round(cx + r * cosT[a]!);
      const y = Math.round(cy + r * sinT[a]!);
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
      const idx = (y * width + x) * 4;
      if (srcRgba[idx + 3]! < 245) continue;
      preSrcR.push(SRGB_TO_LINEAR[srcRgba[idx]!]!);
      preBaseR.push(SRGB_TO_LINEAR[baseRgba[idx]!]!);
      preSrcG.push(SRGB_TO_LINEAR[srcRgba[idx + 1]!]!);
      preBaseG.push(SRGB_TO_LINEAR[baseRgba[idx + 1]!]!);
      preSrcB.push(SRGB_TO_LINEAR[srcRgba[idx + 2]!]!);
      preBaseB.push(SRGB_TO_LINEAR[baseRgba[idx + 2]!]!);
    }
  }
  const mR = fitChannelGainBias(preSrcR, preBaseR);
  const mG = fitChannelGainBias(preSrcG, preBaseG);
  const mB = fitChannelGainBias(preSrcB, preBaseB);

  // Build polar cost table E[a * SEAM_RADIAL_STEPS + j].
  const cost = new Float32Array(SEAM_ANGLES * SEAM_RADIAL_STEPS);
  const gradStep = Math.max(1, Math.round(radius * 0.025));
  for (let a = 0; a < SEAM_ANGLES; a += 1) {
    const ca = cosT[a]!;
    const sa = sinT[a]!;
    const row = a * SEAM_RADIAL_STEPS;
    for (let j = 0; j < SEAM_RADIAL_STEPS; j += 1) {
      const r = rMin + j * dr;
      const x = Math.round(cx + r * ca);
      const y = Math.round(cy + r * sa);
      const prior = 0.045 * Math.abs(r - radius) / Math.max(1, radius);
      if (x < gradStep || y < gradStep || x >= width - gradStep || y >= height - gradStep) {
        const exitsCanvasEdge = (x < gradStep && touchingEdges?.left)
          || (x >= width - gradStep && touchingEdges?.right)
          || (y < gradStep && touchingEdges?.top)
          || (y >= height - gradStep && touchingEdges?.bottom);
        // Exiting a real photo edge is clean (follow the radius prior) so spots near the frame border keep full alpha.
        cost[row + j] = exitsCanvasEdge ? prior : 1e4;
        continue;
      }
      const idx = (y * width + x) * 4;
      if (srcRgba[idx + 3]! < 245) {
        cost[row + j] = 1e4;
        continue;
      }
      const sr = mR.gain * SRGB_TO_LINEAR[srcRgba[idx]!]! + mR.bias;
      const sg = mG.gain * SRGB_TO_LINEAR[srcRgba[idx + 1]!]! + mG.bias;
      const sb = mB.gain * SRGB_TO_LINEAR[srcRgba[idx + 2]!]! + mB.bias;
      const br = SRGB_TO_LINEAR[baseRgba[idx]!]!;
      const bg = SRGB_TO_LINEAR[baseRgba[idx + 1]!]!;
      const bb = SRGB_TO_LINEAR[baseRgba[idx + 2]!]!;
      const colorDiff = Math.sqrt((sr - br) * (sr - br) + (sg - bg) * (sg - bg) + (sb - bb) * (sb - bb));

      // Local gradient agreement: crossing a mismatched edge is penalized heavily.
      const idxR = (y * width + (x + gradStep)) * 4;
      const idxL = (y * width + (x - gradStep)) * 4;
      const idxD = ((y + gradStep) * width + x) * 4;
      const idxU = ((y - gradStep) * width + x) * 4;
      const sLumR = mG.gain * SRGB_TO_LINEAR[srcRgba[idxR + 1]!]!;
      const sLumL = mG.gain * SRGB_TO_LINEAR[srcRgba[idxL + 1]!]!;
      const sLumD = mG.gain * SRGB_TO_LINEAR[srcRgba[idxD + 1]!]!;
      const sLumU = mG.gain * SRGB_TO_LINEAR[srcRgba[idxU + 1]!]!;
      const bLumR = SRGB_TO_LINEAR[baseRgba[idxR + 1]!]!;
      const bLumL = SRGB_TO_LINEAR[baseRgba[idxL + 1]!]!;
      const bLumD = SRGB_TO_LINEAR[baseRgba[idxD + 1]!]!;
      const bLumU = SRGB_TO_LINEAR[baseRgba[idxU + 1]!]!;
      const gradDiff = Math.hypot((sLumR - sLumL) - (bLumR - bLumL), (sLumD - sLumU) - (bLumD - bLumU));
      cost[row + j] = colorDiff + 1.4 * gradDiff + prior;
    }
  }

  // Exact closed-loop circular DP: run double wrap to discover best anchor radius at angle 0, then exact closed DP.
  const dp = new Float64Array(SEAM_RADIAL_STEPS);
  const nextDp = new Float64Array(SEAM_RADIAL_STEPS);
  const smoothPenalty = 0.028;

  for (let j = 0; j < SEAM_RADIAL_STEPS; j += 1) dp[j] = cost[j]!;
  for (let step = 1; step < SEAM_ANGLES * 2; step += 1) {
    const a = step % SEAM_ANGLES;
    const cRow = a * SEAM_RADIAL_STEPS;
    for (let j = 0; j < SEAM_RADIAL_STEPS; j += 1) {
      let bestPrev = Infinity;
      const lo = Math.max(0, j - 2);
      const hi = Math.min(SEAM_RADIAL_STEPS - 1, j + 2);
      for (let p = lo; p <= hi; p += 1) {
        const cand = dp[p]! + smoothPenalty * (j - p) * (j - p);
        if (cand < bestPrev) bestPrev = cand;
      }
      nextDp[j] = bestPrev + cost[cRow + j]!;
    }
    dp.set(nextDp);
  }

  // Pick top 3 candidate closure radii around the double-wrap winner and pick the true minimum-energy closed loop.
  let bestStart = 0;
  let bestVal = Infinity;
  for (let j = 0; j < SEAM_RADIAL_STEPS; j += 1) {
    if (dp[j]! < bestVal) { bestVal = dp[j]!; bestStart = j; }
  }
  const starts = [bestStart];
  if (bestStart > 0) starts.push(bestStart - 1);
  if (bestStart + 1 < SEAM_RADIAL_STEPS) starts.push(bestStart + 1);

  let bestLoopCost = Infinity;
  let bestPath = new Int16Array(SEAM_ANGLES);
  const parent = new Int16Array(SEAM_ANGLES * SEAM_RADIAL_STEPS);

  for (const startJ of starts) {
    dp.fill(Infinity);
    dp[startJ] = cost[startJ]!;
    for (let a = 1; a < SEAM_ANGLES; a += 1) {
      const cRow = a * SEAM_RADIAL_STEPS;
      const pRow = a * SEAM_RADIAL_STEPS;
      for (let j = 0; j < SEAM_RADIAL_STEPS; j += 1) {
        let bestPrev = Infinity;
        let bestP = j;
        const lo = Math.max(0, j - 2);
        const hi = Math.min(SEAM_RADIAL_STEPS - 1, j + 2);
        for (let p = lo; p <= hi; p += 1) {
          const cand = dp[p]! + smoothPenalty * (j - p) * (j - p);
          if (cand < bestPrev) { bestPrev = cand; bestP = p; }
        }
        nextDp[j] = bestPrev + cost[cRow + j]!;
        parent[pRow + j] = bestP;
      }
      dp.set(nextDp);
    }
    // Close back to startJ within |j - startJ| <= 2.
    let bestEnd = startJ;
    let loopCost = Infinity;
    const lo = Math.max(0, startJ - 2);
    const hi = Math.min(SEAM_RADIAL_STEPS - 1, startJ + 2);
    for (let j = lo; j <= hi; j += 1) {
      const cand = dp[j]! + smoothPenalty * (j - startJ) * (j - startJ);
      if (cand < loopCost) { loopCost = cand; bestEnd = j; }
    }
    if (loopCost < bestLoopCost) {
      bestLoopCost = loopCost;
      const path = new Int16Array(SEAM_ANGLES);
      let cur = bestEnd;
      for (let a = SEAM_ANGLES - 1; a >= 1; a -= 1) {
        path[a] = cur;
        cur = parent[a * SEAM_RADIAL_STEPS + cur]!;
      }
      path[0] = startJ;
      bestPath = path;
    }
  }

  // Convert radial indices to pixels and apply gentle circular smoothing (2 passes of [0.25, 0.5, 0.25]).
  const radii = new Float32Array(SEAM_ANGLES);
  for (let a = 0; a < SEAM_ANGLES; a += 1) radii[a] = rMin + bestPath[a]! * dr;
  const smooth = new Float32Array(SEAM_ANGLES);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let a = 0; a < SEAM_ANGLES; a += 1) {
      const prev = radii[(a - 1 + SEAM_ANGLES) % SEAM_ANGLES]!;
      const next = radii[(a + 1) % SEAM_ANGLES]!;
      smooth[a] = 0.25 * prev + 0.5 * radii[a]! + 0.25 * next;
    }
    radii.set(smooth);
  }
  return radii;
}

/** Rasterizes the closed polar seam curve into a smooth anti-aliased top-down `alpha8` mask (`0..255`). */
export function buildSeamMask(
  srcRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  seamRadii: Float32Array,
  radius: number,
  touchingEdges?: PatchEdgeTouch,
): Uint8Array {
  const nAngles = seamRadii.length;
  const mask = new Uint8Array(width * height);
  const feather = Math.max(2.5, Math.min(36, radius * 0.07));
  const invTwoPi = nAngles / (2 * Math.PI);
  let hasInvalidSrc = false;

  for (let y = 0; y < height; y += 1) {
    const dy = y - cy;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (srcRgba[idx * 4 + 3]! < 245) {
        hasInvalidSrc = true;
        continue;
      }
      const dx = x - cx;
      const dist = Math.hypot(dx, dy);
      let angle = Math.atan2(dy, dx);
      if (angle < 0) angle += 2 * Math.PI;
      const fIdx = angle * invTwoPi;
      const i0 = Math.floor(fIdx) % nAngles;
      const i1 = (i0 + 1) % nAngles;
      const frac = fIdx - Math.floor(fIdx);
      const rSeam = seamRadii[i0]! + (seamRadii[i1]! - seamRadii[i0]!) * frac;
      const sd = rSeam - dist;
      if (sd >= feather) {
        mask[idx] = 255;
      } else if (sd > -feather) {
        const t = (sd + feather) / (2 * feather);
        const smooth = t * t * (3 - 2 * t);
        mask[idx] = Math.round(smooth * 255);
      }
    }
  }

  // Smoothly feather where a shifted source shot runs out of valid pixels so its frame edge never leaves a sharp line.
  if (hasInvalidSrc) {
    const srcFade = Math.max(4, Math.min(12, Math.round(feather)));
    const dist = new Uint8Array(width * height);
    for (let i = 0; i < dist.length; i += 1) {
      dist[i] = srcRgba[i * 4 + 3]! < 245 ? 0 : srcFade;
    }
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        let d = dist[idx]!;
        if (d === 0) continue;
        if (x > 0 && dist[idx - 1]! + 1 < d) d = dist[idx - 1]! + 1;
        if (y > 0 && dist[idx - width]! + 1 < d) d = dist[idx - width]! + 1;
        dist[idx] = d;
      }
    }
    for (let y = height - 1; y >= 0; y -= 1) {
      const row = y * width;
      for (let x = width - 1; x >= 0; x -= 1) {
        const idx = row + x;
        let d = dist[idx]!;
        if (d === 0) continue;
        if (x + 1 < width && dist[idx + 1]! + 1 < d) d = dist[idx + 1]! + 1;
        if (y + 1 < height && dist[idx + width]! + 1 < d) d = dist[idx + width]! + 1;
        dist[idx] = d;
        if (d < srcFade && mask[idx]! > 0) {
          const t = d / srcFade;
          mask[idx] = Math.round(mask[idx]! * t * t * (3 - 2 * t));
        }
      }
    }
  }

  // Keep a small fade at interior patch edges so no rectangular patch box appears, while leaving real photo borders crisp.
  const edgeFade = Math.min(4, Math.floor(Math.min(width, height) * 0.05));
  if (edgeFade >= 1) {
    const fadeLeft = !touchingEdges?.left;
    const fadeRight = !touchingEdges?.right;
    const fadeTop = !touchingEdges?.top;
    const fadeBottom = !touchingEdges?.bottom;
    for (let y = 0; y < height; y += 1) {
      const wyTop = fadeTop && y < edgeFade ? (y + 0.5) / edgeFade : 1;
      const wyBot = fadeBottom && height - 1 - y < edgeFade ? (height - 1 - y + 0.5) / edgeFade : 1;
      const wy = Math.min(wyTop, wyBot);
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const wxLeft = fadeLeft && x < edgeFade ? (x + 0.5) / edgeFade : 1;
        const wxRight = fadeRight && width - 1 - x < edgeFade ? (width - 1 - x + 0.5) / edgeFade : 1;
        const w = Math.min(wy, wxLeft, wxRight);
        if (w < 1) mask[row + x] = Math.round(mask[row + x]! * w);
      }
    }
  }
  return mask;
}

// ── Harmonic membrane solver (coarse-to-fine Red-Black SOR) ──────────────────

function solveHarmonicField(
  gridW: number,
  gridH: number,
  boundaryMask: Uint8Array, // 1 = fixed Dirichlet boundary, 0 = solve interior/exterior
  interiorMask: Uint8Array, // 1 = inside patch
  values: Float32Array,
): void {
  const n = gridW * gridH;
  // Build coarse initialization by downsampling 2x twice if large, so low-frequency membrane converges instantly.
  if (gridW >= 32 && gridH >= 32) {
    const cw = Math.max(8, gridW >> 1);
    const ch = Math.max(8, gridH >> 1);
    const cBound = new Uint8Array(cw * ch);
    const cInt = new Uint8Array(cw * ch);
    const cVal = new Float32Array(cw * ch);
    const cCount = new Uint8Array(cw * ch);
    for (let y = 0; y < gridH; y += 1) {
      const cy = Math.min(ch - 1, y >> 1);
      for (let x = 0; x < gridW; x += 1) {
        const cx = Math.min(cw - 1, x >> 1);
        const fi = y * gridW + x;
        const ci = cy * cw + cx;
        if (interiorMask[fi]) cInt[ci] = 1;
        if (boundaryMask[fi]) {
          cBound[ci] = 1;
          cVal[ci] = cVal[ci]! + values[fi]!;
          cCount[ci] = cCount[ci]! + 1;
        }
      }
    }
    for (let i = 0; i < cw * ch; i += 1) {
      if (cCount[i]! > 0) cVal[i] = cVal[i]! / cCount[i]!;
    }
    solveHarmonicField(cw, ch, cBound, cInt, cVal);
    // Prolongate coarse solution into non-boundary fine cells.
    for (let y = 0; y < gridH; y += 1) {
      const fy = Math.min(ch - 1, (y + 0.5) * (ch / gridH) - 0.5);
      const y0 = Math.max(0, Math.floor(fy));
      const y1 = Math.min(ch - 1, y0 + 1);
      const ty = Math.max(0, fy - y0);
      for (let x = 0; x < gridW; x += 1) {
        const fi = y * gridW + x;
        if (boundaryMask[fi]) continue;
        const fx = Math.min(cw - 1, (x + 0.5) * (cw / gridW) - 0.5);
        const x0 = Math.max(0, Math.floor(fx));
        const x1 = Math.min(cw - 1, x0 + 1);
        const tx = Math.max(0, fx - x0);
        const v00 = cVal[y0 * cw + x0]!;
        const v10 = cVal[y0 * cw + x1]!;
        const v01 = cVal[y1 * cw + x0]!;
        const v11 = cVal[y1 * cw + x1]!;
        values[fi] = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
      }
    }
  }

  // Red-Black SOR smoothing on interior + exterior collar (Neumann at grid border, Dirichlet on boundaryMask).
  const omega = 1.6;
  const iters = gridW <= 24 ? 48 : 28;
  for (let iter = 0; iter < iters; iter += 1) {
    for (let color = 0; color < 2; color += 1) {
      for (let y = 0; y < gridH; y += 1) {
        const row = y * gridW;
        const startX = (y + color) & 1;
        for (let x = startX; x < gridW; x += 2) {
          const idx = row + x;
          if (boundaryMask[idx]) continue;
          let sum = 0;
          let deg = 0;
          if (x > 0) { sum += values[idx - 1]!; deg += 1; }
          if (x + 1 < gridW) { sum += values[idx + 1]!; deg += 1; }
          if (y > 0) { sum += values[idx - gridW]!; deg += 1; }
          if (y + 1 < gridH) { sum += values[idx + gridW]!; deg += 1; }
          if (deg > 0) {
            const avg = sum / deg;
            values[idx] = values[idx]! + omega * (avg - values[idx]!);
          }
        }
      }
    }
  }
  // Suppress unused variable warning while keeping interiorMask available for future weighting.
  if (n < 0 && interiorMask[0] === 2) values[0] = 0;
}

/**
 * Matches light and color of `srcRgba` to `baseRgba` at the border of `maskAlpha8`:
 * - Step 1: linear-light IRLS per-channel gain + bias along the border band.
 * - Step 2: coarse-to-fine harmonic membrane cancelling residual local illumination differences along the seam.
 */
export function matchLightAndColorAtBorder(
  baseRgba: Uint8Array | Uint8ClampedArray,
  srcRgba: Uint8Array | Uint8ClampedArray,
  maskAlpha8: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  // Step 1: gather border pixels (mask in [12, 244], plus pixels adjacent to the transition).
  const srcR: number[] = [];
  const baseR: number[] = [];
  const srcG: number[] = [];
  const baseG: number[] = [];
  const srcB: number[] = [];
  const baseB: number[] = [];
  const sampleStride = Math.max(1, Math.floor(Math.max(width, height) / 256));

  for (let y = 1; y < height - 1; y += sampleStride) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += sampleStride) {
      const idx = row + x;
      const m = maskAlpha8[idx]!;
      const nearEdge = (m >= 10 && m <= 245)
        || (m > 245 && (maskAlpha8[idx - 1]! < 245 || maskAlpha8[idx + 1]! < 245 || maskAlpha8[idx - width]! < 245 || maskAlpha8[idx + width]! < 245));
      if (!nearEdge) continue;
      const p = idx * 4;
      if (srcRgba[p + 3]! < 245) continue;
      srcR.push(SRGB_TO_LINEAR[srcRgba[p]!]!);
      baseR.push(SRGB_TO_LINEAR[baseRgba[p]!]!);
      srcG.push(SRGB_TO_LINEAR[srcRgba[p + 1]!]!);
      baseG.push(SRGB_TO_LINEAR[baseRgba[p + 1]!]!);
      srcB.push(SRGB_TO_LINEAR[srcRgba[p + 2]!]!);
      baseB.push(SRGB_TO_LINEAR[baseRgba[p + 2]!]!);
    }
  }

  const mR = fitChannelGainBias(srcR, baseR);
  const mG = fitChannelGainBias(srcG, baseG);
  const mB = fitChannelGainBias(srcB, baseB);

  // Step 2: coarse harmonic residual membrane on a grid of at most 128 px per side.
  const maxGrid = 128;
  const gridScale = Math.min(1, maxGrid / Math.max(width, height));
  const gw = Math.max(8, Math.round(width * gridScale));
  const gh = Math.max(8, Math.round(height * gridScale));
  const gridN = gw * gh;
  const boundaryMask = new Uint8Array(gridN);
  const interiorMask = new Uint8Array(gridN);
  const sumR = new Float32Array(gridN);
  const sumG = new Float32Array(gridN);
  const sumB = new Float32Array(gridN);

  const cellW = width / gw;
  const cellH = height / gh;
  const maxResidual = 0.14; // Cap per-pixel residual so one stray moving edge never bleeds color inside.

  for (let gy = 0; gy < gh; gy += 1) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((gy + 1) * cellH)));
    for (let gx = 0; gx < gw; gx += 1) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((gx + 1) * cellW)));
      let mMin = 255;
      let mMax = 0;
      let dR = 0;
      let dG = 0;
      let dB = 0;
      let validN = 0;
      const stepY = Math.max(1, Math.floor((y1 - y0) / 3));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 3));
      for (let y = y0; y < y1; y += stepY) {
        const row = y * width;
        for (let x = x0; x < x1; x += stepX) {
          const idx = row + x;
          const m = maskAlpha8[idx]!;
          if (m < mMin) mMin = m;
          if (m > mMax) mMax = m;
          const p = idx * 4;
          if (srcRgba[p + 3]! < 245) continue;
          const sr = mR.gain * SRGB_TO_LINEAR[srcRgba[p]!]! + mR.bias;
          const sg = mG.gain * SRGB_TO_LINEAR[srcRgba[p + 1]!]! + mG.bias;
          const sb = mB.gain * SRGB_TO_LINEAR[srcRgba[p + 2]!]! + mB.bias;
          const dr = SRGB_TO_LINEAR[baseRgba[p]!]! - sr;
          const dg = SRGB_TO_LINEAR[baseRgba[p + 1]!]! - sg;
          const db = SRGB_TO_LINEAR[baseRgba[p + 2]!]! - sb;
          dR += Math.max(-maxResidual, Math.min(maxResidual, dr));
          dG += Math.max(-maxResidual, Math.min(maxResidual, dg));
          dB += Math.max(-maxResidual, Math.min(maxResidual, db));
          validN += 1;
        }
      }
      const gi = gy * gw + gx;
      if (mMax >= 128) interiorMask[gi] = 1;
      if (mMin < 245 && mMax > 10 && validN > 0) {
        boundaryMask[gi] = 1;
        sumR[gi] = dR / validN;
        sumG[gi] = dG / validN;
        sumB[gi] = dB / validN;
      }
    }
  }

  // Smooth the Dirichlet boundary values slightly along neighboring boundary cells to remove pixel-level noise.
  const smoothBoundary = (arr: Float32Array) => {
    const tmp = arr.slice();
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        const gi = gy * gw + gx;
        if (!boundaryMask[gi]) continue;
        let acc = tmp[gi]! * 2;
        let w = 2;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = gy + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = gx + dx;
            if (nx < 0 || nx >= gw) continue;
            const ni = ny * gw + nx;
            if (boundaryMask[ni]) { acc += tmp[ni]!; w += 1; }
          }
        }
        arr[gi] = acc / w;
      }
    }
  };

  let hasBoundary = false;
  for (let i = 0; i < gridN; i += 1) { if (boundaryMask[i]) { hasBoundary = true; break; } }
  if (hasBoundary) {
    smoothBoundary(sumR);
    smoothBoundary(sumG);
    smoothBoundary(sumB);
    solveHarmonicField(gw, gh, boundaryMask, interiorMask, sumR);
    solveHarmonicField(gw, gh, boundaryMask, interiorMask, sumG);
    solveHarmonicField(gw, gh, boundaryMask, interiorMask, sumB);
  }

  // Apply per-channel linear affine match + upsampled smooth harmonic residual across the patch.
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const gyF = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / height - 0.5));
    const y0 = Math.floor(gyF);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = gyF - y0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const p = idx * 4;
      const alpha = srcRgba[p + 3]!;
      if (alpha === 0) continue;
      let uR = 0;
      let uG = 0;
      let uB = 0;
      if (hasBoundary) {
        const gxF = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / width - 0.5));
        const x0 = Math.floor(gxF);
        const x1 = Math.min(gw - 1, x0 + 1);
        const tx = gxF - x0;
        const i00 = y0 * gw + x0;
        const i10 = y0 * gw + x1;
        const i01 = y1 * gw + x0;
        const i11 = y1 * gw + x1;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        uR = sumR[i00]! * w00 + sumR[i10]! * w10 + sumR[i01]! * w01 + sumR[i11]! * w11;
        uG = sumG[i00]! * w00 + sumG[i10]! * w10 + sumG[i01]! * w01 + sumG[i11]! * w11;
        uB = sumB[i00]! * w00 + sumB[i10]! * w10 + sumB[i01]! * w01 + sumB[i11]! * w11;
      }
      const rLin = mR.gain * SRGB_TO_LINEAR[srcRgba[p]!]! + mR.bias + uR;
      const gLin = mG.gain * SRGB_TO_LINEAR[srcRgba[p + 1]!]! + mG.bias + uG;
      const bLin = mB.gain * SRGB_TO_LINEAR[srcRgba[p + 2]!]! + mB.bias + uB;
      out[p] = linearToSrgbByte(rLin);
      out[p + 1] = linearToSrgbByte(gLin);
      out[p + 2] = linearToSrgbByte(bLin);
      out[p + 3] = alpha;
    }
  }
  return out;
}

/** Runs optimal seam finding, mask rasterization and border light/color matching for one patch. */
export function blendGroupPatch(
  baseRgba: Uint8Array | Uint8ClampedArray,
  srcRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  touchingEdges?: PatchEdgeTouch,
): SeamBlendResult {
  const seamRadii = findOptimalSeamRadii(baseRgba, srcRgba, width, height, cx, cy, radius, touchingEdges);
  const maskAlpha8 = buildSeamMask(srcRgba, width, height, cx, cy, seamRadii, radius, touchingEdges);
  const patchRgba = matchLightAndColorAtBorder(baseRgba, srcRgba, maskAlpha8, width, height);
  return { patchRgba, maskAlpha8, seamRadii };
}

/**
 * Linear-light alpha composite of a blended patch `(rx, ry, rw, rh)` onto `dstRgba` (`dstW x dstH`), matching the
 * editor's RGBA16F linear-light compositor for an accurate preview.
 */
export function compositePatchLinear(
  dstRgba: Uint8Array,
  dstW: number,
  dstH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  patchRgba: Uint8Array,
  maskAlpha8: Uint8Array,
): void {
  const xStart = Math.max(0, -rx);
  const yStart = Math.max(0, -ry);
  const xEnd = Math.min(rw, dstW - rx);
  const yEnd = Math.min(rh, dstH - ry);
  for (let py = yStart; py < yEnd; py += 1) {
    const dstRow = (ry + py) * dstW;
    const pRow = py * rw;
    for (let px = xStart; px < xEnd; px += 1) {
      const m = maskAlpha8[pRow + px]!;
      if (m === 0) continue;
      const sIdx = (pRow + px) * 4;
      const dIdx = (dstRow + rx + px) * 4;
      if (m === 255 && patchRgba[sIdx + 3]! === 255) {
        dstRgba[dIdx] = patchRgba[sIdx]!;
        dstRgba[dIdx + 1] = patchRgba[sIdx + 1]!;
        dstRgba[dIdx + 2] = patchRgba[sIdx + 2]!;
        dstRgba[dIdx + 3] = 255;
        continue;
      }
      const a = (m * patchRgba[sIdx + 3]!) * (1 / 65025);
      const inv = 1 - a;
      dstRgba[dIdx] = linearToSrgbByte(SRGB_TO_LINEAR[patchRgba[sIdx]!]! * a + SRGB_TO_LINEAR[dstRgba[dIdx]!]! * inv);
      dstRgba[dIdx + 1] = linearToSrgbByte(SRGB_TO_LINEAR[patchRgba[sIdx + 1]!]! * a + SRGB_TO_LINEAR[dstRgba[dIdx + 1]!]! * inv);
      dstRgba[dIdx + 2] = linearToSrgbByte(SRGB_TO_LINEAR[patchRgba[sIdx + 2]!]! * a + SRGB_TO_LINEAR[dstRgba[dIdx + 2]!]! * inv);
      dstRgba[dIdx + 3] = 255;
    }
  }
}
