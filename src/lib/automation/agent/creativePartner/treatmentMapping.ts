import { COLOR_RANGES } from './colorRanges';
import { defaultCurveMap, getOpDefinition, isCurveMap } from '@/engine/ops/registry';
import { evaluateNormalizedCurve } from '@/engine/ops/curveMath';
import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';
import { FORMER_LOOKS } from '@/lib/effect/formerLooks';
import type { AdjustmentNode, CurveControlPoint } from '@/model/AdjustmentNode';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1, parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { linearToSrgbChannel } from '@/lib/color/color';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { stretchedToneEnds, stretchToneEnds, withoutOwnBlack } from '@/lib/color/toneCurveEnds';

/** Retained W1 release qualification; mapper availability alone never promotes a scope. */
export const CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 = Object.freeze(['exposure', 'temperature'] as const);
export const CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1 = Object.freeze([...CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1, 'film-grain', 'sepia', 'glow', 'invert', 'shadows-highlights', 'color-range', 'split-tone'] as const);
/** On-device regional treatments admit spatial and tone nodes; frame-centered vignette and global curves stay whole-photo. */
export const CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 = Object.freeze([
  ...CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1,
  'brightness-contrast',
  'vibrance',
  'clarity',
  'gaussian-blur',
  'sharpen',
  'pixelate',
] as const);
const NON_ADJUSTMENT_OPERATIONS = new Set(['crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow', 'mark-removal', 'layer-from-area']);
export const CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1: readonly CreativeAssignmentOperationValueV1['kind'][] =
  Object.freeze(Object.keys(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1).filter(kind => !NON_ADJUSTMENT_OPERATIONS.has(kind)) as CreativeAssignmentOperationValueV1['kind'][]);

const unit = (v: number): number => v / 1000;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
/** The luma of a lit black finish (sRGB ≈ 23): darker, a recolour would print every shade as one black. */
const RECOLOR_MIN_TARGET_LUMA = 0.09;

/**
 * Tritone knots (luma 0, ½, 1) that put `reference` luma exactly on `target` and scale every other
 * luma by the same factor, as a new paint over the same light would. Where that would push a channel
 * past white the top knot holds at white and the lower knots rise just enough to still meet the target.
 * Black paint still shows the light on it, so a target darker than a lit black finish is lifted to one.
 */
function recolorTritoneKnots(target: readonly [number, number, number], reference: number): Readonly<{ shadow: number[]; midtone: number[]; highlight: number[] }> {
  const ref = Math.max(0.001, Math.min(1, reference));
  const lift = Math.max(0, RECOLOR_MIN_TARGET_LUMA - (0.2126 * target[0] + 0.7152 * target[1] + 0.0722 * target[2]) / 255);
  const shadow: number[] = [], midtone: number[] = [], highlight: number[] = [];
  for (const byte of target) {
    const t = Math.min(1, byte / 255 + lift);
    let s = 0, m: number, h: number;
    if (ref <= 0.5) {
      const along = ref / 0.5;
      m = Math.min(1, t / along);
      if (along < 1) s = Math.max(0, (t - m * along) / (1 - along));
      h = Math.min(1, 2 * m - s);
    } else {
      const along = (ref - 0.5) / 0.5;
      h = Math.min(1, t / ref);
      m = along < 1 ? Math.max(0, Math.min(1, (t - h * along) / (1 - along))) : t / 2;
    }
    shadow.push(s); midtone.push(m); highlight.push(h);
  }
  return { shadow, midtone, highlight };
}

/** Closer together at the dark end, where taking light away bends the curve most. */
const STRETCHED_STEPS = [0, 0.02, 0.05, 0.1, 0.17, 0.26, 0.37, 0.5, 0.64, 0.8, 1];
function toneCurvePoints(op: Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }>): CurveControlPoint[] {
  const knots = [
    { x: 0, y: clamp01(unit(op.blackPermille)) },
    { x: 0.22, y: clamp01(unit(220 + op.toePermille)) },
    { x: 0.5, y: clamp01(unit(500 + op.midPermille)) },
    { x: 0.78, y: clamp01(unit(780 + op.shoulderPermille)) },
    { x: 1, y: clamp01(unit(1000 + op.whitePermille)) },
  ];
  const ends = stretchedToneEnds(op);
  if (!ends) return knots;
  const from = linearToSrgbChannel(ends.black), to = linearToSrgbChannel(ends.white);
  const inside = STRETCHED_STEPS.map(step => {
    const x = from + (to - from) * step;
    return { x, y: evaluateNormalizedCurve(knots, stretchToneEnds(ends, x)) };
  });
  return [...(from > 0 ? [knots[0]!] : []), ...inside, ...(to < 1 ? [knots[4]!] : [])];
}

