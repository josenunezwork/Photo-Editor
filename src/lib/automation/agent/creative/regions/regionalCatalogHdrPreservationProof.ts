import type { CreativePreservationInputV1, CreativePreservationProofPortV1, CreativePreservationReportV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativePreservationProfileRegistryV1, evaluateCreativePreservationProfileV1 } from './regionalPreservationCore';

/** Only for the accepted exposure-bearing catalog reference attested by the host.
 * Original C is both provenance and the exact candidate/parent q=0 comparison.
 * This does not attest an arbitrary graph or relax source-alpha/resource checks. */
export function evaluateCreativeCatalogHdrPreservationV1(input: CreativePreservationInputV1): CreativePreservationReportV1 {
  return evaluateCreativePreservationProfileV1(input, 'catalog-hdr');
}

/** Same canonical port, fresh private handle registry and a distinct digest namespace. */
export function createCreativeCatalogHdrPreservationProofRegistryV1(): CreativePreservationProofPortV1 {
  return createCreativePreservationProfileRegistryV1('catalog-hdr');
}
