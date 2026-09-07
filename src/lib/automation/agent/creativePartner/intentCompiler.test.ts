import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import { applyCreativeAssignmentOperationValuesV1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';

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

  it.each([
    ['Increase contrast', { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 }],
    ['Set brightness to -10%', { kind: 'brightness-contrast', brightnessPermille: -100, contrastPermille: 0 }],
    ['Boost vibrance', { kind: 'vibrance', vibrancePermille: 100, saturationPermille: 0 }],
    ['Reduce saturation', { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -100 }],
    ['Add clarity', { kind: 'clarity', amountPermille: 100, radiusPixels: 8 }],
    ['Blur the whole photo by 2 pixels', { kind: 'gaussian-blur', stdDevMilliPixels: 2000 }],
    ['Make it sharper', { kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 }],
  ])('applies qualified whole-photo wording: %s', (text, operation) => {
    const result = interpret(request(text as string));
    expect(result.brief.clauses[0]).toMatchObject({ operation, support: 'executable', assessment: 'unattempted' });
    expect(result.graph.operations).toMatchObject([operation]);
  });
  it.each(['Set contrast to 31%', 'Blur it by 25 pixels', 'Set clarity to 40%', 'Sharpen it to 151%', 'Set blur to 10%'])('retains an out-of-range operation as unserved: %s', text => {
    const result = interpret(request(text));
    expect(result.brief.clauses[0]!.support).toBe('needs-clarification'); expect(result.graph.operations).toHaveLength(0);
  });
  it('preserves a coupled parameter when changing only its sibling', () => {
    const input = request('Increase contrast by 10%');
    const result = interpret({ ...input, graph: { ...input.graph, operations: [{ kind: 'brightness-contrast', brightnessPermille: 120, contrastPermille: 50, instanceId: 'prior', scope: { kind: 'whole-photo' } }] } });
    expect(result.brief.clauses[0]!.operation).toEqual({ kind: 'brightness-contrast', brightnessPermille: 120, contrastPermille: 150 });
  });
});

describe('inert model or template operation application', () => {
  it('uses the same stable replacement slots and never changes clause assessment', () => {
    const first = interpret(request('Warm it'));
    const input = steer(first, 'model request'), before = structuredClone(input);
    const result = applyCreativeAssignmentOperationValuesV1(input, [{ kind: 'temperature', temperaturePermille: 40, tintPermille: 0 }, { kind: 'exposure', exposureMilliEv: 250 }], ['local-new-warmth', 'local-new-exposure']);
    expect(result).toMatchObject({ sourceDigest: first.graph.sourceDigest, operations: [
      { kind: 'exposure', instanceId: 'local-new-exposure', exposureMilliEv: 250 },
      { kind: 'temperature', instanceId: first.graph.operations[0]!.instanceId, temperaturePermille: 40 },
    ] });
    expect(input).toEqual(before);
  });
  it('binds only the explicit accepted scope, retaining unrelated global slots', () => {
    const first = interpret(request('Warm it')), input = steer(first, 'model request');
    const current = { ...input, graph: { ...input.graph, regions: [creativeAssignmentRegionFixtureV1()] }, scope: { kind: 'region' as const, regionId: 'region-1' } };
    const result = applyCreativeAssignmentOperationValuesV1(current, [{ kind: 'temperature', temperaturePermille: -100, tintPermille: 0 }], ['local-area']);
    expect(result).toMatchObject({ operations: [first.graph.operations[0], { instanceId: 'local-area', scope: current.scope, temperaturePermille: -100 }] });
    expect(applyCreativeAssignmentOperationValuesV1({ ...current, scope: { kind: 'region', regionId: 'missing' } }, [{ kind: 'exposure', exposureMilliEv: 100 }], ['new'])).toEqual({ code: 'refused', reason: 'needs-target' });
  });
  it('rejects model IDs, extra wire fields, duplicate kinds, unqualified operations and source tiers', () => {
    const input = request('Warm it'), value = { kind: 'exposure' as const, exposureMilliEv: 100 };
    expect(applyCreativeAssignmentOperationValuesV1(input, [value], ['invalid/native/id'])).toMatchObject({ code: 'refused' });
    expect(applyCreativeAssignmentOperationValuesV1(input, [{ ...value, nativeId: 'injected' } as typeof value], ['new'])).toMatchObject({ code: 'refused' });
    expect(applyCreativeAssignmentOperationValuesV1(input, [value, { ...value }], ['one', 'two'])).toMatchObject({ code: 'refused' });
    expect(applyCreativeAssignmentOperationValuesV1(input, [{ kind: 'clarity', amountPermille: 100, radiusPixels: 8 }], ['new'])).toMatchObject({ operations: [{ kind: 'clarity', instanceId: 'new' }] });
    expect(applyCreativeAssignmentOperationValuesV1({ ...input, attempt: { ...input.attempt, source: { ...input.attempt.source, sourceTier: 'S1' } } }, [value], ['new'])).toEqual({ code: 'refused', reason: 'unsupported' });
  });
});
