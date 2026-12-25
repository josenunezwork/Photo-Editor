import { cloneParamValue, createNewAdjustmentNode, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

/** The long edge of the photo the settings below are written for. */
export const PLAIN_EDGE = 1000;

export interface PhotoSize { readonly width: number; readonly height: number }
type Start = Readonly<Record<string, AdjustmentParamValue>>;

/**
 * Where a filter a person adds starts, so its first look is what its name promises and the photo is still recognized.
 * `sized` counts in pixels, or answers to the step between two pixels, and grows with the photo; `set` does not.
 * Never write these into the registry's `defaultValue`: Looks, recipes and stored nodes read what they leave out there.
 */
const STARTS: Readonly<Partial<Record<AdjustmentOpType, { readonly set?: Start; readonly sized?: Readonly<Record<string, number>> }>>> = {
  'box-blur': { sized: { radiusX: 4, radiusY: 4 } },
  'chromatic-aberration': { sized: { amount: 6 } },
  clouds: { set: { amount: 0.5, scale: 5 } },
  comic: { set: { levels: 8 }, sized: { edge: 0.5 } },
  'edge-detect': { sized: { amount: 1.2 } },
  emboss: { set: { elevation: 90 }, sized: { depth: 2.5 } },
  'film-grain': { set: { intensity: 0.25 }, sized: { size: 1 } },
  'gaussian-blur': { sized: { stdDevX: 3, stdDevY: 3 } },
  glitch: { set: { amount: 0.35 }, sized: { blockSize: 24, rgbShift: 8 } },
  glow: { set: { threshold: 0.5 }, sized: { radius: 12 } },
  halftone: { sized: { dotSize: 7 } },
  'high-pass': { sized: { radius: 10 } },
  'lens-distortion': { set: { main: 0.3 } },
  'lens-flare': { set: { intensity: 0.8, posX: 0.82, posY: 0.15, size: 0.7 } },
  'motion-blur': { sized: { distance: 20 } },
  'noise-hsv': { set: { hueDistance: 8 }, sized: { saturationDistance: 0.1, valueDistance: 0.1 } },
  'noise-rgb': { set: { linear: false }, sized: { blue: 0.08, green: 0.08, red: 0.08 } },
  'oil-paint': { sized: { radius: 4 } },
  pixelize: { sized: { sizeX: 16, sizeY: 16 } },
  'radial-blur': { set: { amount: 10 } },
  ripple: { sized: { amplitude: 5, wavelength: 60 } },
  scanlines: { sized: { lineSize: 2, rgbOffset: 1.5 } },
  sharpen: { sized: { stdDev: 0.75 } },
  sketch: { sized: { strength: 0.6 } },
  spread: { sized: { amountX: 5, amountY: 5 } },
  'tilt-shift': { sized: { blur: 14 } },
  twirl: { set: { angle: 100 } },
  'unsharp-mask': { sized: { stdDev: 2 } },
  vignette: { set: { feather: 0.75, midpoint: 0.3 } },
  waves: { sized: { amplitude: 6, wavelength: 70 } },
};

/** How many times larger a pattern starts on a photo this long, so it looks as it does on one 1000 px wide; never smaller. */
export function patternGrowth(size: PhotoSize): number {
  return Math.max(1, Math.max(size.width, size.height) / PLAIN_EDGE);
}

function startValue(type: AdjustmentOpType, spec: ParamSpec, growth: number): AdjustmentParamValue {
  const start = STARTS[type];
  const size = start?.sized?.[spec.name];
  if (size === undefined || spec.kind !== 'slider') return start?.set?.[spec.name] ?? spec.defaultValue;
  const step = spec.step ?? 1;
  return Number(Math.min(spec.max, Math.round(size * growth / step) * step).toFixed(3));
}

/** The filter's settings as they start on this photo: what Reset, the default mark and a double-click go back to. */
export function startSpecs(type: AdjustmentOpType, photo: PhotoSize | null): readonly ParamSpec[] {
  const { params } = getOpDefinition(type);
  if (!STARTS[type]) return params;
  const growth = photo ? patternGrowth(photo) : 1;
  return params.map((spec) => ({ ...spec, defaultValue: startValue(type, spec, growth) }) as ParamSpec);
}

/** A node a person adds to this photo now, at the settings it starts with there. Stored nodes keep theirs. */
export function newNodeForPhoto(type: AdjustmentOpType, photo: PhotoSize): AdjustmentNode {
  const node = createNewAdjustmentNode(type);
  if (STARTS[type]) for (const { defaultValue, name } of startSpecs(type, photo)) if (name !== 'seed') node.params[name] = cloneParamValue(defaultValue);
  return node;
}
