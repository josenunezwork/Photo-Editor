import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AskRefusalCause } from './creativePartnerSubjectBackgroundCopy';

/** Which two kinds of change one draft cannot hold together, once the renderer has refused the draft. */
export function draftMixRefusalCause({ operations, regions }: CreativeAssignmentGraphV1): AskRefusalCause | null {
  const has = (...kinds: readonly CreativeAssignmentOperationValueV1['kind'][]) => operations.some(operation => kinds.includes(operation.kind));
  const inPart = operations.some(operation => operation.scope.kind === 'region');
  if (has('floor-shadow') && inPart) return 'shadow-with-part';
  if (has('floor-shadow', 'frame-subject') && has('crop', 'straighten')) return 'crop-with-product-frame';
  if (has('frame-subject') && inPart) return 'margins-with-part';
  if (has('crop', 'straighten') && inPart) return 'crop-with-part';
  return regions.length > 3 ? 'too-many-places' : null;
}
