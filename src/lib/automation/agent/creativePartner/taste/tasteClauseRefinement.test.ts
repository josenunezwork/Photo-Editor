import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { refineCreativeAssignmentTasteClauseV1 } from './tasteClauseRefinement';

const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ kind: 'exposure', instanceId: 'light', scope: { kind: 'whole-photo' }, exposureMilliEv: 100 },
    { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 180, tintPermille: 0 }] };
const chosen: CreativeAssignmentGraphV1 = { ...graph,
  operations: [graph.operations[0]!, { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 60, tintPermille: 0 }] };
type Clause = CreativeAssignmentBriefV1['clauses'][number];
/** Every clause is built fresh: the canonical parser rejects an aliased nested object. */
function clause(overrides: Partial<Clause> = {}): Clause {
  return { clauseId: 'warmth', wording: 'Make it warmer', required: true, acceptanceMethod: 'mechanical',
    operation: { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }, scope: { kind: 'whole-photo' },
    support: 'executable', assessment: 'mechanically-verified', dependsOn: [], conflictsWith: [], ...overrides };
}
function briefWith(...clauses: readonly Clause[]): CreativeAssignmentBriefV1 {
  return { version: 'creative-assignment-v1', assignmentId: 'assignment-1', originalText: 'Make it warmer',
    intentRevision: 1, involvement: 'collaborate', context: null, clauses: clauses.length ? clauses : [clause()] };
}
const brief = briefWith();

describe('taste clause refinement', () => {
  it('moves only the compared coordinate of the single clause that owns it', () => {
    const refined = refineCreativeAssignmentTasteClauseV1(brief, graph, chosen, 'warmth');
    expect(refined?.clauses[0]).toMatchObject({ clauseId: 'warmth', wording: 'Make it warmer', required: true,
      acceptanceMethod: 'mechanical', support: 'executable',
      operation: { kind: 'temperature', temperaturePermille: 60, tintPermille: 0 } });
    expect(refined?.originalText).toBe(brief.originalText);
    expect(refined?.intentRevision).toBe(brief.intentRevision);
    expect(brief.clauses[0]!.operation).toEqual({ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 });
  });

  it('leaves an unserved clause and every unrelated clause exactly as they were', () => {
    const unserved = clause({ clauseId: 'film-look', operation: null,
      support: 'unsupported', assessment: 'unserved', wording: 'give it a vintage film look' });
    const other = clause({ clauseId: 'light', operation: { kind: 'exposure', exposureMilliEv: 100 } });
    const refined = refineCreativeAssignmentTasteClauseV1(briefWith(clause(), other, unserved), graph, chosen, 'warmth');
    expect(refined?.clauses[1]).toEqual(other);
    expect(refined?.clauses[2]).toEqual(unserved);
    expect(refined?.clauses[0]?.operation).toEqual({ kind: 'temperature', temperaturePermille: 60, tintPermille: 0 });
  });

  it('refuses any chosen graph that is not the base with that one coordinate replaced', () => {
    const extra: CreativeAssignmentGraphV1 = { ...chosen,
      operations: [{ ...graph.operations[0]!, kind: 'exposure', exposureMilliEv: 400 }, chosen.operations[1]!] };
    expect(refineCreativeAssignmentTasteClauseV1(brief, graph, extra, 'warmth')).toBeNull();
    const tinted: CreativeAssignmentGraphV1 = { ...chosen,
      operations: [chosen.operations[0]!, { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 60, tintPermille: 40 }] };
    expect(refineCreativeAssignmentTasteClauseV1(brief, graph, tinted, 'warmth')).toBeNull();
    expect(refineCreativeAssignmentTasteClauseV1(brief, graph, chosen, 'light')).toBeNull();
    expect(refineCreativeAssignmentTasteClauseV1(brief, graph, chosen, 'missing')).toBeNull();
  });

  it('refuses an ambiguous or absent owner rather than guessing which clause was compared', () => {
    expect(refineCreativeAssignmentTasteClauseV1(briefWith(clause(), clause({ clauseId: 'warmth-again' })), graph, chosen, 'warmth')).toBeNull();
    const unrelated = clause({ operation: { kind: 'temperature', temperaturePermille: 300, tintPermille: 0 } });
    expect(refineCreativeAssignmentTasteClauseV1(briefWith(unrelated), graph, chosen, 'warmth')).toBeNull();
    const regional = clause({ scope: { kind: 'region', regionId: 'area-1' } });
    expect(refineCreativeAssignmentTasteClauseV1(briefWith(regional), graph, chosen, 'warmth')).toBeNull();
  });

  it('returns the brief unchanged when the person kept the coordinate they started with', () => {
    expect(refineCreativeAssignmentTasteClauseV1(brief, graph, graph, 'warmth')?.clauses[0]?.operation)
      .toEqual({ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 });
  });
});
