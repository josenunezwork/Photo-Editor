/**
 * Regional portrait retouching kernels for Filter ▸ Touch Up Portrait:
 *
 * - Under the eyes: lifts broad under-eye shadow toward the person's own adjacent cheek skin
 *   using GIMP/Compositor Dodge and Smooth Skin's frequency separation so pores and folds stay.
 * - Teeth: click-seeded Oklab tooth region finder (rejects warm skin/lip/wall clicks); reduces
 *   yellow and gently lifts lightness, strictly capped so teeth are never whiter than eye whites.
 * - Eyes: click-seeded local iris & sclera measurement (no face finder); clarifies the iris ring
 *   and cleans sclera redness/dullness, with automatic flash red-eye cleanup via `removeRedEyeRegion`.
 *   Never adds artificial light/catchlights and never enlarges or reshapes eyes.
 */
import { SMOOTH_SKIN_DARK_LIMIT, SMOOTH_SKIN_EPS } from '@/engine/ops/smoothSkin';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { removeRedEyeRegion } from '@/tools/paint/redEye';

import {
  clamp01,
  dodgeBurnTransfer,
  gaussianBlurApprox,
  linearToSrgb8,
  oklabToLinearRgb,
  skinRedness,
  smoothstep,
  srgb8ToOklab,
} from './portraitColor';
import { oklabSkinScore, type PortraitImage } from './portraitSkin';
import {
  type MeasuredEye,
  type PortraitClickMark,
  type PortraitPatch,
  type PortraitPoint,
  type PortraitRegionOffset,
  type UnderEyeStroke,
} from './touchUpPortraitProtocol';

export type { MeasuredEye, PortraitClickMark, PortraitPoint, UnderEyeStroke };

export interface MeasuredTeeth {
  readonly patch: PortraitPatch | null;
  /** Number of matched tooth pixels (0 when click did not land on teeth). */
  readonly foundPixels: number;
  /** Number of user clicks rejected as non-tooth pixels (e.g. skin or lips). */
  readonly rejectedClicks: number;
  /** Effective Oklab lightness ceiling enforced on teeth. */
  readonly ceilingL: number;
}

/** Squared distance from point (px, py) to segment (ax, ay)-(bx, by). */
function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp01(((px - ax) * vx + (py - ay) * vy) / len2);
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return dx * dx + dy * dy;
}

/** Quantile helper on small arrays (e.g. <= 200 elements such as ray edges or 5x5 seeds). */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const idx = Math.min(values.length - 1, Math.max(0, Math.floor(values.length * q)));
  return values[idx]!;
}

/** O(N) zero-allocation histogram quantile for bounded Oklab scalars (512 bins => < 0.002 precision). */
const HIST_BINS = 512;

function addHistSample(hist: Int32Array, value: number, minVal: number, invSpan: number): void {
  const idx = Math.min(HIST_BINS - 1, Math.max(0, Math.floor((value - minVal) * invSpan)));
  hist[idx] = hist[idx]! + 1;
}

function histogramQuantile(hist: Int32Array, count: number, minVal: number, maxVal: number, q: number): number {
  if (count <= 0) return minVal;
  const target = Math.min(count - 1, Math.max(0, Math.floor(count * q)));
  let acc = 0;
  for (let i = 0; i < HIST_BINS; i += 1) {
    acc += hist[i]!;
    if (acc > target) {
      return minVal + ((i + 0.5) / HIST_BINS) * (maxVal - minVal);
    }
  }
  return maxVal;
}

// ── 1. Under the eyes ────────────────────────────────────────────────────────

/**
 * Renders full-strength (100% ceiling) under-eye lightening inside the tight bounding box
 * of the person's painted strokes. The final layer's Opacity scales the strength 0..100%.
 *
 * Broad dark shadow lifts gently toward the adjacent cheek skin tone; fine pores and
 * narrow creases/folds remain intact via edge-aware separation, dark-line protection, and
 * verbatim restoration of `(origL - fineL)` micro-contrast.
 */
