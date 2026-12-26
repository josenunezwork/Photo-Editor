/**
 * Measured dehazing (and soft haze addition) for photographs.
 *
 * Uses the Dark Channel Prior with three guards against the classic over-darkening failure modes:
 * 1. A Fast Guided Filter on a working copy aligns transmission to pixel luminance edges so dark silhouettes (hair,
 *    mountains, product outlines) get no bright halos, while keeping 24 MP runtime well under a second.
 * 2. Haze confidence attenuates colorful surfaces (skin, painted walls) and flat bright sweeps (white/pastel studios,
 *    clear sky), and tracks whether the scene actually carries a lifted dark floor — so clear dark rooms change little.
 * 3. A smooth per-pixel veil floor prevents subtraction from exceeding a pixel's own brightness, so shadows never crush
 *    to pure black. Negative `omega` runs the scattering model forward to add a soft, edge-respecting atmospheric veil.
 */

import { boxBlurSeparable, minFilterSeparable } from './dehaze';
import { REC709, type RgbaImage } from './rgbaImage';

export interface PhotoDehazeOptions {
  /** Dark-channel patch radius (1..11, scaled for a 512 px working copy). Default 7. */
  readonly patchRadius?: number;
  /** Signed strength in [-1, 1]: positive removes haze, 0 is identity, negative adds soft haze. Default 0.5. */
  readonly omega?: number;
  /** Guided-filter smoothing radius (0..40, scaled for a 512 px working copy). Default 24. */
  readonly smoothRadius?: number;
}

const [RED, GREEN, BLUE] = REC709;
const COPY_EDGE = 512;
const MAX_VEIL = 0.78;
const MIN_TRANSMISSION = 1 - MAX_VEIL;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Smooth minimum of `a` and `b` with quadratic transition width `k`. */
function softMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Masked box blur when transparent holes exist, plain separable box blur when fully opaque. */
function smoothField(
  field: Float32Array,
  vis: Float32Array | null,
  visBlur: Float32Array | null,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  if (radius <= 0) return field.slice();
  if (!vis || !visBlur) return boxBlurSeparable(field, w, h, radius);
  const weighted = new Float32Array(field.length);
  for (let i = 0; i < field.length; i += 1) weighted[i] = field[i]! * vis[i]!;
  const blurred = boxBlurSeparable(weighted, w, h, radius);
  for (let i = 0; i < blurred.length; i += 1) {
    blurred[i] = visBlur[i]! > 1e-5 ? blurred[i]! / visBlur[i]! : 0;
  }
  return blurred;
}

/**
 * Downsamples `data` to a working copy of at most `COPY_EDGE` on its long edge, weighting by alpha so hidden RGB under
 * alpha 0 never enters the copy.
 */
