import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Size } from '@/model/types';

import { areaReach } from './areaLightness';
import { gaussianHalf, numberParam } from './curveMath';
import { gaussianPyramidPlan } from './gaussianPyramid';
import { shadowsHighlightsGrid, shadowsHighlightsRadius } from './shadowsHighlights';
import { clarityGuideSigma } from './edgeSafeDetail';
import { OIL_PAINT_MAX_RADIUS, usesBrightnessSteps, usesEdgeSafeDetail } from './registry';
import { smoothSkinFineSigma, smoothSkinSpotSigma, smoothSkinToneSigma } from './smoothSkin';

/**
 * Spatial-reach classification for every adjustment op, consumed by the
 * incremental-compositing planner (`src/engine/compositeDirtyRegion.ts`,
 * docs/adr/0016-incremental-compositing.md).
 *
 * - `pointwise` — the fragment shader reads the source only at its own texel
 *   (`texture(uSource, vUv)`), so an edit at texel T changes the op's output at
 *   T alone. Position-dependent but texel-local ops (vignette, halftone, film
 *   grain, clouds, lens flare, light leak, dither) qualify: their procedural
 *   terms are deterministic in position/seed/resolution and replay
 *   byte-identically under a scissor.
 * - `spatial` — bounded neighbourhood reads; `padPx(node, layerSize)` returns a
 *   conservative reach in SOURCE pixels derived from the op's own params
 *   (mirroring the executor's clamps).
 * - `unbounded` — warp-domain or image-proportional reach; the planner bails to
 *   a full recomposite.
 *
 * Classification is verified against each op's fragment shader in
 * `src/engine/shaders/ops/*` — not inferred from names. Misclassifying
 * spatial-as-pointwise is a silent visual bug; the reverse merely costs a full
 * recomposite. When in doubt, classify `unbounded`.
 *
 * Keyed by `AdjustmentOpType` so a new op cannot be added to the union without
 * classifying it here (missing/extra keys are compile-time errors — the
 * `OP_DEFINITIONS_BY_TYPE` guard pattern).
 */
export type OpSpatialClass = {
  /** Draws a part of a picture as it draws the whole of it, and leaves what is clear and out of its reach clear. */
  readonly partAlike?: true;
} & (
  | { readonly kind: 'pointwise' }
  | { readonly kind: 'spatial'; readonly padPx: (node: AdjustmentNode, layerSize: Size) => number }
  | { readonly kind: 'unbounded' }
);

const POINTWISE: OpSpatialClass = Object.freeze({ kind: 'pointwise' }) as OpSpatialClass;
/** Goes by the pixel's own colour alone, not by where it lies. */
const TONAL: OpSpatialClass = Object.freeze({ kind: 'pointwise', partAlike: true }) as OpSpatialClass;
const UNBOUNDED: OpSpatialClass = Object.freeze({ kind: 'unbounded' }) as OpSpatialClass;

function spatial(padPx: (node: AdjustmentNode, layerSize: Size) => number): OpSpatialClass {
  return Object.freeze({ kind: 'spatial', padPx }) as OpSpatialClass;
}

/** A `spatial` operation that goes only by what lies round a pixel, not by where the pixel is or how large the picture. */
function around(padPx: (node: AdjustmentNode, layerSize: Size) => number): OpSpatialClass {
  return Object.freeze({ kind: 'spatial', padPx, partAlike: true }) as OpSpatialClass;
}

function safeAxisExtent(value: number): number {
  return Number.isFinite(value) && value >= 1 ? Math.round(value) : 1;
}

/** Reach of one separable-Gaussian axis in full-resolution pixels. */
function gaussianAxisReach(levels: number, residualSigma: number): number {
  const half = gaussianHalf(residualSigma);

  if (levels === 0) {
    return half;
  }

  // Pyramid path: the FIR kernel runs at 1/2^levels resolution, and each
  // [1, 3, 3, 1]/8 downsample + Chaikin bilinear upsample step spreads at most
  // 2.5 * 2^k full-res pixels; 2^L * (half + 3) dominates the sum and stays
  // monotonic across every level crossover.
  return 2 ** levels * (half + 3);
}

/**
 * Conservative reach of the executor's Gaussian blur (direct FIR or pyramid
 * path, chosen exactly like `applyGaussianBlur` via `gaussianPyramidPlan`).
 * Exported for tests.
 */
export function gaussianReachPx(sigmaX: number, sigmaY: number, layerSize: Size): number {
  const sx = Math.max(0, sigmaX);
  const sy = Math.max(0, sigmaY);

  if (sx <= 1e-6 && sy <= 1e-6) {
    return 0;
  }

  const plan = gaussianPyramidPlan(sx, sy, safeAxisExtent(layerSize.w), safeAxisExtent(layerSize.h));

  return Math.max(
    gaussianAxisReach(plan.levelsX, plan.residualSigmaX),
    gaussianAxisReach(plan.levelsY, plan.residualSigmaY),
  );
}