export function renderUnderEyesPatch(
  image: PortraitImage,
  strokes: readonly UnderEyeStroke[],
  regionOffset?: PortraitRegionOffset,
): PortraitPatch | null {
  if (strokes.length === 0) return null;
  const { width, height, data } = image;
  const rx = regionOffset?.x ?? 0;
  const ry = regionOffset?.y ?? 0;
  const fullW = regionOffset?.fullWidth ?? width;
  const fullH = regionOffset?.fullHeight ?? height;
  const shortEdge = Math.min(fullW, fullH);

  // Convert strokes to local pixel coordinates and determine tight stroke bounds + cheek sampling margin.
  let sMinX = width;
  let sMinY = height;
  let sMaxX = 0;
  let sMaxY = 0;
  let maxRadiusPx = 6;

  const pxStrokes: { readonly r: number; readonly pts: { readonly x: number; readonly y: number }[] }[] = [];
  for (const stroke of strokes) {
    const r = Math.max(5, Math.round(stroke.radius * shortEdge));
    let intersects = false;
    const pts = stroke.points.map((p) => {
      const px = p.x * fullW - rx;
      const py = p.y * fullH - ry;
      if (px + r >= 0 && px - r < width && py + r >= 0 && py - r < height) intersects = true;
      return { x: px, y: py };
    });
    if (!intersects || pts.length === 0) continue;
    maxRadiusPx = Math.max(maxRadiusPx, r);
    for (const p of pts) {
      sMinX = Math.min(sMinX, p.x - r);
      sMinY = Math.min(sMinY, p.y - r);
      sMaxX = Math.max(sMaxX, p.x + r);
      sMaxY = Math.max(sMaxY, p.y + r);
    }
    pxStrokes.push({ r, pts });
  }

  if (pxStrokes.length === 0 || sMaxX <= sMinX || sMaxY <= sMinY) return null;

  // Include surrounding cheek margin so we measure the person's own clean adjacent cheek skin.
  const margin = Math.max(18, Math.round(maxRadiusPx * 1.6));
  const x0 = Math.max(0, Math.floor(sMinX - margin));
  const y0 = Math.max(0, Math.floor(sMinY - margin));
  const x1 = Math.min(width, Math.ceil(sMaxX + margin));
  const y1 = Math.min(height, Math.ceil(sMaxY + margin));
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 4 || bh < 4) return null;
  const bn = bw * bh;

  // Rasterize soft feathered stroke mask bounded tightly to each segment's own bbox (O(strokePixels)).
  const strokeMask = new Float32Array(bn);
  for (const stroke of pxStrokes) {
    const r = stroke.r;
    const r2 = r * r;
    const invR = Math.PI / r;
    const pts = stroke.pts;
    if (pts.length === 1) {
      const ax = pts[0]!.x;
      const ay = pts[0]!.y;
      const px0 = Math.max(0, Math.floor(ax - r) - x0);
      const py0 = Math.max(0, Math.floor(ay - r) - y0);
      const px1 = Math.min(bw - 1, Math.ceil(ax + r) - x0);
      const py1 = Math.min(bh - 1, Math.ceil(ay + r) - y0);
      for (let py = py0; py <= py1; py += 1) {
        const dy = y0 + py - ay;
        const dy2 = dy * dy;
        const row = py * bw;
        for (let px = px0; px <= px1; px += 1) {
          const dx = x0 + px - ax;
          const d2 = dx * dx + dy2;
          if (d2 >= r2) continue;
          const cov = 0.5 * (1 + Math.cos(Math.sqrt(d2) * invR));
          const i = row + px;
          if (cov > strokeMask[i]!) strokeMask[i] = cov;
        }
      }
      continue;
    }
    for (let s = 0; s + 1 < pts.length; s += 1) {
      const ax = pts[s]!.x;
      const ay = pts[s]!.y;
      const bx = pts[s + 1]!.x;
      const by = pts[s + 1]!.y;
      const px0 = Math.max(0, Math.floor(Math.min(ax, bx) - r) - x0);
      const py0 = Math.max(0, Math.floor(Math.min(ay, by) - r) - y0);
      const px1 = Math.min(bw - 1, Math.ceil(Math.max(ax, bx) + r) - x0);
      const py1 = Math.min(bh - 1, Math.ceil(Math.max(ay, by) + r) - y0);
      for (let py = py0; py <= py1; py += 1) {
        const gy = y0 + py;
        const row = py * bw;
        for (let px = px0; px <= px1; px += 1) {
          const d2 = pointToSegmentDistSq(x0 + px, gy, ax, ay, bx, by);
          if (d2 >= r2) continue;
          const cov = 0.5 * (1 + Math.cos(Math.sqrt(d2) * invR));
          const i = row + px;
          if (cov > strokeMask[i]!) strokeMask[i] = cov;
        }
      }
    }
  }

  // Extract Oklab planes in the local box.
  const L = new Float32Array(bn);
  const A = new Float32Array(bn);
  const B = new Float32Array(bn);
  const skinProb = new Float32Array(bn);
  const lab = new Float32Array(3);

  for (let py = 0; py < bh; py += 1) {
    const gy = y0 + py;
    for (let px = 0; px < bw; px += 1) {
      const gx = x0 + px;
      const i = py * bw + px;
      const o = (gy * width + gx) * 4;
      srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
      L[i] = lab[0]!;
      A[i] = lab[1]!;
      B[i] = lab[2]!;
      skinProb[i] = oklabSkinScore(lab[0]!, lab[1]!, lab[2]!);
    }
  }

  // Sample adjacent clean cheek skin using O(N) fixed-bin histograms (zero large array sorts).
  const histL = new Int32Array(HIST_BINS);
  const histA = new Int32Array(HIST_BINS);
  const histB = new Int32Array(HIST_BINS);
  let cheekCount = 0;
  const strokeMidY = (sMinY + sMaxY) * 0.5 - y0;
  const minC = -0.35;
  const maxC = 0.35;
  const invC = HIST_BINS / (maxC - minC);

  for (let py = 0; py < bh; py += 1) {
    // Prefer skin beside or below the stroke (cheek) rather than above (eyelid/lash/brow).
    if (py < strokeMidY - maxRadiusPx * 0.35) continue;
    const row = py * bw;
    for (let px = 0; px < bw; px += 1) {
      const i = row + px;
      if (strokeMask[i]! > 0.08 || skinProb[i]! < 0.35) continue;
      addHistSample(histL, L[i]!, 0, HIST_BINS);
      addHistSample(histA, A[i]!, minC, invC);
      addHistSample(histB, B[i]!, minC, invC);
      cheekCount += 1;
    }
  }

  // Fallback if user brushed close to the frame edge: sample any surrounding skin pixel.
  if (cheekCount < 16) {
    histL.fill(0);
    histA.fill(0);
    histB.fill(0);
    cheekCount = 0;
    for (let i = 0; i < bn; i += 1) {
      if (strokeMask[i]! <= 0.12 && skinProb[i]! >= 0.25) {
        addHistSample(histL, L[i]!, 0, HIST_BINS);
        addHistSample(histA, A[i]!, minC, invC);
        addHistSample(histB, B[i]!, minC, invC);
        cheekCount += 1;
      }
    }
  }
  if (cheekCount < 8) return null;

  // Target cheek reference: upper-median clean skin beside the hollow (62nd percentile avoids shadowed creases).
  const targetL = histogramQuantile(histL, cheekCount, 0, 1, 0.62);
  const targetA = histogramQuantile(histA, cheekCount, minC, maxC, 0.5);
  const targetB = histogramQuantile(histB, cheekCount, minC, maxC, 0.5);

  // Frequency separation + guided edge-aware base:
  // 1) `fineL`: removes pore noise; `L - fineL` is micro-texture (pores/grain) kept 100% verbatim.
  // 2) `midL`: narrow crease scale (~0.22 * brushRadius); `midL - fineL` reveals narrow folds/creases to protect!
  // 3) `broadL`: edge-aware guided filter of lightness at shade scale (~0.65 * brushRadius) so lower lashes don't bleed.
  const fineSigma = Math.max(0.8, maxRadiusPx * 0.07);
  const creaseSigma = Math.max(2.2, maxRadiusPx * 0.22);
  const shadeSigma = Math.max(5, maxRadiusPx * 0.65);

  const fineL = L.slice();
  gaussianBlurApprox(fineL, bw, bh, fineSigma, 2);

  const midL = L.slice();
  gaussianBlurApprox(midL, bw, bh, creaseSigma, 2);

  const meanI = L.slice();
  const meanII = new Float32Array(bn);
  for (let i = 0; i < bn; i += 1) meanII[i] = L[i]! * L[i]!;
  gaussianBlurApprox(meanI, bw, bh, shadeSigma, 2);
  gaussianBlurApprox(meanII, bw, bh, shadeSigma, 2);

  const gA = new Float32Array(bn);
  const gB = new Float32Array(bn);
  for (let i = 0; i < bn; i += 1) {
    const m = meanI[i]!;
    const v = Math.max(0, meanII[i]! - m * m);
    const a = v / (v + SMOOTH_SKIN_EPS * 1.4);
    gA[i] = a;
    gB[i] = m - a * m;
  }
  gaussianBlurApprox(gA, bw, bh, shadeSigma, 2);
  gaussianBlurApprox(gB, bw, bh, shadeSigma, 2);

  const broadA = A.slice();
  const broadB = B.slice();
  gaussianBlurApprox(broadA, bw, bh, shadeSigma, 2);
  gaussianBlurApprox(broadB, bw, bh, shadeSigma, 2);

  const outRgba = new Uint8Array(bn * 4);
  const linOut = new Float32Array(3);
  let anyVisible = false;

  for (let py = 0; py < bh; py += 1) {
    const gy = y0 + py;
    const row = py * bw;
    for (let px = 0; px < bw; px += 1) {
      const i = row + px;
      const mask = strokeMask[i]!;
      if (mask <= 0.004) continue;

      const gx = x0 + px;
      const so = (gy * width + gx) * 4;
      if (data[so + 3]! < 16) continue;

      const origL = L[i]!;
      const origA = A[i]!;
      const origB = B[i]!;

      // Only lighten skin pixels — leave dark lower eyelashes, sclera, and strong non-skin edges alone.
      const skinGate = smoothstep(0.12, 0.42, skinProb[i]!);
      if (skinGate <= 0.01) continue;

      const broadL = gA[i]! * origL + gB[i]!;
      const shadeDeficit = Math.max(0, targetL - broadL);
      if (shadeDeficit <= 0.003) continue;

      // Narrow fold / crease protection via quartic roll-off so under-eye folds stay crisp.
      const fL = fineL[i]!;
      const creaseDepth = Math.max(0, midL[i]! - fL);
      const normCrease = creaseDepth / (Math.max(0.18, origL + 0.14) * 0.055);
      const foldKeep = 1 / (1 + normCrease * normCrease * normCrease * normCrease);

      // Protect deep dark edges (lash lines / tear-trough extremes) via Smooth Skin's dark limit.
      const extremeDrop = Math.max(0, targetL - origL);
      const pastLimit = extremeDrop / (SMOOTH_SKIN_DARK_LIMIT * 2.4);
      const darkGuard = 1 / (1 + pastLimit * pastLimit * pastLimit * pastLimit);

      const effectiveMask = mask * skinGate * foldKeep * darkGuard;
      if (effectiveMask <= 0.005) continue;

      // Apply the GIMP/Compositor Dodge curve to the pore-free base `fineL` (capped at adjacent cheek
      // lightness), then restore 100% of fine pore micro-contrast `(origL - fineL)` verbatim so bright
      // pore peaks never flat-clip against `targetL`.
      const targetLift = Math.min(0.15, shadeDeficit * 0.88);
      const dodgeExposure = Math.min(1.05, (targetLift / Math.max(0.12, fL + 0.05)) * 2.25);
      const dodgedBaseRaw = dodgeBurnTransfer(fL, dodgeExposure, 'midtones');
      const maxCheekL = Math.max(fL, targetL);
      const dodgedBaseL = Math.min(maxCheekL, Math.min(fL + targetLift, dodgedBaseRaw));
      const nextL = clamp01(dodgedBaseL + (origL - fL));

      const chromaShift = Math.min(0.55, shadeDeficit * 4.5);
      // Gently neutralize cool/purple hollow tint toward adjacent cheek tone while keeping natural undertone.
      const nextA = origA + (targetA - broadA[i]!) * chromaShift * 0.6;
      const nextB = origB + (targetB - broadB[i]!) * chromaShift * 0.7;

      oklabToLinearRgb(nextL, nextA, nextB, linOut, 0);
      const po = i * 4;
      outRgba[po] = linearToSrgb8(linOut[0]!);
      outRgba[po + 1] = linearToSrgb8(linOut[1]!);
      outRgba[po + 2] = linearToSrgb8(linOut[2]!);
      outRgba[po + 3] = Math.round(clamp01(effectiveMask) * 255);
      if (outRgba[po + 3]! > 0) anyVisible = true;
    }
  }

  return anyVisible ? { x: x0 + rx, y: y0 + ry, width: bw, height: bh, rgba: outRgba } : null;
}

