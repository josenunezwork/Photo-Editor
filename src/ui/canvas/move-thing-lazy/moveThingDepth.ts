/**
 * Perspective scaling for moving an object along a ground plane that recedes away from the camera.
 *
 * In a pinhole camera with horizon row `horizonY`, an object resting on a flat ground plane has apparent size
 * proportional to `footY - horizonY`. When pulled toward the back (`nextFootY < footY`) it shrinks; pulled toward
 * the front (`nextFootY > footY`) it grows. When no receding ground is evident (e.g. a straight-down flat-lay),
 * scaling stays at 1.
 */

export interface DepthPhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface DepthHorizon {
  /** Whether the photo shows a ground plane receding from the camera (rather than a straight-down flat-lay). */
  readonly hasRecedingGround: boolean;
  /** Estimated horizon row in document pixels (may lie slightly above the top of the frame). */
  readonly horizonY: number;
  /** 0..1 confidence from converging perspective lines and/or ground-to-wall separation. */
  readonly confidence: number;
}

export interface DepthRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const ANALYSIS_EDGE = 240;
const MIN_SCALE = 0.25;
const MAX_SCALE = 2.5;

interface EdgePoint {
  readonly x: number;
  readonly y: number;
  /** Unit normal along the gradient (perpendicular to the edge line). */
  readonly nx: number;
  readonly ny: number;
  readonly mag: number;
}

/** Downsamples to a small luminance grid for fast (< 8 ms) gradient & horizon analysis. */
function smallLuma(photo: DepthPhoto): { width: number; height: number; luma: Float32Array; scale: number } {
  const long = Math.max(photo.width, photo.height);
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(1, long));
  const width = Math.max(8, Math.round(photo.width * scale));
  const height = Math.max(8, Math.round(photo.height * scale));
  const luma = new Float32Array(width * height);
  const { data } = photo;
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(photo.height - 1, Math.floor(((y + 0.5) * photo.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(photo.width - 1, Math.floor(((x + 0.5) * photo.width) / width));
      const p = (sy * photo.width + sx) * 4;
      luma[y * width + x] = (0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!) / 255;
    }
  }
  return { width, height, luma, scale };
}

/**
 * Estimates whether the ground recedes from the camera and where its horizon row lies, in document pixels.
 * Uses two complementary cues:
 *   1. Converging oblique straight edges (table edges, floor boards, shorelines, walls) voting for a vanishing row.
 *   2. A horizontal surface/background boundary above the object's foot (table back edge, baseboard, horizon)
 *      combined with vertical luminance/color stratification between upper and lower halves.
 */
