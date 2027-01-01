import {
  type AdjustmentNode,
  type AdjustmentOpType,
  type AdjustmentParamValue,
  type CurveChannel,
  type CurveControlPoint,
  type CurveMap,
  type GradientRamp,
  type LevelsChannel,
  type LevelsChannelState,
  type LevelsMap,
} from '@/model/AdjustmentNode';
import { adjustmentAreaKey } from '@/model/AdjustmentArea';
import { createId } from '@/model/Layer';
import { BLOOD_INDEX_PARAM, SMOOTH_SKIN_DEFAULTS } from './smoothSkin';
import { isRecord } from '@/lib/guards';

export type OpCategory = 'Tone' | 'Color' | 'Blur' | 'Sharpen' | 'Noise' | 'Pixel' | 'Stylize' | 'Distort';
export type ParamKind = 'slider' | 'curve' | 'levels' | 'gradient' | 'choice' | 'checkbox' | 'angle' | 'color';

interface BaseParamSpec {
  name: string;
  label: string;
  kind: ParamKind;
  defaultValue: AdjustmentParamValue;
}

export interface SliderParamSpec extends BaseParamSpec {
  kind: 'slider' | 'angle';
  min: number;
  max: number;
  step: number;
  suffix?: string;
}

export interface ChoiceParamSpec extends BaseParamSpec {
  kind: 'choice';
  options: Array<{ value: string; label: string }>;
}

export interface CheckboxParamSpec extends BaseParamSpec {
  kind: 'checkbox';
}

export interface CurveParamSpec extends BaseParamSpec {
  kind: 'curve';
}

export interface LevelsParamSpec extends BaseParamSpec {
  kind: 'levels';
}

export interface GradientParamSpec extends BaseParamSpec {
  kind: 'gradient';
  defaultValue: GradientRamp;
}

export interface ColorParamSpec extends BaseParamSpec {
  kind: 'color';
  defaultValue: string;
}

export type ParamSpec = SliderParamSpec | ChoiceParamSpec | CheckboxParamSpec | CurveParamSpec | LevelsParamSpec | GradientParamSpec | ColorParamSpec;

/**
 * Hidden versioned setting of Sharpen and Clarity: `1` selects the edge-safe rule (`edgeSafeDetail.ts`,
 * docs/adr/0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md); absent is the older per-channel rule.
 */
export const EDGE_SAFE_DETAIL_PARAM = 'edgeSafe';

/**
 * Hidden versioned setting of Sharpen: `1` quiets flat areas whose 3x3 lightness spread stays below the radius's calm
 * floor (`edgeSafeDetail.ts`); absent keeps the older edge-safe or per-channel rule for stored nodes.
 */
export const CALM_FLATS_PARAM = 'calmFlats';

/**
 * Hidden versioned setting of Lens Flare: `1` reads Position Y from the top, as the position pad and every other
 * positional effect do; absent is the older bottom-based reading, kept so stored flares do not move.
 */
export const LENS_FLARE_TOP_Y_PARAM = 'posYFromTop';

/**
 * Hidden versioned setting of Lens Correction: `1` moves the optical centre down for a positive Y Shift, as GIMP and
 * every other Y control do; absent is the older upward reading, kept so stored corrections do not move.
 */
export const LENS_CORRECTION_TOP_Y_PARAM = 'yShiftFromTop';

/**
 * Hidden versioned setting of Motion Blur and Radial Blur: `1` reads every tap with premultiplied bilinear sampling,
 * so angled streaks and arcs are smooth; absent is the older nearest-texel reading, kept so stored blurs do not change.
 */
export const SMOOTH_BLUR_TAPS_PARAM = 'smoothTaps';

/**
 * Hidden versioned setting of Selective Color: `1` selects the channel-bound rule (`selectiveColorChannelBoundPixel`
 * in `@/engine/shaders/ops/color`); absent is the older HSL-saturation rule, kept so stored edits do not change.
 */
export const SELECTIVE_COLOR_CHANNEL_BOUND_PARAM = 'channelBound';

/**
 * Hidden versioned setting of Hue-Saturation: `1` blends hue shift, saturation and lightness smoothly across color
 * family borders; absent is the older hard-bordered rule, kept so stored edits do not change.
 */
export const SMOOTH_HUE_RANGES_PARAM = 'smoothRanges';

/**
 * Hidden versioned setting of Glitch and Scanlines: `1` shifts R and B with smooth, coverage-aware taps that keep
 * hidden RGB under alpha 0 out of cut-out edges; absent is the older whole-pixel rule, kept so stored edits do not change.
 */
export const SMOOTH_RGB_SHIFT_PARAM = 'smoothShift';

/**
 * Hidden versioned setting of Film Grain: `1` draws grain with no repeat; absent is the older hash, whose pattern
 * repeats every few pixels and shows as a lattice, kept so stored grain does not change.
 */
export const EVEN_GRAIN_PARAM = 'evenGrain';

/**
 * Hidden versioned setting of Ripple and Waves: `1` mirrors a photo at its frame; absent is the older rule, which
 * leaves the frame's scallops empty, kept so stored edits do not change.
 */
export const MIRRORED_FRAME_PARAM = 'mirroredFrame';

/**
 * Hidden versioned setting of Comic: `1` steps the brightness and keeps each color, with an outline that grows with the
 * photo; absent is the older rule, which steps red, green and blue apart, kept so stored edits do not change.
 */
export const BRIGHTNESS_STEPS_PARAM = 'brightnessSteps';

/**
 * Hidden versioned setting of Shadows-Highlights: `1` judges a pixel by the area on its own side of a strong edge
 * (`areaLightness.ts`); absent is the older plain blur, which leaves a dark cloud round a bright window, kept so stored
 * edits do not change.
 */
export const STOPS_AT_EDGES_PARAM = 'stopsAtEdges';

/**
 * Hidden versioned setting of Vibrance: `1` guards skin from light to very dark alike (`vibranceColorfulness` in `curveMath.ts`); absent is the older
 * rule, which raises the color of dark skin more than that of light skin, kept so stored edits do not change.
 */
export const EVEN_SKIN_PARAM = 'evenSkin';

/** Above 8, Oil Paint reads every other pixel, so the largest radius costs what 8 does. */
export const OIL_PAINT_MAX_RADIUS = 16;