// ── 2. Eyes (Iris ring clarity + Sclera cleanup + Flash red-eye) ─────────────

/**
 * Measures an eye's iris center, iris radius, iris ring mask, and sclera mask locally around
 * a person's click — purely from radial/color signal processing, with zero face detection.
 */
function analyzeSingleEye(
  image: PortraitImage,
  click: PortraitClickMark,
  regionOffset?: PortraitRegionOffset,
): {
  readonly measured: MeasuredEye;
  readonly x0: number;
  readonly y0: number;
  readonly bw: number;
  readonly bh: number;
  readonly cx: number;
  readonly cy: number;
  readonly irisR: number;
  readonly irisMask: Float32Array;
  readonly scleraMask: Float32Array;
  readonly pupilMask: Float32Array;
} | null {
  const { width, height, data } = image;
  const rx = regionOffset?.x ?? 0;
  const ry = regionOffset?.y ?? 0;
  const fullW = regionOffset?.fullWidth ?? width;
  const fullH = regionOffset?.fullHeight ?? height;
  const shortEdge = Math.min(fullW, fullH);
  const rawX = Math.round(click.x * fullW) - rx;
  const rawY = Math.round(click.y * fullH) - ry;

  const maxIrisR = Math.max(14, Math.round(shortEdge * 0.034));
  if (rawX + maxIrisR * 3 < 0 || rawX - maxIrisR * 3 >= width || rawY + maxIrisR * 2 < 0 || rawY - maxIrisR * 2 >= height) {
    return null;
  }

  // Gently nudge within a small radius toward the local pupil core without jumping up onto dark upper eyelashes.
  // Uses the darkest 5 pixels of the 3x3 window (ignoring bright white catchlights inside the pupil) and checks
  // vertical iris thickness so thin horizontal lash lines are never mistaken for the pupil center.
  const snapR = Math.max(2, Math.round(shortEdge * 0.0045));
  let bestX = Math.min(width - 1, Math.max(0, rawX));
  let bestY = Math.min(height - 1, Math.max(0, rawY));
  let bestDark = Infinity;
  const lab = new Float32Array(3);
  const winL = new Float32Array(9);

  for (let dy = -snapR; dy <= snapR; dy += 1) {
    const py = rawY + dy;
    if (py < 3 || py >= height - 3) continue;
    for (let dx = -snapR; dx <= snapR; dx += 1) {
      if (dx * dx + dy * dy > snapR * snapR) continue;
      const px = rawX + dx;
      if (px < 3 || px >= width - 3) continue;
      let k = 0;
      for (let ky = -1; ky <= 1; ky += 1) {
        for (let kx = -1; kx <= 1; kx += 1) {
          const o = ((py + ky) * width + (px + kx)) * 4;
          const r8 = data[o]!;
          const g8 = data[o + 1]!;
          const b8 = data[o + 2]!;
          if (r8 >= 40 && r8 > Math.max(g8, b8) * 1.6) {
            winL[k++] = 0.08;
          } else {
            srgb8ToOklab(r8, g8, b8, lab, 0);
            winL[k++] = lab[0]!;
          }
        }
      }
      // Sort the 9 tiny values via insertion sort and average the 5 darkest (ignores bright pupil catchlights).
      for (let a = 1; a < 9; a += 1) {
        const v = winL[a]!;
        let b = a - 1;
        while (b >= 0 && winL[b]! > v) { winL[b + 1] = winL[b]!; b -= 1; }
        winL[b + 1] = v;
      }
      const coreL = (winL[0]! + winL[1]! + winL[2]! + winL[3]! + winL[4]!) * 0.2;
      // Reject thin upper lash lines: a real iris has dark tissue both slightly above and below center,
      // not bright eyelid skin right above a 2 px dark lash stripe.
      const oUp = ((py - 3) * width + px) * 4;
      const oDn = ((py + 3) * width + px) * 4;
      srgb8ToOklab(data[oUp]!, data[oUp + 1]!, data[oUp + 2]!, lab, 0);
      const upL = lab[0]!;
      srgb8ToOklab(data[oDn]!, data[oDn + 1]!, data[oDn + 2]!, lab, 0);
      const dnL = lab[0]!;
      const lashPenalty = Math.max(0, upL - coreL - 0.14) * 0.45 + Math.max(0, dnL - coreL - 0.22) * 0.25;
      const score = coreL + lashPenalty + (Math.hypot(dx, dy) / Math.max(1, snapR)) * 0.14;
      if (score < bestDark) {
        bestDark = score;
        bestX = px;
        bestY = py;
      }
    }
  }

  // Estimate iris radius by scanning horizontal & shallow oblique rays outward from center to find
  // the FIRST sustained dark->bright limbus transition.
  const minIrisR = Math.max(4, Math.round(shortEdge * 0.0075));
  const angles = [-0.24, -0.12, 0, 0.12, 0.24, Math.PI - 0.24, Math.PI - 0.12, Math.PI, Math.PI + 0.12, Math.PI + 0.24];
  const rayEdges: number[] = [];

  for (const angle of angles) {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const profile = new Float32Array(maxIrisR + 4);
    for (let r = 0; r <= maxIrisR + 3; r += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(bestX + ca * r)));
      const py = Math.min(height - 1, Math.max(0, Math.round(bestY + sa * r)));
      const o = (py * width + px) * 4;
      srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
      profile[r] = lab[0]!;
    }
    let foundR = -1;
    let foundJump = 0;
    for (let r = minIrisR; r <= maxIrisR; r += 1) {
      const inside = (profile[Math.max(0, r - 2)]! + profile[Math.max(0, r - 1)]!) * 0.5;
      const outside = (profile[r + 1]! + profile[r + 2]!) * 0.5;
      const jump = outside - inside;
      if (jump > 0.065 && outside > 0.34 && inside < 0.56) {
        if (jump >= foundJump) {
          foundJump = jump;
          foundR = r;
        } else if (foundR > 0 && r > foundR + 3) {
          break;
        }
      } else if (foundR > 0 && r > foundR + 3) {
        break;
      }
    }
    if (foundR > 0) rayEdges.push(foundR);
  }

  const defaultIrisR = Math.max(minIrisR, Math.round(shortEdge * 0.016));
  const irisR = rayEdges.length >= 3
    ? Math.max(minIrisR, Math.min(maxIrisR, Math.round(quantile(rayEdges, 0.45))))
    : defaultIrisR;

  const halfW = Math.round(irisR * 2.8);
  const halfH = Math.round(irisR * 1.45);
  const x0 = Math.max(0, bestX - halfW);
  const y0 = Math.max(0, bestY - halfH);
  const x1 = Math.min(width, bestX + halfW + 1);
  const y1 = Math.min(height, bestY + halfH + 1);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 4 || bh < 4) return null;
  const bn = bw * bh;
  const lcx = bestX - x0;
  const lcy = bestY - y0;

  const L = new Float32Array(bn);
  const A = new Float32Array(bn);
  const B = new Float32Array(bn);
  const C = new Float32Array(bn);
  for (let py = 0; py < bh; py += 1) {
    const gy = y0 + py;
    for (let px = 0; px < bw; px += 1) {
      const gx = x0 + px;
      const i = py * bw + px;
      const o = (gy * width + gx) * 4;
      srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
      L[i] = lab[0]!;
      A[i] = lab[1]!;
      B[i] = lab[2]!;
      C[i] = Math.hypot(lab[1]!, lab[2]!);
    }
  }

  const irisHist = new Int32Array(HIST_BINS);
  let irisCount = 0;
  for (let py = 0; py < bh; py += 1) {
    for (let px = 0; px < bw; px += 1) {
      const d = Math.hypot(px - lcx, py - lcy);
      if (d >= irisR * 0.35 && d <= irisR * 0.85) {
        addHistSample(irisHist, L[py * bw + px]!, 0, HIST_BINS);
        irisCount += 1;
      }
    }
  }
  const irisMedianL = irisCount > 0 ? histogramQuantile(irisHist, irisCount, 0, 1, 0.45) : 0.25;
  const catchlightCutL = Math.min(0.86, irisMedianL + 0.24);

  const irisMask = new Float32Array(bn);
  const pupilMask = new Float32Array(bn);
  const scleraCand = new Uint8Array(bn);

  for (let py = 0; py < bh; py += 1) {
    const dy = py - lcy;
    for (let px = 0; px < bw; px += 1) {
      const dx = px - lcx;
      const d = Math.hypot(dx, dy);
      const i = py * bw + px;
      const lv = L[i]!;
      const cv = C[i]!;

      if (d <= irisR * 0.58) {
        pupilMask[i] = 1 - smoothstep(irisR * 0.38, irisR * 0.58, d);
      }

      if (d >= irisR * 0.28 && d <= irisR * 1.02) {
        const innerFade = smoothstep(irisR * 0.28, irisR * 0.44, d);
        const outerFade = 1 - smoothstep(irisR * 0.88, irisR * 1.02, d);
        const notCatchlight = 1 - smoothstep(catchlightCutL - 0.08, catchlightCutL + 0.02, lv);
        const notBrightSclera = 1 - smoothstep(Math.max(0.54, irisMedianL + 0.26), Math.max(0.68, irisMedianL + 0.38), lv);
        const lidGate = Math.abs(dy) > irisR * 0.62 ? 1 - smoothstep(0.38, 0.72, oklabSkinScore(lv, A[i]!, B[i]!)) : 1;
        irisMask[i] = innerFade * outerFade * notCatchlight * notBrightSclera * lidGate;
      }

      const nx = dx / (irisR * 2.40);
      const ny = dy / (irisR * 0.74);
      if (d > irisR * 0.90 && nx * nx + ny * ny <= 1) {
        const skinLike = oklabSkinScore(lv, A[i]!, B[i]!);
        const relChroma = cv / (lv + 0.14);
        const notDarkLash = lv > Math.max(0.36, irisMedianL + 0.10);
        const lowChroma = relChroma < 0.135 && A[i]! < 0.045 && (skinLike < 0.52 || (relChroma < 0.085 && A[i]! < 0.034));
        if (notDarkLash && lowChroma) scleraCand[i] = 1;
      }
    }
  }

  const { components, labels } = labelComponents(scleraCand, bw, bh, 8);
  const keepScleraComp = new Uint8Array(components.length + 1);
  for (let py = 0; py < bh; py += 1) {
    const dy = py - lcy;
    if (Math.abs(dy) > irisR * 0.65) continue;
    for (let px = 0; px < bw; px += 1) {
      const dx = px - lcx;
      const d = Math.hypot(dx, dy);
      if (d >= irisR * 0.92 && d <= irisR * 1.45 && Math.abs(dx) > irisR * 0.65) {
        const cid = labels[py * bw + px]!;
        if (cid) keepScleraComp[cid] = 1;
      }
    }
  }

  const scleraMask = new Float32Array(bn);
  const scleraHist = new Int32Array(HIST_BINS);
  let scleraCount = 0;
  for (let i = 0; i < bn; i += 1) {
    if (keepScleraComp[labels[i]!]) {
      scleraMask[i] = 1;
      if (L[i]! < 0.92) {
        addHistSample(scleraHist, L[i]!, 0, HIST_BINS);
        scleraCount += 1;
      }
    }
  }
  gaussianBlurApprox(scleraMask, bw, bh, Math.max(0.9, irisR * 0.08), 2);
  for (let py = 0; py < bh; py += 1) {
    for (let px = 0; px < bw; px += 1) {
      const d = Math.hypot(px - lcx, py - lcy);
      const i = py * bw + px;
      scleraMask[i] = scleraMask[i]! * smoothstep(irisR * 0.94, irisR * 1.12, d);
    }
  }

  const scleraL = scleraCount >= 12 ? histogramQuantile(scleraHist, scleraCount, 0, 1, 0.85) : null;
  return {
    measured: {
      id: click.id,
      x: (bestX + rx) / fullW,
      y: (bestY + ry) / fullH,
      irisRadius: irisR / shortEdge,
      scleraL,
    },
    x0,
    y0,
    bw,
    bh,
    cx: lcx,
    cy: lcy,
    irisR,
    irisMask,
    scleraMask,
    pupilMask,
  };
}

