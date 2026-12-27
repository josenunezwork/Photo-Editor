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
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

interface RangeArrayConfig {
  readonly about: string;
  readonly defaultOption: string;
  readonly options: readonly string[];
}

const RANGE_ARRAY_CONFIGS: Readonly<Partial<Record<AdjustmentOpType, RangeArrayConfig>>> = Object.freeze({
  'hue-saturation': Object.freeze({
    about: 'which color range to change',
    defaultOption: 'all',
    options: Object.freeze(HUE_RANGE_LABELS.map((label) => (label === 'All colors' ? 'all' : label.toLowerCase()))),
  }),
  'color-balance': Object.freeze({
    about: 'which tonal range to shift',
    defaultOption: 'midtones',
    options: Object.freeze(['shadows', 'midtones', 'highlights']),
  }),
  'selective-color': Object.freeze({
    about: 'which color range to change',
    defaultOption: 'reds',
    options: Object.freeze(SELECTIVE_COLOR_RANGES.map((label) => label.toLowerCase())),
  }),
});

/**
 * Ops whose shipped defaults leave every pixel unchanged. If every listed key still holds its default,
 * running the command would only stack an invisible no-op node in History.
 */
const IDENTITY_AT_DEFAULT_ACTIVE_KEYS: Readonly<Partial<Record<AdjustmentOpType, readonly string[]>>> = Object.freeze({
  'brightness-contrast': Object.freeze(['brightness', 'contrast']),
  'channel-mixer': Object.freeze(['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb', 'monochrome']),
  'color-balance': Object.freeze(['cyanRed', 'magentaGreen', 'yellowBlue']),
  'color-temperature': Object.freeze(['temperature', 'tint']),
  exposure: Object.freeze(['blackLevel', 'exposure']),
  'hue-saturation': Object.freeze(['hue', 'saturation', 'lightness']),
  'lens-correction': Object.freeze(['main', 'edge', 'zoom', 'xShift', 'yShift', 'brighten', 'caRed', 'caBlue']),
  'lens-distortion': Object.freeze(['main', 'edge', 'zoom']),
  'selective-color': Object.freeze(['cyan', 'magenta', 'yellow', 'black']),
  'shadows-highlights': Object.freeze(['shadows', 'highlights']),
  vibrance: Object.freeze(['vibrance', 'saturation']),
});

interface NumberMeta {
  readonly about?: string;
  readonly unit?: string;
}