export interface OpDefinition {
  type: AdjustmentOpType;
  label: string;
  category: OpCategory;
  params: ParamSpec[];
  /**
   * Hidden versioned settings: name → the one value a node made now carries. They are never shown or offered to AI
   * providers; a node without one renders with the operation's older rule, byte for byte. Stored nodes keep them
   * through every save, reload and replay: each strict checker of stored parameters admits exactly these
   * (`opVersionedParam`), and `src/lib/automation/hiddenOpSettings.routes.test.ts` fails when one does not.
   */
  versionedParams?: Readonly<Record<string, number>>;
  /**
   * It looks for its own area on the photo (Smooth Skin: the skin), so a node of it fits that photo only. Nothing
   * carries it to another one: Looks, copied adjustments, recordings and agents leave it out.
   */
  findsItsArea?: true;
}

export const CURVE_CHANNELS: CurveChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];
export const LEVELS_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];

export const CHANNEL_LABELS: Record<CurveChannel, string> = {
  value: 'Value',
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  alpha: 'Alpha',
};

export const HUE_RANGE_LABELS = ['All colors', 'Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas'] as const;

// Selective Color hue/tone ranges, in the fixed order the shader reads (indices 0..8).
export const SELECTIVE_COLOR_RANGES = [
  'Reds',
  'Yellows',
  'Greens',
  'Cyans',
  'Blues',
  'Magentas',
  'Whites',
  'Neutrals',
  'Blacks',
] as const;

