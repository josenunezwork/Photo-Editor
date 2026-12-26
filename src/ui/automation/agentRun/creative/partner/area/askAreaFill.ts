import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** Removals made by filling the marked area, as the canvas made them. Only the words about a draft read this. */
const filled = new Set<string>();
const keyOf = (assignmentId: string, instanceId: string): string => `${assignmentId} ${instanceId}`;

/** The thing in the marked area could not be told from its ground, so the area was filled from what is around it. */
export function noteAskAreaFill(assignmentId: string, instanceId: string): void {
  filled.add(keyOf(assignmentId, instanceId));
}

/** Whether this draft's removal is a filled area. A later "less" or "more" of the same removal still is. */
export function askAreaWasFilled(draft: CreativeAssignmentDraftV1 | null): boolean {
  return draft?.graph.operations.some(operation => operation.kind === 'mark-removal'
    && filled.has(keyOf(draft.assignmentId, operation.instanceId))) ?? false;
}
