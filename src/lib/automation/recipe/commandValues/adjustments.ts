import {
  getOpDefinition,
  HUE_RANGE_LABELS,
  OP_DEFINITIONS,
  opDisplayLabel,
  SELECTIVE_COLOR_RANGES,
  type OpDefinition,
  type ParamSpec,
  type SliderParamSpec,
} from '@/engine/ops/registry';
import {
  editorCommandAutomationMeta,
  type EditorCommandParameters,
  type EditorCommandParamSpec,
} from '@/lib/automation/recipe/editorCommands';
import { ADJUSTMENT_LAYER_MENU_ROWS, adjustmentOriginMenu } from '@/lib/effect/adjustmentLayerMenuRows';
import { effectParamDisplaySpec, readsAsPercent } from '@/lib/effect/effectParamLabels';
import type { AdjustmentInitialSettings } from '@/lib/effect/patternSize';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

interface RangeArrayConfig {
  readonly about: string;
  readonly defaultOption: string;
  readonly options: readonly string[];
}

const RANGE_ARRAY_CONFIGS: Readonly<Partial<Record<AdjustmentOpType, RangeArrayConfig>>> = {
  'hue-saturation': {
    about: 'which color range to change',
    defaultOption: 'all',
    options: Object.freeze(HUE_RANGE_LABELS.map((label) => (label === 'All colors' ? 'all' : label.toLowerCase()))),
  },
  'color-balance': {
    about: 'which tonal range to shift',
    defaultOption: 'midtones',
    options: Object.freeze(['shadows', 'midtones', 'highlights']),
  },
  'selective-color': {
    about: 'which color range to change',
    defaultOption: 'reds',
    options: Object.freeze(SELECTIVE_COLOR_RANGES.map((label) => label.toLowerCase())),
  },
};

/**
 * Ops that leave every pixel unchanged when every listed parameter is 0.
 * Refused before creating a node so callers never stack an invisible no-op step in History.
 */
const ZERO_NO_OP_KEYS: Readonly<Partial<Record<AdjustmentOpType, readonly string[]>>> = {
  'box-blur': ['radiusX', 'radiusY'],
  'brightness-contrast': ['brightness', 'contrast'],
  'chromatic-aberration': ['amount'],
  clarity: ['amount'],
  clouds: ['amount'],
  'color-balance': ['cyanRed', 'magentaGreen', 'yellowBlue'],
  'color-fill': ['opacity'],
  'color-temperature': ['temperature', 'tint'],
  exposure: ['blackLevel', 'exposure'],
  'film-grain': ['intensity'],
  'gaussian-blur': ['stdDevX', 'stdDevY'],
  glitch: ['amount', 'rgbShift'],
  glow: ['strength'],
  'hue-saturation': ['hue', 'saturation', 'lightness'],
  'lens-correction': ['main', 'edge', 'zoom', 'xShift', 'yShift', 'brighten', 'caRed', 'caBlue'],
  'lens-distortion': ['main', 'edge', 'zoom'],
  'lens-flare': ['intensity'],
  'light-leak': ['intensity'],
  'motion-blur': ['distance'],
  'noise-hsv': ['hueDistance', 'saturationDistance', 'valueDistance'],
  'noise-rgb': ['red', 'green', 'blue', 'alpha'],
  'photo-filter': ['density'],
  pinch: ['amount'],
  'radial-blur': ['amount'],
  ripple: ['amplitude'],
  scanlines: ['intensity', 'rgbOffset'],
  'selective-color': ['cyan', 'magenta', 'yellow', 'black'],
  sepia: ['amount'],
  'shadows-highlights': ['shadows', 'highlights'],
  sharpen: ['scale'],
  'split-toning': ['amount'],
  spread: ['amountX', 'amountY'],
  'tilt-shift': ['blur'],
  tritone: ['amount'],
  twirl: ['angle'],
  'unsharp-mask': ['scale'],
  vibrance: ['vibrance', 'saturation'],
  vignette: ['amount'],
  waves: ['amplitude'],
};

interface NumberMeta {
  readonly about?: string;
  readonly unit?: string;
}

