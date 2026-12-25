import { cloneParamValue, defaultCurveMap, defaultLevelsMap, OP_DEFINITIONS, opDisplayLabel } from '@/engine/ops/registry';
import type { OpPreset } from '@/engine/ops/presets';
import { newNodeForPhoto, PLAIN_EDGE } from '@/lib/effect/patternSize';
import type { SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { adjustmentExampleLabel } from './addPickerCopy';

type Params = Record<string, AdjustmentParamValue>;

/** Adjustments that start neutral, so at their own starting settings they would show nothing. */
const NEUTRAL_START_EXAMPLES: Partial<Record<AdjustmentOpType, Params>> = {
  'brightness-contrast': { brightness: 0.05, contrast: 0.2 },
  levels: { levels: { ...defaultLevelsMap(), value: { ...defaultLevelsMap().value, lowInput: 0.1, highInput: 0.84, gamma: 1.12 } } },
  curves: { curves: { ...defaultCurveMap(), value: [{ x: 0, y: 0.13 }, { x: 0.28, y: 0.27 }, { x: 0.72, y: 0.79 }, { x: 1, y: 0.94 }] } },
  'shadows-highlights': { shadows: 0.6, highlights: -0.4 },
  exposure: { exposure: 0.7 },
  'hue-saturation': { hue: [0.16, 0, 0, 0, 0, 0, 0], saturation: [0.1, 0, 0, 0, 0, 0, 0] },
  'color-balance': { cyanRed: [-0.2, 0, 0.25], yellowBlue: [0.25, 0, -0.3] },
  'selective-color': { cyan: [-0.4, 0, 0, 0.5, 0.5, 0, 0, 0, 0], yellow: [0.4, 0, 0, 0, -0.3, 0, 0, 0, 0], black: [0, 0, 0, 0.3, 0.35, 0, 0, 0, 0] },
  vibrance: { vibrance: 0.6, saturation: 0.05 },
  'color-temperature': { temperature: 0.4 },
  'channel-mixer': { gg: 0.65, gb: 0.35, bg: 0.35, bb: 0.65 },
  'lens-correction': { main: -35 },
};

/**
 * Sizes for a picture a hundred pixels wide, as shares of the part of the photo it shows: at its own starting size a 1.5 px
 * blur on a 24 MP photo cannot be seen that small.
 */
function pictureParams(type: AdjustmentOpType, span: number): Params | undefined {
  const share = (part: number) => span * part;
  switch (type) {
    case 'gaussian-blur': return { stdDevX: share(0.011), stdDevY: share(0.011) };
    case 'box-blur': return { radiusX: share(0.018), radiusY: share(0.018) };
    case 'motion-blur': return { distance: share(0.09), angle: 20 };
    case 'tilt-shift': return { blur: share(0.02) };
    case 'unsharp-mask': return { stdDev: share(0.012), scale: 1 };
    case 'sharpen': return { stdDev: share(0.006), scale: 2 };
    case 'high-pass': return { radius: share(0.02) };
    case 'clarity': return { amount: 0.7, radius: share(0.03) };
    case 'smooth-skin': return { amount: 1, spotSize: share(0.05) };
    case 'spread': return { amountX: share(0.014), amountY: share(0.014) };
    case 'pixelize': return { sizeX: share(1 / 26), sizeY: share(1 / 26) };
    case 'halftone': return { dotSize: share(1 / 44) };
    case 'glow': return { radius: share(0.025) };
    case 'oil-paint': return { radius: share(0.016) };
    case 'film-grain': return { intensity: 0.32, size: share(1 / 220) };
    case 'noise-hsv': return { hueDistance: 25, saturationDistance: 0.3, valueDistance: 0.25 };
    case 'scanlines': return { lineSize: share(1 / 90), rgbOffset: share(0.007), intensity: 0.5 };
    case 'chromatic-aberration': return { amount: share(0.018) };
    case 'ripple':
    case 'waves': return { amplitude: share(0.016), wavelength: share(0.14) };
    // At its own depth the light and dark sides cancel out when the copy is shrunk, and the picture is plain gray.
    case 'emboss': return { depth: 10, elevation: 90 };
    // Its sizes are never scaled to the copy, so these are the picture's own pixels.
    case 'glitch': return { blockSize: 14, rgbShift: 4 };
    default: return undefined;
  }
}

/** They read the step between two pixels, so they are drawn on a copy about this long and start as they would on it. */
const READS_PIXEL_STEPS = new Set<AdjustmentOpType>(['comic', 'edge-detect', 'sketch']);

function newUseParams(type: AdjustmentOpType, changed: Params | undefined, span = PLAIN_EDGE): Params {
  const edge = READS_PIXEL_STEPS.has(type) ? PLAIN_EDGE : span;
  const { params } = newNodeForPhoto(type, { height: edge, width: edge });
  // One seed for every picture, or each opening would draw them all again.
  if ('seed' in params) params.seed = 421;
  for (const [name, value] of Object.entries(changed ?? {})) params[name] = cloneParamValue(value);
  return params;
}

/** One picture for every adjustment the Add list holds, named by its type. */
export function adjustmentPictureVariants(span: number): SmallPhotoVariant[] {
  return OP_DEFINITIONS.filter(({ type }) => type !== '3d-lut').map(({ type }) => ({
    key: type, kind: 'adjustment', type,
    params: newUseParams(type, NEUTRAL_START_EXAMPLES[type] ?? pictureParams(type, span), span),
  }));
}

/** What an adjustment that starts neutral shows on the photo while it is tried; null when its own start already shows. */
export function neutralStartPreview(type: AdjustmentOpType): OpPreset | null {
  const example = NEUTRAL_START_EXAMPLES[type];
  return example ? { id: 'adjustment-example:' + type, label: adjustmentExampleLabel(opDisplayLabel(type)), nodes: [{ type, params: newUseParams(type, example) }] } : null;
}