function ownBlackPoints(permille: number): CurveControlPoint[] {
  const from = permille > 0 ? linearToSrgbChannel(permille / 1000) : 0;
  return [...(from > 0 ? [{ x: 0, y: 0 }] : []), ...STRETCHED_STEPS.map(step => { const x = from + (1 - from) * step; return { x, y: withoutOwnBlack(permille, x) }; })];
}

/**
 * Maps an admitted semantic value to one actual native node, never an accumulated
 * scalar. In particular, explicit zero temperature is retained: its native shader
 * clamps HDR input, whereas an absent temperature instance performs no such pass.
 * The CP01 parser owns wire validation (the on-device ranges of ADR 0099; a model proposal is held to
 * CP2 § 2 before it gets here); this mapper additionally checks the live registry so registry drift
 * cannot silently alter the recipe or admit a value the native effect does not accept.
 */
export function mapCreativeAssignmentTreatmentV1(
  operation: CreativeAssignmentOperationValueV1,
  effectId: string,
): AdjustmentNode | null {
  const admitted = parseCreativeAssignmentOperationValueV1(operation);
  if (!admitted || typeof effectId !== 'string' || effectId.length === 0 || effectId.length > 128) return null;
  let type: AdjustmentNode['type'] = admitted.kind as AdjustmentNode['type'];
  let params: AdjustmentNode['params'];
  let sourceFinish: string | undefined;
  let finishLayers = false;
  switch (admitted.kind) {
    case 'color-range':
      type = 'hue-saturation';
      params = { hue: [0, ...COLOR_RANGES.map(r => unit(admitted[`${r}HuePermille`]))],
        saturation: [0, ...COLOR_RANGES.map(r => unit(admitted[`${r}SaturationPermille`]))],
        lightness: [0, ...COLOR_RANGES.map(r => unit(admitted[`${r}LightnessPermille`]))], overlap: 0 };
      break;
    case 'recolor': {
      const hexOf = (rgb: readonly number[]) => `#${rgb.map(v => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('')}`;
      type = 'tritone';
      if (admitted.sourceFinishRgb24 !== undefined) {
        const rgb = admitted.sourceFinishRgb24;
        const reference = 0.2126 * SRGB8_TO_LINEAR[rgb >> 16]! + 0.7152 * SRGB8_TO_LINEAR[(rgb >> 8) & 255]!
          + 0.0722 * SRGB8_TO_LINEAR[rgb & 255]!;
        const swatch = [admitted.redByte, admitted.greenByte, admitted.blueByte];
        const linearSwatch = swatch.map(v => SRGB8_TO_LINEAR[v]!);
        // Preserve the exact linear ratio when every channel fits in gamut; when any channel exceeds
        // reference, scale by the peak channel so highlights keep chromaticity instead of clamping to #ffffff.
        const highlightScale = Math.max(reference, ...linearSwatch);
        sourceFinish = `#${rgb.toString(16).padStart(6, '0')}`;
        finishLayers = admitted.finishLayers === 1;
        params = { shadow: '#000000', midtone: hexOf(swatch.map(v => v / 255)),
          highlight: hexOf(linearSwatch.map(v => encodeLinear(v / highlightScale) / 255)), amount: unit(admitted.amountPermille) };
        break;
      }
      // A Tritone map from the photo's luma: the measured finish luma lands on the named colour.
      const knots = recolorTritoneKnots([admitted.redByte, admitted.greenByte, admitted.blueByte], unit(admitted.referenceLumaPermille));
      params = { shadow: hexOf(knots.shadow), midtone: hexOf(knots.midtone), highlight: hexOf(knots.highlight), amount: unit(admitted.amountPermille) };
      break;
    }
    case 'split-tone':
      type = 'split-toning';
      params = { shadowColor: admitted.splitTonePermille < 0 ? '#f0a050' : '#208c99',
        highlightColor: admitted.splitTonePermille < 0 ? '#208c99' : '#f0a050', balance: 0, amount: Math.abs(unit(admitted.splitTonePermille)) };
      break;
    case 'shadows-highlights':
      params = { shadows: unit(admitted.shadowsPermille), highlights: unit(admitted.highlightsPermille), radius: 0 };
      break;
    case 'invert':
      type = 'invert-perceptual';
      params = {};
      break;
    case 'glow':
      params = { strength: unit(admitted.glowPermille), radius: 8, threshold: 0.4 };
      break;
    case 'sepia':
      params = { amount: unit(admitted.sepiaPermille) };
      break;
    case 'film-grain':
      params = { intensity: unit(admitted.grainPermille), size: 1, monochrome: true };
      break;
    case 'vignette':
      params = { amount: unit(admitted.vignettePermille), midpoint: admitted.centerXPermille === undefined ? .5 : .38, roundness: admitted.centerXPermille === undefined ? .5 : 1, feather: admitted.centerXPermille === undefined ? .4 : .55, centerX: unit(admitted.centerXPermille ?? 500), centerY: unit(admitted.centerYPermille ?? 500), radiusX: unit(admitted.radiusXPermille ?? 1000), radiusY: unit(admitted.radiusYPermille ?? 1000) };
      break;
    case 'exposure':
      params = { exposure: unit(admitted.exposureMilliEv), blackLevel: 0 };
      break;
    case 'curves':
      params = {
        space: 'perceptual',
        curves: {
          ...defaultCurveMap(),
          value: toneCurvePoints(admitted),
          ...(admitted.redBlackPermille ? { red: ownBlackPoints(admitted.redBlackPermille) } : {}),
          ...(admitted.blueBlackPermille ? { blue: ownBlackPoints(admitted.blueBlackPermille) } : {}),
        },
      };
      break;
    case 'temperature':
      type = 'color-temperature';
      params = { temperature: unit(admitted.temperaturePermille), tint: unit(admitted.tintPermille) };
      break;
    case 'brightness-contrast':
      params = { brightness: unit(admitted.brightnessPermille), contrast: unit(admitted.contrastPermille) };
      break;
    case 'vibrance':
      params = { vibrance: unit(admitted.vibrancePermille), saturation: unit(admitted.saturationPermille) };
      break;
    case 'clarity':
      params = { amount: unit(admitted.amountPermille), radius: admitted.radiusPixels };
      break;
    case 'gaussian-blur':
      params = { stdDevX: unit(admitted.stdDevMilliPixels), stdDevY: unit(admitted.stdDevMilliPixels) };
      break;
    case 'sharpen':
      params = { stdDev: unit(admitted.stdDevMilliPixels), scale: unit(admitted.scalePermille), threshold: unit(admitted.thresholdPermille) };
      break;
    case 'pixelate':
      // Block sizes are source pixels: `documentUnits.ts` leaves Pixelize unscaled and the draft preview scales it itself.
      type = 'pixelize';
      params = { sizeX: Math.max(1, admitted.blockPixels), sizeY: Math.max(1, admitted.blockPixels), offsetX: 0, offsetY: 0, ratioX: 1, ratioY: 1 };
      break;
    case 'color-fill': {
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      params = {
        color: `#${hex(admitted.redByte)}${hex(admitted.greenByte)}${hex(admitted.blueByte)}`,
        opacity: unit(admitted.opacityPermille),
      };
      break;
    }
    default: return null;
  }
  const specs = getOpDefinition(type).params;
  if (specs.length !== Object.keys(params).length) return null;
  for (const spec of specs) {
    const value = params[spec.name];
    if (spec.kind === 'checkbox' && typeof value === 'boolean') continue;
    if (spec.kind === 'color' && typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value)) continue;
    if (spec.kind === 'choice' && typeof value === 'string' && spec.options.some(option => option.value === value)) continue;
    if (spec.kind === 'curve' && isCurveMap(value)) continue;
    if ((spec.kind === 'slider' || spec.kind === 'angle') && Array.isArray(spec.defaultValue) && Array.isArray(value)
      && value.length === spec.defaultValue.length && value.every(item => typeof item === 'number' && Number.isFinite(item) && item >= spec.min && item <= spec.max)) continue;
    if (spec.kind !== 'slider' || typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max) return null;
  }
  return { id: effectId, type, params: sourceFinish === undefined ? params : { ...params, sourceFinish, ...(finishLayers ? { finishLayers: 1 } : {}) },
    enabled: admitted.kind !== 'invert' || admitted.enabled !== false, opacity: 1 };
}

