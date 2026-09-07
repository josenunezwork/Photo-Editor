import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 } from './treatmentMapping';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';

/** Compiler availability is separate from the native adapter's resource/pixel proof. */
export const CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1 = Object.freeze({
  version: 'creative-assignment-capabilities-w1' as const,
  operations: CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1,
  sourceTiers: Object.freeze(['S0'] as const),
  maximumPixels: 3_000_000,
  maximumEditRegions: 1,
  protection: false,
  nativeProofRequired: true,
});

export function creativeAssignmentOperationSupportV1(input: Readonly<{
  operation: CreativeAssignmentOperationValueV1;
  source: CreativeAssignmentSourceV1;
  graph: CreativeAssignmentGraphV1;
  scope: CreativeAssignmentScopeV1;
}>): CreativeAssignmentSupportV1 {
  const { operation, source, graph, scope } = input;
  if (!parseCreativeAssignmentOperationValueV1(operation)) return 'unsupported';
  if (source.sourceTier !== 'S0' || source.width * source.height > CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.maximumPixels
    || graph.protection !== null || graph.regions.length > 1) return 'guided';
  if (operation.kind !== 'exposure' && operation.kind !== 'temperature' || operation.kind === 'temperature' && operation.tintPermille !== 0) return 'guided';
  if (scope.kind === 'region' && !graph.regions.some(region => region.regionId === scope.regionId && region.polarity === 'edit-inside')) return 'needs-target';
  return 'executable';
}
