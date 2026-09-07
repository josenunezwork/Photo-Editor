import { describe, expect, it } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentGraphFixtureV1, seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { projectSeriesTemplateValuesV1, seriesGroupsMatchScopeV1 } from './seriesIntent';

describe('bounded series intent admission', () => {
  it('projects only closed whole-photo values and never carries instance identity or source graph nodes', async () => {
    const graph = creativeAssignmentGraphFixtureV1();
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'kept-1', parentBranchId: null, intentRevision: 1,
      graph: { ...graph, regions: [], operations: graph.operations.slice(0, 2) } }))!;
    expect(await projectSeriesTemplateValuesV1(draft)).toEqual([{ kind: 'exposure', exposureMilliEv: 250 }, { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }]);
    const regional = (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'kept-2', parentBranchId: null, intentRevision: 1, graph }))!;
    expect(await projectSeriesTemplateValuesV1(regional)).toBeNull();
    expect(await projectSeriesTemplateValuesV1({ ...draft, graphDigest: 'f'.repeat(64) })).toBeNull();
  });
  it('requires exact ordered partition, explicit included anchors, and bounded considered exclusions', () => {
    const scope = seriesPreparationStateFixtureV1().scope;
    const group = { groupId: 'group-1', anchorRefId: scope.targetRefIds[0]!, targetRefIds: scope.targetRefIds };
    expect(seriesGroupsMatchScopeV1(scope, [group], [])).toBe(true);
    expect(seriesGroupsMatchScopeV1(scope, [group], [group.anchorRefId])).toBe(false);
    expect(seriesGroupsMatchScopeV1(scope, [{ ...group, targetRefIds: [...scope.targetRefIds, 'unreviewed'] }], [])).toBe(false);
    expect(seriesGroupsMatchScopeV1(scope, [group, group], [])).toBe(false);
  });
});