const PARAM_NOTES: Readonly<Record<string, NumberMeta>> = Object.freeze({
  'box-blur:radiusX': Object.freeze({ about: 'pixels of the photo; set both radiusX and radiusY for an even blur', unit: 'px' }),
  'box-blur:radiusY': Object.freeze({ about: 'pixels of the photo; set both radiusX and radiusY for an even blur', unit: 'px' }),
  'clouds:detail': Object.freeze({ about: 'layers of fine detail; higher values add more texture' }),
  'clouds:scale': Object.freeze({ about: 'pattern size; higher values draw larger clouds' }),
  'color-temperature:temperature': Object.freeze({ about: 'positive warms, negative cools; 0.25 is 25 percent' }),
  'comic:edge': Object.freeze({ about: 'outline thickness; 0 removes outlines' }),
  'edge-detect:amount': Object.freeze({ about: 'edge strength; higher values make brighter edges' }),
  'emboss:depth': Object.freeze({ about: 'relief height; higher values deepen shadows and highlights' }),
  'exposure:exposure': Object.freeze({ about: '1 doubles the light, -1 halves it', unit: 'stops' }),
  'film-grain:size': Object.freeze({ about: 'grain size multiplier; 1 is fine grain' }),
  'gaussian-blur:stdDevX': Object.freeze({ about: 'pixels of the photo; set both stdDevX and stdDevY for an even blur', unit: 'px' }),
  'gaussian-blur:stdDevY': Object.freeze({ about: 'pixels of the photo; set both stdDevX and stdDevY for an even blur', unit: 'px' }),
  'glow:threshold': Object.freeze({ about: 'brightness level from 0 to 1 above which pixels glow' }),
  'hue-saturation:hue': Object.freeze({ about: '1 is 180 degrees' }),
  'lens-correction:caBlue': Object.freeze({ about: 'blue color fringe shift from -10 to 10; 0 is unchanged' }),
  'lens-correction:caRed': Object.freeze({ about: 'red color fringe shift from -10 to 10; 0 is unchanged' }),
  'lens-flare:size': Object.freeze({ about: 'flare size multiplier; 1 is normal size' }),
  'noise-hsv:holdness': Object.freeze({ about: 'how softly noise is spread; higher values make gentler variation' }),
  'pinch:radius': Object.freeze({ about: 'share of the photo radius affected; 1 reaches the edges' }),
  'pixelize:sizeX': Object.freeze({ about: 'pixels of the photo; set both sizeX and sizeY for square tiles', unit: 'px' }),
  'pixelize:sizeY': Object.freeze({ about: 'pixels of the photo; set both sizeX and sizeY for square tiles', unit: 'px' }),
  'radial-blur:amount': Object.freeze({ about: 'blur strength; higher values spin or zoom farther' }),
  'shadows-highlights:radius': Object.freeze({ about: 'pixels of the photo; 0 chooses automatically', unit: 'px' }),
  'sharpen:threshold': Object.freeze({ about: 'minimum edge contrast from 0 to 1 to sharpen; 0 sharpens all edges' }),
  'sketch:strength': Object.freeze({ about: 'line strength; higher values draw darker pencil lines' }),
  'solarize:threshold': Object.freeze({ about: 'brightness level from 0 (black) to 1 (white) above which tones invert' }),
  'spread:amountX': Object.freeze({ about: 'pixels of the photo; set both amountX and amountY for an even spread', unit: 'px' }),
  'spread:amountY': Object.freeze({ about: 'pixels of the photo; set both amountX and amountY for an even spread', unit: 'px' }),
  'threshold:high': Object.freeze({ about: 'brightness level from 0 (black) to 1 (white)' }),
  'threshold:low': Object.freeze({ about: 'brightness level from 0 (black) to 1 (white)' }),
  'tilt-shift:center': Object.freeze({ about: '0 to 1 across the photo, where 0.5 is the middle' }),
  'tilt-shift:width': Object.freeze({ about: 'share of the photo kept sharp; 0.25 is 25 percent' }),
  'twirl:radius': Object.freeze({ about: 'share of the photo radius affected; 1 reaches the edges' }),
  'unsharp-mask:threshold': Object.freeze({ about: 'minimum edge contrast from 0 to 1 to sharpen; 0 sharpens all edges' }),
  'vignette:amount': Object.freeze({ about: 'negative darkens the corners, positive lightens them; -0.5 is -50 percent' }),
  'vignette:radiusX': Object.freeze({ about: 'share of half the photo; 1 reaches the edge' }),
  'vignette:radiusY': Object.freeze({ about: 'share of half the photo; 1 reaches the edge' }),
  'waves:phase': Object.freeze({ about: 'position in the wave cycle from 0 to 1' }),
});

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
  if (opType === 'lens-correction' && spec.max === 100) return { about: 'lens scale from -100 to 100; 0 is unchanged' };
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
      ? 'overall strength of the effect; 0 to 1, where 1 is full strength'
      : '0 to 1, where 1 is full strength',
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
 * or an identity-at-default adjustment whose active parameters all remain at their shipped defaults).
 */
export function adjustmentNoOpReason(type: AdjustmentOpType, values: EditorCommandParameters): string | null {
  const opacityName = adjustmentOpacityParamName(type);
  if (values[opacityName] === 0) {
    return `${opacityName === 'opacity' ? 'Opacity' : 'Strength'} 0 changes nothing. Give a ${opacityName} above 0.`;
  }

  const activeKeys = IDENTITY_AT_DEFAULT_ACTIVE_KEYS[type];
  if (!activeKeys) return null;

  const definition = getOpDefinition(type);
  const allAtDefault = activeKeys.every((key) => {
    const spec = definition.params.find((param) => param.name === key);
    if (!spec) return false;
    const expected = (spec.kind === 'slider' || spec.kind === 'angle')
      ? scalarDefault(spec)
      : spec.kind === 'checkbox' ? Boolean(spec.defaultValue) : spec.defaultValue;
    return values[key] === expected;
  });
  if (!allAtDefault) return null;

  return `${opDisplayLabel(type)} changes nothing at its default settings. Give a value for at least one of: ${activeKeys.join(', ')}.`;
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
