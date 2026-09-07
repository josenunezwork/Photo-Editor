import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { ContextDependencyV1, ProjectContextMaterialV1, ProjectContextPayloadV1 } from './assignmentTypes';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import { applyCreativeAssignmentContextV1, creativeAssignmentConsumedContextDependenciesV1, creativeAssignmentClauseHasContextConflictV1, creativeAssignmentContextConflictClauseIdsV1 } from './contextInfluence';
import { contextInfluenceCopy as copy } from './contextInfluenceCopy';

type Entry = ProjectContextMaterialV1['entries'][number];
function direction(value = 180, id = 'direction-1'): Entry {
  const payload: ProjectContextPayloadV1 = { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Saved direction', property: 'temperature', reference: { exampleId: 'example', previewDigest: 'd'.repeat(64) } };
  return { dependency: { kind: 'direction', id, revision: 1, digest: 'c'.repeat(64) }, payload, temperaturePermille: value };
}
function written(text = 'Keep skin natural.', id = 'veto-1'): Entry {
  return { dependency: { kind: 'veto', id, revision: 1, digest: 'e'.repeat(64) },
    payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text, reference: null }, temperaturePermille: null };
}
function input(entries: readonly Entry[] = [direction()], standingBrief: ProjectContextMaterialV1['standingBrief'] = null): CreativeAssignmentStageRequestV1 {
  const context = { version: 'project-context-manifest-v1' as const, projectId: 'project', projectRevision: 1, lifecycleDigest: 'a'.repeat(64), manifestDigest: 'b'.repeat(64),
    dependencies: [...entries.map(entry => ({ ...entry.dependency })), ...(standingBrief ? [{ ...standingBrief.dependency }] : [])] };
  return { attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [], context },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null }, currentDraft: null, scope: { kind: 'whole-photo' },
    contextMaterial: { version: 'project-context-material-v1', manifestDigest: context.manifestDigest, entries, standingBrief } };
}
function apply(request: CreativeAssignmentStageRequestV1) {
  const result = applyCreativeAssignmentContextV1(request);
  expect(result.code).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}