const PARAM_NOTES: Readonly<Record<string, NumberMeta>> = {
  'box-blur:radiusX': { about: 'pixels of the photo; set both radiusX and radiusY for an even blur', unit: 'px' },
  'box-blur:radiusY': { about: 'pixels of the photo; set both radiusX and radiusY for an even blur', unit: 'px' },
  'brightness-contrast:brightness': { about: '0.1 goes 5 percent of the way to white, -0.1 to black; pale areas get lighter only with larger values' },
  'clouds:detail': { about: 'layers of fine detail; higher values add more texture' },
  'clouds:scale': { about: 'pattern size; higher values draw larger clouds' },
  'color-balance:cyanRed': { about: 'positive adds red, negative cyan' },
  'color-balance:magentaGreen': { about: 'positive adds green, negative magenta' },
  'color-balance:yellowBlue': { about: 'positive adds blue, negative yellow' },
  'color-temperature:temperature': { about: 'positive warms, negative cools; 0.25 is 25 percent' },
  'comic:edge': { about: 'outline thickness; 0 removes outlines' },
  'edge-detect:amount': { about: 'edge strength; higher values make brighter edges' },
  'emboss:depth': { about: 'relief height; higher values deepen shadows and highlights' },
  'exposure:exposure': { about: '1 doubles the light, -1 halves it', unit: 'stops' },
  'film-grain:size': { about: 'grain size multiplier; 1 is fine grain' },
  'gaussian-blur:stdDevX': { about: 'pixels of the photo; set both stdDevX and stdDevY for an even blur', unit: 'px' },
  'gaussian-blur:stdDevY': { about: 'pixels of the photo; set both stdDevX and stdDevY for an even blur', unit: 'px' },
  'glow:threshold': { about: 'brightness above which pixels glow' },
  'hue-saturation:hue': { about: '1 is 180 degrees' },
  'lens-correction:brighten': { about: 'brightens or darkens corners; 0 is unchanged' },
  'lens-correction:caBlue': { about: 'blue color fringe shift; 0 is unchanged' },
  'lens-correction:caRed': { about: 'red color fringe shift; 0 is unchanged' },
  'lens-correction:edge': { about: 'edge curvature; 0 is unchanged' },
  'lens-correction:main': { about: 'barrel or pincushion curvature; 0 is unchanged' },
  'lens-correction:xShift': { about: 'horizontal center shift; 0 is unchanged' },
  'lens-correction:yShift': { about: 'vertical center shift; 0 is unchanged' },
  'lens-correction:zoom': { about: 'zooms in or out to hide curved edges; 0 is unchanged' },
  'lens-flare:size': { about: 'flare size multiplier; 1 is normal size' },
  'noise-hsv:holdness': { about: 'how softly noise is spread; higher values make gentler variation' },
  'pinch:radius': { about: 'share of the photo radius affected; 1 reaches the edges' },
  'pixelize:sizeX': { about: 'pixels of the photo; set both sizeX and sizeY for square tiles', unit: 'px' },
  'pixelize:sizeY': { about: 'pixels of the photo; set both sizeX and sizeY for square tiles', unit: 'px' },
  'radial-blur:amount': { about: 'blur strength; higher values spin or zoom farther' },
  'shadows-highlights:radius': { about: 'pixels of the photo; 0 chooses automatically', unit: 'px' },
  'sharpen:threshold': { about: 'minimum edge contrast to sharpen; 0 sharpens all edges' },
  'sketch:strength': { about: 'line strength; higher values draw darker pencil lines' },
  'solarize:threshold': { about: 'brightness above which tones invert; 0 is black, 1 is white' },
  'spread:amountX': { about: 'pixels of the photo; set both amountX and amountY for an even spread', unit: 'px' },
  'spread:amountY': { about: 'pixels of the photo; set both amountX and amountY for an even spread', unit: 'px' },
  'threshold:high': { about: '0 is black, 1 is white' },
  'threshold:low': { about: '0 is black, 1 is white' },
  'tilt-shift:center': { about: '0.5 is the middle' },
  'tilt-shift:width': { about: 'share of the photo kept sharp; 0.25 is 25 percent' },
  'twirl:radius': { about: 'share of the photo radius affected; 1 reaches the edges' },
  'unsharp-mask:threshold': { about: 'minimum edge contrast to sharpen; 0 sharpens all edges' },
  'vignette:amount': { about: 'negative darkens the corners, positive lightens them; -0.5 is -50 percent' },
  'vignette:radiusX': { about: 'share of half the photo; 1 reaches the edge' },
  'vignette:radiusY': { about: 'share of half the photo; 1 reaches the edge' },
  'waves:phase': { about: 'position in the wave cycle' },
};

function numberMeta(opType: AdjustmentOpType, spec: SliderParamSpec): NumberMeta {
  const custom = PARAM_NOTES[opType + ':' + spec.name];
  if (custom) return custom;
  if (spec.name === 'centerX' || spec.name === 'posX') return { about: '0 is the left edge, 1 is the right edge' };
  if (spec.name === 'centerY' || spec.name === 'posY') return { about: '0 is the top edge, 1 is the bottom edge' };

  const display = effectParamDisplaySpec(opType, spec);
  const suffix = (display.kind === 'slider' || display.kind === 'angle') ? display.suffix?.trim() : undefined;
  if (suffix === 'px') return { about: 'pixels of the photo', unit: 'px' };
  if (suffix === 'stops') return { unit: 'stops' };
  if (suffix === '°') return { unit: 'degrees' };
  if (readsAsPercent(display)) return { about: '0.25 is 25 percent' };
  return {};
}

