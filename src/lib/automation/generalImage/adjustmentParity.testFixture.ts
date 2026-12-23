import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { defaultCurveMap, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentParamValue, CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import type { CpuAdjustmentOpType } from './cpuAdjustmentOps';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';

/**
 * Parameter sets and synthetic images on which the CPU kernels must draw what the editor's shaders draw. The shaders'
 * output is recorded in `adjustmentParity.goldens.json` by `adjustmentParity.browser.test.ts`, which also checks that
 * the recording still matches the shaders; `layerProgramAdjustments.parity.test.ts` checks the CPU against it.
 */
export interface ParityCase {
  readonly name: string;
  readonly image: ParityImageName;
  readonly node: AdjustmentNodeValue;
}

function hash(x: number, y: number, c: number): number {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(c + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function image(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(pixel(x, y).map(v => Math.max(0, Math.min(255, Math.round(v)))), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function hueColour(hue: number, low: number, high: number): [number, number, number] {
  const channel = (offset: number) => {
    const k = (offset + hue * 6) % 6;
    return high - (high - low) * Math.max(0, Math.min(1, Math.min(k, 4 - k)));
  };
  return [channel(5), channel(3), channel(1)];
}

/** Every grey in steps of 4, the six primary ramps, hue wheels at four strengths, a noise tile and translucent colours. */
function patches(): Raster {
  const ramp = (x: number) => (x / 31) * 255;
  return image(32, 16, (x, y) => {
    if (y < 2) return Array(3).fill(((y * 32 + x) / 63) * 255).concat(255) as [number, number, number, number];
    if (y < 5) return [y === 2 ? ramp(x) : 0, y === 3 ? ramp(x) : 0, y === 4 ? ramp(x) : 0, 255];
    if (y < 8) return [y === 5 ? 20 : ramp(x), y === 6 ? 20 : ramp(x), y === 7 ? 20 : ramp(x), 255];
    if (y < 12) {
      const [low, high] = [[0, 255], [90, 160], [170, 245], [10, 70]][y - 8]!;
      return [...hueColour(x / 32, low!, high!), 255];
    }
    if (y < 15) return [hash(x, y, 0) * 255, hash(x, y, 1) * 255, hash(x, y, 2) * 255, 255];
    return [...hueColour(x / 32, 40, 210), x === 0 ? 0 : ramp(x)];
  });
}

/** A hard step, a smooth ramp, a fine texture and a bright border, 36 x 26 so neither the aspect nor the centre is trivial. */
function scene(x: number, y: number): [number, number, number] {
  if (x === 0 || y === 0) return [250, 244, 230];
  const texture = (hash(x, y, 3) - 0.5) * (y > 16 ? 60 : 8);
  const step = x > 20 ? 200 : 28;
  return [step + texture, 20 + (y / 25) * 215 + texture, x > 20 ? 60 + y * 4 : 150 - y * 2 + texture];
}

const IMAGES = {
  patches,
  /** A small `patches`, for the many pairs of tone operations. */
  swatches: () => image(24, 10, (x, y) => {
    if (y < 2) return Array(3).fill(((y * 24 + x) / 47) * 255).concat(255) as [number, number, number, number];
    if (y < 6) {
      const [low, high] = [[0, 255], [90, 160], [170, 245], [10, 70]][y - 2]!;
      return [...hueColour(x / 24, low!, high!), 255];
    }
    return [hash(x, y, 0) * 255, hash(x, y, 1) * 255, hash(x, y, 2) * 255, y === 9 ? x * 11 : 255];
  }),
  scene: () => image(36, 26, (x, y) => [...scene(x, y), 255]),
  /** The scene as a cut-out: a clear corner that hides bright colour, and a soft edge. */
  cutout: () => image(36, 26, (x, y) => {
    const alpha = Math.max(0, Math.min(1, (x + y - 16) / 6));
    return alpha === 0 ? [255, 0, 255, 0] : [...scene(x, y), alpha * 255];
  }),
  /** A portrait cut-out of odd size. */
  tall: () => image(17, 45, (x, y) => (x + y < 9 ? [0, 255, 0, 0] : [...scene(x * 2, y % 26), y > 40 ? 90 : 255])),
  /** One pixel wide: every blur meets the edge on both sides. */
  line: () => image(1, 29, (_x, y) => [...scene(y, y % 26), 255]),
  /** Longer than the widest blur, with a hard step out of near-black, where a sharpen magnifies the blur's error most. */
  long: () => image(400, 3, (x, y) => {
    const dark = x < 170;
    const texture = hash(x, y, 4) * 8;
    return [(dark ? 6 : 225) + texture, (dark ? 9 : 190) + texture, (dark ? 12 : 160) + texture, 255];
  }),
  /**
   * Large enough that the editor's full-size blur at a sigma of 100 runs on its pyramid (`exactGaussianDirectFits`).
   * Bands only, so the recording stays small.
   */
  large: () => image(1601, 243, (x, y) => {
    const band = (Math.floor(x / 97) + (y > 101 ? 1 : 0)) % 3;
    return band === 0 ? [30, 36, 44, 255] : band === 1 ? [226, 214, 190, 255] : [120, 90, 60, 255];
  }),
} as const;
export type ParityImageName = keyof typeof IMAGES;
export function parityImage(name: ParityImageName): Raster {
  return IMAGES[name]();
}

// Curves and Levels that edit alpha are absent: `cpuDrawsAdjustment` refuses them.
const cases: ParityCase[] = [];
type Params = Record<string, AdjustmentParamValue>;
function add(type: CpuAdjustmentOpType, images: ParityImageName | readonly ParityImageName[], sets: Record<string, Params>, opacity?: number): void {
  for (const [label, params] of Object.entries(sets)) {
    for (const name of typeof images === 'string' ? [images] : images) {
      cases.push({
        name: `${type}: ${label}${opacity === undefined ? '' : ` at ${opacity * 100}%`}${name === 'patches' ? '' : ` (${name})`}`,
        image: name,
        node: { type, params, ...(opacity === undefined ? {} : { opacity }) },
      });
    }
  }
}

function levels(change: { [K in keyof LevelsMap]?: Partial<LevelsMap[K]> }): LevelsMap {
  const map = defaultLevelsMap();
  for (const key of Object.keys(change) as (keyof LevelsMap)[]) map[key] = { ...map[key], ...change[key] };
  return map;
}
function curves(change: { [K in keyof CurveMap]?: readonly (readonly [number, number])[] }): CurveMap {
  const map = defaultCurveMap();
  for (const key of Object.keys(change) as (keyof CurveMap)[]) map[key] = change[key]!.map(([x, y]) => ({ x, y }));
  return map;
}
const only = (index: number, value: number, length = 7) => Array.from({ length }, (_, i) => (i === index ? value : 0));

add('brightness-contrast', 'patches', {
  default: {}, brighter: { brightness: 0.4 }, darker: { brightness: -0.4 }, brightest: { brightness: 1 }, darkest: { brightness: -1 },
  'more contrast': { contrast: 0.5 }, 'less contrast': { contrast: -0.5 }, flat: { contrast: -1 }, 'strong contrast': { contrast: 0.95 }, 'full contrast': { contrast: 1 },
  both: { brightness: 0.2, contrast: 0.25 },
});
add('brightness-contrast', 'patches', { both: { brightness: -0.3, contrast: 0.6 } }, 0.5);

add('levels', 'patches', {
  default: {},
  'master range': { levels: levels({ value: { lowInput: 0.1, highInput: 0.85 } }) },
  'master gamma': { levels: levels({ value: { gamma: 1.8 } }) },
  'master output': { levels: levels({ value: { lowOutput: 0.15, highOutput: 0.9 } }) },
  'channel then master': { levels: levels({ value: { lowInput: 0.05, gamma: 1.4 }, red: { gamma: 0.7, lowOutput: 0.2 }, green: { highInput: 0.8 }, blue: { lowInput: 0.1 } }) },
  'open clamps': { levels: levels({ value: { lowInput: 0.2, highInput: 0.7, clampInput: false, clampOutput: false }, red: { lowInput: 0.3, highInput: 0.6, clampInput: false, clampOutput: false } }) },
  'open channel into master output': { levels: levels({ red: { lowInput: 0.3, highInput: 0.6, clampInput: false, clampOutput: false }, value: { lowOutput: 0.3, highOutput: 0.7, clampInput: false } }) },
  'swapped output': { levels: levels({ value: { lowOutput: 0.8, highOutput: 0.2 } }) },
  'equal input': { levels: levels({ value: { lowInput: 0.4, highInput: 0.4 } }) },
  'swapped input': { levels: levels({ value: { lowInput: 0.8, highInput: 0.2 } }) },
  'low gamma': { levels: levels({ green: { gamma: 0.1 } }) },
  // The cut sits just under a grey of the image, where a high gamma is steepest.
  'high gamma at the cut': { levels: levels({ value: { lowInput: 0.555, gamma: 5 } }) },
  'linear light': { space: 'linear', levels: levels({ value: { lowInput: 0.02, highInput: 0.8, gamma: 1.3 }, blue: { gamma: 0.8 } }) },
  'linear open clamps': { space: 'linear', levels: levels({ value: { highInput: 0.5, clampInput: false, clampOutput: false } }) },
});
add('levels', 'patches', {
  'open clamps': { space: 'linear', levels: levels({ value: { highInput: 0.5, clampInput: false, clampOutput: false } }) },
}, 0.5);

add('curves', 'patches', {
  default: {},
  'S-curve': { curves: curves({ value: [[0, 0], [0.25, 0.17], [0.75, 0.85], [1, 1]] }) },
  lift: { curves: curves({ value: [[0, 0.1], [0.5, 0.62], [1, 0.95]] }) },
  'channel then master': { curves: curves({ value: [[0, 0], [0.5, 0.65], [1, 1]], red: [[0, 0.05], [0.4, 0.55], [1, 1]], blue: [[0, 0], [0.6, 0.45], [1, 0.9]] }) },
  steep: { curves: curves({ value: [[0, 0], [0.4, 0.05], [0.5, 0.95], [1, 1]] }) },
  'inner end points': { curves: curves({ green: [[0.2, 0.1], [0.8, 0.9]] }) },
  inverted: { curves: curves({ value: [[0, 1], [1, 0]] }) },
  'linear light': { space: 'linear', curves: curves({ value: [[0, 0], [0.2, 0.35], [1, 1]], green: [[0, 0], [0.5, 0.4], [1, 1]] }) },
});
add('curves', 'patches', { 'S-curve': { curves: curves({ value: [[0, 0], [0.25, 0.17], [0.75, 0.85], [1, 1]] }) } }, 0.4);

const shadowsHighlights: Record<string, Params> = {
  default: {}, 'lift shadows': { shadows: 0.5 }, 'recover highlights': { highlights: -0.5 },
  'deepen shadows': { shadows: -0.5 }, 'raise highlights': { highlights: 0.5 },
  extremes: { shadows: 1, highlights: -1 }, 'opposite extremes': { shadows: -1, highlights: 1 },
  'small radius': { shadows: 0.6, highlights: -0.4, radius: 0.5 }, 'large radius': { shadows: 0.6, highlights: -0.4, radius: 12 },
  'huge radius': { shadows: 0.6, highlights: -0.4, radius: 60 },
};
add('shadows-highlights', ['scene', 'cutout'], shadowsHighlights);
add('shadows-highlights', 'patches', { both: { shadows: 0.4, highlights: -0.3 } });
add('shadows-highlights', 'scene', { both: { shadows: 0.8, highlights: 0.8 } }, 0.5);

add('exposure', 'patches', {
  default: {}, up: { exposure: 0.7 }, down: { exposure: -1.2 }, 'far up': { exposure: 8 }, 'far down': { exposure: -8 },
  'black level': { blackLevel: 0.05 }, 'raised black': { blackLevel: -0.1 }, 'high black': { blackLevel: 0.95 },
  both: { exposure: 0.4, blackLevel: 0.03 }, 'black over white': { exposure: 2, blackLevel: 0.5 },
});
add('exposure', 'patches', { up: { exposure: 1.5 }, both: { exposure: 1, blackLevel: 0.1 } }, 0.5);
const field = [0.1, 0, -0.1, 0.3, 0.2, 0.1, -0.2, 0.1, 0.3];
add('exposure', 'scene', {
  'light field': { studioLightField: field },
  'light field with black': { studioLightField: field, exposure: 0.5, blackLevel: 0.04, studioLightFieldBounds: [0.1, 0.2, 0.6, 0.5] },
});

add('threshold', 'patches', { default: {}, low: { low: 0.2 }, 'above white': { low: 1 }, band: { low: 0.3, high: 0.6 }, 'swapped band': { low: 0.7, high: 0.3 }, full: { low: 0, high: 1 } });
add('threshold', 'patches', { default: {} }, 0.5);
add('invert-perceptual', 'patches', { default: {} });
add('invert-perceptual', 'patches', { default: {} }, 0.3);
add('invert-linear', 'patches', { default: {} });
add('invert-linear', 'patches', { default: {} }, 0.3);
add('desaturate', 'patches', {
  default: {}, luma: { mode: 'luma' }, lightness: { mode: 'lightness' }, average: { mode: 'average' }, value: { mode: 'value' },
});
add('desaturate', 'patches', { luma: { mode: 'luma' } }, 0.5);
add('posterize', 'patches', { default: {}, two: { levels: 2 }, one: { levels: 1 }, many: { levels: 64 }, 'between whole steps': { levels: 3.4 } });

add('hue-saturation', 'patches', {
  default: {}, 'hue up': { hue: only(0, 0.25) }, 'hue down': { hue: only(0, -0.6) }, 'half turn': { hue: only(0, 1) },
  'more saturation': { saturation: only(0, 0.4) }, 'less saturation': { saturation: only(0, -0.4) }, 'no saturation': { saturation: only(0, -1) },
  'most saturation': { saturation: only(0, 1) },
  lighter: { lightness: only(0, 0.4) }, darker: { lightness: only(0, -0.4) }, lightest: { lightness: only(0, 1) }, darkest: { lightness: only(0, -1) },
  'each range': { hue: [0, 0.1, -0.2, 0.3, 0.05, -0.1, 0.2], saturation: [0, 0.5, -0.5, 0.2, 0.3, -0.8, 0.1], lightness: [0, 0.1, -0.2, 0.2, -0.1, 0.3, -0.3] },
  'range on master': { hue: [0.1, 0.4, 0, 0, 0, 0, 0], saturation: [0.2, 0.3, 0, 0, 0, 0, 0], lightness: [-0.1, 0.3, 0, 0, 0, 0, 0] },
  'range with overlap': { hue: [0, 0.4, -0.3, 0, 0, 0.5, 0], saturation: [0, 0.5, -0.5, 0, 0, 0.4, 0], lightness: [0, 0.2, 0, 0, 0, -0.3, 0], overlap: 0.4 },
  'full overlap': { hue: [0, 0.4, -0.3, 0.1, 0.2, 0.5, -0.4], overlap: 1 },
});
add('hue-saturation', 'patches', { mixed: { hue: only(0, 0.2), saturation: only(0, 0.3), lightness: only(0, 0.1) } }, 0.5);

const balance = { cyanRed: [0.3, 0.2, -0.2], magentaGreen: [-0.1, 0.1, 0.2], yellowBlue: [0.2, -0.3, 0.4] };
add('color-balance', 'patches', {
  default: {}, shadows: { cyanRed: [0.6, 0, 0], preserveLuminosity: false }, midtones: { magentaGreen: [0, -0.6, 0], preserveLuminosity: false },
  highlights: { yellowBlue: [0, 0, 0.6], preserveLuminosity: false }, all: { ...balance, preserveLuminosity: false }, 'all, keeping luminosity': balance,
  extremes: { cyanRed: [1, 1, 1], magentaGreen: [-1, -1, -1], yellowBlue: [1, -1, 1] },
});
add('color-balance', 'patches', { all: balance }, 0.5);

add('gaussian-blur', ['scene', 'cutout'], {
  default: {}, none: { stdDevX: 0, stdDevY: 0 }, tiny: { stdDevX: 0.3, stdDevY: 0.3 }, 'one way': { stdDevX: 4, stdDevY: 0 }, 'other way': { stdDevX: 0, stdDevY: 3 },
  medium: { stdDevX: 6, stdDevY: 6 }, wide: { stdDevX: 30, stdDevY: 30 },
});
add('gaussian-blur', ['scene', 'cutout'], { medium: { stdDevX: 3, stdDevY: 3 } }, 0.5);
add('unsharp-mask', ['scene', 'cutout'], {
  default: {}, strong: { stdDev: 2, scale: 3 }, threshold: { stdDev: 2, scale: 1, threshold: 0.05 }, wide: { stdDev: 30, scale: 0.6 }, none: { stdDev: 0 },
});
add('unsharp-mask', 'scene', { strong: { stdDev: 2, scale: 3 } }, 0.5);
add('sharpen', ['scene', 'cutout'], {
  'older rule': {}, 'older rule, strong': { stdDev: 1.5, scale: 2, threshold: 0.03 },
  default: { edgeSafe: 1 }, strong: { edgeSafe: 1, stdDev: 2, scale: 3 }, threshold: { edgeSafe: 1, scale: 1.5, threshold: 0.05 },
});
add('sharpen', 'scene', { strong: { edgeSafe: 1, stdDev: 2, scale: 3 } }, 0.5);
add('clarity', ['scene', 'cutout'], {
  'older rule': {}, 'older rule, strong': { amount: 1, radius: 10 }, 'older rule, soften': { amount: -0.6, radius: 6 },
  default: { edgeSafe: 1 }, strong: { edgeSafe: 1, amount: 1, radius: 12 }, soften: { edgeSafe: 1, amount: -1, radius: 8 },
});
add('clarity', 'scene', { 'older rule, strong': { amount: 1, radius: 10 } }, 0.5);

add('vibrance', 'patches', {
  default: {}, up: { vibrance: 0.6 }, down: { vibrance: -0.6 }, saturate: { saturation: 0.5 }, mute: { saturation: -1 }, extremes: { vibrance: 1, saturation: 1 }, both: { vibrance: -1, saturation: -0.6 },
});
add('vibrance', 'patches', { up: { vibrance: 0.6, saturation: 0.3 } }, 0.5);
add('color-temperature', 'patches', { default: {}, warm: { temperature: 0.5 }, cold: { temperature: -1 }, magenta: { tint: 0.6 }, green: { tint: -1 }, both: { temperature: 1, tint: 1 } });
add('color-temperature', 'patches', { both: { temperature: 0.8, tint: -0.4 } }, 0.5);
add('black-white', 'patches', {
  default: {}, reds: { red: 1.5 }, yellows: { yellow: -0.5 }, greens: { green: 2 }, cyans: { cyan: -2 }, blues: { blue: 1 }, magentas: { magenta: 3 },
  mixed: { red: -1, yellow: 0.9, green: 0.1, cyan: 1.4, blue: 0.7, magenta: -0.3 },
});
add('black-white', 'patches', { default: {} }, 0.5);

add('vignette', 'scene', {
  default: {}, darkest: { amount: -1 }, light: { amount: 0.8 }, 'wide start': { midpoint: 0.9 }, 'from the centre': { midpoint: 0 },
  oval: { roundness: 1 }, circle: { roundness: 0 }, 'hard edge': { feather: 0.01 }, 'no feather': { feather: 0 }, soft: { feather: 1 },
  'off centre': { centerX: 0.25, centerY: 0.7 }, 'own radii': { radiusX: 0.5, radiusY: 1.6 }, 'tiny radius': { radiusX: 0.001 },
  all: { amount: -0.7, midpoint: 0.3, roundness: 0.8, feather: 0.6, centerX: 0.6, centerY: 0.35, radiusX: 0.8, radiusY: 0.7 },
});
add('vignette', 'scene', { light: { amount: 1, midpoint: 0.2 }, darkest: { amount: -1 } }, 0.5);
add('sepia', 'patches', { default: {}, half: { amount: 0.5 }, none: { amount: 0 } });
add('sepia', 'patches', { default: {} }, 0.5);
add('photo-filter', 'patches', {
  default: {}, dense: { density: 1 }, none: { density: 0 }, 'without luminosity': { preserveLuminosity: false, density: 0.6 },
  blue: { color: '#0040ff', density: 0.5 }, 'blue without luminosity': { color: '#0040ff', density: 0.5, preserveLuminosity: false },
  black: { color: '#000000', density: 0.5 }, white: { color: '#ffffff', density: 0.8 }, 'not a colour': { color: 'red', density: 0.5, preserveLuminosity: false },
});
add('photo-filter', 'patches', { default: { density: 0.7 } }, 0.5);
add('color-fill', 'patches', { default: {}, solid: { opacity: 1 }, none: { opacity: 0 }, 'warm wash': { color: '#f0c060', opacity: 0.2 }, black: { color: '#000000', opacity: 0.7 }, 'not a colour': { color: '#fff', opacity: 0.5 } });
add('color-fill', 'patches', { default: {} }, 0.5);
add('split-toning', 'patches', {
  default: {}, full: { amount: 1 }, none: { amount: 0 }, 'towards shadows': { balance: -1, amount: 0.7 }, 'towards highlights': { balance: 1, amount: 0.7 },
  'own colours': { shadowColor: '#1d4ed8', highlightColor: '#f59e0b', balance: 0.1, amount: 0.6 }, 'black shadow': { shadowColor: '#000000', amount: 0.5 },
});
add('split-toning', 'patches', { full: { amount: 1 } }, 0.5);

add('shadows-highlights', ['tall', 'line'], { 'small radius': { shadows: 0.6, highlights: -0.4, radius: 3 }, extremes: { shadows: 1, highlights: -1 } });
add('gaussian-blur', ['tall', 'line'], { medium: { stdDevX: 5, stdDevY: 2 } });
add('unsharp-mask', ['tall', 'line'], { strong: { stdDev: 2, scale: 3 } });
add('sharpen', ['tall', 'line'], { strong: { edgeSafe: 1, stdDev: 2, scale: 3 } });
add('clarity', ['tall', 'line'], { strong: { edgeSafe: 1, amount: 1, radius: 12 } });
add('vignette', ['tall', 'line'], { all: { amount: -0.7, midpoint: 0.3, roundness: 0.4, feather: 0.6, centerX: 0.6, centerY: 0.35, radiusX: 0.8, radiusY: 0.7 } });
add('gaussian-blur', 'long', { wide: { stdDevX: 40, stdDevY: 0 } });
add('unsharp-mask', 'long', { 'wide, strong': { stdDev: 40, scale: 3 } });
add('clarity', 'long', { 'older rule, wide': { amount: 1, radius: 100 }, wide: { edgeSafe: 1, amount: 1, radius: 100 } });
add('shadows-highlights', 'long', { wide: { shadows: 1, highlights: -1, radius: 40 } });
add('clarity', 'large', { 'older rule, wide': { amount: 1, radius: 100 } });

export const PARITY_CASES: readonly ParityCase[] = cases;

/**
 * Add Noise by seed. The CPU does not draw it, so only the shaders are held to the recording: a saved document must keep
 * its speckles, and their hash magnifies any change in how the program that Exposure and others share is compiled.
 */
export const NOISE_CASES = [
  { name: 'noise-rgb: default seed', image: 'scene', node: { type: 'noise-rgb', params: { red: 0.2, green: 0.2, blue: 0.2, alpha: 0, gaussian: true, independent: true, correlated: false, linear: true, seed: 1531 } } },
  { name: 'noise-rgb: even, one value, sRGB', image: 'scene', node: { type: 'noise-rgb', params: { red: 0.5, green: 0.3, blue: 0.4, alpha: 0, gaussian: false, independent: false, correlated: true, linear: false, seed: 77 } } },
  { name: 'noise-hsv: default seed', image: 'scene', node: { type: 'noise-hsv', params: { holdness: 2, hueDistance: 3, saturationDistance: 0.04, valueDistance: 0.04, seed: 421 } } },
  { name: 'noise-hsv: strong', image: 'cutout', node: { type: 'noise-hsv', params: { holdness: 1, hueDistance: 180, saturationDistance: 0.6, valueDistance: 0.6, seed: 77 } } },
] as const satisfies readonly { name: string; image: ParityImageName; node: unknown }[];

/** Several adjustments in a row, each its own adjustment layer in the editor. */
export interface ChainCase {
  readonly name: string;
  readonly image: ParityImageName;
  readonly steps: readonly ChainStep[];
}
export interface ChainStep {
  readonly node: AdjustmentNodeValue;
  /** Draw through `chainMask`, as a layer mask. */
  readonly masked?: true;
}

/** A layer mask with a clear side, a soft ramp and a full side, one byte per pixel. */
export function chainMask(width: number, height: number): Uint8Array {
  return Uint8Array.from({ length: width * height }, (_, i) => Math.max(0, Math.min(255, Math.round(((i % width) / width) * 400 - 60))));
}

const step = (type: CpuAdjustmentOpType, params: Params, opacity?: number): ChainStep => ({ node: { type, params, ...(opacity === undefined ? {} : { opacity }) } });
/** The ten most used tone and colour operations: a setting that pushes values out of range, then one that brings them back. */
const TONE: Record<string, readonly [ChainStep, ChainStep]> = {
  exposure: [step('exposure', { exposure: 1, blackLevel: 0.03 }), step('exposure', { exposure: -1 })],
  'brightness-contrast': [step('brightness-contrast', { brightness: 0.3, contrast: 0.4 }), step('brightness-contrast', { brightness: -0.3, contrast: -0.2 })],
  levels: [step('levels', { space: 'linear', levels: levels({ value: { lowInput: 0.05, highInput: 0.5, clampInput: false, clampOutput: false } }) }), step('levels', { levels: levels({ value: { gamma: 0.6, highOutput: 0.8 } }) })],
  curves: [step('curves', { curves: curves({ value: [[0, 0], [0.4, 0.7], [1, 1]] }) }), step('curves', { curves: curves({ value: [[0, 0], [0.6, 0.35], [1, 0.9]] }) })],
  'hue-saturation': [step('hue-saturation', { saturation: only(0, 0.5), lightness: only(0, 0.2) }), step('hue-saturation', { hue: only(0, 0.1), saturation: only(0, -0.3), lightness: only(0, -0.3) })],
  vibrance: [step('vibrance', { vibrance: 0.8, saturation: 0.3 }), step('vibrance', { vibrance: -0.5 })],
  'color-temperature': [step('color-temperature', { temperature: 0.7 }), step('color-temperature', { temperature: -0.5, tint: 0.2 })],
  'color-balance': [step('color-balance', balance), step('color-balance', { cyanRed: [-0.3, -0.2, 0], magentaGreen: [0, -0.1, -0.2], preserveLuminosity: false })],
  'shadows-highlights': [step('shadows-highlights', { shadows: 0.8, highlights: 0.5 }), step('shadows-highlights', { shadows: 0.4, highlights: -0.8 })],
  vignette: [step('vignette', { amount: 1, midpoint: 0.1 }), step('vignette', { amount: -0.8, midpoint: 0.2 })],
};
const SPATIAL: Record<string, ChainStep> = {
  'gaussian-blur': step('gaussian-blur', { stdDevX: 2, stdDevY: 2 }),
  'unsharp-mask': step('unsharp-mask', { stdDev: 2, scale: 1 }),
  sharpen: step('sharpen', { edgeSafe: 1, stdDev: 1, scale: 1.5 }),
  clarity: step('clarity', { edgeSafe: 1, amount: 0.6, radius: 10 }),
  'clarity (older rule)': step('clarity', { amount: 0.6, radius: 10 }),
  'shadows-highlights': step('shadows-highlights', { shadows: 0.5, highlights: -0.7, radius: 4 }),
};
const { exposure: [up, down], levels: [stretch], vignette: [glow, shade] } = TONE as Record<'exposure' | 'levels' | 'vignette', readonly [ChainStep, ChainStep]>;
const masked = (inner: ChainStep): ChainStep => ({ ...inner, masked: true });
const faded = (inner: ChainStep, opacity: number): ChainStep => ({ ...inner, node: { ...inner.node, opacity } });

const chains: ChainCase[] = [];
const chain = (image: ParityImageName, name: string, ...steps: ChainStep[]) => { chains.push({ name: `${name} (${image})`, image, steps }); };

for (const [first, [push]] of Object.entries(TONE)) {
  for (const [second, [, back]] of Object.entries(TONE)) chain('swatches', `${first}, ${second}`, push, back);
}
// Every other operation, reading values above white and below black.
for (const [name, after] of Object.entries({
  threshold: step('threshold', { low: 0.6 }), 'invert-perceptual': step('invert-perceptual', {}), 'invert-linear': step('invert-linear', {}),
  desaturate: step('desaturate', {}), 'desaturate luma': step('desaturate', { mode: 'luma' }), posterize: step('posterize', { levels: 5 }),
  'black-white': step('black-white', {}), sepia: step('sepia', { amount: 0.7 }), 'photo-filter': step('photo-filter', { density: 0.6 }),
  'color-fill': step('color-fill', { opacity: 0.4 }), 'split-toning': step('split-toning', { amount: 0.6 }),
  'exposure light field': step('exposure', { exposure: -1, studioLightField: field }),
  'levels in linear light': step('levels', { space: 'linear', levels: levels({ value: { highInput: 0.9, gamma: 1.4, highOutput: 0.7, clampInput: false } }) }),
  'curves in linear light': step('curves', { space: 'linear', curves: curves({ value: [[0, 0.1], [0.5, 0.3], [1, 0.8]] }) }),
})) {
  chain('swatches', `exposure, ${name}`, up, after);
  if (name === 'invert-linear' || name === 'desaturate') chain('swatches', `exposure, ${name}, exposure`, up, after, down);
}
for (const image of ['scene', 'cutout'] as const) {
  for (const [name, spatial] of Object.entries(SPATIAL)) {
    chain(image, `exposure, ${name}`, up, spatial);
    chain(image, `exposure, ${name}, exposure`, up, spatial, down);
  }
}
chain('cutout', 'blur, blur', SPATIAL['gaussian-blur']!, SPATIAL['gaussian-blur']!);
chain('cutout', 'blur, sharpen, vignette', SPATIAL['gaussian-blur']!, SPATIAL.sharpen!, shade);
chain('cutout', 'blur, clarity', SPATIAL['gaussian-blur']!, SPATIAL.clarity!);
chain('cutout', 'exposure at 60%, masked blur, exposure', faded(up, 0.6), masked(SPATIAL['gaussian-blur']!), down);
chain('scene', 'exposure, exposure, exposure', up, up, step('exposure', { exposure: -2 }));
chain('scene', 'vignette, exposure, vignette', glow, down, shade);
chain('scene', 'levels, clarity, exposure', stretch, SPATIAL.clarity!, down);
chain('scene', 'masked exposure, exposure', masked(up), down);
chain('scene', 'exposure, masked exposure', up, masked(down));
chain('scene', 'exposure, masked vignette at 50%, levels', up, masked(faded(shade, 0.5)), TONE.levels![1]);
chain('scene', 'exposure, vibrance at 50%, exposure', up, faded(TONE.vibrance![0], 0.5), down);
chain('scene', 'curves, hue-saturation, sharpen', TONE.curves![0], TONE['hue-saturation']![0], SPATIAL.sharpen!);
chain('scene', 'temperature, exposure, shadows-highlights', TONE['color-temperature']![0], up, TONE['shadows-highlights']![1]);
chain('long', 'exposure, wide blur, exposure', up, step('gaussian-blur', { stdDevX: 40, stdDevY: 0 }), down);
chain('long', 'exposure, wide clarity, exposure', up, step('clarity', { edgeSafe: 1, amount: 0.6, radius: 100 }), down);
export const CHAIN_CASES: readonly ChainCase[] = chains;

/** Case name → the editor's RGBA bytes for that case, top row first. */
export type ParityGoldens = ReadonlyMap<string, Uint8Array>;
type RecordedCase = Pick<ParityCase, 'name' | 'image'>;

/** Stored per case as base64 of gzip of the byte difference from the case's own input, which is mostly small numbers. */
export function encodeGoldens(goldens: ParityGoldens, recordedCases: readonly RecordedCase[] = PARITY_CASES): Record<string, string> {
  return Object.fromEntries(recordedCases.map(({ name, image: imageName }) => {
    const input = parityImage(imageName).data;
    const difference = goldens.get(name)!.map((value, i) => value - input[i]!);
    return [name, btoa(strFromU8(gzipSync(difference, { level: 9, mtime: 0 }), true))];
  }));
}

export function decodeGoldens(stored: Readonly<Record<string, string>>, recordedCases: readonly RecordedCase[] = PARITY_CASES): ParityGoldens {
  return new Map(recordedCases.map(({ name, image: imageName }) => {
    const text = stored[name];
    if (!text) throw new Error(`No recorded editor output for "${name}". Record it again (see adjustmentParity.browser.test.ts).`);
    const input = parityImage(imageName).data;
    return [name, gunzipSync(strToU8(atob(text), true)).map((value, i) => value + input[i]!)];
  }));
}

/** The software renderer's bytes, stored per case as their difference from the Apple recording; a case drawn alike is left out. */
export function encodeSoftwareGoldens(software: ParityGoldens, apple: ParityGoldens): Record<string, string> {
  return Object.fromEntries([...software].flatMap(([name, bytes]) => {
    const base = apple.get(name)!;
    const difference = bytes.map((value, i) => value - base[i]!);
    return difference.every(value => value === 0) ? [] : [[name, btoa(strFromU8(gzipSync(difference, { level: 9, mtime: 0 }), true))]];
  }));
}

export function decodeSoftwareGoldens(stored: Readonly<Record<string, string>>, apple: ParityGoldens): ParityGoldens {
  return new Map([...apple].map(([name, base]) => {
    const text = stored[name];
    return [name, text ? gunzipSync(strToU8(atob(text), true)).map((value, i) => value + base[i]!) : base];
  }));
}

/** Colour is not compared where both results are fully transparent: it is not seen, and the two may hide different bytes. */
export function parityDifference(a: ArrayLike<number>, b: ArrayLike<number>): { readonly max: number; readonly mean: number } {
  let max = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i - (i % 4) + 3] === 0 && b[i - (i % 4) + 3] === 0) continue;
    const d = Math.abs(a[i]! - b[i]!);
    sum += d;
    max = Math.max(max, d);
  }
  return { max, mean: sum / a.length };
}