/**
 * A shipped Inspector look projected through `LOOK_NODE_KINDS`. Finishing presets can use parameters
 * outside Ask's fixed mappings, so membership in the treatment grammar alone does not qualify a look.
 * A null projection is never approximated: Ask names it and points to Looks instead.
 */
export interface CreativeAssignmentLookV1 {
  readonly id: string;
  readonly label: string;
  readonly operations: readonly CreativeAssignmentOperationValueV1[] | null;
}

const LOOK_NODE_KINDS: Readonly<Partial<Record<AdjustmentNode['type'], (params: Readonly<Record<string, number>>) => CreativeAssignmentOperationValueV1 | null>>> = {
  exposure: params => params.blackLevel === 0 ? { kind: 'exposure', exposureMilliEv: Math.round(params.exposure! * 1000) } : null,
  'color-temperature': params => ({ kind: 'temperature', temperaturePermille: Math.round(params.temperature! * 1000), tintPermille: Math.round(params.tint! * 1000) }),
  'brightness-contrast': params => ({ kind: 'brightness-contrast', brightnessPermille: Math.round(params.brightness! * 1000), contrastPermille: Math.round(params.contrast! * 1000) }),
  vibrance: params => ({ kind: 'vibrance', vibrancePermille: Math.round(params.vibrance! * 1000), saturationPermille: Math.round(params.saturation! * 1000) }),
  clarity: params => ({ kind: 'clarity', amountPermille: Math.round(params.amount! * 1000), radiusPixels: params.radius! }),
};

