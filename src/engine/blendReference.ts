/**
 * CPU reference implementations of the shipped blend/composite math.
 *
 * Every function here is a line-for-line transliteration of `src/engine/shaders/blend.ts`
 * (`blendModeGLSL`) and `src/engine/shaders/common.ts` (`colorManagementGLSL`), which in turn
 * follow `GIMP_ALGORITHMS.md` §1.1 (per-channel `f`), §1.2 (whole-pixel component modes),
 * §1.3 (the UNION / CLIP_TO_BACKDROP compositing equations) and §1.5.1 (Color erase).
 *
 * Why this module exists (IMP17 lane H / sweep §B6): the blend tests used to declare their
 * reference arithmetic inside `blendModes.test.ts`, so they asserted numbers the test itself
 * computed — a tautology that could not notice the GPU drifting away from it. Hoisting the
 * references into a shipped module lets a GPU↔CPU parity canary
 * (`src/engine/shaders/blend.parity.test.ts`) drive *the same* reference the unit tests assert
 * against, so one CPU implementation is the single expectation for both.
 *
 * Scope is deliberately partial, and the admission test is explicit: an `f` belongs here when it
 * is a closed form with no `safe_div` and no discontinuity a sample could land on. That covers
 * Normal, the min/max pair, the whole-pixel Luma pair, and the arithmetic family (Multiply,
 * Screen, Overlay, Difference, Exclusion, Addition, Subtract, Hard light, Soft light, Grain
 * extract, Grain merge, Linear burn, Linear light, Pin light), plus the structural and
 * Color-erase modes below.
 *
 * Everything else throws rather than silently returning a wrong number: Divide / Dodge / Burn /
 * Vivid light are built on `safe_div`, whose behaviour near zero needs its own tolerance story;
 * Hard mix is a step function with a real cliff; the HSV/HSL/LCh component family needs a hue
 * crossover budget; and Dissolve's coverage comes from a per-fragment hash. Growing that set is a
 * per-mode job with its own proof, not a sweep — see §B6.
 *
 * Conventions (GIMP_ALGORITHMS.md §0): channels are 0..1, alpha is **straight** (not
 * premultiplied), `base` is the backdrop, `layer` the upper pixel, `comp` the blend output, and
 * `opacity` already folds layer opacity × mask × clipping-base coverage exactly as the
 * compositor's `uOpacity` uniform does.
 */

import { BLEND_F, type BlendModeDefinition } from './blendModes';

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

/** Mirrors `EPSILON` in `blendModeGLSL`. */
export const BLEND_EPSILON = 1e-6;

/** Mirrors `SAFE_DIV_MAX` in `blendModeGLSL`. */
export const SAFE_DIV_MAX = 1e6;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Mirrors `safe_div(float, float)` in `blendModeGLSL`. */
export function safeDiv(a: number, b: number): number {
  if (Math.abs(a) <= BLEND_EPSILON) {
    return 0;
  }

  return Math.min(SAFE_DIV_MAX, Math.max(-SAFE_DIV_MAX, a / b));
}

/** Mirrors `srgb_to_linear(float)` in `colorManagementGLSL`. */
export function srgbToLinear(c: number): number {
  return c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92;
}

/** Mirrors `linear_to_srgb(float)` in `colorManagementGLSL`. */
export function linearToSrgb(c: number): number {
  return c > 0.003130804954 ? 1.055 * Math.pow(c, 1 / 2.4) - 0.055 : 12.92 * c;
}

export function srgbToLinearRgb(c: Rgb): Rgb {
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

export function linearToSrgbRgb(c: Rgb): Rgb {
  return [linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2])];
}

export function clamp01Rgb(c: Rgb): Rgb {
  return [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])];
}

export function rgbOf(rgba: Rgba): Rgb {
  return [rgba[0], rgba[1], rgba[2]];
}

/** Mirrors `lumY()` — the linear luminance weights the shader uses for the Luma modes. */
export function lumY(rgb: Rgb): number {
  return 0.2225 * rgb[0] + 0.7169 * rgb[1] + 0.0606 * rgb[2];
}

/** Mirrors `channel_overlay(float, float)` in `blendModeGLSL`. */
export function channelOverlay(base: number, layer: number): number {
  return base < 0.5 ? 2 * base * layer : 1 - 2 * (1 - layer) * (1 - base);
}

