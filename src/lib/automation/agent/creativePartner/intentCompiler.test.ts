import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';

function request(text: string): CreativeAssignmentStageRequestV1 & { text: string } {
  return { attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' }, text };
}
function interpret(input: ReturnType<typeof request>) {
  const result = interpretCreativeAssignmentLocallyV1(input);
  expect(result.code).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}
function steer(previous: { brief: CreativeAssignmentBriefV1; graph: CreativeAssignmentGraphV1 }, text: string): ReturnType<typeof request> {
  const input = request(text);
  return { ...input, attempt: { ...input.attempt, intentRevision: 2 }, brief: { ...previous.brief, intentRevision: 2 }, graph: previous.graph };
}

describe('bounded local assignment interpretation', () => {
  it('compiles natural compound wording into canonical native order without mutating input', () => {
    const input = request('Please make this photo warmer and a little brighter'); const before = structuredClone(input);
    const result = interpret(input);
    expect(result.graph.operations.map(op => op.kind)).toEqual(['exposure', 'temperature']);
    expect(result.graph.operations).toMatchObject([{ exposureMilliEv: 100 }, { temperaturePermille: 180, tintPermille: 0 }]);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable', 'executable']);
    expect(input).toEqual(before);
  });
  it('retains semantic slots and original words while relative steering changes absolute values', () => {
    const first = interpret(request('Warm the photo and brighten it'));
    const second = interpret(steer(first, 'A little less warm'));
    expect(second.graph.operations).toMatchObject([{ kind: 'exposure', exposureMilliEv: 250 }, { kind: 'temperature', temperaturePermille: 120 }]);
    expect(second.graph.operations.map(op => op.instanceId)).toEqual(first.graph.operations.map(op => op.instanceId));
    expect(second.brief.originalText).toBe(first.brief.originalText);
    expect(second.brief.clauses).toHaveLength(2);
  });
  it('keeps explicit zero temperature distinct from a missing operation', () => {
    const result = interpret(request('Set temperature to 0'));
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 0 }]);
  });
  it('applies explicit exposure deltas and absolute temperature percentages', () => {
    const first = interpret(request('Set exposure to 0.5 EV and temperature to 12%'));
    const second = interpret(steer(first, 'Decrease exposure by 0.25 EV'));
    expect(second.graph.operations).toMatchObject([{ exposureMilliEv: 250 }, { temperaturePermille: 120 }]);
  });
  it('requires an explicitly active accepted region instead of selecting the last mask', () => {
    const input = request('Make this area cooler');
    const graph = { ...input.graph, regions: [creativeAssignmentRegionFixtureV1()] };
    expect(interpret({ ...input, graph }).brief.clauses[0]!.support).toBe('needs-target');
    const selected = interpret({ ...input, graph, scope: { kind: 'region', regionId: 'region-1' } });
    expect(selected.graph.operations[0]).toMatchObject({ scope: { kind: 'region', regionId: 'region-1' }, temperaturePermille: -180 });
    const overall = interpret({ ...input, text: 'Make it warmer overall', graph, scope: { kind: 'region', regionId: 'region-1' } });
    expect(overall.graph.operations[0]!.scope).toEqual({ kind: 'whole-photo' });
  });
  it('retains regional corrective nodes when the whole photo changes after Keep', () => {
    const first = interpret(request('Warm the photo'));
    const areaInput = steer(first, 'Make this area cooler');
    const region = creativeAssignmentRegionFixtureV1();
    const local = interpret({ ...areaInput, graph: { ...first.graph, regions: [region] }, scope: { kind: 'region', regionId: region.regionId } });
    const lastInput = steer(local, 'Make the whole photo a little brighter');
    const last = interpret({ ...lastInput, attempt: { ...lastInput.attempt, intentRevision: 3, source: { ...lastInput.attempt.source, revision: 1, sourceDigest: 'e'.repeat(64) } }, brief: { ...lastInput.brief, intentRevision: 3 } });
    expect(last.graph.sourceDigest).toBe(first.graph.sourceDigest);
    expect(last.graph.operations.map(op => [op.scope.kind, op.kind])).toEqual([['whole-photo', 'exposure'], ['whole-photo', 'temperature'], ['region', 'temperature']]);
    expect(last.graph.operations[2]).toEqual(local.graph.operations[1]);
  });
  it('preserves partial and unsupported requests clause by clause', () => {
    const result = interpret(request('Make it warmer and remove the sign and make it cinematic'));
    expect(result.graph.operations).toHaveLength(1);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable', 'guided', 'unsupported']);
    expect(result.brief.clauses.map(clause => clause.assessment)).toEqual(['unattempted', 'unserved', 'unserved']);
  });
  it.each(['Make the sky warmer', 'Brighten the face', 'Keep the skin unchanged'])('does not invent a semantic target: %s', text => {
    const result = interpret(request(text)); expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses[0]!.support).toBe('needs-target');
  });
  it.each(['Do not make it warmer', 'Make it warmer without changing contrast', 'Make it warmer and cooler', 'Set exposure to 9', 'Set exposure to -0', 'Set temperature to 0.1234', 'Set exposure to 20%'])('keeps ambiguous or out-of-contract wording unserved: %s', text => {
    const result = interpret(request(text)); expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses.every(clause => clause.support === 'needs-clarification')).toBe(true);
  });
  it('does not overwrite a prior operation when the new value needs clarification', () => {
    const first = interpret(request('Warm it'));
    const result = interpret(steer(first, 'Set temperature to 8'));
    expect(result.graph).toEqual(first.graph); expect(result.brief.clauses[result.brief.clauses.length - 1]!.support).toBe('needs-clarification');
  });
  it('retains duplicate instructions as unresolved clauses without applying either', () => {
    const result = interpret(request('Warm it and make it warmer'));
    expect(result.graph.operations).toHaveLength(0); expect(result.brief.clauses).toHaveLength(2);
    expect(result.brief.clauses.every(clause => clause.support === 'needs-clarification')).toBe(true);
  });
  it('refuses stale assignment correlation and excessive compound requests', () => {
    const input = request('Warm it');
    expect(interpretCreativeAssignmentLocallyV1({ ...input, attempt: { ...input.attempt, intentRevision: 2 } })).toEqual({ code: 'refused', reason: 'invalid-input' });
    expect(interpretCreativeAssignmentLocallyV1(request(Array(9).fill('warm it').join(' and ')))).toEqual({ code: 'refused', reason: 'capacity' });
  });
});
