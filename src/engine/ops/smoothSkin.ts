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
 *
 * A node with `BLOOD_INDEX_PARAM` reads redness as light that blood has swallowed instead. Blood takes green and blue out
 * of the light by a share, on fair and on dark skin alike, and pigment takes blue by more than green. So red over green,
 * less a part of green over blue, both as logarithms, is the same for any amount of pigment or shade, and only blood lifts
 * it. What a blotch has beyond the skin round it is given back as green and blue, and with it the light a blotch lacks.
 * On the side of a face that the sky lights the skin is less red by nature, and it is judged by that.
 * Fair skin blushes by nature, and that is its complexion: the less pigment the skin has, the more redness counts as its own.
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

/** Hidden versioned setting of Smooth Skin: `1` finds redness by the light blood swallows; absent is the older rule, which hardly saw it on warm and dark skin, kept so stored edits do not change. */
export const BLOOD_INDEX_PARAM = 'bloodIndex';
/** Optional localized asymmetric blotch list `[cx, cy, rx, ry, baseBlood, ...]` in normalized top-left coordinates. */
export const BLOOD_BLOTCHES_PARAM = 'blotches';
export const MAX_BLOOD_BLOTCHES = 8;
/** How much of the logarithm of green over blue is taken from that of red over green, so that pigment cancels out. */
export const BLOOD_PIGMENT = 0.85;
/** Keeps the logarithms calm in deep shade. */
export const BLOOD_FLOOR = 0.004;
/** How strongly the skin's own index leans to the less red skin of the window. */
export const BLOOD_LEAN = 1;
/** Less than the first is the life of a face and stays; from the second on it is a blotch. */
export const BLOOD_STAYS = 0.05, BLOOD_BLOTCH = 0.25;
/** By how much the index of the fairest skin may lie above its own before it counts, and between which depths of pigment that ends. */
export const BLOOD_BLUSH = 0.45, BLOOD_FAIR = 0.44, BLOOD_TANNED = 0.53;
/** By how much the skin's own index falls with the depth of pigment that a blue sky hides, on the side of a face it lights. */
export const BLOOD_SKY = 0.45;
/** So much less depth of pigment than round about is no sky yet. */
export const BLOOD_SKY_FROM = 0.1;
/** What one step of the index is worth in the logarithms of green and of blue. */
export const BLOOD_GIVES_BACK = [1.13, 1.29] as const;

/** How much light blood has swallowed in linear RGB: invariant to pigment depth and shade. */
export function bloodIndex(r: number, g: number, b: number): number {
  const lr = Math.log(Math.max(r, 0) + BLOOD_FLOOR);
  const lg = Math.log(Math.max(g, 0) + BLOOD_FLOOR);
  const lb = Math.log(Math.max(b, 0) + BLOOD_FLOOR);
  return lr - lg - BLOOD_PIGMENT * (lg - lb);
}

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
export const usesBloodIndex = (node: AdjustmentNode): boolean => node.params[BLOOD_INDEX_PARAM] === 1;
export const smoothSkinAmount = (node: AdjustmentNode): number => Math.min(1, Math.max(0, numberParam(node, 'amount')));

export interface SmoothSkinBlotchUniforms {
  readonly count: number;
  readonly rects: Float32Array;
  readonly base: Float32Array;
}

/** Unpacks optional localized blotch ellipses into fixed-size GPU uniform buffers. */
export function smoothSkinBlotches(node: AdjustmentNode): SmoothSkinBlotchUniforms {
  const rects = new Float32Array(MAX_BLOOD_BLOTCHES * 4);
  const base = new Float32Array(MAX_BLOOD_BLOTCHES);
  const raw = node.params[BLOOD_BLOTCHES_PARAM];
  if (!Array.isArray(raw) || raw.length < 5) return { count: 0, rects, base };
  let count = 0;
  for (let i = 0; i + 4 < raw.length && count < MAX_BLOOD_BLOTCHES; i += 5) {
    const cx = Number(raw[i]), cy = Number(raw[i + 1]), rx = Number(raw[i + 2]), ry = Number(raw[i + 3]), bb = Number(raw[i + 4]);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(rx > 1e-4) || !(ry > 1e-4) || !Number.isFinite(bb)) continue;
    rects[count * 4] = cx; rects[count * 4 + 1] = cy; rects[count * 4 + 2] = rx; rects[count * 4 + 3] = ry;
    base[count] = bb;
    count += 1;
  }
  return { count, rects, base };
}