function buildWorkingCopy(data: Uint8ClampedArray, width: number, height: number): {
  readonly w: number;
  readonly h: number;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  readonly y: Float32Array;
  readonly vis: Float32Array;
  readonly hasHoles: boolean;
  readonly visibleCells: number;
} {
  const scale = Math.min(1, COPY_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const cells = w * h;
  const r = new Float32Array(cells);
  const g = new Float32Array(cells);
  const b = new Float32Array(cells);
  const seen = new Float32Array(cells);

  const sx = Math.max(1, Math.floor(width / w / 4));
  const sy = Math.max(1, Math.floor(height / h / 4));
  for (let py = sy >> 1; py < height; py += sy) {
    const row = Math.min(h - 1, Math.floor((py * h) / height)) * w;
    for (let px = sx >> 1; px < width; px += sx) {
      const idx = (py * width + px) * 4;
      const a = data[idx + 3]!;
      if (a === 0) continue;
      const cell = row + Math.min(w - 1, Math.floor((px * w) / width));
      r[cell] = r[cell]! + data[idx]! * a;
      g[cell] = g[cell]! + data[idx + 1]! * a;
      b[cell] = b[cell]! + data[idx + 2]! * a;
      seen[cell] = seen[cell]! + a;
    }
  }

  const y = new Float32Array(cells);
  const vis = new Float32Array(cells);
  let visibleCells = 0;
  for (let c = 0; c < cells; c += 1) {
    const s = seen[c]!;
    if (s <= 0) continue;
    const inv = 1 / (s * 255);
    const rc = r[c]! * inv;
    const gc = g[c]! * inv;
    const bc = b[c]! * inv;
    r[c] = rc;
    g[c] = gc;
    b[c] = bc;
    y[c] = rc * RED + gc * GREEN + bc * BLUE;
    vis[c] = 1;
    visibleCells += 1;
  }
  return { w, h, r, g, b, y, vis, hasHoles: visibleCells < cells, visibleCells };
}

/** Estimates a soft, mostly neutral atmospheric light from the brightest 0.5% dark-channel cells. */
function estimateSoftAtmosphere(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  vis: Float32Array,
  dark: Float32Array,
  visibleCells: number,
): readonly [number, number, number, number] {
  const hist = new Int32Array(256);
  for (let c = 0; c < dark.length; c += 1) {
    if (vis[c] === 0) continue;
    const bin = Math.min(255, Math.max(0, Math.round(dark[c]! * 255)));
    hist[bin] = hist[bin]! + 1;
  }
  const pick = Math.max(1, Math.floor(visibleCells * 0.005));
  let accum = 0;
  let threshold = 1;
  for (let bin = 255; bin >= 0; bin -= 1) {
    accum += hist[bin]!;
    if (accum >= pick) {
      threshold = bin / 255;
      break;
    }
  }

  let sr = 0;
  let sg = 0;
  let sb = 0;
  let count = 0;
  for (let c = 0; c < dark.length; c += 1) {
    if (vis[c] === 0 || dark[c]! < threshold) continue;
    sr += r[c]!;
    sg += g[c]!;
    sb += b[c]!;
    count += 1;
  }
  if (count === 0) return [0.92, 0.92, 0.92, 0.92];
  const rawR = sr / count;
  const rawG = sg / count;
  const rawB = sb / count;
  const luma = rawR * RED + rawG * GREEN + rawB * BLUE;
  // Blend 65% toward neutral luminance so a colored light or wall cannot tint neutral grays.
  const ar = Math.max(0.2, Math.min(0.99, rawR * 0.35 + luma * 0.65));
  const ag = Math.max(0.2, Math.min(0.99, rawG * 0.35 + luma * 0.65));
  const ab = Math.max(0.2, Math.min(0.99, rawB * 0.35 + luma * 0.65));
  return [ar, ag, ab, luma];
}

/** Fast Guided Filter: linear coefficients (slope, intercept) predicting `field` from luminance `guide`. */
function fitGuidedField(
  guide: Float32Array,
  field: Float32Array,
  vis: Float32Array | null,
  visBlur: Float32Array | null,
  w: number,
  h: number,
  radius: number,
  eps: number,
): { readonly slopes: Float32Array; readonly bases: Float32Array } {
  const n = w * h;
  if (radius <= 0) {
    return { slopes: new Float32Array(n), bases: field.slice() };
  }
  const meanI = smoothField(guide, vis, visBlur, w, h, radius);
  const meanP = smoothField(field, vis, visBlur, w, h, radius);
  const ii = new Float32Array(n);
  const ip = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const g = guide[i]!;
    ii[i] = g * g;
    ip[i] = g * field[i]!;
  }
  const meanII = smoothField(ii, vis, visBlur, w, h, radius);
  const meanIP = smoothField(ip, vis, visBlur, w, h, radius);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const mI = meanI[i]!;
    const mP = meanP[i]!;
    const varI = Math.max(0, meanII[i]! - mI * mI);
    const covIP = meanIP[i]! - mI * mP;
    const slope = covIP / (varI + eps);
    a[i] = slope;
    b[i] = mP - slope * mI;
  }
  return {
    slopes: smoothField(a, vis, visBlur, w, h, radius),
    bases: smoothField(b, vis, visBlur, w, h, radius),
  };
}

