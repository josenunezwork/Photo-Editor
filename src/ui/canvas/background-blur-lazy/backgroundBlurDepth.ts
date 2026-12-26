/**
 * Ground-plane detection and depth-map estimation for Background Blur.
 *
 * Without a depth neural network, we infer optical inverse depth (`invZ`) from:
 *   1. The subject cutout matte (where the main thing stands and whether it is cropped at the bottom).
 *   2. Geodesic ground-surface continuity starting from the band around the subject's base.
 *   3. Vertical upright-surface propagation: walls, buildings, trees and railings standing on the
 *      ground inherit the depth of the row where they meet the ground instead of blurring more
 *      toward the top of the frame.
 *   4. Foreground recession below the ground line: ground closer to the camera softens gently.
 *
 * Optical inverse depth scale (`invZ`):
 *   - `0.0`  = far background / horizon (infinity)
 *   - `1.0`  = subject plane and ground contact line (`groundY`)
 *   - `1.55` = nearest foreground at the bottom edge of the frame
 *
 * Thin-lens Circle of Confusion is proportional to `|invZ - invZ_focus|`, so on a flat receding
 * ground plane `invZ` is linear in image row `y`.
 */

export interface BackgroundBlurParams {
  /** Lens opening 0..1 (0 = sharp f/11, 0.68 = f/2.2 default, 1 = wide-open f/1.4). */
  readonly aperture: number;
  /** Focus plane 0..1 (0 = foreground, 0.35 = subject [default], 1 = far background). */
  readonly focus: number;
  /** Ground contact row as a fraction of photo height (0 = top, 1 = bottom). */
  readonly groundY: number;
  /** False for head-and-shoulders or plain-wall scenes where background blurs evenly. */
  readonly hasGround: boolean;
}

export interface SceneGroundEstimate {
  readonly hasGround: boolean;
  readonly groundY: number;
  readonly horizonY: number;
  readonly reason: 'standing' | 'bottom-cropped' | 'plain-backdrop' | 'no-subject';
}

export interface DepthMapField {
  readonly width: number;
  readonly height: number;
  /** Normalized optical inverse depth in `[0, MAX_INV_Z]`. */
  readonly invZ: Float32Array;
  /** Same field packed into `0..255` (`invZ / MAX_INV_Z * 255`) for hardware-filtered R8 textures. */
  readonly packed: Uint8Array;
  readonly horizonY: number;
}

export const MAX_INV_Z = 1.6;
export const FOREGROUND_EXTRA_INV_Z = 0.44;
export const SUBJECT_FOCUS_DEFAULT = 0.35;
export const DEFAULT_APERTURE = 0.68;

/** Working grid width for fast (< 5 ms) ground analysis and depth propagation. */
const ANALYSIS_WIDTH = 192;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Maps slider `aperture` (0..1) to an intuitive f-number from f/11 (closed) to f/1.4 (wide open). */
export function apertureToFStop(aperture: number): number {
  const a = clamp(aperture, 0, 1);
  return 11 * Math.pow(1.4 / 11, Math.pow(a, 0.78));
}

export function formatApertureReadout(aperture: number): string {
  if (aperture <= 0.01) return 'Off';
  const f = apertureToFStop(aperture);
  return f >= 10 ? `f/${Math.round(f).toString()}` : `f/${f.toFixed(1)}`;
}

/** Maximum bokeh disc radius in pixels for `|invZ - focusInvZ| = 1.0`. Scales with photo size. */
export function apertureToMaxRadiusPx(aperture: number, width: number, height: number): number {
  const a = clamp(aperture, 0, 1);
  if (a <= 0.005) return 0;
  return Math.pow(a, 1.32) * 0.024 * Math.max(width, height);
}

/** Maps the Focus slider (0..1, default 0.35 on subject) to target optical inverse depth `invZ`. */
export function focusToInvZ(focus: number, hasGround: boolean): number {
  const f = clamp(focus, 0, 1);
  if (f <= SUBJECT_FOCUS_DEFAULT) {
    if (!hasGround) return 1.0;
    const t = (SUBJECT_FOCUS_DEFAULT - f) / SUBJECT_FOCUS_DEFAULT;
    return 1.0 + FOREGROUND_EXTRA_INV_Z * t;
  }
  const t = (f - SUBJECT_FOCUS_DEFAULT) / (1 - SUBJECT_FOCUS_DEFAULT);
  return 1.0 - t;
}