export function estimateGroundHorizon(
  photo: DepthPhoto,
  docWidth: number,
  docHeight: number,
  objectFootY: number,
): DepthHorizon {
  if (!(photo.width >= 8 && photo.height >= 8 && docHeight > 0)) {
    return { hasRecedingGround: false, horizonY: 0, confidence: 0 };
  }
  const { width, height, luma } = smallLuma(photo);
  const footSmall = Math.max(2, Math.min(height - 1, (objectFootY / docHeight) * height));

  const oblique: EdgePoint[] = [];
  const thirdW = Math.max(2, Math.floor(width / 3));
  const rowThirdEnergy = [new Float32Array(height), new Float32Array(height), new Float32Array(height)] as const;
  const rowThirdMean = [new Float32Array(height), new Float32Array(height), new Float32Array(height)] as const;

  for (let y = 0; y < height; y += 1) {
    const sums = [0, 0, 0];
    const counts = [0, 0, 0];
    for (let x = 0; x < width; x += 1) {
      const t = Math.min(2, Math.floor(x / thirdW));
      sums[t] = sums[t]! + luma[y * width + x]!;
      counts[t] = counts[t]! + 1;
    }
    for (let t = 0; t < 3; t += 1) rowThirdMean[t]![y] = sums[t]! / Math.max(1, counts[t]!);
  }

  // Compute per-pixel gradients first so Cue 1 can verify that oblique edge points lie on genuine STRAIGHT lines
  // (walls, floor seams, table edges) rather than curved rims (plates, cups, fruit on an overhead flat-lay).
  const gxGrid = new Float32Array(width * height);
  const gyGrid = new Float32Array(width * height);
  const magGrid = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const hThird = [0, 0, 0];
    const hCount = [0, 0, 0];
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const t = Math.min(2, Math.floor(x / thirdW));
      hCount[t] = hCount[t]! + 1;
      const gx = (luma[i + 1 - width]! + 2 * luma[i + 1]! + luma[i + 1 + width]!)
        - (luma[i - 1 - width]! + 2 * luma[i - 1]! + luma[i - 1 + width]!);
      const gy = (luma[i - 1 + width]! + 2 * luma[i + width]! + luma[i + 1 + width]!)
        - (luma[i - 1 - width]! + 2 * luma[i - width]! + luma[i + 1 - width]!);
      const mag = Math.hypot(gx, gy);
      gxGrid[i] = gx; gyGrid[i] = gy; magGrid[i] = mag;
      if (mag < 0.22) continue;
      const absGx = Math.abs(gx);
      const absGy = Math.abs(gy);
      // Horizontal edge has vertical gradient (|gy| >> |gx|).
      if (absGy > 2.4 * absGx) hThird[t] = hThird[t]! + absGy;
    }
    for (let t = 0; t < 3; t += 1) rowThirdEnergy[t]![y] = hThird[t]! / Math.max(1, hCount[t]!);
  }

  for (let y = 5; y < height - 5; y += 1) {
    for (let x = 5; x < width - 5; x += 1) {
      const i = y * width + x;
      const mag = magGrid[i]!;
      if (mag < 0.35) continue;
      const gx = gxGrid[i]!, gy = gyGrid[i]!;
      const absGx = Math.abs(gx), absGy = Math.abs(gy);
      const ratio = absGx > 1e-4 ? absGy / absGx : 99;
      if (ratio < 0.25 || ratio > 4.0) continue;
      const nx = gx / mag, ny = gy / mag;
      // Tangent vector along the edge is (-ny, nx). Check +/-4 px along the tangent: a real straight perspective line
      // keeps the same edge normal along its run; a curved plate/cup rim turns away.
      const tx = -ny, ty = nx;
      let straight = true;
      for (const s of [-4, 4]) {
        const px = Math.round(x + tx * s), py = Math.round(y + ty * s);
        const j = py * width + px;
        const mj = magGrid[j]!;
        if (mj < 0.25 || (gxGrid[j]! * nx + gyGrid[j]! * ny) / mj < 0.965) {
          straight = false;
          break;
        }
      }
      if (straight) oblique.push({ x, y, nx, ny, mag });
    }
  }

  // Cue 1: Vanishing-row consensus from pairs of STRAIGHT oblique edges converging from opposite halves of the frame.
  const leftLean = oblique.filter((e) => e.nx * e.ny > 0 && e.x > width * 0.35);
  const rightLean = oblique.filter((e) => e.nx * e.ny < 0 && e.x < width * 0.65);
  const minBinY = -Math.round(height * 0.45);
  const maxBinY = Math.round(Math.min(height * 0.72, footSmall - height * 0.1));
  const binStep = Math.max(2, Math.round(height / 60));
  const binCount = maxBinY > minBinY ? Math.ceil((maxBinY - minBinY) / binStep) + 1 : 0;

  let bestVpY = 0;
  let vpConfidence = 0;
  if (binCount > 0 && leftLean.length >= 16 && rightLean.length >= 16) {
    const bins = new Float32Array(binCount);
    const stepL = Math.max(1, Math.floor(leftLean.length / 60));
    const stepR = Math.max(1, Math.floor(rightLean.length / 60));
    let totalWeight = 0;
    let validPairs = 0;
    for (let i = 0; i < leftLean.length; i += stepL) {
      const a = leftLean[i]!;
      const ca = a.nx * a.x + a.ny * a.y;
      for (let j = 0; j < rightLean.length; j += stepR) {
        const b = rightLean[j]!;
        const det = a.nx * b.ny - a.ny * b.nx;
        if (Math.abs(det) < 0.28) continue;
        const cb = b.nx * b.x + b.ny * b.y;
        const iy = (a.nx * cb - ca * b.nx) / det;
        const ix = (ca * b.ny - a.ny * cb) / det;
        // Vanishing point should lie reasonably within horizontal span (not wildly sideways) and above the foot.
        if (ix < -width * 0.4 || ix > width * 1.4 || iy < minBinY || iy > maxBinY) continue;
        const w = Math.min(2, a.mag * b.mag);
        const bin = Math.min(binCount - 1, Math.max(0, Math.floor((iy - minBinY) / binStep)));
        bins[bin] = bins[bin]! + w;
        if (bin > 0) bins[bin - 1] = bins[bin - 1]! + w * 0.5;
        if (bin + 1 < binCount) bins[bin + 1] = bins[bin + 1]! + w * 0.5;
        totalWeight += w;
        validPairs += 1;
      }
    }
    if (validPairs >= 40 && totalWeight > 0) {
      let peak = 0;
      let peakBin = 0;
      for (let k = 0; k < binCount; k += 1) {
        if (bins[k]! > peak) { peak = bins[k]!; peakBin = k; }
      }
      const share = peak / totalWeight;
      if (share >= 0.14 && peak >= 10) {
        bestVpY = minBinY + (peakBin + 0.5) * binStep;
        vpConfidence = Math.min(1, share * 3.5);
      }
    }
  }

  // Cue 2: A distinct horizontal horizon / wall-floor / table-back boundary spanning across the frame width above the foot,
  // standing clearly above background horizontal grain (rejects parallel wood planks on a flat-lay) and separating a
  // genuinely distinct upper zone (sky/wall) from the lower ground zone across at least two horizontal thirds.
  const searchTop = Math.max(2, Math.floor(height * 0.08));
  const searchBottom = Math.max(searchTop + 1, Math.min(Math.floor(height * 0.72), Math.floor(footSmall - height * 0.08)));
  const band = Math.max(6, Math.round(height * 0.1));
  let allRowEnergy = 0;
  for (let y = 1; y < height - 1; y += 1) {
    allRowEnergy += (rowThirdEnergy[0]![y]! + rowThirdEnergy[1]![y]! + rowThirdEnergy[2]![y]!) / 3;
  }
  const avgRowEnergy = allRowEnergy / Math.max(1, height - 2);
  let bestRow = -1;
  let bestRowScore = 0;

  for (let y = searchTop; y < searchBottom; y += 1) {
    let strongThirds = 0;
    let energySum = 0;
    const signedSteps: number[] = [];
    const globalSteps: number[] = [];
    for (let t = 0; t < 3; t += 1) {
      // Allow slight tilt (±2 rows) across thirds for a non-level horizon or angled table back.
      let localMax = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const yy = Math.max(1, Math.min(height - 2, y + dy));
        localMax = Math.max(localMax, rowThirdEnergy[t]![yy]!);
      }
      if (localMax >= Math.max(0.055, avgRowEnergy * 2.0)) strongThirds += 1;
      energySum += localMax;

      let above = 0, aboveN = 0, below = 0, belowN = 0;
      for (let k = Math.max(0, y - band); k < y; k += 1) { above += rowThirdMean[t]![k]!; aboveN += 1; }
      for (let k = y + 1; k <= Math.min(height - 1, y + band); k += 1) { below += rowThirdMean[t]![k]!; belowN += 1; }
      if (aboveN > 0 && belowN > 0) signedSteps.push(above / aboveN - below / belowN);

      let gAbove = 0, gBelow = 0;
      for (let k = 0; k < y; k += 1) gAbove += rowThirdMean[t]![k]!;
      for (let k = y + 1; k < height; k += 1) gBelow += rowThirdMean[t]![k]!;
      globalSteps.push(gAbove / Math.max(1, y) - gBelow / Math.max(1, height - 1 - y));
    }
    if (strongThirds < 2 || energySum / 3 < avgRowEnergy * 2.2 || signedSteps.length < 3) continue;
    // Require a clear brightness step with the SAME sign across at least 2 of the 3 thirds (both locally and globally).
    const pos = signedSteps.filter((s, i) => s > 0.07 && globalSteps[i]! > 0.04).length;
    const neg = signedSteps.filter((s, i) => s < -0.07 && globalSteps[i]! < -0.04).length;
    const oppositePos = signedSteps.some((s) => s < -0.05);
    const oppositeNeg = signedSteps.some((s) => s > 0.05);
    const consistentStep = (pos >= 2 && !oppositePos) || (neg >= 2 && !oppositeNeg);
    if (!consistentStep) continue;

    const meanStep = Math.abs(signedSteps[0]! + signedSteps[1]! + signedSteps[2]!) / 3;
    const spanBonus = strongThirds === 3 ? 1.5 : 1.0;
    const score = (energySum / 3) * (1 + meanStep * 6) * spanBonus;
    if (score > bestRowScore) { bestRowScore = score; bestRow = y; }
  }

  if (vpConfidence >= 0.55) {
    const horizonSmall = bestRow >= 0 && Math.abs(bestRow - bestVpY) < height * 0.2
      ? 0.65 * bestVpY + 0.35 * bestRow
      : bestVpY;
    return {
      hasRecedingGround: true,
      horizonY: (horizonSmall / height) * docHeight,
      confidence: vpConfidence,
    };
  }

  if (bestRow >= 0 && bestRowScore >= 0.22) {
    const adjustedSmall = bestRow > height * 0.4 ? bestRow - height * 0.1 : bestRow;
    return {
      hasRecedingGround: true,
      horizonY: (adjustedSmall / height) * docHeight,
      confidence: Math.min(0.85, bestRowScore * 2.0),
    };
  }

  return { hasRecedingGround: false, horizonY: 0, confidence: 0 };
}

