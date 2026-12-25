/**
 * Smooth Skin: evens out what lies between two sizes and keeps the rest. Detail finer than `smoothSkinFineSigma` (pores,
 * fine hair, the photo's own grain) is put back as it was. Marks up to about the spot size (blotches, redness, small
 * shine) move towards an edge-aware base: the guided filter of lightness that Clarity uses, so a nostril, a jaw or a
 * hairline stays where it is. The GLSL is in `@/engine/shaders/ops/smoothSkin`.
 */
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export const SMOOTH_SKIN_DEFAULTS = { amount: 0.5, spotSize: 40 } as const;

/** A window whose Oklab lightness spreads by much more than sqrt(this) holds a feature of the face, not a blotch. */
export const SMOOTH_SKIN_EPS = 0.006;
/** A mark darker than its surroundings by more than this is a nostril, a lash or a line, and is let go of softly. */
export const SMOOTH_SKIN_DARK_LIMIT = 0.07;
/** Shine is lighter than its surroundings by more than a blotch is, so it may move further. */
export const SMOOTH_SKIN_LIGHT_LIMIT = 0.16;

/** Read here and not through `curveMath`, which loads later than the registry does. */
function numberParam(node: AdjustmentNode, name: keyof typeof SMOOTH_SKIN_DEFAULTS): number {
  const value = node.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : SMOOTH_SKIN_DEFAULTS[name];
}

const spotSize = (node: AdjustmentNode): number => Math.max(1, numberParam(node, 'spotSize'));

/** Sigma of the guided filter, in the source's pixels. */
export const smoothSkinSpotSigma = (node: AdjustmentNode): number => spotSize(node) / 2;
/** Detail finer than this sigma is never touched. */
export const smoothSkinFineSigma = (node: AdjustmentNode): number => Math.max(0.5, spotSize(node) / 16);
export const smoothSkinAmount = (node: AdjustmentNode): number => Math.min(1, Math.max(0, numberParam(node, 'amount')));
