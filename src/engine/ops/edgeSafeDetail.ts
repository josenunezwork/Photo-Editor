/**
 * Edge-safe detail: the one sharpening rule behind Sharpen and Clarity nodes that carry `edgeSafe: 1`
 * (docs/adr/draft-mb-sharpen.md). It moves lightness only, so hue and colourfulness stay; it keeps each pixel within
 * 0.002 (about 0.2 L*) of the lightest and darkest of its eight neighbours, so no dark or bright rim is drawn; and it eases
 * off detail smaller than about 1 % of lightness, so flat areas do not gain noise.
 *
 * `edgeSafeDetailLinear` (CPU paths) and `edgeSafeDetailGLSL` in `@/engine/shaders/ops/edgeSafeDetail` (GPU path)
 * are the same arithmetic and must change together; `edgeSafeDetail.browser.test.ts` compares them. A node without
 * the parameter renders with the older per-channel rule, byte for byte, because saved documents, Looks, presets and
 * methods hold such nodes.
 */

/** The node parameter that selects this rule. Absent (every older node) means the per-channel rule. */
export const EDGE_SAFE_DETAIL_PARAM = 'edgeSafe';

/** Sharpen and Clarity nodes a person creates now; Unsharp Mask stays GIMP's per-channel filter. */
export const EDGE_SAFE_DETAIL_OPS: ReadonlySet<string> = new Set(['sharpen', 'clarity']);

/** Detail of this size in lightness units (0..1, sRGB-encoded luminance) gets half the gain: noise coring. */
export const EDGE_SAFE_CORE = 0.01;
/**
 * How far past the lightest and darkest neighbour a pixel may go, in lightness units (about 0.2 L*). Measured on nine
 * photos: a wider margin (10 % of the neighbours' range + 0.006) drew faint rims and made edges no steeper.
 */
export const EDGE_SAFE_MARGIN = 0.002;
/**
 * Lightness detail is smaller than the per-channel linear difference the old rule scaled, and the limit removes the
 * rim that made it look crisp, so the same slider value is multiplied by this to stay as crisp or crisper.
 */
export const EDGE_SAFE_GAIN = 1.5;

/** True when a node's parameters select the edge-safe rule. */
export function usesEdgeSafeDetail(type: string, params: Readonly<Record<string, unknown>>): boolean {
  return EDGE_SAFE_DETAIL_OPS.has(type) && params[EDGE_SAFE_DETAIL_PARAM] === 1;
}

/** Clarity's gain at a pixel: mid-tones (by sRGB luma) take the full amount, black and white half of it. */
export function clarityGain(amount: number, linearR: number, linearG: number, linearB: number): number {
  const luma = encodeLightness(Math.min(1, Math.max(0, linearR))) * 0.2126
    + encodeLightness(Math.min(1, Math.max(0, linearG))) * 0.7152
    + encodeLightness(Math.min(1, Math.max(0, linearB))) * 0.0722;
  return amount * (0.5 + 0.5 * (1 - Math.abs(luma * 2 - 1))) * 2;
}

/** sRGB transfer of a linear luminance: the lightness scale the rule works on. */
export function encodeLightness(y: number): number {
  const v = Math.max(0, y);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function decodeLightness(l: number): number {
  const v = Math.max(0, l);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Lightness of a linear RGB triple. */
export function linearLightness(r: number, g: number, b: number): number {
  return encodeLightness(0.2126 * r + 0.7152 * g + 0.0722 * b);
}

/**
 * One pixel of the rule on linear RGB. `blurL` is the lightness of the blurred pixel; `lMin`/`lMax` are the lightest
 * and darkest of the 3x3 neighbourhood (centre included, transparent neighbours left out). Writes linear RGB to `out`.
 */
export function edgeSafeDetailLinear(
  r: number, g: number, b: number,
  blurL: number, lMin: number, lMax: number,
  gain: number, threshold: number,
  out: Float64Array | number[],
): void {
  const y = Math.max(0, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  const l = encodeLightness(y);
  const d = l - blurL;
  let weight = gain > 0 ? (d * d) / (d * d + EDGE_SAFE_CORE * EDGE_SAFE_CORE) : 1;
  if (threshold > 0 && Math.abs(d) < threshold) weight = 0;
  const target = Math.min(lMax + EDGE_SAFE_MARGIN, Math.max(lMin - EDGE_SAFE_MARGIN, l + gain * EDGE_SAFE_GAIN * d * weight));
  // Luminance never passes white (or the brightest channel of an HDR pixel), so the move towards grey below can fit.
  const limit = Math.max(1, r, g, b);
  const y2 = Math.min(limit, decodeLightness(target));
  let oR: number; let oG: number; let oB: number;
  if (y > 1e-5) {
    const s = y2 / y;
    oR = r * s; oG = g * s; oB = b * s;
  } else {
    oR = r + (y2 - y); oG = g + (y2 - y); oB = b + (y2 - y);
  }
  // A brightened saturated pixel past white keeps its hue by moving towards grey at the same luminance.
  const mx = Math.max(oR, oG, oB);
  if (mx > limit) {
    const t = (mx - limit) / (mx - y2);
    oR += (y2 - oR) * t; oG += (y2 - oG) * t; oB += (y2 - oB) * t;
  }
  out[0] = oR; out[1] = oG; out[2] = oB;
}