/**
 * Renders full-strength (100% ceiling) Eyes clarity & sclera cleanup for all clicked eyes
 * into one tight-bbox transparent RGBA patch, plus returns measured geometry & sclera lightness.
 */
export function renderEyesPatch(
  image: PortraitImage,
  clicks: readonly PortraitClickMark[],
  regionOffset?: PortraitRegionOffset,
): { readonly patch: PortraitPatch | null; readonly eyes: readonly MeasuredEye[]; readonly scleraCeilingL: number | null } {
  if (clicks.length === 0) return { patch: null, eyes: [], scleraCeilingL: null };
  const { width, height, data } = image;
  const rx = regionOffset?.x ?? 0;
  const ry = regionOffset?.y ?? 0;

  const analyzed = clicks
    .map((c) => analyzeSingleEye(image, c, regionOffset))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  if (analyzed.length === 0) return { patch: null, eyes: [], scleraCeilingL: null };

  const eyes = analyzed.map((a) => a.measured);
  const scleraVals = eyes.map((e) => e.scleraL).filter((v): v is number => v !== null);
  const scleraCeilingL = scleraVals.length > 0
    ? scleraVals.reduce((sum, v) => sum + v, 0) / scleraVals.length
    : null;

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (const a of analyzed) {
    minX = Math.min(minX, a.x0);
    minY = Math.min(minY, a.y0);
    maxX = Math.max(maxX, a.x0 + a.bw);
    maxY = Math.max(maxY, a.y0 + a.bh);
  }
  const outW = maxX - minX;
  const outH = maxY - minY;
  if (outW <= 0 || outH <= 0) return { patch: null, eyes, scleraCeilingL };

  const outRgba = new Uint8Array(outW * outH * 4);
  const lab = new Float32Array(3);
  const linOut = new Float32Array(3);
  let anyVisible = false;

  for (const eye of analyzed) {
    const { x0, y0, bw, bh, cx, cy, irisR, irisMask, scleraMask, pupilMask } = eye;
    const bn = bw * bh;

    const localRaw = new Uint8Array(bn * 4);
    for (let py = 0; py < bh; py += 1) {
      const srcRow = ((y0 + py) * width + x0) * 4;
      localRaw.set(data.subarray(srcRow, srcRow + bw * 4), py * bw * 4);
    }
    const afterRedEye = removeRedEyeRegion({ width: bw, height: bh, data: localRaw }, pupilMask);

    const localL = new Float32Array(bn);
    const localA = new Float32Array(bn);
    const localB = new Float32Array(bn);
    for (let i = 0; i < bn; i += 1) {
      const o = i * 4;
      srgb8ToOklab(afterRedEye[o]!, afterRedEye[o + 1]!, afterRedEye[o + 2]!, lab, 0);
      localL[i] = lab[0]!;
      localA[i] = lab[1]!;
      localB[i] = lab[2]!;
    }
    const blurL = localL.slice();
    gaussianBlurApprox(blurL, bw, bh, Math.max(1.2, irisR * 0.16), 2);

    for (let py = 0; py < bh; py += 1) {
      const gy = y0 + py;
      for (let px = 0; px < bw; px += 1) {
        const gx = x0 + px;
        const i = py * bw + px;
        const o = i * 4;
        const r0 = localRaw[o]!;
        const g0 = localRaw[o + 1]!;
        const b0 = localRaw[o + 2]!;
        if (localRaw[o + 3]! < 16) continue;

        const redEyeChanged = afterRedEye[o]! !== r0 || afterRedEye[o + 1]! !== g0 || afterRedEye[o + 2]! !== b0;
        const im = irisMask[i]!;
        const sm = scleraMask[i]!;
        if (!redEyeChanged && im <= 0.005 && sm <= 0.005) continue;

        let nextR = afterRedEye[o]!;
        let nextG = afterRedEye[o + 1]!;
        let nextB = afterRedEye[o + 2]!;
        let alpha = redEyeChanged ? 1 : 0;

        if (!redEyeChanged && im > 0.005) {
          const dist = Math.hypot(px - cx, py - cy);
          const relR = dist / Math.max(1, irisR);
          const detail = localL[i]! - blurL[i]!;
          const clarityDelta = Math.max(-0.045, Math.min(0.055, detail * 0.95));
          const isRim = smoothstep(0.76, 0.94, relR);
          const stromaLift = (1 - isRim) * 0.032;
          const rimDeepen = isRim * 0.035;
          const irisL = clamp01(localL[i]! + clarityDelta + stromaLift - rimDeepen);
          const irisA = localA[i]! * 1.1;
          const irisB = localB[i]! * 1.1;

          oklabToLinearRgb(irisL, irisA, irisB, linOut, 0);
          nextR = linearToSrgb8(linOut[0]!);
          nextG = linearToSrgb8(linOut[1]!);
          nextB = linearToSrgb8(linOut[2]!);
          alpha = Math.max(alpha, im);
        } else if (sm > 0.005) {
          const origL = localL[i]!;
          const origA = localA[i]!;
          const origB = localB[i]!;

          const scleraA = origA > 0 ? origA * 0.42 : origA * 0.85;
          const scleraB = origB > 0 ? origB * 0.58 : origB * 0.85;
          const dodged = dodgeBurnTransfer(origL, 0.18, 'midtones');
          const scleraL = Math.min(0.93, origL + Math.min(0.038, Math.max(0, dodged - origL)));

          oklabToLinearRgb(scleraL, scleraA, scleraB, linOut, 0);
          nextR = linearToSrgb8(linOut[0]!);
          nextG = linearToSrgb8(linOut[1]!);
          nextB = linearToSrgb8(linOut[2]!);
          alpha = Math.max(alpha, sm);
        }

        const outIdx = ((gy - minY) * outW + (gx - minX)) * 4;
        const aByte = Math.round(clamp01(alpha) * 255);
        if (aByte > outRgba[outIdx + 3]!) {
          outRgba[outIdx] = nextR;
          outRgba[outIdx + 1] = nextG;
          outRgba[outIdx + 2] = nextB;
          outRgba[outIdx + 3] = aByte;
          anyVisible = true;
        }
      }
    }
  }

  return {
    patch: anyVisible ? { x: minX + rx, y: minY + ry, width: outW, height: outH, rgba: outRgba } : null,
    eyes,
    scleraCeilingL,
  };
}

