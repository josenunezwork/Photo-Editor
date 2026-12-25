/**
 * Smooth Skin: evens out what lies between two sizes and keeps the rest. Detail finer than `smoothSkinFineSigma` (pores,
 * fine hair, the photo's own grain) is put back as it was. Marks up to about the spot size (blotches, redness, small
 * shine) move towards an edge-aware base: the guided filter of lightness that Clarity uses, so a nostril, a jaw or a
 * hairline stays where it is. The GLSL is in `@/engine/shaders/ops/smoothSkin`.
 *
 * Skin takes its colour from pigment, which moves it to red and yellow alike, and from blood, which moves it to red. So
 * redness is red beyond yellow, and one measure serves every skin: dark skin is brown and not too red, and a freckle is
 * no blemish. Light and shade scale it with the lightness, and shine takes both colours from skin.
 *
 * Redness wider than a spot (cheeks, nose, chin) moves towards the skin's own tone: the mean of redness over lightness
 * in a wide window, counted only inside the step's area (the skin that was found), the less red the more. Only what is
 * redder than that tone moves, and never past it. The same window tells how yellow the skin is: where a blue sky lights
 * it, it is less yellow than that and no redder.
 */
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export const SMOOTH_SKIN_DEFAULTS = { amount: 0.5, spotSize: 40 } as const;

/** A window whose Oklab lightness spreads by much more than sqrt(this) holds a feature of the face, not a blotch. */
export const SMOOTH_SKIN_EPS = 0.006;
/** A mark darker than its surroundings by more than this is a nostril, a lash or a line, and is let go of softly. */
export const SMOOTH_SKIN_DARK_LIMIT = 0.07;
/** Shine is lighter than its surroundings by more than a blotch is, so it may move further. */
export const SMOOTH_SKIN_LIGHT_LIMIT = 0.16;

/** What to add to the lightness of Oklab, per red and per yellow, so that a freckle is as light as the skin round it. A blemish, shade and shine still differ. */
export const SMOOTH_SKIN_PIGMENT = [-1, 3] as const;
/** Yellow over lightness, at least: blue shine is not red. */
export const SMOOTH_SKIN_LEAST_YELLOW = 0.03;

/** How much of the redness above the skin's own tone goes at full Smoothing. The rest keeps the face alive. */
export const SMOOTH_SKIN_RED_SHARE = 0.65;
/** How strongly the tone leans to the less red skin of the window, so that a red cheek does not set it. */
export const SMOOTH_SKIN_TONE_LEAN = 15;

/** Read here and not through `curveMath`, which loads later than the registry does. */
function numberParam(node: AdjustmentNode, name: keyof typeof SMOOTH_SKIN_DEFAULTS): number {
  const value = node.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : SMOOTH_SKIN_DEFAULTS[name];
}

const spotSize = (node: AdjustmentNode): number => Math.max(1, numberParam(node, 'spotSize'));

/** Sigma of the guided filter, in the source's pixels. */
export const smoothSkinSpotSigma = (node: AdjustmentNode): number => spotSize(node) / 2;
/** Sigma of the window the skin's own tone is read in: about a third of the face, whose width is some 25 spots. */
export const smoothSkinToneSigma = (node: AdjustmentNode): number => spotSize(node) * 8;
/** Detail finer than this sigma is never touched. */
export const smoothSkinFineSigma = (node: AdjustmentNode): number => Math.max(0.5, spotSize(node) / 16);
export const smoothSkinAmount = (node: AdjustmentNode): number => Math.min(1, Math.max(0, numberParam(node, 'amount')));