/** Mirrors `channel_hard_light(float, float)` — note the in-`f` clamps, which are part of the formula. */
export function channelHardLight(base: number, layer: number): number {
  return layer > 0.5
    ? Math.min(1 - (1 - base) * (1 - (layer - 0.5) * 2), 1)
    : Math.min(base * (layer * 2), 1);
}

/** Mirrors `channel_linear_light(float, float)`. */
export function channelLinearLight(base: number, layer: number): number {
  return layer <= 0.5 ? base + 2 * layer - 1 : base + 2 * (layer - 0.5);
}

/** Mirrors `channel_pin_light(float, float)`. */
export function channelPinLight(base: number, layer: number): number {
  return layer > 0.5 ? Math.max(base, 2 * (layer - 0.5)) : Math.min(base, 2 * layer);
}

/** Mirrors the `fIndex == 15` branch — GIMP's soft light, a blend of the multiply and screen results. */
export function channelSoftLight(base: number, layer: number): number {
  return (1 - base) * (base * layer) + base * (1 - (1 - base) * (1 - layer));
}

function perChannel(base: Rgb, layer: Rgb, f: (base: number, layer: number) => number): Rgb {
  return [f(base[0], layer[0]), f(base[1], layer[1]), f(base[2], layer[2])];
}

/**
 * Per-channel / whole-pixel blend function `f`, mirroring `apply_f()` for the modes with a CPU
 * reference. Inputs are already in the mode's blend space (§1.4): callers convert first.
 */
export function blendF(fIndex: number, base: Rgb, layer: Rgb): Rgb {
  switch (fIndex) {
    case BLEND_F.NORMAL:
      return layer;
    case BLEND_F.MULTIPLY:
      return [base[0] * layer[0], base[1] * layer[1], base[2] * layer[2]];
    case BLEND_F.SCREEN:
      return [
        1 - (1 - base[0]) * (1 - layer[0]),
        1 - (1 - base[1]) * (1 - layer[1]),
        1 - (1 - base[2]) * (1 - layer[2]),
      ];
    case BLEND_F.DARKEN:
      return [
        Math.min(base[0], layer[0]),
        Math.min(base[1], layer[1]),
        Math.min(base[2], layer[2]),
      ];
    case BLEND_F.LIGHTEN:
      return [
        Math.max(base[0], layer[0]),
        Math.max(base[1], layer[1]),
        Math.max(base[2], layer[2]),
      ];
    // The arithmetic family (§1.1): closed forms, no `safe_div`, and continuous across every
    // branch point — Overlay, Hard light, Linear light and Pin light all agree with themselves
    // where their two pieces meet, so no sample can land on a cliff.
    case BLEND_F.OVERLAY:
      return perChannel(base, layer, channelOverlay);
    case BLEND_F.DIFFERENCE:
      return [Math.abs(base[0] - layer[0]), Math.abs(base[1] - layer[1]), Math.abs(base[2] - layer[2])];
    case BLEND_F.EXCLUSION:
      return [
        0.5 - 2 * (base[0] - 0.5) * (layer[0] - 0.5),
        0.5 - 2 * (base[1] - 0.5) * (layer[1] - 0.5),
        0.5 - 2 * (base[2] - 0.5) * (layer[2] - 0.5),
      ];
    case BLEND_F.ADDITION:
      return [base[0] + layer[0], base[1] + layer[1], base[2] + layer[2]];
    case BLEND_F.SUBTRACT:
      return [base[0] - layer[0], base[1] - layer[1], base[2] - layer[2]];
    case BLEND_F.HARD_LIGHT:
      return perChannel(base, layer, channelHardLight);
    case BLEND_F.SOFT_LIGHT:
      return perChannel(base, layer, channelSoftLight);
    case BLEND_F.GRAIN_EXTRACT:
      return [base[0] - layer[0] + 0.5, base[1] - layer[1] + 0.5, base[2] - layer[2] + 0.5];
    case BLEND_F.GRAIN_MERGE:
      return [base[0] + layer[0] - 0.5, base[1] + layer[1] - 0.5, base[2] + layer[2] - 0.5];
    case BLEND_F.LINEAR_BURN:
      return [base[0] + layer[0] - 1, base[1] + layer[1] - 1, base[2] + layer[2] - 1];
    case BLEND_F.LINEAR_LIGHT:
      return perChannel(base, layer, channelLinearLight);
    case BLEND_F.PIN_LIGHT:
      return perChannel(base, layer, channelPinLight);
    // Whole-pixel luma selection (§1.2): compare the luma of the two *triples* and emit the
    // darker / lighter pixel intact — not a per-channel min/max.
    case BLEND_F.LUMA_DARKEN:
      return lumY(base) <= lumY(layer) ? base : layer;
    case BLEND_F.LUMA_LIGHTEN:
      return lumY(base) >= lumY(layer) ? base : layer;
    default:
      throw new Error(
        `blendReference has no CPU reference for blend f-index ${String(fIndex)}. `
        + 'Add one with its own GIMP_ALGORITHMS.md proof before asserting against it.',
      );
  }
}

