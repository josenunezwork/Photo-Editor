// Zero-import routing policy between classical fill and MI-GAN guided fill so fill callers
// can decide cheaply (< 5 ms even at 24 MP) without pulling segmentation, LiteRT, or texture-fill code.

const FILL_KNOWN = 0;
const FILL_HOLE = 1;

/**
 * Automatic routing thresholds between classical fill and MI-GAN guided fill,
 * derived from the 10-photo x 3-size (30-case) benchmark:
 *  - All 10 small-spot cases (< 36,000 px) stay on classical fill (fast and clean).
 *  - Thin scratches / wires (< 96 px min span) stay on classical line-carrying fill.
 *  - Plain / even single-surface surrounds (std < 24 and low bin/edge diversity) stay on classical fill.
 *  - Medium/large holes on multi-surface or structured surrounds use MI-GAN + full-res texture synthesis.
 */
export const GUIDED_FILL_POLICY = /* @__PURE__ */ Object.freeze({
  minHoleShortEdgePx: 96,
  minHoleLongEdgePx: 180,
  minHolePixels: 36_000,
  minKnownPixels: 16_000,
  ringWidthPx: 24,
  minRingColorStd: 24,
  minRingColorBins: 26,
  minRingEdgeFrac: 0.05,
  edgeGradientThreshold: 16,
});

export interface GuidedFillDecision {
  readonly useGuided: boolean;
  readonly reason: 'use-guided' | 'too-small' | 'too-narrow' | 'too-little-surround' | 'even-ground';
  readonly holePixels: number;
  readonly knownPixels: number;
  readonly holeBox: Readonly<{ x0: number; y0: number; x1: number; y1: number }>;
  readonly ringColorStd: number;
  readonly ringColorBins: number;
  readonly ringEdgeFrac: number;
}

/**
 * Pure, fast (< 5 ms even at 24 MP) selector deciding whether a hole benefits from
 * MI-GAN structural guidance or should stay on classical Content-Aware Fill.
 */
export function analyzeHoleForGuidedFill(
  width: number,
  height: number,
  pixels: Uint8ClampedArray | Uint8Array,
  state: Uint8Array,
): GuidedFillDecision {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let holePixels = 0;
  let knownPixels = 0;

  for (let y = 0, p = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, p += 1) {
      const st = state[p];
      if (st === FILL_HOLE) {
        holePixels += 1;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      } else if (st === FILL_KNOWN) {
        knownPixels += 1;
      }
    }
  }

  const holeBox = x1 >= x0
    ? { x0, y0, x1: x1 + 1, y1: y1 + 1 }
    : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const holeW = holeBox.x1 - holeBox.x0;
  const holeH = holeBox.y1 - holeBox.y0;
  const shortEdge = Math.min(holeW, holeH);
  const longEdge = Math.max(holeW, holeH);

  const emptyStats = { holePixels, knownPixels, holeBox, ringColorStd: 0, ringColorBins: 0, ringEdgeFrac: 0 };
  if (holePixels < GUIDED_FILL_POLICY.minHolePixels || longEdge < GUIDED_FILL_POLICY.minHoleLongEdgePx) {
    return { useGuided: false, reason: 'too-small', ...emptyStats };
  }
  if (shortEdge < GUIDED_FILL_POLICY.minHoleShortEdgePx) {
    return { useGuided: false, reason: 'too-narrow', ...emptyStats };
  }
  if (knownPixels < GUIDED_FILL_POLICY.minKnownPixels) {
    return { useGuided: false, reason: 'too-little-surround', ...emptyStats };
  }

  const ring = GUIDED_FILL_POLICY.ringWidthPx;
  const rx0 = Math.max(0, holeBox.x0 - ring);
  const ry0 = Math.max(0, holeBox.y0 - ring);
  const rx1 = Math.min(width, holeBox.x1 + ring);
  const ry1 = Math.min(height, holeBox.y1 + ring);
  const ringArea = (rx1 - rx0) * (ry1 - ry0);
  const stride = ringArea > 180_000 ? Math.max(2, Math.floor(Math.sqrt(ringArea / 90_000))) : 1;

  let samples = 0;
  let sumR = 0, sumG = 0, sumB = 0;
  let sqR = 0, sqG = 0, sqB = 0;
  let edgeHits = 0;
  const bins = new Uint32Array(4096);

  for (let y = ry0; y < ry1; y += stride) {
    for (let x = rx0; x < rx1; x += stride) {
      const p = y * width + x;
      if (state[p] !== FILL_KNOWN) continue;
      let nearHole = false;
      const checkStep = Math.max(4, ring >> 1);
      for (let dy = -ring; dy <= ring && !nearHole; dy += checkStep) {
        const ny = y + dy;
        if (ny < holeBox.y0 || ny >= holeBox.y1) continue;
        for (let dx = -ring; dx <= ring; dx += checkStep) {
          const nx = x + dx;
          if (nx < holeBox.x0 || nx >= holeBox.x1) continue;
          if (state[ny * width + nx] === FILL_HOLE) { nearHole = true; break; }
        }
      }
      if (!nearHole) continue;
      const o = p * 4;
      const r = pixels[o]!;
      const g = pixels[o + 1]!;
      const b = pixels[o + 2]!;
      samples += 1;
      sumR += r; sumG += g; sumB += b;
      sqR += r * r; sqG += g * g; sqB += b * b;
      bins[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)] += 1;
      if (x + 1 < width && y + 1 < height && state[p + 1] === FILL_KNOWN && state[p + width] === FILL_KNOWN) {
        const l0 = (r + 2 * g + b) * 0.25;
        const lx = (pixels[o + 4]! + 2 * pixels[o + 5]! + pixels[o + 6]!) * 0.25;
        const oDown = (p + width) * 4;
        const ly = (pixels[oDown]! + 2 * pixels[oDown + 1]! + pixels[oDown + 2]!) * 0.25;
        if (Math.abs(lx - l0) + Math.abs(ly - l0) >= GUIDED_FILL_POLICY.edgeGradientThreshold) edgeHits += 1;
      }
    }
  }

  if (samples < 64) {
    return { useGuided: false, reason: 'too-little-surround', ...emptyStats };
  }

  const varR = Math.max(0, sqR / samples - (sumR / samples) ** 2);
  const varG = Math.max(0, sqG / samples - (sumG / samples) ** 2);
  const varB = Math.max(0, sqB / samples - (sumB / samples) ** 2);
  const ringColorStd = Math.sqrt(varR + varG + varB);
  const minBinCount = Math.max(2, Math.floor(samples * 0.002));
  let ringColorBins = 0;
  for (let i = 0; i < bins.length; i += 1) {
    if (bins[i]! >= minBinCount) ringColorBins += 1;
  }
  const ringEdgeFrac = edgeHits / samples;

  const isStructured = ringColorStd >= GUIDED_FILL_POLICY.minRingColorStd
    || (ringColorBins >= GUIDED_FILL_POLICY.minRingColorBins && ringEdgeFrac >= GUIDED_FILL_POLICY.minRingEdgeFrac);

  return {
    useGuided: isStructured,
    reason: isStructured ? 'use-guided' : 'even-ground',
    holePixels,
    knownPixels,
    holeBox,
    ringColorStd,
    ringColorBins,
    ringEdgeFrac,
  };
}
