import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** W1 qualification is exposure then temperature; later schema members stay unavailable. */
export const CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 = Object.freeze(['exposure', 'temperature'] as const);

/**
 * Maps an admitted semantic value to one actual native node, never an accumulated
 * scalar. In particular, explicit zero temperature is retained: its native shader
 * clamps HDR input, whereas an absent temperature instance performs no such pass.
 * The CP01 parser owns wire validation; this mapper additionally checks its narrower
 * W1 range and the live registry so registry drift cannot silently alter the recipe.
 */
export function mapCreativeAssignmentTreatmentV1(
  operation: CreativeAssignmentOperationValueV1,
  effectId: string,
): AdjustmentNode | null {
  if (typeof effectId !== 'string' || effectId.length === 0 || effectId.length > 128) return null;
  let type: AdjustmentNode['type'];
  let params: AdjustmentNode['params'];
  switch (operation.kind) {
    case 'exposure':
      if (!Number.isSafeInteger(operation.exposureMilliEv) || operation.exposureMilliEv < -2000 || operation.exposureMilliEv > 2000) return null;
      type = 'exposure';
      params = { exposure: operation.exposureMilliEv / 1000, blackLevel: 0 };
      break;
    case 'temperature':
      if (!Number.isSafeInteger(operation.temperaturePermille) || operation.temperaturePermille < -600 || operation.temperaturePermille > 600
        || operation.tintPermille !== 0) return null;
      type = 'color-temperature';
      params = { temperature: operation.temperaturePermille / 1000, tint: 0 };
      break;
    default: return null;
  }
  const specs = getOpDefinition(type).params;
  if (specs.length !== Object.keys(params).length) return null;
  for (const spec of specs) {
    const value = params[spec.name];
    if (spec.kind !== 'slider' || typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max) return null;
  }
  return { id: effectId, type, params, enabled: true, opacity: 1 };
}