/** Mirrors `composite_union()` — GIMP_ALGORITHMS.md §1.3 UNION / SRC_OVER. */
export function compositeUnion(
  baseRgb: Rgb,
  layerRgb: Rgb,
  compRgb: Rgb,
  baseA: number,
  layerA: number,
  opacity: number,
): Rgba {
  const compA = clamp01(layerA * opacity);
  const newA = compA + (1 - compA) * baseA;
  let outRgb: Rgb;

  if (compA === 0 || newA === 0) {
    outRgb = baseRgb;
  } else if (baseA === 0) {
    outRgb = layerRgb;
  } else {
    const ratio = compA / newA;
    outRgb = [
      ratio * (baseA * (compRgb[0] - layerRgb[0]) + layerRgb[0] - baseRgb[0]) + baseRgb[0],
      ratio * (baseA * (compRgb[1] - layerRgb[1]) + layerRgb[1] - baseRgb[1]) + baseRgb[1],
      ratio * (baseA * (compRgb[2] - layerRgb[2]) + layerRgb[2] - baseRgb[2]) + baseRgb[2],
    ];
  }

  return [outRgb[0], outRgb[1], outRgb[2], newA];
}

/** Mirrors `composite_atop()` — GIMP_ALGORITHMS.md §1.3 CLIP_TO_BACKDROP / SRC_ATOP. */
export function compositeAtop(
  baseRgb: Rgb,
  compRgb: Rgb,
  baseA: number,
  layerA: number,
  opacity: number,
): Rgba {
  const compA = clamp01(layerA * opacity);

  return [
    compRgb[0] * compA + baseRgb[0] * (1 - compA),
    compRgb[1] * compA + baseRgb[1] * (1 - compA),
    compRgb[2] * compA + baseRgb[2] * (1 - compA),
    baseA,
  ];
}

/**
 * Erase (structural, `gimp:erase`): the layer's coverage subtracts backdrop alpha and colour
 * passes straight through. Mirrors the `fIndex == 32` early return in `blend_rgba`.
 */
export function eraseReference(base: Rgba, layer: Rgba, opacity = 1): Rgba {
  const eraseA = clamp01(layer[3] * opacity);

  return [base[0], base[1], base[2], base[3] * (1 - eraseA)];
}

/**
 * Merge (structural, `gimp:merge`, UNION): a clamped additive union, not Porter-Duff src-over —
 * the backdrop's remaining coverage is capped at `1 - layerAlpha` before the union.
 * Mirrors the `fIndex == 35` early return.
 */
export function mergeReference(base: Rgba, layer: Rgba, opacity = 1): Rgba {
  const layerAlpha = clamp01(layer[3] * opacity);
  const inAlpha = Math.min(base[3], 1 - layerAlpha);
  const mergeA = inAlpha + layerAlpha;

  if (mergeA <= 0) {
    return [base[0], base[1], base[2], mergeA];
  }

  const ratio = layerAlpha / mergeA;

  return [
    base[0] + (layer[0] - base[0]) * ratio,
    base[1] + (layer[1] - base[1]) * ratio,
    base[2] + (layer[2] - base[2]) * ratio,
    mergeA,
  ];
}

/**
 * Split (structural, `gimp:split`, CLIP_TO_BACKDROP): the alpha-difference inverse of Merge.
 * Mirrors the `fIndex == 36` early return.
 */
export function splitReference(base: Rgba, layer: Rgba, opacity = 1): Rgba {
  const layerAlpha = clamp01(layer[3] * opacity);

  return [base[0], base[1], base[2], Math.max(base[3] - layerAlpha, 0)];
}

/**
 * Anti-erase (structural, `gimp:anti-erase`, UNION): restores alpha into the backdrop's
 * transparent region. Mirrors the `fIndex == 37` early return.
 */
