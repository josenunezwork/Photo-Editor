/**
 * Edge-safe detail: the rule behind Sharpen and Clarity nodes that carry `edgeSafe: 1` (docs/adr/0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md).
 *
 * Both effects move Oklab lightness only and keep Oklab a and b, so hue and colourfulness stay. Both keep each pixel
 * near the lightest and darkest of its eight neighbours, so no dark or bright rim is drawn, and both roll highlights
 * and shadows off softly instead of clipping them. They differ in what "detail" is:
 * - Sharpen: lightness minus the lightness of a small Gaussian blur, as before. A pixel may pass its neighbours by a
 *   few L* (20 % of their range + 1.5 L*, at most 4 L*): a small overshoot is what makes an edge read as crisp.
 * - Clarity: lightness minus an edge-aware base, a guided filter of lightness (He, Sun and Tang, "Guided Image
 *   Filtering", 2010) over the node's radius. Strong edges stay in the base, so they carry no detail and draw no glow
 *   or dark band; texture and gentle shading do, so local contrast rises. The neighbour limit (their range again
 *   + 0.4 L*, approached softly) keeps flat areas beside an edge flat.
 *
 * `edgeSafeDetailLinear` (CPU paths) and `edgeSafeDetailGLSL` in `@/engine/shaders/ops/edgeSafeDetail` (GPU path) are the
 * same arithmetic and must change together; `edgeSafeDetail.browser.test.ts` compares them. A node without the
 * parameter renders with the older per-channel rule, byte for byte, because saved documents, Looks, presets and
 * methods hold such nodes.
 */

// Which nodes take this rule is declared once, on the ops' registry definitions (`versionedParams`, read by
// `usesEdgeSafeDetail` in `registry.ts`); this module stays import-free so workers can share the arithmetic.

/** Sharpen: detail of this size in Oklab lightness (0..1) gets half the gain, so flat areas gain little noise. */
export const EDGE_SAFE_CORE = 0.01;
/** Sharpen: the slider value is multiplied by this (lightness detail is smaller than the per-channel difference). */
export const EDGE_SAFE_GAIN = 2;
/** Sharpen: how far past its neighbours' range a pixel may go: this share of the range, plus `_ABS`, at most `_CAP`. */
export const EDGE_SAFE_MARGIN_REL = 0.2;
export const EDGE_SAFE_MARGIN_ABS = 0.015;
export const EDGE_SAFE_MARGIN_CAP = 0.04;
/** Sharpen (`calmFlats: 1`): 3x3 lightness spread below `calm` stays quiet, ramping smoothly to full gain by this multiple. */
export const EDGE_SAFE_CALM_PER_SIGMA = 0.016;
export const EDGE_SAFE_CALM_CAP = 0.03;
export const EDGE_SAFE_CALM_RAMP = 2.5;

/**
 * Clarity: guided-filter regularisation. A window whose lightness spread is well above sqrt(0.004) ≈ 0.06 (a step of
 * about 13 L*) counts as an edge and keeps it; 0.016 let a 30 L* step through half-smoothed, which lit up the
 * texture beside it.
 */
export const CLARITY_EPS = 0.004;
/** Clarity: the guided filter's Gaussian sigma is the node's radius divided by this. */
export const CLARITY_RADIUS_DIVISOR = 2;
/**
 * Clarity: amount multiplier, chosen blind on nine photos (6 beat 5 on clearness at equal naturalness). Twice this
 * drove texture into the limits below, which flattened it into blotches.
 */
export const CLARITY_GAIN = 6;
/** Clarity: detail under this lightness is eased off (noise coring). */
export const CLARITY_CORE = 0.004;
/**
 * Clarity: how far past its neighbours' range a pixel may go: this share of the range plus `_ABS`, approached softly
 * (tanh) so strong texture does not flatten into plateaus.
 */
export const CLARITY_MARGIN_REL = 1;
export const CLARITY_MARGIN_ABS = 0.004;

/** Share of the room to black (or white) a move may use; the tanh roll-off approaches it softly. */
export const EDGE_SAFE_ROLLOFF = 0.6;

/** Gaussian sigma of Clarity's guided filter for a node radius. */
export function clarityGuideSigma(radius: number): number {
  return Math.max(1, radius) / CLARITY_RADIUS_DIVISOR;
}

/** Lightness spread below which Sharpen (`calmFlats: 1`) leaves flat areas alone, growing with radius up to `EDGE_SAFE_CALM_CAP`. */
export function sharpenCalmFloor(stdDev: number): number {
  return Math.min(EDGE_SAFE_CALM_CAP, Math.max(0, stdDev) * EDGE_SAFE_CALM_PER_SIGMA);
}