export function formatFocusReadout(focus: number, hasGround: boolean): string {
  if (Math.abs(focus - SUBJECT_FOCUS_DEFAULT) <= 0.035) return 'Subject';
  if (focus < SUBJECT_FOCUS_DEFAULT) return hasGround ? 'Foreground' : 'Subject';
  if (focus >= 0.82) return 'Background';
  return 'Midground';
}

/** Perceptual YCbCr-like triple in `[0, 1]` for fast color distances. */
interface CoarseScene {
  readonly w: number;
  readonly h: number;
  readonly lum: Float32Array;
  readonly cb: Float32Array;
  readonly cr: Float32Array;
  readonly matte: Float32Array;
}

function downsampleScene(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Float32Array | Uint8Array | null,
  width: number,
  height: number,
): CoarseScene {
  const scale = Math.min(1, ANALYSIS_WIDTH / Math.max(1, width));
  const w = Math.max(8, Math.round(width * scale));
  const h = Math.max(8, Math.round(height * scale));
  const n = w * h;
  const lum = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  const outM = new Float32Array(n);
  const counts = new Uint32Array(n);
  const isByteMatte = matte instanceof Uint8Array;
  const matteScale = isByteMatte ? 1 / 255 : 1;

  // Stride sampling for very large photos so analysis always finishes in < 3 ms even at 24 MP.
  const stepX = Math.max(1, Math.floor(width / (w * 2)));
  const stepY = Math.max(1, Math.floor(height / (h * 2)));

  for (let y = 0; y < height; y += stepY) {
    const gy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / height));
    const rowOff = gy * w;
    for (let x = 0; x < width; x += stepX) {
      const gx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / width));
      const idx = rowOff + gx;
      const p = (y * width + x) * 4;
      const r = rgba[p]! / 255;
      const g = rgba[p + 1]! / 255;
      const b = rgba[p + 2]! / 255;
      lum[idx]! += 0.299 * r + 0.587 * g + 0.114 * b;
      cb[idx]! += (b - (0.299 * r + 0.587 * g + 0.114 * b)) * 0.564 + 0.5;
      cr[idx]! += (r - (0.299 * r + 0.587 * g + 0.114 * b)) * 0.713 + 0.5;
      if (matte) outM[idx]! += matte[y * width + x]! * matteScale;
      counts[idx]! += 1;
    }
  }

  for (let i = 0; i < n; i += 1) {
    const c = Math.max(1, counts[i]!);
    lum[i]! /= c;
    cb[i]! /= c;
    cr[i]! /= c;
    outM[i]! /= c;
  }
  return { w, h, lum, cb, cr, matte: outM };
}

function colorDist(
  lum: Float32Array,
  cb: Float32Array,
  cr: Float32Array,
  i: number,
  j: number,
): number {
  const dl = (lum[i]! - lum[j]!) * 1.15;
  const db = (cb[i]! - cb[j]!) * 1.45;
  const dr = (cr[i]! - cr[j]!) * 1.45;
  return Math.sqrt(dl * dl + db * db + dr * dr);
}

function boxSmoothChannel(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      let c = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k += 1) { s += src[row + k]!; c += 1; }
      tmp[row + x] = s / c;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      let c = 0;
      for (let k = y0; k <= y1; k += 1) { s += tmp[k * w + x]!; c += 1; }
      dst[y * w + x] = s / c;
    }
  }
  return dst;
}

/**
 * Inspects the subject matte and background appearance to determine:
 *  - Whether a visible ground plane exists (`hasGround`),
 *  - Where the subject touches the ground (`groundY`),
 *  - An initial perspective horizon (`horizonY`).
 */