export function identityCurve(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

export function defaultCurveMap(): CurveMap {
  return {
    value: identityCurve(),
    red: identityCurve(),
    green: identityCurve(),
    blue: identityCurve(),
    alpha: identityCurve(),
  };
}

export function defaultGradientRamp(): GradientRamp {
  return {
    stops: [
      { id: 'ramp-shadow', offset: 0, color: '#1b1b3a', opacity: 1 },
      { id: 'ramp-highlight', offset: 1, color: '#f3d9a4', opacity: 1 },
    ],
  };
}

export function defaultLevelsChannel(): LevelsChannelState {
  return {
    lowInput: 0,
    highInput: 1,
    gamma: 1,
    lowOutput: 0,
    highOutput: 1,
    clampInput: true,
    clampOutput: true,
  };
}

export function defaultLevelsMap(): LevelsMap {
  return {
    value: defaultLevelsChannel(),
    red: defaultLevelsChannel(),
    green: defaultLevelsChannel(),
    blue: defaultLevelsChannel(),
    alpha: defaultLevelsChannel(),
  };
}

function numberArray(length: number, value = 0): number[] {
  return Array.from({ length }, () => value);
}

export function cloneParamValue(value: AdjustmentParamValue): AdjustmentParamValue {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  return JSON.parse(JSON.stringify(value)) as AdjustmentParamValue;
}

const trcChoice: ChoiceParamSpec = {
  name: 'space',
  label: 'Tone math',
  kind: 'choice',
  defaultValue: 'perceptual',
  options: [
    { value: 'perceptual', label: 'Perceptual' },
    { value: 'linear', label: 'Linear light' },
  ],
};

// Keyed by AdjustmentOpType so a new op cannot be added to the union without also adding its
// definition here (a missing/duplicate key is a compile-time error). JS preserves string-key
// insertion order, so the derived OP_DEFINITIONS keeps the original category/menu ordering.
const OP_DEFINITIONS_BY_TYPE: Record<AdjustmentOpType, Omit<OpDefinition, 'type'>> = {
  'brightness-contrast': {
    label: 'Brightness-Contrast',
    category: 'Tone',
    params: [
      { name: 'brightness', label: 'Brightness', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'contrast', label: 'Contrast', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
    ],
  },
  'levels': {
    label: 'Levels',
    category: 'Tone',
    params: [
      trcChoice,
      { name: 'levels', label: 'Levels', kind: 'levels', defaultValue: defaultLevelsMap() },
    ],
  },
  'curves': {
    label: 'Curves',
    category: 'Tone',
    params: [
      trcChoice,
      { name: 'curves', label: 'Curves', kind: 'curve', defaultValue: defaultCurveMap() },
    ],
  },
  'shadows-highlights': {
    label: 'Shadows-Highlights',
    category: 'Tone',
    params: [
      { name: 'shadows', label: 'Shadows', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'highlights', label: 'Highlights', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'radius', label: 'Radius (0 = auto)', kind: 'slider', min: 0, max: 1500, step: 0.1, suffix: ' px', defaultValue: 0 },
    ],
    versionedParams: { [STOPS_AT_EDGES_PARAM]: 1 },
  },
  'exposure': {
    label: 'Exposure',
    category: 'Tone',
    params: [
      { name: 'blackLevel', label: 'Black level', kind: 'slider', min: -0.25, max: 0.95, step: 0.001, defaultValue: 0 },
      { name: 'exposure', label: 'Exposure', kind: 'slider', min: -8, max: 8, step: 0.05, suffix: ' stops', defaultValue: 0 },
    ],
  },
  'threshold': {
    label: 'Threshold',
    category: 'Tone',
    params: [
      { name: 'low', label: 'Low', kind: 'slider', min: 0, max: 1, step: 0.001, defaultValue: 0.5 },
      { name: 'high', label: 'High', kind: 'slider', min: 0, max: 1, step: 0.001, defaultValue: 1 },
    ],
  },
  'invert-perceptual': { label: 'Invert', category: 'Tone', params: [] },
  'invert-linear': { label: 'Linear Invert', category: 'Tone', params: [] },
  'desaturate': {
    label: 'Desaturate',
    category: 'Tone',
    params: [
      {
        name: 'mode',
        label: 'Mode',
        kind: 'choice',
        defaultValue: 'luminance',
        options: [
          { value: 'luminance', label: 'Luminance' },
          { value: 'luma', label: 'Luma' },
          { value: 'lightness', label: 'Lightness' },
          { value: 'average', label: 'Average' },
          { value: 'value', label: 'Value' },
        ],
      },
    ],
  },
  'posterize': {
    label: 'Posterize',
    category: 'Tone',
    params: [{ name: 'levels', label: 'Levels', kind: 'slider', min: 1, max: 64, step: 1, defaultValue: 8 }],
  },
  'hue-saturation': {
    label: 'Hue-Saturation',
    category: 'Color',
    params: [
      { name: 'hue', label: 'Hue ranges', kind: 'angle', min: -1, max: 1, step: 0.005, defaultValue: numberArray(7, 0) },
      { name: 'saturation', label: 'Saturation ranges', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(7, 0) },
      { name: 'lightness', label: 'Lightness ranges', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(7, 0) },
      { name: 'overlap', label: 'Overlap', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0 },
    ],
    versionedParams: { [SMOOTH_HUE_RANGES_PARAM]: 1 },
  },
  'color-balance': {
    label: 'Color Balance',
    category: 'Color',
    params: [
      { name: 'cyanRed', label: 'Cyan / Red', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: [0, 0, 0] },
      { name: 'magentaGreen', label: 'Magenta / Green', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: [0, 0, 0] },
      { name: 'yellowBlue', label: 'Yellow / Blue', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: [0, 0, 0] },
      { name: 'preserveLuminosity', label: 'Preserve luminosity', kind: 'checkbox', defaultValue: true },
    ],
  },
  'selective-color': {
    label: 'Selective Color',
    category: 'Color',
    params: [
      { name: 'cyan', label: 'Cyan', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(9, 0) },
      { name: 'magenta', label: 'Magenta', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(9, 0) },
      { name: 'yellow', label: 'Yellow', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(9, 0) },
      { name: 'black', label: 'Black', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: numberArray(9, 0) },
      {
        name: 'mode',
        label: 'Method',
        kind: 'choice',
        defaultValue: 'relative',
        options: [
          { value: 'relative', label: 'Relative' },
          { value: 'absolute', label: 'Absolute' },
        ],
      },
    ],
    versionedParams: { [SELECTIVE_COLOR_CHANNEL_BOUND_PARAM]: 1 },
  },
  'gaussian-blur': {
    label: 'Gaussian Blur',
    category: 'Blur',
    params: [
      { name: 'stdDevX', label: 'Size X', kind: 'slider', min: 0, max: 300, step: 0.1, suffix: ' px', defaultValue: 1.5 },
      { name: 'stdDevY', label: 'Size Y', kind: 'slider', min: 0, max: 300, step: 0.1, suffix: ' px', defaultValue: 1.5 },
    ],
  },
  'unsharp-mask': {
    label: 'Unsharp Mask',
    category: 'Sharpen',
    params: [
      { name: 'stdDev', label: 'Radius', kind: 'slider', min: 0, max: 40, step: 0.1, suffix: ' px', defaultValue: 3 },
      { name: 'scale', label: 'Amount', kind: 'slider', min: 0, max: 10, step: 0.05, defaultValue: 0.5 },
      { name: 'threshold', label: 'Threshold', kind: 'slider', min: 0, max: 1, step: 0.001, defaultValue: 0 },
    ],
  },
  'sharpen': {
    label: 'Sharpen',
    category: 'Sharpen',
    params: [
      { name: 'stdDev', label: 'Radius', kind: 'slider', min: 0.24, max: 4, step: 0.05, suffix: ' px', defaultValue: 0.75 },
      { name: 'scale', label: 'Strength', kind: 'slider', min: 0, max: 3, step: 0.05, defaultValue: 0.6 },
      { name: 'threshold', label: 'Threshold', kind: 'slider', min: 0, max: 1, step: 0.001, defaultValue: 0 },
    ],
    // Edge-safe rule (docs/adr/0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md): Oklab lightness only, limited by the neighbours; calmFlats quiets flat grain.
    versionedParams: { [EDGE_SAFE_DETAIL_PARAM]: 1, [CALM_FLATS_PARAM]: 1 },
  },
  'noise-rgb': {
    label: 'RGB Noise',
    category: 'Noise',
    params: [
      { name: 'red', label: 'Red', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.2 },
      { name: 'green', label: 'Green', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.2 },
      { name: 'blue', label: 'Blue', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.2 },
      { name: 'alpha', label: 'Alpha', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'gaussian', label: 'Gaussian', kind: 'checkbox', defaultValue: true },
      { name: 'independent', label: 'Independent channels', kind: 'checkbox', defaultValue: true },
      { name: 'correlated', label: 'Correlated', kind: 'checkbox', defaultValue: false },
      { name: 'linear', label: 'Linear light', kind: 'checkbox', defaultValue: true },
      { name: 'seed', label: 'Seed', kind: 'slider', min: 0, max: 10000, step: 1, defaultValue: 1531 },
    ],
  },
  'noise-hsv': {
    label: 'HSV Noise',
    category: 'Noise',
    params: [
      { name: 'holdness', label: 'Dulling', kind: 'slider', min: 1, max: 8, step: 1, defaultValue: 2 },
      { name: 'hueDistance', label: 'Hue', kind: 'angle', min: 0, max: 180, step: 1, defaultValue: 3 },
      { name: 'saturationDistance', label: 'Saturation', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.04 },
      { name: 'valueDistance', label: 'Value', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.04 },
      { name: 'seed', label: 'Seed', kind: 'slider', min: 0, max: 10000, step: 1, defaultValue: 421 },
    ],
  },
  'spread': {
    label: 'Spread',
    category: 'Noise',
    params: [
      { name: 'amountX', label: 'Amount X', kind: 'slider', min: 0, max: 50, step: 0.5, suffix: ' px', defaultValue: 5 },
      { name: 'amountY', label: 'Amount Y', kind: 'slider', min: 0, max: 50, step: 0.5, suffix: ' px', defaultValue: 5 },
    ],
  },
  'pixelize': {
    label: 'Pixelize',
    category: 'Pixel',
    params: [
      { name: 'sizeX', label: 'Size X', kind: 'slider', min: 1, max: 96, step: 1, suffix: ' px', defaultValue: 16 },
      { name: 'sizeY', label: 'Size Y', kind: 'slider', min: 1, max: 96, step: 1, suffix: ' px', defaultValue: 16 },
      { name: 'offsetX', label: 'Offset X', kind: 'slider', min: -96, max: 96, step: 1, suffix: ' px', defaultValue: 0 },
      { name: 'offsetY', label: 'Offset Y', kind: 'slider', min: -96, max: 96, step: 1, suffix: ' px', defaultValue: 0 },
      { name: 'ratioX', label: 'Ratio X', kind: 'slider', min: 0.01, max: 1, step: 0.01, defaultValue: 1 },
      { name: 'ratioY', label: 'Ratio Y', kind: 'slider', min: 0.01, max: 1, step: 0.01, defaultValue: 1 },
    ],
  },
  'vibrance': {
    label: 'Vibrance',
    category: 'Color',
    params: [
      { name: 'vibrance', label: 'Vibrance', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'saturation', label: 'Saturation', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
    ],
    versionedParams: { [EVEN_SKIN_PARAM]: 1 },
  },
  'color-temperature': {
    label: 'Color Temperature',
    category: 'Color',
    params: [
      { name: 'temperature', label: 'Temperature', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'tint', label: 'Tint', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
    ],
  },
  'black-white': {
    label: 'Black & White',
    category: 'Color',
    params: [
      { name: 'red', label: 'Reds', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.4 },
      { name: 'yellow', label: 'Yellows', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.6 },
      { name: 'green', label: 'Greens', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.4 },
      { name: 'cyan', label: 'Cyans', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.6 },
      { name: 'blue', label: 'Blues', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.2 },
      { name: 'magenta', label: 'Magentas', kind: 'slider', min: -2, max: 3, step: 0.01, defaultValue: 0.8 },
    ],
  },
  'channel-mixer': {
    label: 'Channel Mixer',
    category: 'Color',
    params: [
      { name: 'rr', label: 'Red ← Red', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 1 },
      { name: 'rg', label: 'Red ← Green', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'rb', label: 'Red ← Blue', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'gr', label: 'Green ← Red', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'gg', label: 'Green ← Green', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 1 },
      { name: 'gb', label: 'Green ← Blue', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'br', label: 'Blue ← Red', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'bg', label: 'Blue ← Green', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 0 },
      { name: 'bb', label: 'Blue ← Blue', kind: 'slider', min: -2, max: 2, step: 0.01, defaultValue: 1 },
      { name: 'monochrome', label: 'Monochrome', kind: 'checkbox', defaultValue: false },
    ],
  },
  'solarize': {
    label: 'Solarize',
    category: 'Tone',
    params: [
      { name: 'threshold', label: 'Threshold', kind: 'slider', min: 0, max: 1, step: 0.005, defaultValue: 0.5 },
    ],
  },
  'box-blur': {
    label: 'Box Blur',
    category: 'Blur',
    params: [
      { name: 'radiusX', label: 'Radius X', kind: 'slider', min: 0, max: 50, step: 1, suffix: ' px', defaultValue: 4 },
      { name: 'radiusY', label: 'Radius Y', kind: 'slider', min: 0, max: 50, step: 1, suffix: ' px', defaultValue: 4 },
    ],
  },
  'motion-blur': {
    label: 'Motion Blur',
    category: 'Blur',
    params: [
      { name: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 1, suffix: ' px', defaultValue: 20 },
      { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°', defaultValue: 0 },
    ],
    versionedParams: { [SMOOTH_BLUR_TAPS_PARAM]: 1 },
  },
  'radial-blur': {
    label: 'Radial Blur',
    category: 'Blur',
    params: [
      {
        name: 'mode',
        label: 'Mode',
        kind: 'choice',
        defaultValue: 'spin',
        options: [
          { value: 'spin', label: 'Spin' },
          { value: 'zoom', label: 'Zoom' },
        ],
      },
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 100, step: 1, defaultValue: 20 },
      { name: 'centerX', label: 'Center X', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'centerY', label: 'Center Y', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
    ],
    versionedParams: { [SMOOTH_BLUR_TAPS_PARAM]: 1 },
  },
  'vignette': {
    label: 'Vignette',
    category: 'Stylize',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: -0.5 },
      { name: 'midpoint', label: 'Midpoint', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'roundness', label: 'Roundness', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'feather', label: 'Feather', kind: 'slider', min: 0.01, max: 1, step: 0.01, defaultValue: 0.4 },
      { name: 'centerX', label: 'Center X', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'centerY', label: 'Center Y', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'radiusX', label: 'Horizontal radius', kind: 'slider', min: 0.001, max: 2, step: 0.01, defaultValue: 1 },
      { name: 'radiusY', label: 'Vertical radius', kind: 'slider', min: 0.001, max: 2, step: 0.01, defaultValue: 1 },
    ],
  },
  'emboss': {
    label: 'Emboss',
    category: 'Stylize',
    params: [
      { name: 'azimuth', label: 'Azimuth', kind: 'slider', min: 0, max: 360, step: 1, suffix: '°', defaultValue: 135 },
      { name: 'elevation', label: 'Elevation', kind: 'slider', min: 0, max: 90, step: 1, suffix: '°', defaultValue: 45 },
      { name: 'depth', label: 'Depth', kind: 'slider', min: 1, max: 10, step: 0.5, defaultValue: 2 },
    ],
  },
  'edge-detect': {
    label: 'Edge Detect',
    category: 'Stylize',
    params: [
      { name: 'amount', label: 'Strength', kind: 'slider', min: 0.1, max: 6, step: 0.1, defaultValue: 1.5 },
    ],
  },
  'glow': {
    label: 'Glow',
    category: 'Stylize',
    params: [
      { name: 'radius', label: 'Radius', kind: 'slider', min: 1, max: 50, step: 0.5, suffix: ' px', defaultValue: 8 },
      { name: 'strength', label: 'Strength', kind: 'slider', min: 0, max: 2, step: 0.01, defaultValue: 0.7 },
      { name: 'threshold', label: 'Threshold', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.4 },
    ],
  },
  'halftone': {
    label: 'Halftone',
    category: 'Stylize',
    params: [
      { name: 'dotSize', label: 'Dot size', kind: 'slider', min: 2, max: 30, step: 1, suffix: ' px', defaultValue: 8 },
      { name: 'angle', label: 'Angle', kind: 'slider', min: 0, max: 180, step: 1, suffix: '°', defaultValue: 45 },
    ],
  },
  'twirl': {
    label: 'Twirl',
    category: 'Distort',
    params: [
      { name: 'angle', label: 'Angle', kind: 'slider', min: -720, max: 720, step: 1, suffix: '°', defaultValue: 180 },
      { name: 'radius', label: 'Radius', kind: 'slider', min: 0.05, max: 1, step: 0.01, defaultValue: 0.6 },
    ],
  },
  'ripple': {
    label: 'Ripple',
    category: 'Distort',
    params: [
      { name: 'amplitude', label: 'Amplitude', kind: 'slider', min: 0, max: 50, step: 0.5, suffix: ' px', defaultValue: 10 },
      { name: 'wavelength', label: 'Wavelength', kind: 'slider', min: 4, max: 200, step: 1, suffix: ' px', defaultValue: 40 },
      {
        name: 'orientation',
        label: 'Orientation',
        kind: 'choice',
        defaultValue: 'horizontal',
        options: [
          { value: 'horizontal', label: 'Horizontal' },
          { value: 'vertical', label: 'Vertical' },
          { value: 'both', label: 'Both' },
        ],
      },
    ],
    versionedParams: { [MIRRORED_FRAME_PARAM]: 1 },
  },
  'waves': {
    label: 'Waves',
    category: 'Distort',
    params: [
      { name: 'amplitude', label: 'Amplitude', kind: 'slider', min: 0, max: 50, step: 0.5, suffix: ' px', defaultValue: 10 },
      { name: 'wavelength', label: 'Wavelength', kind: 'slider', min: 4, max: 200, step: 1, suffix: ' px', defaultValue: 40 },
      { name: 'phase', label: 'Phase', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'centerX', label: 'Center X', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'centerY', label: 'Center Y', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
    ],
    versionedParams: { [MIRRORED_FRAME_PARAM]: 1 },
  },
  'pinch': {
    label: 'Pinch / Bulge',
    category: 'Distort',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'radius', label: 'Radius', kind: 'slider', min: 0.05, max: 1, step: 0.01, defaultValue: 0.6 },
    ],
  },
  'lens-distortion': {
    label: 'Lens Distortion',
    category: 'Distort',
    params: [
      { name: 'main', label: 'Main', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'edge', label: 'Edge', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'zoom', label: 'Zoom', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
    ],
  },
  // GEGL lens-distortion, faithfully ported (GIMP_ALGORITHMS.md 7.1/7.2). Distinct from the
  // creative 'lens-distortion' above: pixel-space remap, movable optical centre, vignette
  // correction, and the per-channel chromatic-aberration extension. Ranges are GEGL's.
  'lens-correction': {
    label: 'Lens Correction',
    category: 'Distort',
    params: [
      { name: 'main', label: 'Main', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'edge', label: 'Edge', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'zoom', label: 'Zoom', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'xShift', label: 'X Shift', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'yShift', label: 'Y Shift', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'brighten', label: 'Brighten', kind: 'slider', min: -100, max: 100, step: 0.1, defaultValue: 0 },
      { name: 'caRed', label: 'Red Fringe', kind: 'slider', min: -10, max: 10, step: 0.01, defaultValue: 0 },
      { name: 'caBlue', label: 'Blue Fringe', kind: 'slider', min: -10, max: 10, step: 0.01, defaultValue: 0 },
    ],
    versionedParams: { [LENS_CORRECTION_TOP_Y_PARAM]: 1 },
  },
  'polar-coords': {
    label: 'Polar Coordinates',
    category: 'Distort',
    params: [
      {
        name: 'mode',
        label: 'Mode',
        kind: 'choice',
        defaultValue: 'rect-to-polar',
        options: [
          { value: 'rect-to-polar', label: 'Rectangular → Polar' },
          { value: 'polar-to-rect', label: 'Polar → Rectangular' },
        ],
      },
    ],
  },
  'gradient-map': {
    label: 'Gradient Map',
    category: 'Color',
    params: [
      { name: 'gradient', label: 'Gradient', kind: 'gradient', defaultValue: defaultGradientRamp() },
    ],
  },
  '3d-lut': {
    label: 'LUT File',
    category: 'Color',
    // The binary payload is document-owned and intentionally not a ParamValue.
    // These references are set only by the local file-picker import command.
    params: [
      { name: 'assetId', label: 'LUT Asset', kind: 'choice', defaultValue: '', options: [{ value: '', label: 'No imported asset' }] },
      { name: 'digest', label: 'LUT Digest', kind: 'choice', defaultValue: '', options: [{ value: '', label: 'No imported asset' }] },
    ],
  },
  'tritone': {
    label: 'Tritone',
    category: 'Color',
    params: [
      { name: 'shadow', label: 'Shadows', kind: 'color', defaultValue: '#241a33' },
      { name: 'midtone', label: 'Midtones', kind: 'color', defaultValue: '#9c5f86' },
      { name: 'highlight', label: 'Highlights', kind: 'color', defaultValue: '#f4dbaa' },
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 1 },
    ],
  },
  'sepia': {
    label: 'Sepia',
    category: 'Color',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 1 },
    ],
  },
  'photo-filter': {
    label: 'Photo Filter',
    category: 'Color',
    params: [
      { name: 'color', label: 'Color', kind: 'color', defaultValue: '#ec8a00' },
      { name: 'density', label: 'Density', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.25 },
      { name: 'preserveLuminosity', label: 'Preserve luminosity', kind: 'checkbox', defaultValue: true },
    ],
  },
  'color-fill': {
    label: 'Color Fill',
    category: 'Color',
    params: [
      { name: 'color', label: 'Color', kind: 'color', defaultValue: '#3b82f6' },
      { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
    ],
  },
  'clarity': {
    label: 'Clarity',
    category: 'Tone',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0.3 },
      { name: 'radius', label: 'Radius', kind: 'slider', min: 1, max: 100, step: 1, defaultValue: 40 },
    ],
    // Edge-safe rule (docs/adr/0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md): an edge-aware base, so strong edges draw no glow or dark band.
    versionedParams: { [EDGE_SAFE_DETAIL_PARAM]: 1 },
  },
  'split-toning': {
    label: 'Split Toning',
    category: 'Color',
    params: [
      { name: 'shadowColor', label: 'Shadows', kind: 'color', defaultValue: '#1f3a5f' },
      { name: 'highlightColor', label: 'Highlights', kind: 'color', defaultValue: '#f0c060' },
      { name: 'balance', label: 'Balance', kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 },
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.4 },
    ],
  },
  'chromatic-aberration': {
    label: 'Chromatic Aberration',
    category: 'Distort',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 30, step: 0.5, suffix: ' px', defaultValue: 6 },
      {
        name: 'mode',
        label: 'Mode',
        kind: 'choice',
        defaultValue: 'radial',
        options: [
          { value: 'radial', label: 'Radial' },
          { value: 'linear', label: 'Linear' },
        ],
      },
      { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°', defaultValue: 0 },
    ],
  },
  'film-grain': {
    label: 'Film Grain',
    category: 'Noise',
    params: [
      { name: 'intensity', label: 'Intensity', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.15 },
      { name: 'size', label: 'Size', kind: 'slider', min: 0.5, max: 5, step: 0.1, defaultValue: 1 },
      { name: 'monochrome', label: 'Monochrome', kind: 'checkbox', defaultValue: true },
    ],
    versionedParams: { [EVEN_GRAIN_PARAM]: 1 },
  },
  'kaleidoscope': {
    label: 'Kaleidoscope',
    category: 'Distort',
    params: [
      { name: 'segments', label: 'Segments', kind: 'slider', min: 3, max: 24, step: 1, defaultValue: 6 },
      { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1, suffix: '°', defaultValue: 0 },
    ],
  },
  'oil-paint': {
    label: 'Oil Paint',
    category: 'Stylize',
    params: [
      { name: 'radius', label: 'Radius', kind: 'slider', min: 1, max: OIL_PAINT_MAX_RADIUS, step: 1, suffix: ' px', defaultValue: 4 },
    ],
  },
  'smooth-skin': {
    label: 'Smooth Skin',
    category: 'Blur',
    findsItsArea: true,
    versionedParams: { [BLOOD_INDEX_PARAM]: 1 },
    params: [
      { name: 'amount', label: 'Smoothing', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: SMOOTH_SKIN_DEFAULTS.amount },
      { name: 'spotSize', label: 'Spot size', kind: 'slider', min: 2, max: 200, step: 1, suffix: ' px', defaultValue: SMOOTH_SKIN_DEFAULTS.spotSize },
    ],
  },
  'tilt-shift': {
    label: 'Tilt-Shift',
    category: 'Blur',
    params: [
      { name: 'blur', label: 'Blur', kind: 'slider', min: 0, max: 40, step: 0.5, suffix: ' px', defaultValue: 14 },
      { name: 'center', label: 'Focus center', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'width', label: 'Focus width', kind: 'slider', min: 0.02, max: 1, step: 0.01, defaultValue: 0.22 },
      {
        name: 'orientation',
        label: 'Orientation',
        kind: 'choice',
        defaultValue: 'horizontal',
        options: [
          { value: 'horizontal', label: 'Horizontal' },
          { value: 'vertical', label: 'Vertical' },
        ],
      },
    ],
  },
  'scanlines': {
    label: 'Scanlines (CRT)',
    category: 'Stylize',
    params: [
      { name: 'intensity', label: 'Intensity', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.4 },
      { name: 'lineSize', label: 'Line size', kind: 'slider', min: 1, max: 6, step: 1, suffix: ' px', defaultValue: 2 },
      { name: 'rgbOffset', label: 'RGB shift', kind: 'slider', min: 0, max: 6, step: 0.5, suffix: ' px', defaultValue: 1.5 },
    ],
    versionedParams: { [SMOOTH_RGB_SHIFT_PARAM]: 1 },
  },
  'high-pass': {
    label: 'High Pass',
    category: 'Sharpen',
    params: [
      { name: 'radius', label: 'Radius', kind: 'slider', min: 1, max: 50, step: 0.5, suffix: ' px', defaultValue: 10 },
    ],
  },
  'comic': {
    label: 'Comic',
    category: 'Stylize',
    params: [
      { name: 'levels', label: 'Levels', kind: 'slider', min: 2, max: 8, step: 1, defaultValue: 4 },
      { name: 'edge', label: 'Edge', kind: 'slider', min: 0, max: 4, step: 0.1, defaultValue: 2 },
    ],
    versionedParams: { [BRIGHTNESS_STEPS_PARAM]: 1 },
  },
  'sketch': {
    label: 'Sketch',
    category: 'Stylize',
    params: [
      { name: 'strength', label: 'Strength', kind: 'slider', min: 0.2, max: 5, step: 0.1, defaultValue: 2 },
    ],
  },
  'dither': {
    label: 'Dither',
    category: 'Stylize',
    params: [
      { name: 'levels', label: 'Levels', kind: 'slider', min: 2, max: 8, step: 1, defaultValue: 3 },
    ],
  },
  'lens-flare': {
    label: 'Lens Flare',
    category: 'Stylize',
    params: [
      { name: 'posX', label: 'Position X', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.7 },
      { name: 'posY', label: 'Position Y', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.3 },
      { name: 'intensity', label: 'Intensity', kind: 'slider', min: 0, max: 2, step: 0.05, defaultValue: 1 },
      { name: 'size', label: 'Size', kind: 'slider', min: 0.2, max: 2.5, step: 0.05, defaultValue: 1 },
      { name: 'color', label: 'Color', kind: 'color', defaultValue: '#fff0cc' },
    ],
    versionedParams: { [LENS_FLARE_TOP_Y_PARAM]: 1 },
  },
  'light-leak': {
    label: 'Light Leak',
    category: 'Stylize',
    params: [
      { name: 'angle', label: 'Angle', kind: 'angle', min: 0, max: 360, step: 1, defaultValue: 45, suffix: '°' },
      { name: 'intensity', label: 'Intensity', kind: 'slider', min: 0, max: 2, step: 0.05, defaultValue: 1 },
      { name: 'coverage', label: 'Coverage', kind: 'slider', min: 0.1, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'color', label: 'Color', kind: 'color', defaultValue: '#ff7a3c' },
    ],
  },
  'clouds': {
    label: 'Clouds',
    category: 'Stylize',
    params: [
      { name: 'scale', label: 'Scale', kind: 'slider', min: 1, max: 40, step: 0.5, defaultValue: 8 },
      { name: 'detail', label: 'Detail', kind: 'slider', min: 1, max: 8, step: 1, defaultValue: 6 },
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 1 },
      { name: 'color1', label: 'Low Color', kind: 'color', defaultValue: '#10131c' },
      { name: 'color2', label: 'High Color', kind: 'color', defaultValue: '#e8eefc' },
    ],
  },
  'glitch': {
    label: 'Glitch',
    category: 'Stylize',
    params: [
      { name: 'amount', label: 'Amount', kind: 'slider', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
      { name: 'blockSize', label: 'Block Size', kind: 'slider', min: 2, max: 80, step: 1, suffix: ' px', defaultValue: 24 },
      { name: 'rgbShift', label: 'RGB Shift', kind: 'slider', min: 0, max: 40, step: 0.5, suffix: ' px', defaultValue: 8 },
    ],
    versionedParams: { [SMOOTH_RGB_SHIFT_PARAM]: 1 },
  },
};

