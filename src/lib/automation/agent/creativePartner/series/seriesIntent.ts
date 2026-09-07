import type { CreativeAssignmentDraftV1, CreativeAssignmentOperationValueV1, SeriesPreparationGroupV1, SeriesPreparationScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { parseSeriesPreparationScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

/** Closed value projection only. The application separately qualifies the actual kept receipt. */
export async function projectSeriesTemplateValuesV1(value: CreativeAssignmentDraftV1): Promise<readonly CreativeAssignmentOperationValueV1[] | null> {
  const draft = await verifyCreativeAssignmentDraftV1(value);
  if (!draft || draft.graph.regions.length || draft.graph.protection || draft.graph.operations.length < 1 || draft.graph.operations.length > 2) return null;
  const values: CreativeAssignmentOperationValueV1[] = [];
  for (const operation of draft.graph.operations) {
    if (operation.scope.kind !== 'whole-photo' || values.some(value => value.kind === operation.kind)) return null;
    if (operation.kind === 'exposure') values.push(Object.freeze({ kind: 'exposure', exposureMilliEv: operation.exposureMilliEv }));
    else if (operation.kind === 'temperature' && operation.tintPermille === 0) values.push(Object.freeze({ kind: 'temperature', temperaturePermille: operation.temperaturePermille, tintPermille: 0 }));
    else return null;
  }
  return Object.freeze(values);
}

/** The exact considered set includes exclusions; groups never silently add another photo. */
export function seriesGroupsMatchScopeV1(scopeValue: SeriesPreparationScopeV1, groups: readonly SeriesPreparationGroupV1[], excluded: readonly string[]): boolean {
  const scope = parseSeriesPreparationScopeV1(scopeValue);
  if (!scope || !Array.isArray(groups) || groups.length < 1 || groups.length > 3 || !Array.isArray(excluded)
    || new Set(excluded).size !== excluded.length || excluded.some(id => !scope.targetRefIds.includes(id))) return false;
  const covered = new Set<string>(); const groupIds = new Set<string>();
  for (const group of groups) {
    if (!group || typeof group.groupId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(group.groupId)
      || groupIds.has(group.groupId) || !Array.isArray(group.targetRefIds) || !group.targetRefIds.length
      || !group.targetRefIds.includes(group.anchorRefId) || excluded.includes(group.anchorRefId)) return false;
    groupIds.add(group.groupId); let previous = -1;
    for (const id of group.targetRefIds) {
      const index = scope.targetRefIds.indexOf(id);
      if (index <= previous || covered.has(id)) return false;
      covered.add(id); previous = index;
    }
  }
  return covered.size === scope.targetRefIds.length;
}