export function antiEraseReference(base: Rgba, layer: Rgba, opacity = 1): Rgba {
  const value = clamp01(layer[3] * opacity);

  return [base[0], base[1], base[2], base[3] + (1 - base[3]) * value];
}

/**
 * Mirrors `color_erase_channel_retention()`: the minimum alpha one channel must retain for the
 * unmix to stay in gamut. Clamping plus the epsilon branch guarantees the chosen denominator is
 * greater than EPSILON, so this deliberately does not use `safeDiv` (GIMP_ALGORITHMS.md §1.5.1).
 */
export function colorEraseChannelRetention(base: number, eraseColor: number): number {
  const color = clamp01(base);
  const background = clamp01(eraseColor);
  const delta = color - background;

  if (Math.abs(delta) <= BLEND_EPSILON) {
    return 0;
  }

  return delta > 0 ? delta / (1 - background) : (-delta) / background;
}

/**
 * Color erase (GIMP_ALGORITHMS.md §1.5.1, linear, straight alpha): the subtractive blend fused
 * with its subtractive CLIP_TO_BACKDROP composite. Mirrors the `fIndex == 38` early return.
 */
export function colorEraseReference(base: Rgba, erase: Rgba, opacity = 1): Rgba {
  const eraseCoverage = clamp01(erase[3] * opacity);

  if (base[3] === 0 || eraseCoverage === 0) {
    return [base[0], base[1], base[2], base[3]];
  }

  const retainedAlpha = Math.max(
    colorEraseChannelRetention(base[0], erase[0]),
    colorEraseChannelRetention(base[1], erase[1]),
    colorEraseChannelRetention(base[2], erase[2]),
  );
  const unmixed: Rgb = retainedAlpha > BLEND_EPSILON
    ? [
        (base[0] - erase[0]) / retainedAlpha + erase[0],
        (base[1] - erase[1]) / retainedAlpha + erase[1],
        (base[2] - erase[2]) / retainedAlpha + erase[2],
      ]
    : [0, 0, 0];
  const retainedCoverage = retainedAlpha * eraseCoverage;
  const alphaScale = 1 - eraseCoverage + retainedCoverage;
  const ratio = retainedCoverage === 0 ? 0 : retainedCoverage / alphaScale;

  return [
    base[0] + (unmixed[0] - base[0]) * ratio,
    base[1] + (unmixed[1] - base[1]) * ratio,
    base[2] + (unmixed[2] - base[2]) * ratio,
    base[3] * alphaScale,
  ];
}

/**
 * Full-pixel reference for `blend_rgba()`: blend-space conversion → `f` → back-conversion →
 * clamping → UNION / CLIP_TO_BACKDROP composite, including the Legacy perceptual-composite path.
 *
 * `opacity` is the compositor's `uOpacity` (layer opacity × mask × clipping-base coverage).
 * Unsupported modes throw rather than approximate: Dissolve needs the shader's pixel hash, and
 * blend space 2 (CIE Lab) needs an Lab reference neither this module nor its callers ship yet.
 */
export function blendRgbaReference(
  base: Rgba,
  layer: Rgba,
  opacity: number,
  mode: BlendModeDefinition,
): Rgba {
  switch (mode.fIndex) {
    case BLEND_F.ERASE:
      return eraseReference(base, layer, opacity);
    case BLEND_F.MERGE:
      return mergeReference(base, layer, opacity);
    case BLEND_F.SPLIT:
      return splitReference(base, layer, opacity);
    case BLEND_F.ANTI_ERASE:
      return antiEraseReference(base, layer, opacity);
    case BLEND_F.COLOR_ERASE:
      return colorEraseReference(base, layer, opacity);
    case BLEND_F.DISSOLVE:
      throw new Error(
        'blendReference cannot mirror Dissolve: its coverage comes from the shader\'s '
        + 'per-pixel hash, which has no deterministic CPU counterpart here.',
      );
    default:
      break;
  }

  if (mode.blendSpace === 2) {
    throw new Error(
      `blendReference has no CIE Lab blend-space reference, so "${mode.id}" cannot be mirrored.`,
    );
  }

  const legacyComposite = mode.family === 'legacy';
  const b: Rgb = mode.blendSpace === 0 ? rgbOf(base) : linearToSrgbRgb(rgbOf(base));
  const l: Rgb = mode.blendSpace === 0 ? rgbOf(layer) : linearToSrgbRgb(rgbOf(layer));
  const cs = blendF(mode.fIndex, b, l);
  let comp: Rgb = mode.blendSpace === 0 ? cs : srgbToLinearRgb(cs);

  if (mode.clampBlend || legacyComposite) {
    comp = clamp01Rgb(comp);
  }

  if (legacyComposite) {
    const baseP = linearToSrgbRgb(rgbOf(base));
    const layerP = linearToSrgbRgb(rgbOf(layer));
    const compP = mode.blendSpace === 1 ? clamp01Rgb(cs) : linearToSrgbRgb(clamp01Rgb(comp));
    const perceptual = mode.compositeAtop
      ? compositeAtop(baseP, compP, base[3], layer[3], opacity)
      : compositeUnion(baseP, layerP, compP, base[3], layer[3], opacity);
    const linear = srgbToLinearRgb(clamp01Rgb(rgbOf(perceptual)));

    return [linear[0], linear[1], linear[2], perceptual[3]];
  }

  return mode.compositeAtop
    ? compositeAtop(rgbOf(base), comp, base[3], layer[3], opacity)
    : compositeUnion(rgbOf(base), rgbOf(layer), comp, base[3], layer[3], opacity);
}

