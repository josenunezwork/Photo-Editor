import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentFieldChangesV1, namesCreativeAssignmentChangeToUndoV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';

/**
 * Whether a request only took changes back. The same words can ask for an edit ("remove the grain" of a noisy photo),
 * so every value it moved must be one that the draft has `held` before.
 */
export function onlyTakesBackV1(text: string, before: CreativeAssignmentGraphV1, after: CreativeAssignmentGraphV1, held: readonly CreativeAssignmentGraphV1[]): boolean {
  if (!namesCreativeAssignmentChangeToUndoV1(text) && !/^undo (?:that|this|it) and\s+/iu.test(text.trim())) return false;
  const moved = (from: CreativeAssignmentGraphV1) => creativeAssignmentFieldChangesV1(from, after).map(({ scope, kind, field }) => JSON.stringify([scope, kind, field]));
  const earlier = held.map(graph => new Set(moved(graph)));
  return moved(before).every(slot => earlier.some(slots => !slots.has(slot)));
}