function isMapParam(spec: ParamSpec): boolean {
  return spec.kind === 'curve' || spec.kind === 'levels' || spec.kind === 'gradient';
}

function scalarDefault(spec: SliderParamSpec): number | null {
  if (typeof spec.defaultValue === 'number' && Number.isFinite(spec.defaultValue)) return spec.defaultValue;
  if (Array.isArray(spec.defaultValue) && spec.defaultValue.length > 0 && typeof spec.defaultValue[0] === 'number') {
    return spec.defaultValue[0];
  }
  return null;
}

/** The parameter name carrying the node's opacity (`opacity` when the op already declares `strength`). */
export function adjustmentOpacityParamName(type: AdjustmentOpType): 'opacity' | 'strength' {
  return getOpDefinition(type).params.some((spec) => spec.name === 'strength') ? 'opacity' : 'strength';
}

/**
 * Scalar command parameter specs derived from an op's registry definition, or null when the op cannot be
 * parameterized with single values (Curves, Levels, Gradient Map, Smooth Skin, 3D LUT, or zero-param ops).
 * Random seeds and hidden `versionedParams` are never exposed.
 */
export function adjustmentParamSpecs(definition: OpDefinition): readonly EditorCommandParamSpec[] | null {
  if (definition.type === '3d-lut' || definition.findsItsArea || definition.params.length === 0) return null;
  if (definition.params.some(isMapParam)) return null;

  const specs: EditorCommandParamSpec[] = [];
  const rangeConfig = RANGE_ARRAY_CONFIGS[definition.type];
  if (rangeConfig) {
    specs.push(Object.freeze({
      about: rangeConfig.about,
      default: rangeConfig.defaultOption,
      kind: 'enum',
      name: 'range',
      options: rangeConfig.options,
    }));
  }

  for (const param of definition.params) {
    // Seeds stay outside the closed automation vocabulary (`editorCommands.ts`); fresh nodes randomize their own.
    if (param.name === 'seed') continue;
    if (param.kind === 'slider' || param.kind === 'angle') {
      const fallback = scalarDefault(param);
      if (fallback === null) return null;
      const meta = numberMeta(definition.type, param);
      specs.push(Object.freeze({
        ...(meta.about ? { about: meta.about } : {}),
        default: fallback,
        integer: Number.isInteger(param.step) && Number.isInteger(param.min),
        kind: 'number',
        max: param.max,
        min: param.min,
        name: param.name,
        ...(meta.unit ? { unit: meta.unit } : {}),
      }));
    } else if (param.kind === 'choice') {
      const options = Object.freeze(param.options.map((option) => option.value));
      if (options.length === 0) return null;
      const fallback = typeof param.defaultValue === 'string' && options.includes(param.defaultValue)
        ? param.defaultValue
        : options[0]!;
      specs.push(Object.freeze({ default: fallback, kind: 'enum', name: param.name, options }));
    } else if (param.kind === 'checkbox') {
      specs.push(Object.freeze({ default: Boolean(param.defaultValue), kind: 'boolean', name: param.name }));
    } else if (param.kind === 'color') {
      specs.push(Object.freeze({ default: param.defaultValue.toLowerCase(), kind: 'color', name: param.name }));
    }
  }

  if (specs.length === 0) return null;

  const opacityName = adjustmentOpacityParamName(definition.type);
  specs.push(Object.freeze({
    about: opacityName === 'opacity'
      ? 'overall strength of the effect; 1 is full strength'
      : '1 is full strength',
    default: 1,
    kind: 'number',
    integer: false,
    max: 1,
    min: 0,
    name: opacityName,
  }));

  return Object.freeze(specs);
}

/**
 * Plain-English refusal when validated command values would add an invisible no-op node (zero opacity,
 * identity-at-default adjustments, or filters whose active parameters are all 0).
 */