export function detectSceneGround(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Float32Array | Uint8Array | null,
  width: number,
  height: number,
): SceneGroundEstimate {
  const scene = downsampleScene(rgba, matte, width, height);
  const { w, h, lum, cb, cr, matte: m } = scene;
  const n = w * h;

  if (!matte) {
    return { hasGround: true, groundY: 0.72, horizonY: 0.28, reason: 'no-subject' };
  }

  let subjCount = 0;
  let minX = w;
  let maxX = -1;
  let maxY = -1;
  const colBottom = new Int32Array(w).fill(-1);
  let bottomEdgeCols = 0;
  const bottomStripStart = Math.max(0, h - Math.max(2, Math.round(h * 0.025)));

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (m[row + x]! >= 0.45) {
        subjCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (y > colBottom[x]!) colBottom[x] = y;
      }
    }
  }

  const subjShare = subjCount / n;
  if (subjShare < 0.004 || subjShare > 0.94 || maxX < minX) {
    return { hasGround: true, groundY: 0.72, horizonY: 0.28, reason: 'no-subject' };
  }

  for (let x = minX; x <= maxX; x += 1) {
    if (colBottom[x]! >= bottomStripStart) bottomEdgeCols += 1;
  }

  const subjWidth = Math.max(1, maxX - minX + 1);
  const bottomTouchRatio = bottomEdgeCols / subjWidth;
  const bottomFrameRatio = bottomEdgeCols / w;

  // Head-and-shoulders or lower-body crop touching the bottom frame edge: no visible ground.
  if (maxY >= h - 2 && (bottomTouchRatio >= 0.28 || bottomFrameRatio >= 0.16)) {
    return { hasGround: false, groundY: 0.85, horizonY: 0.3, reason: 'bottom-cropped' };
  }

  // Collect per-column bottom rows and take 92nd percentile to land on feet/base while ignoring specks.
  const bottoms: number[] = [];
  for (let x = minX; x <= maxX; x += 1) {
    if (colBottom[x]! >= 0) bottoms.push(colBottom[x]!);
  }
  bottoms.sort((a, b) => a - b);
  const p92 = bottoms[Math.min(bottoms.length - 1, Math.floor(bottoms.length * 0.92))] ?? maxY;
  const groundY = clamp((p92 + 0.5) / h, 0.25, 0.95);

  // Check if the background is a plain uniform wall/sweep (no depth planes or ground texture).
  let bgCount = 0;
  let sumL = 0;
  let sumL2 = 0;
  let sumCb = 0;
  let sumCr = 0;
  let sumCb2 = 0;
  let sumCr2 = 0;
  let gradSum = 0;
  let gradCount = 0;
  let upperCount = 0;
  let upperL = 0;
  let upperCb = 0;
  let upperCr = 0;
  let lowerCount = 0;
  let lowerL = 0;
  let lowerCb = 0;
  let lowerCr = 0;
  const splitRow = Math.min(h - 2, Math.max(2, Math.round(groundY * h)));

  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = row + x;
      if (m[i]! >= 0.15) continue;
      const l = lum[i]!;
      const b = cb[i]!;
      const r = cr[i]!;
      bgCount += 1;
      sumL += l;
      sumL2 += l * l;
      sumCb += b;
      sumCb2 += b * b;
      sumCr += r;
      sumCr2 += r * r;

      if (m[i - 1]! < 0.15 && m[i + 1]! < 0.15 && m[i - w]! < 0.15 && m[i + w]! < 0.15) {
        const gx = Math.abs(lum[i + 1]! - lum[i - 1]!);
        const gy = Math.abs(lum[i + w]! - lum[i - w]!);
        gradSum += gx + gy;
        gradCount += 1;
      }

      if (y < splitRow - Math.round(h * 0.08)) {
        upperCount += 1;
        upperL += l;
        upperCb += b;
        upperCr += r;
      } else if (y >= splitRow) {
        lowerCount += 1;
        lowerL += l;
        lowerCb += b;
        lowerCr += r;
      }
    }
  }

  if (bgCount > 32) {
    const meanL = sumL / bgCount;
    const meanCb = sumCb / bgCount;
    const meanCr = sumCr / bgCount;
    const varL = Math.max(0, sumL2 / bgCount - meanL * meanL);
    const varCb = Math.max(0, sumCb2 / bgCount - meanCb * meanCb);
    const varCr = Math.max(0, sumCr2 / bgCount - meanCr * meanCr);
    const bgColorStd = Math.sqrt(varL + varCb + varCr);
    const bgGradMean = gradCount > 0 ? gradSum / gradCount : 0;
    const upperLowerDiff = upperCount > 16 && lowerCount > 16
      ? Math.hypot(
        upperL / upperCount - lowerL / lowerCount,
        (upperCb / upperCount - lowerCb / lowerCount) * 1.4,
        (upperCr / upperCount - lowerCr / lowerCount) * 1.4,
      )
      : 0;

    if (bgColorStd < 0.062 && upperLowerDiff < 0.072 && bgGradMean < 0.015) {
      return { hasGround: false, groundY, horizonY: clamp(groundY - 0.35, 0.1, 0.5), reason: 'plain-backdrop' };
    }
  }

  const field = buildDepthMapFromScene(scene, groundY, true);
  return { hasGround: true, groundY, horizonY: field.horizonY, reason: 'standing' };
}

