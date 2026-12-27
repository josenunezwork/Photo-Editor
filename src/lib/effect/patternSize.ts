import { cloneParamValue, createNewAdjustmentNode, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

/** The long edge of the photo the settings below are written for. */
export const PLAIN_EDGE = 1000;

export interface PhotoSize { readonly width: number; readonly height: number }
type Start = Readonly<Record<string, AdjustmentParamValue>>;
type Sizes = Readonly<Record<string, number>>;

/**
 * Where a filter a person adds starts, so its first look is what its name promises and the photo is still recognized.
 * `sized` counts in pixels and grows with the photo. `edges` reads the step from one pixel to the next, which gets smaller
 * in a larger photo, but far from evenly: it grows with the square root. `set` stays.
 * Never write these into the registry's `defaultValue`: Looks, recipes and stored nodes read what they leave out there.
 */
const STARTS: Readonly<Partial<Record<AdjustmentOpType, { readonly edges?: Sizes; readonly set?: Start; readonly sized?: Sizes }>>> = {
  'box-blur': { sized: { radiusX: 4, radiusY: 4 } },
  'chromatic-aberration': { sized: { amount: 6 } },
  clouds: { set: { amount: 0.42, scale: 5 } },
  comic: { set: { edge: 1, levels: 6 } },
  'edge-detect': { edges: { amount: 1 } },
  emboss: { set: { elevation: 90 }, sized: { depth: 2.5 } },
  'film-grain': { set: { intensity: 0.2 }, sized: { size: 1 } },
  'gaussian-blur': { sized: { stdDevX: 3, stdDevY: 3 } },
  glitch: { set: { amount: 0.35 }, sized: { blockSize: 24, rgbShift: 8 } },
  glow: { set: { threshold: 0.5 }, sized: { radius: 12 } },
  halftone: { sized: { dotSize: 7 } },
  'high-pass': { sized: { radius: 10 } },
  'lens-distortion': { set: { main: 0.3, zoom: 0.25 } },
  'lens-flare': { set: { intensity: 0.8, posX: 0.82, posY: 0.15, size: 0.7 } },
  'motion-blur': { sized: { distance: 20 } },
  'noise-hsv': { set: { hueDistance: 8, saturationDistance: 0.12, valueDistance: 0.12 } },
  'noise-rgb': { set: { blue: 0.12, green: 0.12, linear: false, red: 0.12 } },
  'oil-paint': { sized: { radius: 4 } },
  pixelize: { sized: { sizeX: 16, sizeY: 16 } },
  'radial-blur': { set: { amount: 10 } },
  ripple: { sized: { amplitude: 5, wavelength: 60 } },
  scanlines: { sized: { lineSize: 2, rgbOffset: 1.5 } },
  sharpen: { sized: { stdDev: 0.75 } },
  sketch: { edges: { strength: 0.6 } },
  spread: { sized: { amountX: 5, amountY: 5 } },
  'tilt-shift': { sized: { blur: 14 } },
  twirl: { set: { angle: 75 } },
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
  const edge = start?.edges?.[spec.name];
  const size = edge === undefined ? start?.sized?.[spec.name] : edge / Math.sqrt(growth);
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

export interface AdjustmentInitialSettings {
  readonly opacity?: number;
  readonly params?: Readonly<Record<string, AdjustmentParamValue>>;
}

/** A node a person adds to this photo now, at the settings it starts with there. Stored nodes keep theirs. */
export function newNodeForPhoto(type: AdjustmentOpType, photo: PhotoSize, settings?: AdjustmentInitialSettings): AdjustmentNode {
  const node = createNewAdjustmentNode(type);
  // Explicit automation settings start from the declared registry defaults so callers are never surprised by photo-scaled STARTS.
  if (!settings && STARTS[type]) {
    for (const { defaultValue, name } of startSpecs(type, photo)) if (name !== 'seed') node.params[name] = cloneParamValue(defaultValue);
  }
  if (settings?.params) {
    for (const [name, value] of Object.entries(settings.params)) node.params[name] = cloneParamValue(value);
  }
  if (settings?.opacity !== undefined) node.opacity = settings.opacity;
  return node;
}
