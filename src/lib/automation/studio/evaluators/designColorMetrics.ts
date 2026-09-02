/**
 * Colour metric primitives for the DT3 design evaluators.
 *
 * Three formulas live here and nowhere else in the repo, so an evaluator can
 * never grow a private variant that drifts:
 *
 * - **WCAG 2.x relative luminance and contrast ratio** — the normative
 *   accessibility measure, and the only one of the three that is a ratified
 *   standard rather than a draft.
 * - **APCA Lc** — perceptually far better for design review (it knows about
 *   polarity and about the fact that dark-on-light and light-on-dark are not
 *   the same problem), but it is a WCAG 3 *draft*, so callers must never let it
 *   raise a blocker on its own.
 * - **Dichromat simulation** — so `colour-vision` can measure how much ink/ground
 *   separation survives for a red-, green- or blue-blind reader.
 *
 * CIEDE2000 is deliberately absent: `../../agent/agentColorDifference` already
 * ships a test-vector-validated implementation from the Sighted Agent program,
 * and a second copy would be a second thing to be wrong.
 *
 * Everything here is a pure number-in/number-out function. No DOM, no GL, no
 * allocation beyond small local records.
 */
import { linearToSrgbChannel, srgbToLinearChannel } from '../../../color/color';

/** A straight sRGB colour with 0…255 integer channels. */
export interface DesignSrgb8V1 {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type DesignColorVisionDeficiencyV1 = 'protanope' | 'deuteranope' | 'tritanope';

export const DESIGN_COLOR_VISION_DEFICIENCIES_V1: readonly DesignColorVisionDeficiencyV1[] =
  Object.freeze(['protanope', 'deuteranope', 'tritanope']);

const HEX = /^#[0-9a-f]{6}$/iu;

/**
 * Parse `#rrggbb`. Refusal, never repair: a malformed brand colour throws where
 * it is read rather than becoming a plausible-looking black that would quietly
 * pass a palette-conformance check.
 */
export function parseDesignHexColorV1(value: string): DesignSrgb8V1 {
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new TypeError('Design colour must be a #rrggbb hex string.');
  }
  return Object.freeze({
    r: Number.parseInt(value.slice(1, 3), 16),
    g: Number.parseInt(value.slice(3, 5), 16),
    b: Number.parseInt(value.slice(5, 7), 16),
  });
}

/**
 * WCAG 2.x relative luminance (WCAG 2.2, "relative luminance" definition):
 * 0.2126 R + 0.7152 G + 0.0722 B over sRGB channels linearized with the
 * piecewise transfer function. `srgbToLinearChannel` is the shipped one.
 */
export function designRelativeLuminanceV1(color: DesignSrgb8V1): number {
  return srgbToLinearChannel(color.r / 255) * 0.2126
    + srgbToLinearChannel(color.g / 255) * 0.7152
    + srgbToLinearChannel(color.b / 255) * 0.0722;
}

