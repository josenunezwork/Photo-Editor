import type { CreativePreservationInputV1, CreativePreservationProofPortV1, CreativePreservationReportV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativePreservationProfileRegistryV1, evaluateCreativePreservationProfileV1 } from './regionalPreservationCore';

export { CREATIVE_HALF_BLEND_BOUND_V1, CREATIVE_BYTE_BLEND_BOUND_V1 } from './regionalPreservationCore';

/** Original warm-only contract: unit-range carriers and the fixed native bound. */
export function evaluateCreativePreservationV1(input: CreativePreservationInputV1): CreativePreservationReportV1 {
  return evaluateCreativePreservationProfileV1(input, 'unit-range');
}

export function createCreativePreservationProofRegistryV1(): CreativePreservationProofPortV1 {
  return createCreativePreservationProfileRegistryV1('unit-range');
}