/** Precomputed horizontal bilinear taps from working width `w` to full width `width`. */
function buildHorizontalTaps(width: number, w: number): { readonly left: Int32Array; readonly frac: Float32Array } {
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

/** Measured dehaze (omega > 0) and soft haze addition (omega < 0). Input is never mutated. */
export function photoDehaze(img: RgbaImage, options: PhotoDehazeOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const omega = Math.min(1, Math.max(-1, options.omega ?? 0.5));
  if (Math.abs(omega) < 1e-4) return out;

  const copy = buildWorkingCopy(data, width, height);
  if (copy.visibleCells === 0) return out;

  const { w, h, r, g, b, y, vis, hasHoles, visibleCells } = copy;
  const cells = w * h;
  const scaleFactor = Math.max(w, h) / COPY_EDGE;
  const patchR = Math.max(1, Math.round(Math.max(1, Math.floor(options.patchRadius ?? 7)) * Math.min(1, scaleFactor)));
  const rawSmooth = Math.max(0, Math.floor(options.smoothRadius ?? 24));
  const smoothR = rawSmooth === 0 ? 0 : Math.max(2, Math.round(rawSmooth * Math.min(1, scaleFactor)));
  const maskVis = hasHoles ? vis : null;
  const maskVisBlur = maskVis && smoothR > 0 ? boxBlurSeparable(maskVis, w, h, smoothR) : null;

  // Per-cell channel minimum for dark-channel prior.
  const minChan = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) {
    minChan[c] = vis[c] === 0 ? Number.POSITIVE_INFINITY : Math.min(r[c]!, g[c]!, b[c]!);
  }
  const dark = minFilterSeparable(minChan, w, h, patchR);
  for (let c = 0; c < cells; c += 1) if (!Number.isFinite(dark[c])) dark[c] = 0;
  const [ar, ag, ab, airLuma] = estimateSoftAtmosphere(r, g, b, vis, dark, visibleCells);

  const { left, frac } = buildHorizontalTaps(width, w);
  const rowSlope = new Float32Array(w);
  const rowBase = new Float32Array(w);

  const loadRow = (slopes: Float32Array, bases: Float32Array, py: number): void => {
    if (h <= 1) {
      rowSlope.set(slopes);
      rowBase.set(bases);
      return;
    }
    const at = Math.min(h - 1, Math.max(0, ((py + 0.5) * h) / height - 0.5));
    const y0 = Math.min(h - 2, Math.floor(at));
    const fy = at - y0;
    const top = y0 * w;
    const bot = top + w;
    for (let cx = 0; cx < w; cx += 1) {
      rowSlope[cx] = slopes[top + cx]! * (1 - fy) + slopes[bot + cx]! * fy;
      rowBase[cx] = bases[top + cx]! * (1 - fy) + bases[bot + cx]! * fy;
    }
  };

  // Negative omega: add soft atmospheric haze (forward scattering model).
  if (omega < 0) {
    const addStrength = -omega;
    const mistR = 0.95 * 0.8 + ar * 0.2;
    const mistG = 0.955 * 0.8 + ag * 0.2;
    const mistB = 0.97 * 0.8 + ab * 0.2;
    const smoothY = smoothField(y, maskVis, maskVisBlur, w, h, Math.max(3, smoothR));
    const hazeField = new Float32Array(cells);
    for (let c = 0; c < cells; c += 1) {
      if (vis[c] === 0) continue;
      // Slightly thicker mist in brighter / distant tones, gentle everywhere, never opaque.
      hazeField[c] = addStrength * 0.46 * (0.68 + 0.32 * smoothY[c]!);
    }
    const { slopes, bases } = fitGuidedField(y, hazeField, maskVis, maskVisBlur, w, h, Math.max(2, smoothR), 0.01);
    for (let py = 0, idx = 0; py < height; py += 1) {
      loadRow(slopes, bases, py);
      for (let px = 0; px < width; px += 1, idx += 4) {
        if (data[idx + 3] === 0) continue;
        const r0 = data[idx]! / 255;
        const g0 = data[idx + 1]! / 255;
        const b0 = data[idx + 2]! / 255;
        const y0 = r0 * RED + g0 * GREEN + b0 * BLUE;
        const c0 = left[px]!;
        const fx = frac[px]!;
        const s = w > 1 ? rowSlope[c0]! * (1 - fx) + rowSlope[c0 + 1]! * fx : rowSlope[0]!;
        const base = w > 1 ? rowBase[c0]! * (1 - fx) + rowBase[c0 + 1]! * fx : rowBase[0]!;
        const veil = Math.min(0.55, Math.max(0, s * y0 + base));
        const keep = 1 - veil;
        out.data[idx] = Math.round(clamp01(r0 * keep + mistR * veil) * 255);
        out.data[idx + 1] = Math.round(clamp01(g0 * keep + mistG * veil) * 255);
        out.data[idx + 2] = Math.round(clamp01(b0 * keep + mistB * veil) * 255);
      }
    }
    return out;
  }

  // Positive omega: remove only real atmospheric haze.
  const normMin = new Float32Array(cells);
  const sat = new Float32Array(cells);
  const relSat = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) {
    if (vis[c] === 0) {
      normMin[c] = Number.POSITIVE_INFINITY;
      continue;
    }
    const rc = r[c]!;
    const gc = g[c]!;
    const bc = b[c]!;
    const nr = rc / ar;
    const ng = gc / ag;
    const nb = bc / ab;
    normMin[c] = Math.min(nr, ng, nb);
    const maxC = Math.max(rc, gc, bc);
    const minC = Math.min(rc, gc, bc);
    sat[c] = maxC > 1e-4 ? (maxC - minC) / maxC : 0;
    const maxN = Math.max(nr, ng, nb);
    const minN = Math.min(nr, ng, nb);
    relSat[c] = maxN > 1e-4 ? (maxN - minN) / maxN : 0;
  }
  const darkNorm = minFilterSeparable(normMin, w, h, patchR);
  for (let c = 0; c < cells; c += 1) {
    darkNorm[c] = Number.isFinite(darkNorm[c]) ? clamp01(darkNorm[c]!) : 0;
  }

  // Crisp small-scale texture separates textured hazy rock/foliage/buildings from flat sky and studio sweeps
  // without bleeding horizon edges far into the sky.
  const texR = Math.max(2, Math.round(Math.max(w, h) * 0.008));
  const texVisBlur = maskVis ? boxBlurSeparable(maskVis, w, h, texR) : null;
  const meanY = smoothField(y, maskVis, texVisBlur, w, h, texR);
  const ySq = new Float32Array(cells);
  for (let c = 0; c < cells; c += 1) ySq[c] = y[c]! * y[c]!;
  const meanYSq = smoothField(ySq, maskVis, texVisBlur, w, h, texR);
  const meanSat = smoothField(sat, maskVis, texVisBlur, w, h, texR);
  const meanRelSat = smoothField(relSat, maskVis, texVisBlur, w, h, texR);

  // Detect two distinct kinds of real atmospheric haze:
  // 1. Uniform / full-scene haze lifts the dark-channel floor across the entire image (even 10th percentile rises),
  //    whether the airlight is neutral white, golden-hour warm, or mountain blue.
  // 2. Partial / distant haze (crisp dark foreground + misty mountains) leaves low percentiles near zero, but lifts
  //    textured, genuinely desaturated regions well above a clear scene's dark channel.
  const allDark: number[] = [];
  const distantDark: number[] = [];
  let flatBrightCells = 0;
  for (let c = 0; c < cells; c += 1) {
    if (vis[c] === 0) continue;
    const d = darkNorm[c]!;
    allDark.push(d);
    const localStd = Math.sqrt(Math.max(0, meanYSq[c]! - meanY[c]! * meanY[c]!));
    if (localStd < 0.008 && meanY[c]! > 0.72) flatBrightCells += 1;
    if (localStd >= 0.015 && y[c]! < 0.88 && meanSat[c]! < 0.14) {
      distantDark.push(d);
    }
  }
  const flatBrightShare = visibleCells > 0 ? flatBrightCells / visibleCells : 0;
  allDark.sort((a, bVal) => a - bVal);
  distantDark.sort((a, bVal) => a - bVal);
  const p10All = allDark.length > 0 ? allDark[Math.floor(allDark.length * 0.1)]! : 0;
  const p85Distant = distantDark.length >= Math.max(16, visibleCells * 0.15)
    ? distantDark[Math.floor(distantDark.length * 0.85)]!
    : 0;

  const airBright = smoothstep(0.36, 0.72, airLuma);
  // High-key studio sweeps (white or pastel paper) are mostly flat and bright; heavy landscape fog still carries texture.
  const notStudioSweep = smoothstep(0.68, 0.48, flatBrightShare);
  const uniformHaze = notStudioSweep * smoothstep(0.1, 0.24, p10All);
  const distantHaze = notStudioSweep * smoothstep(0.32, 0.48, p85Distant);
  const sceneHaze = Math.max(uniformHaze, distantHaze * 0.85);
  // Clear dark rooms and studios stay nearly untouched at middle strength while real haze responds strongly.
  const globalGate = airBright * (0.04 + 0.96 * sceneHaze);

  // Build per-cell haze veil estimate.
  const rawVeil = new Float32Array(cells);
  // Responsive curve: 0.5 removes ~62% of detected haze cleanly; 1.0 reaches ~94%.
  const shapedOmega = 0.94 * Math.pow(omega, 0.72);
  for (let c = 0; c < cells; c += 1) {
    if (vis[c] === 0) continue;
    const d = darkNorm[c]!;
    // Subtract a small clear-scene dark-channel floor only when no uniform haze floor is present.
    const floor = 0.08 * (1 - uniformHaze);
    const excess = Math.max(0, d - floor);
    const localStd = Math.sqrt(Math.max(0, meanYSq[c]! - meanY[c]! * meanY[c]!));

    // Under uniform haze, measure chromaticity relative to airlight so warm golden mist and blue haze clear cleanly;
    // on clear or partial-haze scenes, require true low saturation so warm skin, pink fur, and red subjects stay pure.
    const effSat = meanSat[c]! * (1 - uniformHaze) + meanRelSat[c]! * uniformHaze;
    const achrom = smoothstep(0.34 + 0.14 * uniformHaze, 0.11 + 0.08 * uniformHaze, effSat);

    // Protect flat bright sweeps & clear sky (tiny local texture + high brightness); relax when uniform haze flattens contrast.
    const flatMask = smoothstep(0.016 - 0.006 * uniformHaze, 0.004, localStd) * smoothstep(0.62 + 0.12 * uniformHaze, 0.88, meanY[c]!);
    const notFlatBright = 1 - flatMask;

    // Keep pure white backdrops and speculars clean without suppressing mid-bright hazy landscapes.
    const notWhite = smoothstep(0.985, 0.85 + 0.07 * sceneHaze, y[c]!);
    // Deep shadows carry almost no white airlight veil.
    const notDark = smoothstep(0.05, 0.22, meanY[c]!);
    // In partial-haze scenes (low uniformHaze, high distantHaze), apply strong removal only where local haze is actually thick.
    const localHazeBoost = uniformHaze + (1 - uniformHaze) * smoothstep(0.2, 0.36, d);
    const localConf = achrom * notFlatBright * notWhite * notDark * (0.15 + 0.85 * localHazeBoost);
    rawVeil[c] = Math.min(MAX_VEIL, excess * shapedOmega * globalGate * localConf);
  }

  // Fast Guided Filter snaps the veil to luminance edges so silhouettes get no bright halos.
  const { slopes, bases } = fitGuidedField(y, rawVeil, maskVis, maskVisBlur, w, h, smoothR, 0.0025);
  const airMax = Math.max(ar, ag, ab, 0.25);

  for (let py = 0, idx = 0; py < height; py += 1) {
    loadRow(slopes, bases, py);
    for (let px = 0; px < width; px += 1, idx += 4) {
      if (data[idx + 3] === 0) continue;
      const r0 = data[idx]! / 255;
      const g0 = data[idx + 1]! / 255;
      const b0 = data[idx + 2]! / 255;
      const y0 = r0 * RED + g0 * GREEN + b0 * BLUE;
      const c0 = left[px]!;
      const fx = frac[px]!;
      const s = w > 1 ? rowSlope[c0]! * (1 - fx) + rowSlope[c0 + 1]! * fx : rowSlope[0]!;
      const base = w > 1 ? rowBase[c0]! * (1 - fx) + rowBase[c0 + 1]! * fx : rowBase[0]!;
      let veil = Math.min(MAX_VEIL, Math.max(0, s * y0 + base));
      if (veil <= 1e-4) continue;

      // Physical bound: the removed airlight veil can never exceed a pixel's own brightness, preventing black crush.
      const minRgb = Math.min(r0, g0, b0);
      const maxSafeVeil = (minRgb * 0.88) / airMax;
      veil = Math.max(0, softMin(veil, maxSafeVeil, 0.05));
      const t = Math.max(MIN_TRANSMISSION, 1 - veil);

      let rn = (r0 - ar * veil) / t;
      let gn = (g0 - ag * veil) / t;
      let bn = (b0 - ab * veil) / t;

      // Keep highlights from hard-clipping individual channels by softly rolling off toward 1.
      const maxOut = Math.max(rn, gn, bn);
      if (maxOut > 1) {
        const yOut = rn * RED + gn * GREEN + bn * BLUE;
        const scale = yOut < 1 ? (1 - yOut) / Math.max(1e-4, maxOut - yOut) : 0;
        rn = yOut + (rn - yOut) * scale;
        gn = yOut + (gn - yOut) * scale;
        bn = yOut + (bn - yOut) * scale;
      }

      out.data[idx] = Math.round(clamp01(rn) * 255);
      out.data[idx + 1] = Math.round(clamp01(gn) * 255);
      out.data[idx + 2] = Math.round(clamp01(bn) * 255);
    }
  }

  return out;
}