export function adjustmentNoOpReason(type: AdjustmentOpType, values: EditorCommandParameters): string | null {
  const opacityName = adjustmentOpacityParamName(type);
  if (values[opacityName] === 0) {
    return `${opacityName === 'opacity' ? 'Opacity' : 'Strength'} 0 changes nothing. Give a ${opacityName} above 0.`;
  }

  const label = opDisplayLabel(type);
  if (type === 'channel-mixer') {
    const identity = values.rr === 1 && values.rg === 0 && values.rb === 0
      && values.gr === 0 && values.gg === 1 && values.gb === 0
      && values.br === 0 && values.bg === 0 && values.bb === 1
      && values.monochrome === false;
    return identity ? `${label} changes nothing at its default settings. Change a channel weight or set monochrome to true.` : null;
  }
  if (type === 'pixelize' && values.sizeX === 1 && values.sizeY === 1 && values.ratioX === 1 && values.ratioY === 1) {
    return `${label} changes nothing at 1 px tiles. Give sizeX or sizeY above 1.`;
  }
  if (type === 'unsharp-mask' && values.stdDev === 0) {
    return `${label} changes nothing at radius 0. Give a stdDev above 0.`;
  }

  const zeroKeys = ZERO_NO_OP_KEYS[type];
  if (zeroKeys && zeroKeys.every((key) => values[key] === 0)) {
    const ask = zeroKeys.length === 1 ? zeroKeys[0]! : `at least one of: ${zeroKeys.join(', ')}`;
    return `${label} changes nothing with ${zeroKeys.length === 1 ? zeroKeys[0]! : 'all active settings'} at 0. Give a non-zero value for ${ask}.`;
  }
  return null;
}

/**
 * The same sentence for an adjustment a command has just added without values, when it stands at a start that changes
 * nothing. The step stays in History, but a program must hear that the photo looks as before. Null when it already works.
 */
export function untouchedAdjustmentReason(commandId: string, node: AdjustmentNode | undefined): string | null {
  if (!node || !Object.hasOwn(ADJUSTMENT_COMMAND_VALUES, commandId)) return null;
  const values: Record<string, number | string | boolean> = { [adjustmentOpacityParamName(node.type)]: node.opacity ?? 1 };
  for (const [name, value] of Object.entries(node.params)) {
    if (Array.isArray(value)) values[name] = value.find((one) => one !== 0) ?? 0;
    else if (typeof value !== 'object') values[name] = value;
  }
  return adjustmentNoOpReason(node.type, values);
}

/**
 * Converts validated command parameters into initial node settings (`params` and `opacity`).
 * Range-array ops (`hue-saturation`, `color-balance`, `selective-color`) expand their scalar axes back into
 * fixed-length arrays indexed by `range`.
 */
export function adjustmentSettingsFromCommandValues(
  type: AdjustmentOpType,
  values: EditorCommandParameters,
): AdjustmentInitialSettings {
  const definition = getOpDefinition(type);
  const rangeConfig = RANGE_ARRAY_CONFIGS[type];
  const rangeIndex = rangeConfig ? Math.max(0, rangeConfig.options.indexOf(String(values.range ?? rangeConfig.defaultOption))) : 0;
  const params: Record<string, AdjustmentParamValue> = {};

  for (const spec of definition.params) {
    if (spec.name === 'seed' || !Object.hasOwn(values, spec.name)) continue;
    const raw = values[spec.name];
    if ((spec.kind === 'slider' || spec.kind === 'angle') && Array.isArray(spec.defaultValue)) {
      const array = (spec.defaultValue as readonly number[]).slice();
      if (typeof raw === 'number' && rangeIndex < array.length) array[rangeIndex] = raw;
      params[spec.name] = array;
    } else if (raw !== undefined) {
      params[spec.name] = raw;
    }
  }

  const opacityName = adjustmentOpacityParamName(type);
  const opacityRaw = values[opacityName];
  return {
    ...(typeof opacityRaw === 'number' ? { opacity: opacityRaw } : {}),
    params,
  };
}

function buildAdjustmentCommandValues(): Readonly<Record<string, readonly EditorCommandParamSpec[]>> {
  const entries: Array<[string, readonly EditorCommandParamSpec[]]> = [];
  const specsByType = new Map<AdjustmentOpType, readonly EditorCommandParamSpec[]>();

  for (const definition of OP_DEFINITIONS) {
    const specs = adjustmentParamSpecs(definition);
    if (!specs) continue;
    specsByType.set(definition.type, specs);
    const id = editorCommandAutomationMeta(adjustmentOriginMenu(definition.category), definition.label).id;
    entries.push([id, specs]);
  }

  for (const { label, type } of ADJUSTMENT_LAYER_MENU_ROWS) {
    const specs = specsByType.get(type);
    if (!specs) continue;
    const id = editorCommandAutomationMeta('Layer', label).id;
    entries.push([id, specs]);
  }

  return Object.freeze(Object.fromEntries(entries));
}

/** Every non-destructive Image/Filter adjustment and Layer adjustment-layer command that takes scalar values. */
export const ADJUSTMENT_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = buildAdjustmentCommandValues();