function gaussianPad(sigmaX: number, sigmaY: number, layerSize: Size): number {
  return gaussianReachPx(sigmaX, sigmaY, layerSize) + 1;
}

function clampedBoxRadius(value: number): number {
  return Math.max(0, Math.min(50, Math.round(value)));
}

function clampedBlockEdge(value: number): number {
  return Math.max(1, Math.min(96, Math.round(value)));
}

const COMIC_MAX_SPACING = 8;

/** How many pixels apart Comic reads its outline in a picture of this size: a line as wide to the eye in any photo. */
export function comicSpacing(width: number, height: number): number {
  return Math.min(COMIC_MAX_SPACING, Math.max(1, Math.round(Math.max(width, height) / 1000)));
}

export const OP_SPATIAL_CLASS: Record<AdjustmentOpType, OpSpatialClass> = {
  // Tone / color point ops: shaders sample only their own texel.
  'brightness-contrast': TONAL,
  'levels': POINTWISE, // its alpha channel can fill what is clear, all over the picture
  'curves': POINTWISE, // the curve LUT is a separate 256x2 lookup texture, not a neighbourhood read
  'exposure': TONAL,
  'threshold': TONAL,
  'invert-perceptual': TONAL,
  'invert-linear': TONAL,
  'desaturate': TONAL,
  'posterize': TONAL,
  'hue-saturation': TONAL,
  'color-balance': TONAL,
  'selective-color': TONAL,
  // Seeded per-pixel noise: hash of own position, no neighbour reads.
  'noise-rgb': POINTWISE,
  'noise-hsv': POINTWISE,
  'vibrance': TONAL,
  'color-temperature': TONAL,
  'black-white': TONAL,
  'channel-mixer': TONAL,
  'solarize': TONAL,
  'vignette': POINTWISE, // position-dependent gain on the own texel
  'gradient-map': TONAL,
  '3d-lut': TONAL,
  'tritone': TONAL,
  'sepia': TONAL,
  'photo-filter': TONAL,
  'color-fill': TONAL,
  'split-toning': TONAL,
  'film-grain': POINTWISE, // seeded positional grain added to the own texel
  'halftone': POINTWISE, // dot mask from the OWN texel's luma + cell distance; no neighbour reads
  'dither': POINTWISE, // Bayer threshold from own position
  'lens-flare': POINTWISE, // procedural additive overlay; source read only at vUv
  'light-leak': POINTWISE, // procedural gradient overlay; source read only at vUv
  'clouds': POINTWISE, // seeded value-noise mixed over the own texel

  // Bounded-neighbourhood ops (pads mirror the executor's own param clamps).
  'gaussian-blur': around((node, layerSize) =>
    gaussianPad(numberParam(node, 'stdDevX', 1.5), numberParam(node, 'stdDevY', 1.5), layerSize)),
  'unsharp-mask': around((node, layerSize) => {
    const sigma = numberParam(node, 'stdDev', 3);
    return gaussianPad(sigma, sigma, layerSize);
  }),
  'sharpen': around((node, layerSize) => {
    const sigma = numberParam(node, 'stdDev', 0.75);
    // The edge-safe rule also reads the 3x3 neighbours of the unblurred layer.
    return gaussianPad(sigma, sigma, layerSize) + (usesEdgeSafeDetail(node.type, node.params) ? 1 : 0);
  }),
  'spread': spatial((node) =>
    Math.ceil(Math.max(0, numberParam(node, 'amountX', 5), numberParam(node, 'amountY', 5))) + 1),
  'pixelize': spatial((node) =>
    Math.max(clampedBlockEdge(numberParam(node, 'sizeX', 16)), clampedBlockEdge(numberParam(node, 'sizeY', 16))) + 1),
  'box-blur': around((node) =>
    Math.max(clampedBoxRadius(numberParam(node, 'radiusX', 4)), clampedBoxRadius(numberParam(node, 'radiusY', 4))) + 1),
  'motion-blur': around((node) =>
    Math.ceil(Math.max(0, numberParam(node, 'distance', 20)) / 2) + 1), // taps span distance px centred on the texel
  'emboss': around((node) => Math.ceil(Math.max(0, numberParam(node, 'depth', 2))) + 1),
  'edge-detect': around(() => 2), // 3x3 Sobel
  'glow': around((node, layerSize) => {
    const radius = numberParam(node, 'radius', 8);
    return gaussianPad(radius, radius, layerSize); // bright-pass and composite are pointwise
  }),
  'ripple': spatial((node) => Math.ceil(Math.max(0, numberParam(node, 'amplitude', 10))) + 1),
  'waves': spatial((node) => Math.ceil(Math.max(0, numberParam(node, 'amplitude', 10))) + 1),
  'chromatic-aberration': spatial((node) => Math.ceil(Math.max(0, numberParam(node, 'amount', 6))) + 1),
  'oil-paint': around((node) => Math.max(1, Math.min(OIL_PAINT_MAX_RADIUS, Math.round(numberParam(node, 'radius', 4)))) + 1),
  'tilt-shift': spatial((node, layerSize) => {
    const blur = Math.max(0, numberParam(node, 'blur', 14));
    return gaussianPad(blur, blur, layerSize); // focus-band mix is pointwise-positional
  }),
  'scanlines': spatial((node) => Math.ceil(Math.max(0, numberParam(node, 'rgbOffset', 1.5))) + 1),
  'high-pass': around((node, layerSize) => {
    const radius = Math.max(0.5, numberParam(node, 'radius', 10));
    return gaussianPad(radius, radius, layerSize);
  }),
  'comic': around((node) => (usesBrightnessSteps(node.params) ? COMIC_MAX_SPACING : 1) + 1), // 3x3 taps
  'sketch': around(() => 2), // 3x3 Sobel
  'shadows-highlights': spatial((node, layerSize) => {
    const radius = shadowsHighlightsRadius(node, layerSize.w, layerSize.h);
    const grid = shadowsHighlightsGrid(node, layerSize.w, layerSize.h);
    return Math.max(gaussianPad(radius, radius, layerSize), grid ? areaReach(grid) : 0);
  }),
  'clarity': around((node, layerSize) => {
    const radius = Math.max(1, numberParam(node, 'radius', 40));
    if (!usesEdgeSafeDetail(node.type, node.params)) return gaussianPad(radius, radius, layerSize);
    // The guided filter blurs twice (moments, then coefficients) and the rule reads the 3x3 neighbours.
    const sigma = clarityGuideSigma(radius);
    return 2 * gaussianPad(sigma, sigma, layerSize) + 1;
  }),
  'smooth-skin': around((node, layerSize) => {
    const spot = smoothSkinSpotSigma(node);
    const fine = smoothSkinFineSigma(node);
    const tone = node.area ? smoothSkinToneSigma(node) : 0;
    // The guided filter blurs twice.
    return Math.max(2 * gaussianPad(spot, spot, layerSize), gaussianPad(fine, fine, layerSize), gaussianPad(tone, tone, layerSize));
  }),

  // Warp-domain / image-proportional ops.
  'radial-blur': UNBOUNDED, // displacement proportional to distance from centre
  'twirl': UNBOUNDED,
  'pinch': UNBOUNDED,
  'lens-distortion': UNBOUNDED,
  'lens-correction': UNBOUNDED,
  'polar-coords': UNBOUNDED,
  'kaleidoscope': UNBOUNDED,
  'glitch': UNBOUNDED, // band offset is 0.15 x image width — bounded only by resolution
};