export const OP_DEFINITIONS: OpDefinition[] = (
  Object.entries(OP_DEFINITIONS_BY_TYPE) as Array<[AdjustmentOpType, Omit<OpDefinition, 'type'>]>
).map(([type, definition]) => ({ type, ...definition }));

const opMap = new Map<AdjustmentOpType, OpDefinition>(OP_DEFINITIONS.map((definition) => [definition.type, definition]));

export function hasOp(type: string): type is AdjustmentOpType {
  return opMap.has(type as AdjustmentOpType);
}

const DISPLAY_LABELS: Partial<Record<AdjustmentOpType, string>> = {
  'color-temperature': 'White Balance',
  scanlines: 'CRT Scanlines',
};

/**
 * The name people read for an effect. `label` stays as registered: command ids are made from it and the Ask policy
 * matches a goal against it, so a clearer name on screen must not change either.
 */
export function opDisplayLabel(type: AdjustmentOpType): string {
  return DISPLAY_LABELS[type] ?? getOpDefinition(type).label;
}

export function getOpDefinition(type: AdjustmentOpType): OpDefinition {
  const definition = opMap.get(type);

  if (!definition) {
    throw new Error(`Unknown adjustment op "${type}".`);
  }

  return definition;
}

export function opDefinitionsByCategory(): Array<{ category: OpCategory; ops: OpDefinition[] }> {
  const categories: OpCategory[] = ['Tone', 'Color', 'Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort'];
  return categories.map((category) => ({
    category,
    ops: OP_DEFINITIONS.filter((definition) => definition.category === category),
  }));
}