/** WCAG 2.2 contrast ratio (L1 + 0.05) / (L2 + 0.05); 1.0 … 21.0. */
export function designWcagContrastRatioV1(a: DesignSrgb8V1, b: DesignSrgb8V1): number {
  const first = designRelativeLuminanceV1(a);
  const second = designRelativeLuminanceV1(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

// APCA 0.98G-4g constants, from the published reference implementation
// (Somers, "Accessible Perceptual Contrast Algorithm", W3C WCAG 3 draft work).
// They are named exactly as the reference names them so the two can be diffed.
const APCA_MAIN_TRC = 2.4;
const APCA_RCO = 0.2126729;
const APCA_GCO = 0.7151522;
const APCA_BCO = 0.0721750;
const APCA_NORM_BG = 0.56;
const APCA_NORM_TXT = 0.57;
const APCA_REV_TXT = 0.62;
const APCA_REV_BG = 0.65;
const APCA_BLK_THRS = 0.022;
const APCA_BLK_CLMP = 1.414;
const APCA_SCALE = 1.14;
const APCA_LO_OFFSET = 0.027;
const APCA_DELTA_Y_MIN = 0.0005;
const APCA_LO_CLIP = 0.1;

/**
 * APCA screen luminance: a *simple* 2.4 power curve on the encoded value, not
 * the piecewise sRGB transfer function. This is not an oversight in the
 * algorithm — APCA models the display's actual output, and the piecewise toe of
 * the sRGB encoding is not what a display does. Using WCAG's linearization here
 * would silently produce wrong Lc values near black.
 */
function apcaScreenLuminance(color: DesignSrgb8V1): number {
  return APCA_RCO * (color.r / 255) ** APCA_MAIN_TRC
    + APCA_GCO * (color.g / 255) ** APCA_MAIN_TRC
    + APCA_BCO * (color.b / 255) ** APCA_MAIN_TRC;
}

/**
 * APCA lightness contrast, signed: positive for dark text on a light ground
 * (normal polarity), negative for light text on a dark ground. Callers that
 * only care about magnitude take the absolute value; callers that care about
 * *which* polarity a design uses have it here rather than having to re-derive it.
 *
 * Returns exactly 0 inside the algorithm's own dead zones (|ΔY| below
 * `deltaYmin`, or |Sapc| below `loClip`) — that is the algorithm reporting "this
 * pair carries no usable contrast", not a failure to measure.
 */
export function designApcaLightnessContrastV1(text: DesignSrgb8V1, background: DesignSrgb8V1): number {
  const rawText = apcaScreenLuminance(text);
  const rawBackground = apcaScreenLuminance(background);
  // Soft-clamp near black: below the threshold, flare and display black level
  // compress real contrast, and the clamp models that instead of pretending
  // #000 and #050505 are far apart.
  const textY = rawText > APCA_BLK_THRS ? rawText : rawText + (APCA_BLK_THRS - rawText) ** APCA_BLK_CLMP;
  const backgroundY = rawBackground > APCA_BLK_THRS
    ? rawBackground
    : rawBackground + (APCA_BLK_THRS - rawBackground) ** APCA_BLK_CLMP;
  if (Math.abs(backgroundY - textY) < APCA_DELTA_Y_MIN) return 0;
  if (backgroundY > textY) {
    const sapc = (backgroundY ** APCA_NORM_BG - textY ** APCA_NORM_TXT) * APCA_SCALE;
    return sapc < APCA_LO_CLIP ? 0 : (sapc - APCA_LO_OFFSET) * 100;
  }
  const sapc = (backgroundY ** APCA_REV_BG - textY ** APCA_REV_TXT) * APCA_SCALE;
  return sapc > -APCA_LO_CLIP ? 0 : (sapc + APCA_LO_OFFSET) * 100;
}

// Viénot, Brettel & Mollon (1999), "Digital video colourmaps for checking the
// legibility of displays by dichromats": linear RGB → LMS, collapse the missing
// cone's response onto the surviving plane, and come back. The tritan matrix is
// Brettel, Viénot & Mollon (1997). These are the matrices every mainstream
// simulator uses; they are approximations of a dichromat's percept, not a
// measurement of one, and the evaluator's comment says so.
const RGB_TO_LMS = Object.freeze([
  17.8824, 43.5161, 4.11935,
  3.45565, 27.1554, 3.86714,
  0.0299566, 0.184309, 1.46709,
]);
const LMS_TO_RGB = Object.freeze([
  0.080944447900, -0.130504409000, 0.116721066000,
  -0.010248533500, 0.054019326600, -0.113614708000,
  -0.000365296938, -0.004121614690, 0.693511405000,
]);

function simulateLms(
  deficiency: DesignColorVisionDeficiencyV1,
  l: number, m: number, s: number,
): readonly [number, number, number] {
  if (deficiency === 'protanope') return [2.02344 * m - 2.52581 * s, m, s];
  if (deficiency === 'deuteranope') return [l, 0.494207 * l + 1.24827 * s, s];
  return [l, m, -0.395913 * l + 0.801109 * m];
}

/**
 * Simulate how a dichromat sees an sRGB colour. The round trip clamps into the
 * display gamut on the way out; that clamp is a property of the destination
 * device (an out-of-gamut LMS projection has no sRGB value), not a repair of
 * caller input, so it is done here rather than refused.
 */
export function simulateDesignColorVisionV1(
  color: DesignSrgb8V1,
  deficiency: DesignColorVisionDeficiencyV1,
): DesignSrgb8V1 {
  const r = srgbToLinearChannel(color.r / 255);
  const g = srgbToLinearChannel(color.g / 255);
  const b = srgbToLinearChannel(color.b / 255);
  const l = RGB_TO_LMS[0]! * r + RGB_TO_LMS[1]! * g + RGB_TO_LMS[2]! * b;
  const m = RGB_TO_LMS[3]! * r + RGB_TO_LMS[4]! * g + RGB_TO_LMS[5]! * b;
  const s = RGB_TO_LMS[6]! * r + RGB_TO_LMS[7]! * g + RGB_TO_LMS[8]! * b;
  const [ls, ms, ss] = simulateLms(deficiency, l, m, s);
  const rr = LMS_TO_RGB[0]! * ls + LMS_TO_RGB[1]! * ms + LMS_TO_RGB[2]! * ss;
  const gg = LMS_TO_RGB[3]! * ls + LMS_TO_RGB[4]! * ms + LMS_TO_RGB[5]! * ss;
  const bb = LMS_TO_RGB[6]! * ls + LMS_TO_RGB[7]! * ms + LMS_TO_RGB[8]! * ss;
  return Object.freeze({
    r: Math.round(Math.min(255, Math.max(0, linearToSrgbChannel(rr) * 255))),
    g: Math.round(Math.min(255, Math.max(0, linearToSrgbChannel(gg) * 255))),
    b: Math.round(Math.min(255, Math.max(0, linearToSrgbChannel(bb) * 255))),
  });
}