/**
 * Rec.709 luma on **sRGB-encoded** input — `GIMP_ALGORITHMS.md` §0 calls this LUMA, as distinct
 * from LUMINANCE (same weights, linear input). Deliberately *not* `lumY()`, which carries GIMP's
 * 0.2225/0.7169/0.0606 weights for the Luma darken/lighten modes and is a different quantity.
 *
 * These are the weights `src/engine/histogram.ts:30` uses, so a Blend If Gray stop tests exactly
 * the value the histogram's Luminance readout plots.
 */
export function blendIfLuma(srgb: Rgb): number {
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

/**
 * The tested value for one Blend If channel, in **sRGB-encoded 0..1**. Photoshop's stops are
 * gamma-encoded 0-255 while this app composites in linear light, so the sample is encoded before
 * it is compared. Mirrors `blend_if_value()` in `blendCompositeFragmentShader`.
 */
export function blendIfValueReference(channelIndex: number, linearRgb: Rgb): number {
  const s = linearToSrgbRgb(clamp01Rgb(linearRgb));

  switch (channelIndex) {
    case 1:
      return s[0];
    case 2:
      return s[1];
    case 3:
      return s[2];
    default:
      return blendIfLuma(s);
  }
}

/**
 * One Blend If band's coverage factor. `stops` are the four ascending stops **already divided by
 * 255**, exactly as the shader receives them. Mirrors `blend_if_range()` in
 * `blendCompositeFragmentShader`.
 *
 *        ⎧ 0                   v < a
 *        ⎪ (v − a) / (b − a)   a ≤ v < b   (only when b > a)
 * f(v) = ⎨ 1                   b ≤ v ≤ c
 *        ⎪ (d − v) / (d − c)   c < v ≤ d   (only when d > c)
 *        ⎩ 0                   v > d
 *
 * `a === b` and `c === d` are the un-split stops — a hard cut, not a ramp. The width guards are
 * what keep a hard cut from dividing by zero.
 */
export function blendIfRangeReference(
  stops: readonly [number, number, number, number],
  value: number,
): number {
  const [a, b, c, d] = stops;

  if (value < a || value > d) {
    return 0;
  }

  if (value < b) {
    const width = b - a;
    return width > BLEND_EPSILON ? (value - a) / width : 0;
  }

  if (value > c) {
    const width = d - c;
    return width > BLEND_EPSILON ? (d - value) / width : 0;
  }

  return 1;
}

/**
 * The complete Blend If coverage factor: both bands multiplied. Callers fold this into the same
 * `opacity` term the compositor's `uOpacity` uniform carries, which is why every blend mode —
 * including the structural ones that return early — honors it without further work.
 *
 * `baseLinearRgb` is the accumulated backdrop; where its alpha is zero the colour is undefined and
 * reads as 0 (black), which is inert under the open default.
 */
export function blendIfFactorReference(
  channelIndex: number,
  thisLayerStops: readonly [number, number, number, number],
  underlyingStops: readonly [number, number, number, number],
  baseLinearRgb: Rgb,
  layerLinearRgb: Rgb,
): number {
  return (
    blendIfRangeReference(thisLayerStops, blendIfValueReference(channelIndex, layerLinearRgb))
    * blendIfRangeReference(underlyingStops, blendIfValueReference(channelIndex, baseLinearRgb))
  );
}