/**
 * Reach of one node in source pixels: 0 for pointwise, a finite non-negative
 * integer for spatial, null for unbounded (or an unknown forward-compat type,
 * or a non-finite param-derived pad — both bail).
 */
export function opSpatialPadPx(node: AdjustmentNode, layerSize: Size): number | null {
  const spatialClass = OP_SPATIAL_CLASS[node.type] as OpSpatialClass | undefined;

  if (!spatialClass || spatialClass.kind === 'unbounded') {
    return null;
  }

  if (spatialClass.kind === 'pointwise') {
    return 0;
  }

  const pad = spatialClass.padPx(node, layerSize);
  return Number.isFinite(pad) && pad >= 0 ? Math.ceil(pad) : null;
}

/**
 * Total spatial reach of an effect stack in source pixels (enabled nodes only;
 * reaches compose additively through the pass chain). Null when any enabled
 * node is unbounded/unknown — the planner bails to a full recomposite.
 */
export function effectStackSpatialPadPx(effects: readonly AdjustmentNode[], layerSize: Size): number | null {
  let total = 0;

  for (const effect of effects) {
    if (!effect.enabled) {
      continue;
    }

    const pad = opSpatialPadPx(effect, layerSize);

    if (pad === null) {
      return null;
    }

    total += pad;
  }

  return Number.isFinite(total) ? total : null;
}

/** Whether the enabled nodes give a part of a picture, with room for their reach, the pixels they give the whole of it. */
export function drawsPartAlike(effects: readonly AdjustmentNode[]): boolean {
  return effects.every((effect) => !effect.enabled || (!effect.area && OP_SPATIAL_CLASS[effect.type]?.partAlike === true));
}

/** Whether every enabled node goes by the pixel's own colour, wherever it lies. Levels and Curves may also fill what is clear. */
export function goesByColour(effects: readonly AdjustmentNode[]): boolean {
  return effects.every(({ enabled, area, type }) => {
    const spatialClass = OP_SPATIAL_CLASS[type] as OpSpatialClass | undefined;
    return !enabled || (!area && spatialClass?.kind === 'pointwise' && (spatialClass.partAlike === true || type === 'levels' || type === 'curves'));
  });
}

/** Whether every enabled node is pointwise (the adjustment-layer admission test). */
export function effectStackIsPointwise(effects: readonly AdjustmentNode[]): boolean {
  return effects.every((effect) => {
    if (!effect.enabled) {
      return true;
    }

    const spatialClass = OP_SPATIAL_CLASS[effect.type] as OpSpatialClass | undefined;
    return spatialClass?.kind === 'pointwise';
  });
}