/** Oklab (Björn Ottosson, 2020) of a linear sRGB triple, written to `out` as [L, a, b]. */
export function linearToOklab(r: number, g: number, b: number, out: Float64Array | number[]): void {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** Oklab lightness of a linear sRGB triple: the scale the rule works on. */
export function linearLightness(r: number, g: number, b: number): number {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

/** Moves lightness `l` by `u` with a soft shoulder: it never uses more than `EDGE_SAFE_ROLLOFF` of the room left. */
function rollOff(l: number, u: number): number {
  const room = Math.max(1e-4, u >= 0 ? 1 - l : l) * EDGE_SAFE_ROLLOFF;
  const k = Math.tanh(Math.min(Math.abs(u) / room, 10));
  return u >= 0 ? l + room * k : l - room * k;
}


/**
 * One pixel of the rule on linear RGB. `baseL` is the lightness the detail is measured against (Sharpen: the blurred
 * pixel's; Clarity: the guided filter's). `lMin`/`lMax` are the darkest and lightest lightness of the 3x3 neighbourhood
 * (centre included, transparent neighbours left out). `amount` is the slider value. Writes linear RGB to `out`.
 */
export function edgeSafeDetailLinear(
  r: number, g: number, b: number,
  baseL: number, lMin: number, lMax: number,
  amount: number, threshold: number, clarity: boolean,
  out: Float64Array | number[],
  calm = 0,
): void {
  const { abs, cbrt, max, min } = Math;
  const cl = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const cm = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const cs = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const l = 0.2104542553 * cl + 0.793617785 * cm - 0.0040720468 * cs;
  const d = l - baseL;
  const spread = lMax - lMin;
  let target: number;
  if (clarity) {
    const weight = (d * d) / (d * d + CLARITY_CORE * CLARITY_CORE);
    const mid = 1 - abs(min(1, max(0, l)) * 2 - 1);
    const margin = CLARITY_MARGIN_REL * spread + CLARITY_MARGIN_ABS;
    // A negative amount smooths towards the base: -1 removes mid-tone detail, never inverts it.
    target = l + amount * (amount >= 0 ? CLARITY_GAIN : 1) * (0.5 + 0.5 * mid) * d * weight;
    if (target > lMax) target = lMax + margin * Math.tanh(min((target - lMax) / margin, 10));
    else if (target < lMin) target = lMin - margin * Math.tanh(min((lMin - target) / margin, 10));
  } else {
    let weight = amount > 0 ? (d * d) / (d * d + EDGE_SAFE_CORE * EDGE_SAFE_CORE) : 1;
    if (amount > 0 && calm > 0) {
      const s = min(1, max(0, (spread - calm) / ((EDGE_SAFE_CALM_RAMP - 1) * calm)));
      weight *= s * s * (3 - 2 * s);
    }
    if (threshold > 0 && abs(d) < threshold) weight = 0;
    const margin = min(EDGE_SAFE_MARGIN_CAP, EDGE_SAFE_MARGIN_REL * spread + EDGE_SAFE_MARGIN_ABS);
    target = min(lMax + margin, max(lMin - margin, l + amount * EDGE_SAFE_GAIN * d * weight));
  }
  const delta = max(0, rollOff(l, target - l)) - l;
  // Back to linear RGB with a and b kept, as a change to the pixel: Oklab adds lightness to each cube-rooted cone
  // response with weight 1, so the change is M⁻¹ · ((c + δ)³ − c³). A zero move returns the pixel bit for bit.
  const dl = delta * (3 * cl * cl + 3 * cl * delta + delta * delta);
  const dm = delta * (3 * cm * cm + 3 * cm * delta + delta * delta);
  const ds = delta * (3 * cs * cs + 3 * cs * delta + delta * delta);
  let oR = r + 4.0767416621 * dl - 3.3077115913 * dm + 0.2309699292 * ds;
  let oG = g - 1.2684380046 * dl + 2.6097574011 * dm - 0.3413193965 * ds;
  let oB = b - 0.0041960863 * dl - 0.7034186147 * dm + 1.707614701 * ds;
  // Out of gamut (past white, or below black): step back towards the original pixel, which is in gamut and has the
  // same a and b, just far enough. Moving towards grey instead would change colourfulness at saturated edges.
  const ceiling = max(1, r, g, b);
  const floor = min(0, r, g, b);
  const clip = (o: number, o0: number): number =>
    o > ceiling ? (o - ceiling) / max(o - o0, 1e-6) : o < floor ? (floor - o) / max(o0 - o, 1e-6) : 0;
  const t = min(1, max(clip(oR, r), clip(oG, g), clip(oB, b)));
  if (t > 0) {
    oR += (r - oR) * t; oG += (g - oG) * t; oB += (b - oB) * t;
  }
  out[0] = oR; out[1] = oG; out[2] = oB;
}