// Procedural ops whose shader reads a `seed` uniform but that do NOT expose it as an editable
// param (so it can't be detected from the param specs). Kept as an explicit set alongside the
// param-driven detection below so newly-added ops that *declare* a seed param randomize
// automatically, while these three keep their existing per-instance randomization.
const SEED_INJECTED_OPS = new Set<AdjustmentOpType>(['film-grain', 'clouds', 'glitch', 'spread']);

/** See `OpDefinition.findsItsArea`. */
export function opFindsItsArea(type: string): boolean {
  return hasOp(type) && getOpDefinition(type).findsItsArea === true;
}

/** Whether a fresh instance of this op should spawn with a random seed for per-instance variety. */
export function opUsesSeed(definition: OpDefinition): boolean {
  return SEED_INJECTED_OPS.has(definition.type) || definition.params.some((spec) => spec.name === 'seed');
}

export function createAdjustmentNode(type: AdjustmentOpType): AdjustmentNode {
  const definition = getOpDefinition(type);
  const params: Record<string, AdjustmentParamValue> = {};

  for (const spec of definition.params) {
    params[spec.name] = cloneParamValue(spec.defaultValue);
  }

  if (opUsesSeed(definition)) {
    params.seed = Math.floor(Math.random() * 10000);
  }

  return {
    id: createId('node'),
    type,
    params,
    enabled: true,
    opacity: 1,
  };
}