/**
 * Scale factor for moving an object whose foot starts at `footY` to `nextFootY`.
 * Returns `1` when depth scaling is off, when the photo has no receding ground, or when the foot starts above the horizon.
 */
export function depthScaleForMove(
  footY: number,
  nextFootY: number,
  horizon: DepthHorizon,
  enabled: boolean,
): number {
  if (!enabled || !horizon.hasRecedingGround) return 1;
  const baseDepth = footY - horizon.horizonY;
  if (!(baseDepth > 8)) return 1;
  const nextDepth = Math.max(baseDepth * MIN_SCALE, nextFootY - horizon.horizonY);
  const raw = nextDepth / baseDepth;
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, raw));
}

/**
 * Computes the destination rectangle of a sprite box `(x, y, w, h)` when translated by `(dx, dy)` and scaled by `scale`
 * around the object's foot anchor `(footX, footY)` (in document pixels).
 */
export function placedBoxForScale(
  box: DepthRect,
  footX: number,
  footY: number,
  dx: number,
  dy: number,
  scale: number,
): DepthRect {
  const anchorX = footX + dx;
  const anchorY = footY + dy;
  return {
    x: anchorX + (box.x - footX) * scale,
    y: anchorY + (box.y - footY) * scale,
    w: Math.max(1, box.w * scale),
    h: Math.max(1, box.h * scale),
  };
}