function projectLook(preset: OpPreset): readonly CreativeAssignmentOperationValueV1[] | null {
  const operations: CreativeAssignmentOperationValueV1[] = [];
  for (const node of preset.nodes) {
    const project = LOOK_NODE_KINDS[node.type];
    if (!project || node.enabled === false || (node.opacity ?? 1) !== 1) return null;
    const params: Record<string, number> = {};
    for (const spec of getOpDefinition(node.type).params) {
      const value = node.params?.[spec.name] ?? spec.defaultValue;
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      params[spec.name] = value;
    }
    const operation = parseCreativeAssignmentOperationValueV1(project(params));
    // One node per kind: the native slot model holds one owned instance of each treatment.
    if (!operation || operations.some(item => item.kind === operation.kind)) return null;
    operations.push(operation);
  }
  return operations.length > 0 ? Object.freeze(operations) : null;
}

const lookKey = (value: string): string => value.toLowerCase().replace(/&/gu, ' and ').replace(/[-_]+/gu, ' ').replace(/\s+look$/u, '').replace(/\s+/gu, ' ').trim();
let lookIndex: ReadonlyMap<string, CreativeAssignmentLookV1> | null = null;
/** The shipped look a name means — by its id or its label — or null. Read-only over the registry.
 *  Ask has no curves, so it drafts Vivid, Bleach Bypass and Clarity Pop with the sliders they had before. */
export function creativeAssignmentLookV1(name: string): CreativeAssignmentLookV1 | null {
  if (typeof name !== 'string' || name.length === 0 || name.length > 64) return null;
  lookIndex ??= new Map(OP_PRESETS.flatMap(preset => {
    const entry: CreativeAssignmentLookV1 = Object.freeze({ id: preset.id, label: preset.label, operations: projectLook(preset) ?? projectLook(FORMER_LOOKS.find(({ id }) => id === preset.id) ?? preset) });
    return [[lookKey(preset.id), entry], [lookKey(preset.label), entry]] as const;
  }));
  return lookIndex.get(lookKey(name)) ?? null;
}