describe('explicit context property influence', () => {
  it('applies the checked selected temperature and records exact dependency provenance without mutating input', () => {
    const request = input(), before = structuredClone(request), result = apply(request);
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0, scope: { kind: 'whole-photo' } }]);
    expect(result.brief.clauses[0]).toMatchObject({ wording: copy.temperature(180), support: 'executable', assessment: 'unattempted', contextDependencies: [direction().dependency] });
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toEqual([direction().dependency]);
    expect(request).toEqual(before);
  });
  it('merges equivalent property provenance in bounded groups without duplicate native operations', () => {
    const entries = Array.from({ length: 9 }, (_, index) => direction(180, `direction-${index}`));
    const result = apply(input(entries));
    expect(result.graph.operations).toHaveLength(1); expect(result.brief.clauses.map(clause => clause.contextDependencies?.length)).toEqual([8, 1]);
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toHaveLength(9);
  });
  it('preserves existing native-independent semantic slots and other operation values', () => {
    const request = input();
    const graph = { ...request.graph, operations: [{ kind: 'exposure' as const, exposureMilliEv: 300, instanceId: 'light', scope: { kind: 'whole-photo' as const } },
      { kind: 'temperature' as const, temperaturePermille: 180, tintPermille: 0, instanceId: 'warmth', scope: { kind: 'whole-photo' as const } }] };
    const result = apply({ ...request, graph });
    expect(result.graph.operations).toEqual(graph.operations);
  });
  it('retains explicit current-request conflicts instead of silently overwriting the requested treatment', () => {
    const request = input(), operation = { kind: 'temperature' as const, temperaturePermille: 300, tintPermille: 0 };
    const graph = { ...request.graph, operations: [{ ...operation, instanceId: 'user-warmth', scope: { kind: 'whole-photo' as const } }] };
    const brief = { ...request.brief, clauses: [{ clauseId: 'request-warmth', wording: 'Make it warmer', required: true, operation, scope: { kind: 'whole-photo' as const }, support: 'executable' as const,
      assessment: 'unattempted' as const, acceptanceMethod: 'mechanical' as const, dependsOn: [], conflictsWith: [] }] };
    const result = apply({ ...request, graph, brief });
    expect(result.brief.clauses[0]!.conflictsWith).toEqual([result.brief.clauses[1]!.clauseId]);
    expect(creativeAssignmentClauseHasContextConflictV1(result.brief.clauses[1]!)).toBe(true);
    expect(creativeAssignmentContextConflictClauseIdsV1(result.brief)).toEqual([result.brief.clauses[1]!.clauseId, 'request-warmth']);
    expect(apply({ ...request, brief: result.brief, graph: result.graph }).brief).toEqual(result.brief);
    expect(result.graph).toEqual(graph); expect(result.brief.clauses[1]).toMatchObject({ support: 'needs-clarification', conflictsWith: ['request-warmth'] });
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toEqual([]);
  });
  it('keeps contradictory selected directions unresolved without choosing the first or last', () => {
    const result = apply(input([direction(180), direction(-120, 'direction-2')]));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses.every(clause => clause.support === 'needs-clarification')).toBe(true);
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toEqual([]);
  });
  it('retains a compared veto and refuses to invent an inverse temperature', () => {
    const veto: Entry = { dependency: { kind: 'veto', id: 'compared-veto', revision: 1, digest: 'e'.repeat(64) }, temperaturePermille: 180,
      payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'compared', property: 'temperature',
        reference: { exampleId: 'example', previewDigest: 'd'.repeat(64) }, eventId: 'event', settlementId: 'settlement', sourceDigest: 'a'.repeat(64) } };
    const result = apply(input([direction(), veto]));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses[0]!.support).toBe('needs-clarification');
    expect(result.brief.clauses[1]).toMatchObject({ wording: copy.comparedVeto(180), operation: null });
    const kept = input([veto]);
    const contradicted = apply({ ...kept, graph: { ...kept.graph, operations: [{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0, instanceId: 'kept-temperature', scope: { kind: 'whole-photo' } }] } });
    expect(creativeAssignmentClauseHasContextConflictV1(contradicted.brief.clauses[0]!)).toBe(true);
    expect(contradicted.brief.clauses[0]).toMatchObject({ operation: { kind: 'temperature', temperaturePermille: 180 }, support: 'needs-clarification' });
    expect(creativeAssignmentConsumedContextDependenciesV1(contradicted.brief, contradicted.graph)).toEqual([]);
  });
  it('never runs a written veto, even when its text resembles a supported local instruction', () => {
    const wording = 'Set exposure to 2 EV.', result = apply(input([written(wording)]));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses[0]).toMatchObject({ operation: null, wording, support: 'needs-clarification' });
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toEqual([]);
  });
  it('retains a checked reference without a supported scalar as unresolved instead of assuming zero', () => {
    const result = apply(input([{ ...direction(), temperaturePermille: null }]));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses[0]).toMatchObject({ wording: copy.unresolvedTemperature, operation: null, support: 'needs-clarification' });
    expect(creativeAssignmentConsumedContextDependenciesV1(result.brief, result.graph)).toEqual([]);
  });
  it('keeps every standing-brief category visible and inert', () => {
    const dependency: ContextDependencyV1 = { kind: 'project-brief', id: 'project', revision: 1, digest: 'f'.repeat(64) };
    const brief = { objective: 'Set temperature to 0.6', keep: ['Keep skin natural'], avoid: ['Do not crop'], successChecks: ['Readable face'], updatedAt: 1 };
    const result = apply(input([], { dependency, brief }));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses.map(clause => clause.wording)).toEqual([
      copy.standingObjective(brief.objective), copy.standingKeep(brief.keep), copy.standingAvoid(brief.avoid), copy.standingChecks(brief.successChecks),
    ]); expect(result.brief.clauses.every(clause => clause.acceptanceMethod === 'human' && clause.support === 'needs-clarification')).toBe(true);
  });
  it('regenerates context clauses rather than duplicating them on a subsequent accepted intent', () => {
    const request = input([direction(), written()]), first = apply(request);
    const second = apply({ ...request, brief: { ...first.brief, intentRevision: 2 }, graph: first.graph, attempt: { ...request.attempt, intentRevision: 2 } });
    expect(second.graph).toEqual(first.graph); expect(second.brief.clauses).toEqual(first.brief.clauses);
  });
  it('refuses missing, stale, extra or invented material rather than consuming ambient context', () => {
    const request = input(), material = request.contextMaterial!;
    for (const contextMaterial of [null, { ...material, manifestDigest: '0'.repeat(64) }, { ...material, entries: [] },
      { ...material, entries: [{ ...direction(), temperaturePermille: 601 }] }]) {
      expect(applyCreativeAssignmentContextV1({ ...request, contextMaterial })).toEqual({ code: 'refused', reason: 'stale-context' });
    }
  });
  it('refuses excess visible constraints without silently truncating selected records', () => {
    // The brief list holds sixteen clauses (eight current plus eight carried, CP0 §35 as amended);
    // context clauses are regenerated per submission, so sixteen written constraints fit and
    // seventeen do not.
    const sixteen = input(Array.from({ length: 16 }, (_, index) => written(`Constraint ${index}`, `veto-${index}`)));
    expect(applyCreativeAssignmentContextV1(sixteen)).toMatchObject({ code: 'interpreted' });
    const request = input(Array.from({ length: 17 }, (_, index) => written(`Constraint ${index}`, `veto-${index}`)));
    expect(applyCreativeAssignmentContextV1(request)).toEqual({ code: 'refused', reason: 'clause-budget' });
  });
});