/**
 * Builds the smooth optical inverse-depth map `invZ(x, y)` for a photo + matte + ground line.
 * Fast (< 5 ms on any photo size) so dragging the ground line updates live at 60 FPS.
 */
export function buildDepthMap(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Float32Array | Uint8Array | null,
  width: number,
  height: number,
  groundY: number,
  hasGround: boolean,
): DepthMapField {
  const scene = downsampleScene(rgba, matte, width, height);
  return buildDepthMapFromScene(scene, groundY, hasGround);
}

function buildDepthMapFromScene(
  scene: CoarseScene,
  groundYInput: number,
  hasGround: boolean,
): DepthMapField {
  const { w, h, lum, cb, cr, matte: m } = scene;
  const n = w * h;
  const invZ = new Float32Array(n);
  const packed = new Uint8Array(n);

  if (!hasGround) {
    // No ground plane: background is uniformly at far depth (invZ = 0).
    return { width: w, height: h, invZ, packed, horizonY: 0.25 };
  }

  const groundY = clamp(groundYInput, 0.18, 0.96);
  const groundRow = clamp(Math.round(groundY * h), 2, h - 1);

  // Lightly smoothed colors keep textures (asphalt, sand, concrete, brick, leaves) coherent.
  const sLum = boxSmoothChannel(lum, w, h, 1);
  const sCb = boxSmoothChannel(cb, w, h, 1);
  const sCr = boxSmoothChannel(cr, w, h, 1);

  // 1. Ground seed band right around `groundRow` (outside the subject).
  const bandTop = Math.max(0, groundRow - Math.max(2, Math.round(h * 0.03)));
  const bandBot = Math.min(h - 1, groundRow + Math.max(3, Math.round(h * 0.1)));
  const colL = new Float32Array(w);
  const colB = new Float32Array(w);
  const colR = new Float32Array(w);
  const colW = new Float32Array(w);
  let globalL = 0;
  let globalB = 0;
  let globalR = 0;
  let globalW = 0;
  let floorRoughSum = 0;
  let floorRoughCount = 0;

  for (let y = bandTop; y <= bandBot; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (m[i]! >= 0.25) continue;
      colL[x]! += sLum[i]!;
      colB[x]! += sCb[i]!;
      colR[x]! += sCr[i]!;
      colW[x]! += 1;
      globalL += sLum[i]!;
      globalB += sCb[i]!;
      globalR += sCr[i]!;
      globalW += 1;
      if (x > 0 && y > 0 && m[i - 1]! < 0.25 && m[i - w]! < 0.25) {
        floorRoughSum += colorDist(sLum, sCb, sCr, i, i - 1) + colorDist(sLum, sCb, sCr, i, i - w);
        floorRoughCount += 2;
      }
    }
  }

  if (globalW > 0) {
    globalL /= globalW;
    globalB /= globalW;
    globalR /= globalW;
  } else {
    globalL = 0.5;
    globalB = 0.5;
    globalR = 0.5;
  }
  const floorRough = floorRoughCount > 0 ? floorRoughSum / floorRoughCount : 0.04;

  // Smooth the horizontal ground-color reference so beaches (sand + water) and varied floors adapt across x.
  const refL = new Float32Array(w);
  const refB = new Float32Array(w);
  const refR = new Float32Array(w);
  const colRad = Math.max(8, Math.round(w * 0.14));
  for (let x = 0; x < w; x += 1) {
    let sl = 0;
    let sb = 0;
    let sr = 0;
    let sw = 0;
    const x0 = Math.max(0, x - colRad);
    const x1 = Math.min(w - 1, x + colRad);
    for (let k = x0; k <= x1; k += 1) {
      if (colW[k]! > 0) {
        const wt = Math.exp(-Math.pow((k - x) / (colRad * 0.6), 2)) * colW[k]!;
        sl += (colL[k]! / colW[k]!) * wt;
        sb += (colB[k]! / colW[k]!) * wt;
        sr += (colR[k]! / colW[k]!) * wt;
        sw += wt;
      }
    }
    if (sw > 0) {
      refL[x] = sl / sw;
      refB[x] = sb / sw;
      refR[x] = sr / sw;
    } else {
      refL[x] = globalL;
      refB[x] = globalB;
      refR[x] = globalR;
    }
  }

  // 2. Geodesic ground-surface distance starting from the ground seed band (sweeping upward & sideways).
  const dist = new Float32Array(n).fill(1e6);
  for (let y = bandTop; y <= Math.min(h - 1, groundRow + 2); y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (m[row + x]! < 0.25) dist[row + x] = 0;
    }
  }
  // If the band was fully covered by a wide subject, seed edges at groundRow.
  if (globalW === 0) {
    for (let x = 0; x < w; x += 1) dist[groundRow * w + x] = 0;
  }

  const stepCost = (from: number, to: number, vertical: boolean): number => {
    const subjPenalty = m[to]! >= 0.4 ? 1.5 : 0;
    const edge = colorDist(sLum, sCb, sCr, from, to);
    const toX = to % w;
    const dl = (sLum[to]! - refL[toX]!) * 1.15;
    const db = (sCb[to]! - refB[toX]!) * 1.45;
    const dr = (sCr[to]! - refR[toX]!) * 1.45;
    const drift = Math.sqrt(dl * dl + db * db + dr * dr);
    // Horizontal boundaries (floor->wall, curb, railing, table edge) resist upward ground growth.
    const vBoost = vertical ? 1.85 : 0.9;
    return 0.004 + subjPenalty + edge * vBoost + Math.max(0, drift - 0.1) * 0.14;
  };

  // Three fast relaxation passes (bottom-to-top + left-right + top-down) approximate exact geodesic distance.
  for (let pass = 0; pass < 3; pass += 1) {
    for (let y = groundRow; y >= 0; y -= 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        let best = dist[i]!;
        if (y + 1 < h) best = Math.min(best, dist[i + w]! + stepCost(i + w, i, true));
        if (x > 0) best = Math.min(best, dist[i - 1]! + stepCost(i - 1, i, false));
        if (y + 1 < h && x > 0) best = Math.min(best, dist[i + w - 1]! + stepCost(i + w - 1, i, true) * 1.12);
        if (y + 1 < h && x + 1 < w) best = Math.min(best, dist[i + w + 1]! + stepCost(i + w + 1, i, true) * 1.12);
        dist[i] = best;
      }
      for (let x = w - 2; x >= 0; x -= 1) {
        const i = row + x;
        const cand = dist[i + 1]! + stepCost(i + 1, i, false);
        if (cand < dist[i]!) dist[i] = cand;
      }
    }
  }

  // Convert geodesic distance to smooth ground-plane probability pGround in [0, 1].
  const groundSigma = clamp(0.24 + floorRough * 2.4, 0.26, 0.56);
  const pGround = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (y >= groundRow) {
        pGround[i] = 1;
      } else {
        const d = dist[i]! / groundSigma;
        pGround[i] = Math.exp(-d * d);
      }
    }
  }

  // 3. Estimate horizon row: highest row where meaningful ground plane still reaches.
  let highestGroundRow = Math.round(groundRow * 0.45);
  for (let y = 0; y < groundRow; y += 1) {
    const row = y * w;
    let sumP = 0;
    let countBg = 0;
    for (let x = 0; x < w; x += 1) {
      if (m[row + x]! < 0.35) {
        sumP += pGround[row + x]!;
        countBg += 1;
      }
    }
    if (countBg > 0 && sumP / countBg >= 0.24) {
      highestGroundRow = y;
      break;
    }
  }
  const maxHorizon = Math.max(0.04, groundY - 0.2);
  const horizonY = clamp((highestGroundRow + 0.5) / h - 0.03, 0.04, maxHorizon);

  // 4. Per-column ground contact row: where the receding ground plane ends and upright structures
  //    (walls, trees, buildings, railings) begin. Interpolating across columns occluded by the subject
  //    ensures background directly above the subject's head inherits the wall/horizon contact behind it
  //    rather than the subject's feet.
  const groundContactY = new Float32Array(w).fill(-1);
  for (let x = 0; x < w; x += 1) {
    let highest = -1;
    for (let y = groundRow; y >= 0; y -= 1) {
      const i = y * w + x;
      if (m[i]! >= 0.42) continue;
      if (pGround[i]! >= 0.48) highest = y;
    }
    if (highest >= 0) {
      groundContactY[x] = (highest + 0.5) / h;
    }
  }

  // Horizontally interpolate occluded columns (e.g. directly behind a standing person).
  for (let x = 0; x < w; x += 1) {
    if (groundContactY[x]! >= 0) continue;
    let leftX = x - 1;
    while (leftX >= 0 && groundContactY[leftX]! < 0) leftX -= 1;
    let rightX = x + 1;
    while (rightX < w && groundContactY[rightX]! < 0) rightX += 1;
    if (leftX >= 0 && rightX < w) {
      const t = (x - leftX) / (rightX - leftX);
      groundContactY[x] = groundContactY[leftX]! * (1 - t) + groundContactY[rightX]! * t;
    } else if (leftX >= 0) {
      groundContactY[x] = groundContactY[leftX]!;
    } else if (rightX < w) {
      groundContactY[x] = groundContactY[rightX]!;
    } else {
      groundContactY[x] = groundY;
    }
  }

  // Light 1D smooth on the ground-to-upright contact line so walls & treelines never streak vertically.
  const smoothContactY = new Float32Array(w);
  const contactRad = Math.max(3, Math.round(w * 0.03));
  for (let x = 0; x < w; x += 1) {
    let acc = 0;
    let wsum = 0;
    const x0 = Math.max(0, x - contactRad);
    const x1 = Math.min(w - 1, x + contactRad);
    for (let k = x0; k <= x1; k += 1) {
      const wt = 1 - Math.abs(k - x) / (contactRad + 1);
      acc += groundContactY[k]! * wt;
      wsum += wt;
    }
    smoothContactY[x] = clamp(acc / Math.max(1e-5, wsum), horizonY, groundY);
  }

  // 4b. Top-down geodesic sky / open far-backdrop detection above the horizon.
  //     This lets sky above trees, roofs and railings soften into full far-distance blur while
  //     textured brick walls and leafy trees stay pinned to their ground contact row from base to top.
  const skyDist = new Float32Array(n).fill(1e6);
  const skyLimitRow = Math.min(groundRow, Math.max(2, Math.round((horizonY + (groundY - horizonY) * 0.55) * h)));
  for (let x = 0; x < w; x += 1) {
    const i = x;
    if (m[i]! >= 0.35 || pGround[i]! >= 0.48) continue;
    const localGrad = (x > 0 ? colorDist(sLum, sCb, sCr, i, i - 1) : 0)
      + (x + 1 < w ? colorDist(sLum, sCb, sCr, i, i + 1) : 0)
      + (h > 1 ? colorDist(sLum, sCb, sCr, i, i + w) : 0);
    // Open sky or smooth distant backdrop at the top edge has low local edge energy.
    if (localGrad < 0.16) skyDist[i] = 0;
  }

  const skyStepCost = (from: number, to: number): number => {
    const subjPenalty = m[to]! >= 0.4 ? 1.5 : 0;
    const groundPenalty = pGround[to]! >= 0.45 ? 1.5 : 0;
    const edge = colorDist(sLum, sCb, sCr, from, to);
    return 0.002 + subjPenalty + groundPenalty + edge * 2.4;
  };

  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < skyLimitRow; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        let best = skyDist[i]!;
        if (y > 0) best = Math.min(best, skyDist[i - w]! + skyStepCost(i - w, i));
        if (x > 0) best = Math.min(best, skyDist[i - 1]! + skyStepCost(i - 1, i));
        if (y > 0 && x > 0) best = Math.min(best, skyDist[i - w - 1]! + skyStepCost(i - w - 1, i) * 1.15);
        if (y > 0 && x + 1 < w) best = Math.min(best, skyDist[i - w + 1]! + skyStepCost(i - w + 1, i) * 1.15);
        skyDist[i] = best;
      }
      for (let x = w - 2; x >= 0; x -= 1) {
        const i = row + x;
        const cand = skyDist[i + 1]! + skyStepCost(i + 1, i);
        if (cand < skyDist[i]!) skyDist[i] = cand;
      }
    }
  }

  const effY = new Float32Array(n);
  for (let y = groundRow; y < h; y += 1) {
    const yNorm = (y + 0.5) / h;
    effY.fill(yNorm, y * w, (y + 1) * w);
  }

  for (let y = groundRow - 1; y >= 0; y -= 1) {
    const yNorm = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (m[i]! >= 0.45) {
        effY[i] = yNorm;
        continue;
      }
      const pg = pGround[i]!;
      const contactY = Math.max(yNorm, smoothContactY[x]!);
      // On the ground plane: depth recedes linearly with yNorm.
      // Above the ground: upright surfaces stand at contactY unless connected to open sky above.
      const skyTerm = y < skyLimitRow ? Math.exp(-Math.pow(skyDist[i]! / 0.22, 2)) : 0;
      const uprightOrSkyY = contactY * (1 - skyTerm) + Math.min(yNorm, horizonY) * skyTerm;
      effY[i] = clamp(pg * yNorm + (1 - pg) * uprightOrSkyY, horizonY, groundY);
    }
  }

  // 5. Fill effective background depth cleanly across the subject silhouette (horizontal interpolation)
  //    so background gathering near the subject outline never sees a depth hole.
  for (let y = 0; y < groundRow; y += 1) {
    const row = y * w;
    let x = 0;
    while (x < w) {
      if (m[row + x]! < 0.45) { x += 1; continue; }
      const start = x;
      while (x < w && m[row + x]! >= 0.45) x += 1;
      const end = x - 1;
      const hasLeft = start > 0;
      const hasRight = end < w - 1;
      const leftVal = hasLeft ? effY[row + start - 1]! : (hasRight ? effY[row + end + 1]! : (y + 0.5) / h);
      const rightVal = hasRight ? effY[row + end + 1]! : leftVal;
      const span = Math.max(1, end - start + 2);
      for (let k = start; k <= end; k += 1) {
        const t = (k - start + 1) / span;
        effY[row + k] = leftVal * (1 - t) + rightVal * t;
      }
    }
  }

  // 6. Edge-preserving joint bilateral smooth on `effY` above the ground line so upright regions
  //    never exhibit vertical column streaks while crisp transitions stay clean.
  const smoothEffY = new Float32Array(effY);
  const rad = 3;
  const inv2Spatial = 1 / (2 * 2.2 * 2.2);
  const inv2Color = 1 / (2 * 0.16 * 0.16);

  for (let pass = 0; pass < 2; pass += 1) {
    const src = pass === 0 ? effY : smoothEffY;
    const dst = pass === 0 ? smoothEffY : effY;
    for (let y = 0; y < groundRow; y += 1) {
      const row = y * w;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(groundRow, y + rad);
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(w - 1, x + rad);
        const inSubj = m[i]! >= 0.45;
        let acc = 0;
        let wsum = 0;
        for (let ny = y0; ny <= y1; ny += 1) {
          const dy = ny - y;
          const nrow = ny * w;
          for (let nx = x0; nx <= x1; nx += 1) {
            const j = nrow + nx;
            const dx = nx - x;
            const sp = Math.exp(-(dx * dx + dy * dy) * inv2Spatial);
            const c = inSubj ? 1 : Math.exp(-Math.pow(colorDist(sLum, sCb, sCr, i, j), 2) * inv2Color);
            const wt = sp * c;
            acc += src[j]! * wt;
            wsum += wt;
          }
        }
        dst[i] = wsum > 1e-6 ? acc / wsum : src[i]!;
      }
    }
  }

  // 7. Convert effective ground-contact row `effY` into optical inverse depth `invZ`.
  const denomBack = Math.max(0.18, groundY - horizonY);
  const denomFront = Math.max(0.16, 1 - groundY);

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const yNorm = (y + 0.5) / h;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      let z: number;
      if (yNorm <= groundY) {
        z = clamp((effY[i]! - horizonY) / denomBack, 0, 1);
      } else {
        // Foreground in front of the ground contact line softens gently toward the camera.
        const fgFrac = clamp((yNorm - groundY) / denomFront, 0, 1);
        z = 1 + FOREGROUND_EXTRA_INV_Z * fgFrac;
      }
      invZ[i] = z;
      packed[i] = clamp(Math.round((z / MAX_INV_Z) * 255), 0, 255);
    }
  }

  return { width: w, height: h, invZ, packed, horizonY };
}