/**
 * A node for a person's new use: a menu command, a shortcut, Ask. `createAdjustmentNode` also rebuilds stored nodes
 * (Looks, presets, recipes, methods, engine programs), so it keeps every older rule; only this adds the hidden
 * versioned settings that select a newer one (`OpDefinition.versionedParams`).
 */
export function createNewAdjustmentNode(type: AdjustmentOpType): AdjustmentNode {
  const node = createAdjustmentNode(type);
  node.params = withNewOpVersionedParams(type, node.params);
  return node;
}

const NO_VERSIONED_PARAMS: Readonly<Record<string, number>> = Object.freeze({});

/** The op's hidden versioned settings with the value a node made now carries (empty for most ops). */
export function opVersionedParams(type: string): Readonly<Record<string, number>> {
  return (hasOp(type) ? getOpDefinition(type).versionedParams : undefined) ?? NO_VERSIONED_PARAMS;
}

/** True when `name` is one of the op's hidden versioned settings and `value` is the one value it may hold. */
export function opVersionedParam(type: string, name: string, value: unknown): boolean {
  const declared = opVersionedParams(type);
  return Object.hasOwn(declared, name) && declared[name] === value;
}

/** True when a node's parameters select the newer rule behind the hidden setting `name`. */
export function opSelectsVersionedRule(type: string, params: Readonly<Record<string, unknown>>, name: string): boolean {
  return Object.hasOwn(params, name) && opVersionedParam(type, name, params[name]);
}