// ── 3. Teeth (Click-seeded tooth finder + de-yellow + eye-white ceiling) ─────

/**
 * Rejects warm skin, cheeks, forehead, lips, gums, and dark cavities before region growing.
 * Real teeth (even yellowed or in warm lighting) have low Oklab `a` and lean yellow/ivory
 * rather than pink-red (`a <= 0.015`, or `b` clearly above `a` with negative `skinRedness`).
 */
function isToothLikeColor(L: number, a: number, b: number): boolean {
  if (L < 0.36) return false;
  if (a > 0.032 || a < -0.025) return false;
  if (a / (L + 0.14) > 0.042) return false;
  if (b < -0.035 || b > 0.13) return false;
  const red = skinRedness(L, a, b);
  // Warm skin/forehead/lips sit near or above `a == b` (`red >= -0.004`); warm teeth stay ivory-yellow (`red < -0.004`).
  if (a > 0.015 && red > -0.004) return false;
  if (oklabSkinScore(L, a, b) > 0.45 && Math.atan2(b, a) < 0.96) return false;
  return true;
}

/**
 * Click on a tooth finds the teeth locally, reduces yellow, and lifts lightness slightly
 * while guaranteeing teeth are never whiter than the white of the eyes (`scleraCeilingL`).
 */
export function renderTeethPatch(
  image: PortraitImage,
  clicks: readonly PortraitClickMark[],
  scleraCeilingL: number | null,
  regionOffset?: PortraitRegionOffset,
): MeasuredTeeth {
  const defaultCeiling = scleraCeilingL ?? 0.84;
  if (clicks.length === 0) {
    return { patch: null, foundPixels: 0, rejectedClicks: 0, ceilingL: defaultCeiling };
  }
  const { width, height, data } = image;
  const rx = regionOffset?.x ?? 0;
  const ry = regionOffset?.y ?? 0;
  const fullW = regionOffset?.fullWidth ?? width;
  const fullH = regionOffset?.fullHeight ?? height;
  const shortEdge = Math.min(fullW, fullH);

  // Bounded mouth region around the clicked tooth/teeth.
  const searchRx = Math.max(24, Math.round(shortEdge * 0.14));
  const searchRy = Math.max(16, Math.round(shortEdge * 0.065));
  let x0 = width;
  let y0 = height;
  let x1 = 0;
  let y1 = 0;
  const pxClicks: { readonly x: number; readonly y: number }[] = [];
  for (const c of clicks) {
    const px = Math.round(c.x * fullW) - rx;
    const py = Math.round(c.y * fullH) - ry;
    if (px + searchRx < 0 || px - searchRx >= width || py + searchRy < 0 || py - searchRy >= height) continue;
    const cpx = Math.min(width - 1, Math.max(0, px));
    const cpy = Math.min(height - 1, Math.max(0, py));
    x0 = Math.min(x0, Math.max(0, cpx - searchRx));
    y0 = Math.min(y0, Math.max(0, cpy - searchRy));
    x1 = Math.max(x1, Math.min(width, cpx + searchRx + 1));
    y1 = Math.max(y1, Math.min(height, cpy + searchRy + 1));
    pxClicks.push({ x: cpx, y: cpy });
  }

  if (pxClicks.length === 0) {
    return { patch: null, foundPixels: 0, rejectedClicks: 0, ceilingL: defaultCeiling };
  }

  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 4 || bh < 4) return { patch: null, foundPixels: 0, rejectedClicks: pxClicks.length, ceilingL: defaultCeiling };
  const bn = bw * bh;

  const L = new Float32Array(bn);
  const A = new Float32Array(bn);
  const B = new Float32Array(bn);
  const lab = new Float32Array(3);
  for (let py = 0; py < bh; py += 1) {
    const gy = y0 + py;
    for (let px = 0; px < bw; px += 1) {
      const gx = x0 + px;
      const i = py * bw + px;
      const o = (gy * width + gx) * 4;
      srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
      L[i] = lab[0]!;
      A[i] = lab[1]!;
      B[i] = lab[2]!;
    }
  }

  // Validate each click's 5x5 seed patch independently so cheek/lip clicks are rejected cleanly.
  const validClicks: { readonly x: number; readonly y: number }[] = [];
  const seedLs: number[] = [];
  const seedAs: number[] = [];
  const seedBs: number[] = [];
  let rejectedClicks = 0;

  for (const c of pxClicks) {
    const lx = c.x - x0;
    const ly = c.y - y0;
    const cLs: number[] = [];
    const cAs: number[] = [];
    const cBs: number[] = [];
    for (let dy = -2; dy <= 2; dy += 1) {
      const py = ly + dy;
      if (py < 0 || py >= bh) continue;
      for (let dx = -2; dx <= 2; dx += 1) {
        const px = lx + dx;
        if (px < 0 || px >= bw) continue;
        const i = py * bw + px;
        cLs.push(L[i]!);
        cAs.push(A[i]!);
        cBs.push(B[i]!);
      }
    }
    const cL = quantile(cLs, 0.55);
    const cA = quantile(cAs, 0.5);
    const cB = quantile(cBs, 0.5);
    if (!isToothLikeColor(cL, cA, cB)) {
      rejectedClicks += 1;
      continue;
    }
    validClicks.push(c);
    seedLs.push(...cLs);
    seedAs.push(...cAs);
    seedBs.push(...cBs);
  }

  if (validClicks.length === 0) {
    return { patch: null, foundPixels: 0, rejectedClicks, ceilingL: defaultCeiling };
  }

  const seedL = quantile(seedLs, 0.55);
  const seedA = quantile(seedAs, 0.5);
  const seedB = quantile(seedBs, 0.5);
  const seedRed = skinRedness(seedL, seedA, seedB);

  // Classify candidate tooth pixels: strictly exclude warm skin, lips, and gums.
  const cand = new Uint8Array(bn);
  const minToothL = Math.max(0.36, seedL - 0.24);
  const maxToothA = Math.min(0.034, Math.max(0.022, seedA + 0.014));
  const maxToothRed = Math.min(0.004, Math.max(-0.002, seedRed + 0.018));
  const maxToothB = Math.min(0.13, Math.max(0.055, seedB + 0.04));

  for (let i = 0; i < bn; i += 1) {
    const lv = L[i]!;
    const av = A[i]!;
    const bv = B[i]!;
    if (lv < minToothL) continue;
    const red = skinRedness(lv, av, bv);
    if (av > maxToothA || av < -0.025 || red > maxToothRed) continue;
    if (bv < -0.035 || bv > maxToothB) continue;
    if (av > 0.016 && red > -0.004) continue;
    if (oklabSkinScore(lv, av, bv) > 0.45 && Math.atan2(bv, av) < 0.94) continue;
    const chromaDiff = Math.hypot(av - seedA, (bv - seedB) * 0.7);
    if (chromaDiff > 0.048) continue;
    cand[i] = 1;
  }

  // Ensure validated tooth click centers seed the connected component.
  for (const c of validClicks) {
    const lx = c.x - x0;
    const ly = c.y - y0;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const px = lx + dx;
        const py = ly + dy;
        if (px >= 0 && px < bw && py >= 0 && py < bh) cand[py * bw + px] = 1;
      }
    }
  }

  // Bridge thin 1–3 px dark gaps between adjacent teeth horizontally without spilling onto lips/skin.
  const bridgeR = Math.max(2, Math.min(6, Math.round(shortEdge * 0.0035)));
  const bridged = cand.slice();
  for (let py = 0; py < bh; py += 1) {
    const row = py * bw;
    let lastOn = -999;
    for (let px = 0; px < bw; px += 1) {
      if (cand[row + px]) {
        if (px - lastOn <= bridgeR * 2 && lastOn >= 0) {
          for (let fill = lastOn + 1; fill < px; fill += 1) {
            if (A[row + fill]! <= maxToothA + 0.008) bridged[row + fill] = 1;
          }
        }
        lastOn = px;
      }
    }
  }

  const { labels } = labelComponents(bridged, bw, bh, 8);
  const keptIds = new Set<number>();
  for (const c of validClicks) {
    const cid = labels[(c.y - y0) * bw + (c.x - x0)]!;
    if (cid) keptIds.add(cid);
  }

  const toothMask = new Float32Array(bn);
  const toothHist = new Int32Array(HIST_BINS);
  let foundPixels = 0;
  let touchTop = false;
  let touchBot = false;
  let touchLeft = false;
  let touchRight = false;

  for (let py = 0; py < bh; py += 1) {
    const row = py * bw;
    for (let px = 0; px < bw; px += 1) {
      const i = row + px;
      if (cand[i] && keptIds.has(labels[i]!)) {
        const redEdge = 1 - smoothstep(maxToothA - 0.010, maxToothA, A[i]!);
        const darkEdge = smoothstep(minToothL, minToothL + 0.07, L[i]!);
        const w = redEdge * darkEdge;
        toothMask[i] = w;
        if (w > 0.25) {
          addHistSample(toothHist, L[i]!, 0, HIST_BINS);
          foundPixels += 1;
          if (py === 0) touchTop = true;
          if (py === bh - 1) touchBot = true;
          if (px === 0) touchLeft = true;
          if (px === bw - 1) touchRight = true;
        }
      }
    }
  }

  // Reject flooded white walls/shirts that spill across the mouth search box boundaries.
  const touchedSides = (touchTop ? 1 : 0) + (touchBot ? 1 : 0) + (touchLeft ? 1 : 0) + (touchRight ? 1 : 0);
  if (foundPixels < 4 || foundPixels > bn * 0.55 || touchedSides >= 3) {
    return { patch: null, foundPixels: 0, rejectedClicks: clicks.length, ceilingL: defaultCeiling };
  }

  gaussianBlurApprox(toothMask, bw, bh, Math.max(0.8, shortEdge * 0.0012), 2);

  // Enforce the eye-white ceiling ("never whiter than the white of the eyes").
  const toothTopL = histogramQuantile(toothHist, foundPixels, 0, 1, 0.88);
  const naturalFallbackL = Math.min(0.84, toothTopL + 0.035);
  const ceilingL = scleraCeilingL !== null ? Math.min(0.92, scleraCeilingL) : naturalFallbackL;

  const outRgba = new Uint8Array(bn * 4);
  const linOut = new Float32Array(3);
  let anyVisible = false;

  for (let py = 0; py < bh; py += 1) {
    const gy = y0 + py;
    for (let px = 0; px < bw; px += 1) {
      const gx = x0 + px;
      const i = py * bw + px;
      const mask = toothMask[i]!;
      if (mask <= 0.008) continue;

      const so = (gy * width + gx) * 4;
      if (data[so + 3]! < 16) continue;

      const origL = L[i]!;
      const origA = A[i]!;
      const origB = B[i]!;

      // 1. Less yellow: pull positive Oklab `b` toward natural ivory (floor at 0.006 so teeth never turn blue).
      const targetB = origB > 0.006 ? 0.006 + (origB - 0.006) * 0.34 : origB;
      const targetA = origA > 0.004 ? origA * 0.72 : origA;

      // 2. A touch lighter via Dodge transfer curve, strictly clamped to never exceed `max(origL, ceilingL)`.
      const dodgedL = dodgeBurnTransfer(origL, 0.24, 'midtones');
      const maxAllowedL = Math.max(origL, ceilingL);
      const targetL = Math.min(maxAllowedL, origL + Math.min(0.055, Math.max(0, dodgedL - origL)));

      oklabToLinearRgb(targetL, targetA, targetB, linOut, 0);
      const po = i * 4;
      outRgba[po] = linearToSrgb8(linOut[0]!);
      outRgba[po + 1] = linearToSrgb8(linOut[1]!);
      outRgba[po + 2] = linearToSrgb8(linOut[2]!);
      outRgba[po + 3] = Math.round(clamp01(mask) * 255);
      if (outRgba[po + 3]! > 0) anyVisible = true;
    }
  }

  return {
    patch: anyVisible ? { x: x0 + rx, y: y0 + ry, width: bw, height: bh, rgba: outRgba } : null,
    foundPixels,
    rejectedClicks,
    ceilingL,
  };
}
