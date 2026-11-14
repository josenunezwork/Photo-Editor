import { getOpDefinition } from '@/engine/ops/registry';
import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';

/** Retained W1 release qualification; mapper availability alone never promotes a scope. */
export const CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 = Object.freeze(['exposure', 'temperature'] as const);
export const CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 = Object.freeze([...CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1, 'film-grain', 'sepia', 'glow', 'invert'] as const);
export const CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 = Object.freeze(['exposure', 'brightness-contrast', 'temperature', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen', 'vignette', 'film-grain', 'sepia', 'glow', 'invert'] as const);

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
  if (!admitted) return null;
  if (typeof effectId !== 'string' || effectId.length === 0 || effectId.length > 128) return null;
  let type: AdjustmentNode['type'];
  let params: AdjustmentNode['params'];
  switch (admitted.kind) {
    case 'invert':
      type = 'invert-perceptual';
      params = {};
      break;
    case 'glow':
      type = 'glow';
      params = { strength: admitted.glowPermille / 1000, radius: 8, threshold: 0.4 };
      break;
    case 'sepia':
      type = 'sepia';
      params = { amount: admitted.sepiaPermille / 1000 };
      break;
    case 'film-grain':
      type = 'film-grain';
      params = { intensity: admitted.grainPermille / 1000, size: 1, monochrome: true };
      break;
    case 'vignette':
      type = 'vignette';
      params = { amount: admitted.vignettePermille / 1000, midpoint: 0.5, roundness: 0.5, feather: 0.4 };
      break;
    case 'exposure':
      type = 'exposure';
      params = { exposure: admitted.exposureMilliEv / 1000, blackLevel: 0 };
      break;
    case 'temperature':
      type = 'color-temperature';
      params = { temperature: admitted.temperaturePermille / 1000, tint: admitted.tintPermille / 1000 };
      break;
    case 'brightness-contrast':
      type = 'brightness-contrast';
      params = { brightness: admitted.brightnessPermille / 1000, contrast: admitted.contrastPermille / 1000 };
      break;
    case 'vibrance':
      type = 'vibrance';
      params = { vibrance: admitted.vibrancePermille / 1000, saturation: admitted.saturationPermille / 1000 };
      break;
    case 'clarity':
      type = 'clarity';
      params = { amount: admitted.amountPermille / 1000, radius: admitted.radiusPixels };
      break;
    case 'gaussian-blur':
      type = 'gaussian-blur';
      params = { stdDevX: admitted.stdDevMilliPixels / 1000, stdDevY: admitted.stdDevMilliPixels / 1000 };
      break;
    case 'sharpen':
      type = 'sharpen';
      params = { stdDev: admitted.stdDevMilliPixels / 1000, scale: admitted.scalePermille / 1000, threshold: admitted.thresholdPermille / 1000 };
      break;
    default: return null;
  }
  const specs = getOpDefinition(type).params;
  if (specs.length !== Object.keys(params).length) return null;
  for (const spec of specs) {
    const value = params[spec.name];
    if (spec.kind === 'checkbox' && typeof value === 'boolean') continue;
    if (spec.kind !== 'slider' || typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max) return null;
  }
  return { id: effectId, type, params, enabled: admitted.kind !== 'invert' || admitted.enabled !== false, opacity: 1 };
}

/**
 * MAGIC1 L4: a shipped look (the Inspector's Looks list, `OP_PRESETS`) as Ask may name it. `operations`
 * is the look's own effect graph read back into the seven native operations — the inverse of the
 * mapping above — or null when the look uses a node those operations cannot express (vignette, grain,
 * gradient map, black-and-white, …) or a value outside their admitted ranges. A null look is never
 * approximated: Ask names it and points to Looks instead. CP2 § 6: the operation vocabulary grows
 * only after native qualification, so a look is not a reason to widen it.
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
/** The shipped look a name means — by its id or its label — or null. Read-only over the registry. */
export function creativeAssignmentLookV1(name: string): CreativeAssignmentLookV1 | null {
  if (typeof name !== 'string' || name.length === 0 || name.length > 64) return null;
  lookIndex ??= new Map(OP_PRESETS.flatMap(preset => {
    const entry: CreativeAssignmentLookV1 = Object.freeze({ id: preset.id, label: preset.label, operations: projectLook(preset) });
    return [[lookKey(preset.id), entry], [lookKey(preset.label), entry]] as const;
  }));
  return lookIndex.get(lookKey(name)) ?? null;
}