/** True when a Sharpen node quiets flat areas (`CALM_FLATS_PARAM`). */
export function usesCalmFlats(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('sharpen', params, CALM_FLATS_PARAM);
}

/** True when a Sharpen or Clarity node selects the edge-safe rule (`edgeSafeDetail.ts`). */
export function usesEdgeSafeDetail(type: string, params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule(type, params, EDGE_SAFE_DETAIL_PARAM) || (type === 'sharpen' && usesCalmFlats(params));
}

/** True when a Selective Color node uses the channel-bound rule (`SELECTIVE_COLOR_CHANNEL_BOUND_PARAM`). */
export function usesChannelBoundSelectiveColor(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('selective-color', params, SELECTIVE_COLOR_CHANNEL_BOUND_PARAM);
}

/** True when a Hue-Saturation node blends ranges smoothly across color borders (`SMOOTH_HUE_RANGES_PARAM`). */
export function usesSmoothHueRanges(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('hue-saturation', params, SMOOTH_HUE_RANGES_PARAM);
}

/** True when a Glitch or Scanlines node uses smooth, coverage-aware RGB shifts (`SMOOTH_RGB_SHIFT_PARAM`). */
export function usesSmoothRgbShift(type: string, params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule(type, params, SMOOTH_RGB_SHIFT_PARAM);
}

/** True when a Film Grain node draws grain with no repeat (`EVEN_GRAIN_PARAM`). */
export function usesEvenGrain(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('film-grain', params, EVEN_GRAIN_PARAM);
}

/** True when a Vibrance node guards skin from light to very dark alike (`EVEN_SKIN_PARAM`). */
export function usesEvenSkin(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('vibrance', params, EVEN_SKIN_PARAM);
}

/** True when a Ripple or Waves node mirrors the picture at its frame (`MIRRORED_FRAME_PARAM`). */
export function usesMirroredFrame(type: string, params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule(type, params, MIRRORED_FRAME_PARAM);
}

/** True when a Comic node steps the brightness alone (`BRIGHTNESS_STEPS_PARAM`). */
export function usesBrightnessSteps(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('comic', params, BRIGHTNESS_STEPS_PARAM);
}

/** True when a Shadows-Highlights node's area stops at strong edges (`STOPS_AT_EDGES_PARAM`). */
export function usesAreaStoppingAtEdges(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('shadows-highlights', params, STOPS_AT_EDGES_PARAM);
}

/** True when a Lens Flare node reads Position Y from the top (`LENS_FLARE_TOP_Y_PARAM`). */
export function lensFlareReadsYFromTop(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('lens-flare', params, LENS_FLARE_TOP_Y_PARAM);
}

/** True when a Motion Blur or Radial Blur node reads its taps bilinearly (`SMOOTH_BLUR_TAPS_PARAM`). */
export function usesSmoothBlurTaps(type: string, params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule(type, params, SMOOTH_BLUR_TAPS_PARAM);
}

/** True when a Lens Correction node moves the centre down for a positive Y Shift (`LENS_CORRECTION_TOP_Y_PARAM`). */
export function lensCorrectionReadsYFromTop(params: Readonly<Record<string, unknown>>): boolean {
  return opSelectsVersionedRule('lens-correction', params, LENS_CORRECTION_TOP_Y_PARAM);
}

/** `params` plus every hidden versioned setting of the op, for a node made now (Ask's live edits, new menu nodes). */
export function withNewOpVersionedParams<T>(type: string, params: Readonly<Record<string, T>>): Record<string, T | number> {
  return { ...params, ...opVersionedParams(type) };
}

/**
 * Splits stored parameters into the visible settings and the hidden versioned ones a strict checker admits. A key
 * named like a versioned setting but holding another value stays in `settings`, so the checker still refuses it.
 */
export function splitOpVersionedParams<T>(type: string, params: Readonly<Record<string, T>>): Readonly<{ settings: Record<string, T>; versioned: Record<string, number> }> {
  const settings: Record<string, T> = {};
  const versioned: Record<string, number> = {};
  for (const [name, value] of Object.entries(params)) {
    // A versioned setting only ever holds its declared number.
    if (typeof value === 'number' && opVersionedParam(type, name, value)) versioned[name] = value;
    else settings[name] = value;
  }
  return { settings, versioned };
}

export function isCurveMap(value: unknown): value is CurveMap {
  if (!isRecord(value)) return false;

  return CURVE_CHANNELS.every((channel) => {
    const points = value[channel];
    if (!Array.isArray(points) || points.length < 2 || points.length > 64) return false;
    const ids = new Set<string>();
    return points.every((point: unknown) => {
      if (!isRecord(point) || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) return false;
      if (point.id === undefined) return true; // legacy archives gain ids on their first local edit.
      if (typeof point.id !== 'string' || point.id.length < 1 || point.id.length > 128 || ids.has(point.id)) return false;
      ids.add(point.id);
      return true;
    });
  });
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isLevelsMap(value: unknown): value is LevelsMap {
  if (!isRecord(value)) return false;

  return LEVELS_CHANNELS.every((channel) => {
    const state = value[channel];
    return isRecord(state)
      && isFiniteNumber(state.lowInput) && isFiniteNumber(state.highInput)
      && isFiniteNumber(state.gamma)
      && isFiniteNumber(state.lowOutput) && isFiniteNumber(state.highOutput)
      && typeof state.clampInput === 'boolean' && typeof state.clampOutput === 'boolean';
  });
}

export function isGradientRamp(value: unknown): value is GradientRamp {
  if (!isRecord(value) || !Array.isArray(value.stops)) return false;
  const stops = value.stops;
  const ids = new Set<string>();
  let previousOffset = -1;
  return stops.length >= 2 && stops.length <= 32 && stops.every((stop: unknown) => {
    if (!isRecord(stop) || typeof stop.id !== 'string' || stop.id.length < 1 || stop.id.length > 128 || ids.has(stop.id)
      || typeof stop.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(stop.color)
      || !isFiniteNumber(stop.offset) || stop.offset < 0 || stop.offset > 1
      || !isFiniteNumber(stop.opacity) || stop.opacity < 0 || stop.opacity > 1
      // Serialized ramps must already be in the canonical, stable order. This
      // avoids a hidden reorder changing the meaning of same-position stops.
      || stop.offset < previousOffset) return false;
    ids.add(stop.id);
    previousOffset = stop.offset;
    return true;
  });
}

/** Validate untrusted archive values before assigning the serializable node type. */
export function isAdjustmentParamValue(value: unknown): value is AdjustmentParamValue {
  return isFiniteNumber(value) || typeof value === 'string' || typeof value === 'boolean'
    || (Array.isArray(value) && value.every(isFiniteNumber))
    || isCurveMap(value) || isLevelsMap(value) || isGradientRamp(value);
}

/** Parameter shapes follow the registry; numeric bounds remain the renderer's concern. */
export function isOpParamValue(value: unknown, spec?: ParamSpec): value is AdjustmentParamValue {
  if (!spec) return isAdjustmentParamValue(value);
  switch (spec.kind) {
    case 'slider':
    case 'angle':
      return Array.isArray(spec.defaultValue)
        ? Array.isArray(value) && value.length === spec.defaultValue.length && value.every(isFiniteNumber)
        : isFiniteNumber(value);
    case 'checkbox': return typeof value === 'boolean';
    // Choice values can be dynamic (3D LUT asset identities), so admission
    // checks representation rather than the inspector's current option list.
    case 'choice':
    case 'color': return typeof value === 'string';
    case 'curve': return isCurveMap(value);
    case 'levels': return isLevelsMap(value);
    case 'gradient': return isGradientRamp(value);
  }
}

export function stableParamHash(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableParamHash(entry)).join(',')}]`;
  }

  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableParamHash(object[key])}`)
    .join(',')}}`;
}

export function effectsHash(effects: AdjustmentNode[]): string {
  return stableParamHash(effects.map((effect) => ({
    id: effect.id,
    type: effect.type,
    enabled: effect.enabled,
    opacity: effect.opacity ?? 1,
    params: effect.params,
    // Only a node with its own area adds the key, so every other hash is unchanged.
    ...(effect.area ? { area: adjustmentAreaKey(effect.area) } : {}),
  })));
}
