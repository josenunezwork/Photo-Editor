import { describe, expect, it } from 'vitest';
import { parseCreativePartnerProviderProposalV1 } from './providerResponse';
import type { CreativePartnerProviderRequestV1 } from './providerTypes';
import type { CreativeAssignmentFrameV1, CreativeAssignmentEvidenceV1 } from './assignmentTypes';
import { createCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { seekCreativeAssignmentRevisionV1 } from './assignmentRevisionPolicy';
import { projectCreativeAssignmentCompletenessV1 } from './assignmentCompleteness';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentClauseV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1, applyCreativeAssignmentOperationValuesV1, canDraftCreativeAssignmentInRegionV1, creativeAssignmentFollowUpV1, creativeAssignmentSubmittedClauseIdsV1, interpretCreativeAssignmentLocallyV1, interpretCreativeAssignmentForModelV1, readCreativeAssignmentTargetPartV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1 } from './capabilityRelease';
import { interpretSubjectBackgroundRequestV1, readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { readEverydayAskWordsV1 } from './askEverydayWords';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1, describeNearestOnDeviceV1, isNearestToolReplyV1 } from './replyLine';

function request(text: string): CreativeAssignmentStageRequestV1 & { text: string } {
  return { attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' }, text };
}
function interpret(input: Parameters<typeof interpretCreativeAssignmentLocallyV1>[0]) {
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
  it.each(['brighten the pottery studio', 'lighten the mezzanine a little', 'brighten the winter market', 'brighten the hall of mirrors', 'darken the locker room'])(
    'reads a plain exposure request about a named scene: %s', text => {
      const result = interpret(request(text));
      expect(result.graph.operations).toMatchObject([{ kind: 'exposure', scope: { kind: 'whole-photo' } }]);
      expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
    },
  );
  // A product noun names the subject, never the scene: darkening the whole frame greys a white studio backdrop.
  it.each(['darken the locker', 'darken the product', 'dim the mailboxes', 'brighten the locker', 'darken the locker doors'])(
    'keeps a named product out of the whole-photo scene fallback: %s', text => {
      const result = interpret(request(text));
      expect(result.graph.operations.filter(op => op.scope.kind === 'whole-photo')).toEqual([]);
    },
  );
  it.each(['brighten the left side', 'brighten the hall excluding the display'])(
    'keeps an explicit scope out of the named-scene fallback: %s', text => {
      expect(interpret(request(text)).graph.operations).toHaveLength(0);
    },
  );
  it.each([
    ['Lift the shadows without blowing out the highlights', -120],
    ['Open up the dark areas, keeping the highlights intact', 0],
  ] as const)('lifts shadows with a highlight guard: %s', (text, highlightsPermille) => {
    const result = interpret(request(text));
    expect(result.graph.operations).toMatchObject([{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille }]);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
  });
  // UX14 A. Ask's five starting points, each as its sentence, its chip label and its plain typed form. Every one is a
  // single executable treatment that raises the value it names; the survey found "More Vivid" refused as unsupported.
  it.each([
    ['temperature', 'temperaturePermille', ['Make it warmer', 'Warmer', 'make it warmer']],
    ['exposure', 'exposureMilliEv', ['Make it brighter', 'Brighter', 'brighter']],
    ['brightness-contrast', 'contrastPermille', ['Increase contrast', 'More Contrast', 'more contrast']],
    ['vibrance', 'vibrancePermille', ['Increase vibrance', 'More Vivid', 'more vivid', 'make it more vivid']],
    ['vibrance', 'saturationPermille', ['more saturated', 'Increase saturation']],
    ['sharpen', 'scalePermille', ['Sharpen it', 'Sharper', 'sharpen it']],
  ] as const)('serves the %s starting point as one executable %s increase', (kind, field, phrasings) => {
    for (const text of phrasings) {
      const result = interpret(request(text));
      expect(result.graph.operations.map(op => op.kind), text).toEqual([kind]);
      expect((result.graph.operations[0] as unknown as Record<string, number>)[field], text).toBeGreaterThan(0);
      expect(result.brief.clauses.map(clause => clause.support), text).toEqual(['executable']);
    }
  });
  it('combines a starting point with a treatment pointing in the same direction', () => {
    const result = interpret(request('more vivid and more saturated'));
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(result.graph.operations).toMatchObject([{ kind: 'vibrance', vibrancePermille: 300, saturationPermille: 270 }]);
  });
  it('compiles natural compound wording into the requested order without mutating input', () => {
    const input = request('Please make this photo warmer and a little brighter'); const before = structuredClone(input);
    const result = interpret(input);
    expect(result.graph.operations.map(op => op.kind)).toEqual(['temperature', 'exposure']);
    expect(result.graph.operations).toMatchObject([{ temperaturePermille: 480, tintPermille: 0 }, { exposureMilliEv: 120 }]);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable', 'executable']);
    expect(input).toEqual(before);
  });
  it('retains semantic slots and original words while relative steering changes absolute values', () => {
    const first = interpret(request('Warm the photo and brighten it'));
    const second = interpret(steer(first, 'A little less warm'));
    expect(second.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 320 }, { kind: 'exposure', exposureMilliEv: 350 }]);
    expect(second.graph.operations.map(op => op.instanceId)).toEqual(first.graph.operations.map(op => op.instanceId));
    expect(second.brief.originalText).toBe(first.brief.originalText);
    expect(second.brief.clauses).toHaveLength(2);
  });
  it('targets a named field of the compound while preserving every other amount and the order', () => {
    const first = interpret(request('Cool it, then brighten it and add a little pink tint'));
    const initial = request('Cool it').graph;
    const second = interpret({
      ...steer(first, 'less on the warmth'),
      conversation: { lastStep: null, lastChange: { before: initial, after: first.graph, wordings: ['Cool it', 'brighten it', 'add a little pink tint'] } },
    });
    expect(first.graph.operations[0]).toMatchObject({ kind: 'temperature', temperaturePermille: -480, tintPermille: 50 });
    expect(second.graph.operations[0]).toMatchObject({ kind: 'temperature', temperaturePermille: -320, tintPermille: 50 });
    expect(second.graph.operations.slice(1)).toEqual(first.graph.operations.slice(1));
    expect(second.graph.operations.map(op => op.instanceId)).toEqual(first.graph.operations.map(op => op.instanceId));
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
    expect(selected.graph.operations[0]).toMatchObject({ scope: { kind: 'region', regionId: 'region-1' }, temperaturePermille: -480 });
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
    const result = interpret(request('Make it warmer and remove the sign and add a lens flare'));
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
  it('combines matching directions into a single native slot', () => {
    const result = interpret(request('Warm it and make it warmer'));
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 960 }]);
    expect(result.brief.clauses).toHaveLength(1);
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
  });
  it('refuses stale assignment correlation and excessive compound requests', () => {
    const input = request('Warm it');
    expect(interpretCreativeAssignmentLocallyV1({ ...input, attempt: { ...input.attempt, intentRevision: 2 } })).toEqual({ code: 'refused', reason: 'invalid-input' });
    // R110: the clause budget is a limit on how much of a request one submission may carry, so it
    // is refused as itself and never as the resource limit `capacity` names.
    expect(interpretCreativeAssignmentLocallyV1(request(Array(9).fill('warm it').join(' and ')))).toEqual({ code: 'refused', reason: 'clause-budget' });
    // Eight is still served: the budget refuses over it, never at it.
    expect(interpretCreativeAssignmentLocallyV1(request(Array(8).fill('warm it').join(' and '))).code).toBe('interpreted');
    // Wording that reads as no clause at all was never a budget question.
    expect(interpretCreativeAssignmentLocallyV1(request(',;,'))).toEqual({ code: 'refused', reason: 'invalid-input' });
  });

  it('spends the eight-clause budget on this submission, not on the clauses carried into it', () => {
    // CP1 §5 / R101: unmet clauses stay listed across submissions. Eight of them accumulated
    // used to fill the canonical budget, so the next perfectly ordinary request was refused
    // `capacity` — a carried clause blocking a new one, which the carried-clause rule forbids.
    const carried = (index: number): CreativeAssignmentClauseV1 => ({ clauseId: `carried-${index.toString()}`,
      wording: `Give it look ${index.toString()}`, required: true, acceptanceMethod: 'mechanical', operation: null,
      scope: { kind: 'whole-photo' }, support: 'unsupported', assessment: 'unserved', dependsOn: [], conflictsWith: [] });
    const withCarried = (count: number, text: string): ReturnType<typeof request> => {
      const input = request(text);
      return { ...input, brief: { ...input.brief, clauses: Array.from({ length: count }, (_, index) => carried(index)) } };
    };
    const result = interpret(withCarried(8, 'Warm it'));
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature' }]);
    // Nothing was evicted to make room: every carried clause is still listed with its own state.
    expect(result.brief.clauses.filter(clause => clause.clauseId.startsWith('carried-'))).toHaveLength(8);
    expect(result.brief.clauses.filter(clause => clause.support === 'unsupported')).toHaveLength(8);
    expect(result.brief.clauses.at(-1)).toMatchObject({ wording: 'Warm it', support: 'executable' });
    // The per-submission budget itself is unchanged in both directions.
    expect(interpretCreativeAssignmentLocallyV1(withCarried(8, Array(9).fill('warm it').join(' and '))))
      .toEqual({ code: 'refused', reason: 'clause-budget' });
    // Carried clauses consolidate into the brief ceiling rather than refusing later turns of a long conversation.
    expect(interpret(withCarried(9, 'Warm it')).brief.clauses.at(-1)).toMatchObject({ wording: 'Warm it', support: 'executable' });
    const overCarried = interpret(withCarried(16, 'Warm it'));
    expect(overCarried.brief.clauses).toHaveLength(16);
    expect(overCarried.brief.clauses.at(-1)).toMatchObject({ wording: 'Warm it', support: 'executable' });
    // A single request with nine distinct changes applies the fitting prefix and names what was left out.
    const nineDistinct = [
      'make it warmer', 'brighten it', 'add a little clarity', 'increase contrast',
      'boost vibrance', 'make it sharper', 'add film grain', 'add a vignette', 'blur it slightly',
    ];
    const partialOverBudget = interpret(request(nineDistinct.join(' and ')));
    expect(partialOverBudget.clauseBudgetExceeded).toBe(true);
    expect(partialOverBudget.appliedWordings).toEqual(nineDistinct.slice(0, 8));
    expect(partialOverBudget.overflowWordings).toEqual(['blur it slightly']);
    expect(partialOverBudget.graph.operations).toHaveLength(8);
    // R112: what this submission asked for is stated where that budget is spent, so it is bounded
    // by the budget itself — never by the brief's sixteen-clause list.
    expect(result.submittedClauseIds).toEqual([result.brief.clauses.at(-1)!.clauseId]);
    const full = interpret(withCarried(8, Array.from({ length: 8 }, (_, index) => `set exposure to ${index.toString()}`).join(' and ')));
    expect(full.brief.clauses).toHaveLength(16);
    expect(full.submittedClauseIds).toHaveLength(8);
    expect(full.submittedClauseIds.some(id => id.startsWith('carried-'))).toBe(false);
  });

  it('reads a stated submitted set only when it is whole, unique and within one submission', () => {
    // R112: the set is bounded at eight because it is stated where that budget is spent. A reader
    // that accepts more has stopped enforcing the bound it exists to carry, and one that accepts a
    // partly readable list reviews a subset nobody decided, so neither is trusted at all.
    const ids = Array.from({ length: 8 }, (_, index) => `intent-1-${index.toString()}`);
    expect(creativeAssignmentSubmittedClauseIdsV1({ submittedClauseIds: ids })).toEqual(ids);
    expect(creativeAssignmentSubmittedClauseIdsV1({ submittedClauseIds: [...ids, 'intent-1-8'] })).toBeNull();
    expect(creativeAssignmentSubmittedClauseIdsV1({ submittedClauseIds: [...ids.slice(0, 7), 7] })).toBeNull();
    expect(creativeAssignmentSubmittedClauseIdsV1({ submittedClauseIds: [ids[0]!, ids[0]!] })).toBeNull();
    for (const stated of [[], '', 'intent-1-0', null, undefined]) expect(creativeAssignmentSubmittedClauseIdsV1({ submittedClauseIds: stated })).toBeNull();
    expect(creativeAssignmentSubmittedClauseIdsV1(null)).toBeNull();
    expect(CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1).toBe(8);
  });

  it('states this submission\u2019s clauses without the executable ones carried in beside them', () => {
    // R112: a carried clause the workflow already executed is not unmet, so subtracting the
    // carried-*unmet* ids from the brief left it inside a subset it was never part of. The
    // interpretation that decided the subset states it instead.
    const first = interpret(request('Warm it'));
    expect(first.submittedClauseIds).toEqual(first.brief.clauses.map(clause => clause.clauseId));
    const second = interpret(steer(first, 'Make it sharper'));
    expect(second.brief.clauses.map(clause => clause.support)).toEqual(['executable', 'executable']);
    expect(second.submittedClauseIds).toEqual([second.brief.clauses[1]!.clauseId]);
    expect(second.submittedClauseIds).not.toContain(first.brief.clauses[0]!.clauseId);
  });

  it.each([
    ['Increase contrast', { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 150 }],
    ['Set brightness to -10%', { kind: 'brightness-contrast', brightnessPermille: -100, contrastPermille: 0 }],
    ['Boost vibrance', { kind: 'vibrance', vibrancePermille: 250, saturationPermille: 0 }],
    ['Reduce saturation', { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -150 }],
    ['Add clarity', { kind: 'clarity', amountPermille: 150, radiusPixels: 8 }],
    ['Blur the whole photo by 2 pixels', { kind: 'gaussian-blur', stdDevMilliPixels: 2000 }],
    ['Make it sharper', { kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 }],
  ])('applies qualified whole-photo wording: %s', (text, operation) => {
    const result = interpret(request(text as string));
    expect(result.brief.clauses[0]).toMatchObject({ operation, support: 'executable', assessment: 'unattempted' });
    expect(result.graph.operations).toMatchObject([operation]);
  });
  // ADR 0099: contrast and clarity reach ±100 % on the device; blur and sharpen keep their own units and ranges.
  it.each(['Set contrast to 101%', 'Blur it by 25 pixels', 'Set clarity to 101%', 'Sharpen it to 151%', 'Set blur to 10%'])('retains an out-of-range operation as unserved: %s', text => {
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
    // S1 is admitted only inside the streamed tier's own declared envelope. A source outside it —
    // here one edge past the declared maximum dimension — must not fall back onto the profile's 3 MP
    // resource qualification, which was measured on S0/S2/S3 evidence and bought S1 nothing.
    const streamed = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['whole-photo-seven-v1'].streamedTierQualification!;
    for (const source of [{ sourceTier: 'S1' as const, width: streamed.maximumDimension + 1, height: 1 },
      { sourceTier: 'S1' as const, width: streamed.maximumDimension, height: streamed.qualifiedPixels / streamed.maximumDimension + 1 }]) {
      expect(applyCreativeAssignmentOperationValuesV1({ ...input, attempt: { ...input.attempt, origin: 'model', source: { ...input.attempt.source, ...source } } }, [value], ['new'])).toEqual({ code: 'refused', reason: 'unsupported' });
    }
    // The tier carries the pointwise family only; a spatial operation on an S1 source is refused at
    // every size, because nothing above 3 MP was measured for its halo and seam behaviour.
    expect(applyCreativeAssignmentOperationValuesV1({ ...input, attempt: { ...input.attempt, origin: 'model', source: { ...input.attempt.source, sourceTier: 'S1',
      width: streamed.maximumDimension, height: streamed.qualifiedPixels / streamed.maximumDimension } } },
      [{ kind: 'clarity', amountPermille: 100, radiusPixels: 8 }], ['new'])).toEqual({ code: 'refused', reason: 'unsupported' });
  });
});

describe('explicit model intent interpretation', () => {
  function model(text: string) {
    const input = request(text);
    return { ...input, attempt: { ...input.attempt, origin: 'model' as const } };
  }
  function interpretModel(input: ReturnType<typeof model>) {
    const result = interpretCreativeAssignmentForModelV1(input);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') throw new Error(result.reason);
    return result;
  }
  it('makes the actual public qualitative request advisory without pre-applying a guessed native treatment', () => {
    const input = model('Make it warmer'), before = structuredClone(input), result = interpretModel(input);
    expect(result.brief.clauses).toMatchObject([{ wording: input.text, acceptanceMethod: 'semantic-advisory', support: 'executable', assessment: 'unattempted', operation: { kind: 'temperature' } }]);
    expect(result.graph).toEqual(input.graph); expect(input).toEqual(before);
    expect(interpretCreativeAssignmentForModelV1(request(input.text))).toEqual({ code: 'refused', reason: 'invalid-input' });
  });
  it('keeps explicit numeric instructions mechanical and unsupported requests visible without a warmth fallback', () => {
    const result = interpretModel(model('Set exposure to 0.5 EV and remove the wires and add a lens flare'));
    expect(result.brief.clauses.map(clause => [clause.acceptanceMethod, clause.support, clause.operation?.kind ?? null])).toEqual([
      ['mechanical', 'executable', 'exposure'], ['semantic-advisory', 'guided', null], ['semantic-advisory', 'unsupported', null],
    ]);
    expect(result.graph.operations).toHaveLength(0);
    expect(projectCreativeAssignmentCompletenessV1(result.brief, null)).toMatchObject({ status: 'unevaluated', clauses: [{ fulfilled: false }, { fulfilled: false, reason: 'guided' }, { fulfilled: false, reason: 'unsupported' }] });
    const target = interpretModel(model('Make the sky warmer'));
    expect(target.brief.clauses[0]).toMatchObject({ operation: null, support: 'needs-target' });
  });
  it('joins published strict proposals to the existing single semantic revision policy', async () => {
    const input = model('Make it warmer'), interpreted = interpretModel(input), clauseId = interpreted.brief.clauses[0]!.clauseId;
    const wire: CreativePartnerProviderRequestV1 = { version: 'creative-partner-provider-request-v1', requestId: 'request-1', purpose: 'proposal',
      attempt: structuredClone(input.attempt), provider: 'openai', model: 'model-1', scope: { kind: 'whole-photo' }, graphDigest: 'b'.repeat(64), frameId: null,
      context: null, text: input.text, clauses: [{ clauseId, text: input.text }], operations: ['temperature'],
      images: [{ partId: 'original-1', role: 'original', source: structuredClone(input.attempt.source), branchId: null, frameId: null, digest: 'c'.repeat(64), width: 9, height: 5, bytes: 100 }] };
    const reply = { version: 'creative-partner-proposal-v1', requestId: wire.requestId, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] }] };
    const proposal = parseCreativePartnerProviderProposalV1(reply, wire)!;
    expect(proposal).not.toBeNull();
    expect(parseCreativePartnerProviderProposalV1({ ...reply, candidates: [{ operations: [{ ...reply.candidates[0]!.operations[0], nativeId: 'invented' }] }] }, wire)).toBeNull();
    const graph = applyCreativeAssignmentOperationValuesV1({ ...input, ...interpreted }, proposal.candidates[0]!.operations, ['native-independent-temperature']);
    if ('code' in graph) throw new Error(graph.reason);
    const draft = await createCreativeAssignmentDraftV1({ assignmentId: input.attempt.assignmentId, branchId: 'candidate', parentBranchId: null, intentRevision: 1, graph });
    if (!draft) throw new Error('Expected canonical draft');
    const frame: CreativeAssignmentFrameV1 = { attempt: input.attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: 'after-1', renderGeneration: 1, quality: 'exact' };
    const binding = { attempt: input.attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId, renderGeneration: 1, quality: 'exact' as const, contextManifestDigest: null };
    const evidence: CreativeAssignmentEvidenceV1[] = [
      { evidenceId: 'native-1', binding, clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null },
      { evidenceId: 'review-1', binding: structuredClone(binding), clauseIds: [clauseId], channel: 'semantic', requestId: 'review-request', verdict: 'uncertain', inspectedPartIds: ['before-1', 'after-1'], observation: 'The treatment warms the photo, but the result may be stronger than requested.' },
    ];
    const policy = { currentAttempt: input.attempt, brief: interpreted.brief, candidates: [{ draft, frame, evidence }], incumbentBranchId: draft.branchId,
      allowance: { allowanceId: 'allowance', status: 'current' as const, requestsSpent: 2, requestsLimit: 6, modelAttemptsSpent: 1, modelAttemptsLimit: 3,
        automaticRevisionsSpent: 0, automaticRevisionsLimit: 1, activeMillisecondsSpent: 1000, activeMillisecondsLimit: 120000, expiresAt: 1800000 },
      now: 2000, decisionId: 'decision', stopReason: null, attemptedGraphDigests: [draft.graphDigest], reviewHistory: [], unchangedFromGraphDigest: null };
    expect(seekCreativeAssignmentRevisionV1(policy)).toMatchObject({ code: 'seek-revision', clauseId });
    expect(seekCreativeAssignmentRevisionV1({ ...policy, allowance: { ...policy.allowance, automaticRevisionsSpent: 1 } })).toEqual({ code: 'retain' });
    const revisionRequest = { ...wire, requestId: 'revision-request', purpose: 'revision' as const };
    const revision = parseCreativePartnerProviderProposalV1({ ...reply, requestId: revisionRequest.requestId, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: 100, tintPermille: 0 }] }] }, revisionRequest)!;
    const revised = applyCreativeAssignmentOperationValuesV1({ ...input, brief: interpreted.brief, graph }, revision.candidates[0]!.operations, ['new-slot']);
    expect(revised).toMatchObject({ operations: [{ instanceId: 'native-independent-temperature', temperaturePermille: 100 }] });
  });
});

describe('part-targeted regional phrasings and follow-ups', () => {
  it.each(['add a vignette to this area', 'make this area cinematic'])('recognises the on-device marked-area route for "%s"', text => {
    expect(canDraftCreativeAssignmentInRegionV1(text)).toBe(true);
  });

  it.each([
    ['sharpen the eyes', 'the eyes', [{ kind: 'sharpen', stdDevMilliPixels: 800, scalePermille: 900, thresholdPermille: 10 }]],
    ['unsharp mask the eyes', 'the eyes', [{ kind: 'sharpen', stdDevMilliPixels: 800, scalePermille: 900, thresholdPermille: 10 }]],
    ['whiten the teeth', 'the teeth', [
      { kind: 'exposure', exposureMilliEv: 240 },
      { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -350 },
    ]],
    ['soften the skin', 'the skin', [{ kind: 'gaussian-blur', stdDevMilliPixels: 1500 }]],
    ['smooth the skin', 'the skin', [
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: -80 },
      { kind: 'clarity', amountPermille: -200, radiusPixels: 8 },
    ]],
    // A blur in a marked area is sized to the photo, at least 6 px (areaLanguage.test.ts).
    ['blur the sign', 'the sign', [{ kind: 'gaussian-blur', stdDevMilliPixels: 6000 }]],
    ['brighten her face', 'her face', [{ kind: 'exposure', exposureMilliEv: 350 }]],
  ] as const)('asks for a region first and compiles "%s" inside the marked region', (text, expectedPart, expectedOps) => {
    expect(readCreativeAssignmentTargetPartV1(text)).toBe(expectedPart);
    expect(canDraftCreativeAssignmentInRegionV1(text)).toBe(true);

    const unmasked = interpret(request(text));
    expect(unmasked.graph.operations).toHaveLength(0);
    expect(unmasked.brief.clauses).toHaveLength(1);
    expect(unmasked.brief.clauses[0]!.support).toBe('needs-target');

    const region = creativeAssignmentRegionFixtureV1();
    const resubmitted = interpret({
      ...steer(unmasked, text),
      graph: { ...unmasked.graph, regions: [region] },
      scope: { kind: 'region', regionId: region.regionId },
    });
    expect(resubmitted.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(resubmitted.graph.operations).toMatchObject(
      expectedOps.map(op => ({ ...op, scope: { kind: 'region', regionId: region.regionId } })),
    );
  });

  it('steers regional drafts with "more", "a bit less", and "also brighten them"', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const base = request('sharpen the eyes');
    const first = interpret({
      ...base,
      graph: { ...base.graph, regions: [region] },
      scope: { kind: 'region', regionId: region.regionId },
    });
    expect(first.graph.operations).toMatchObject([
      { kind: 'sharpen', scalePermille: 900, scope: { kind: 'region', regionId: region.regionId } },
    ]);

    const more = interpret({
      ...steer(first, 'more'),
      conversation: {
        lastChange: { before: { ...base.graph, regions: [region] }, after: first.graph, wordings: ['sharpen the eyes'] },
        lastStep: { before: { ...base.graph, regions: [region] }, after: first.graph },
      },
    });
    expect(more.graph.operations).toMatchObject([
      { kind: 'sharpen', scalePermille: 1350, scope: { kind: 'region', regionId: region.regionId } },
    ]);

    const less = interpret({
      ...steer(more, 'a bit less'),
      attempt: { ...base.attempt, intentRevision: 3 },
      brief: { ...more.brief, intentRevision: 3 },
      conversation: {
        lastChange: { before: { ...base.graph, regions: [region] }, after: first.graph, wordings: ['sharpen the eyes'] },
        lastStep: { before: first.graph, after: more.graph },
      },
    });
    expect(less.graph.operations).toMatchObject([
      { kind: 'sharpen', scalePermille: 1200, scope: { kind: 'region', regionId: region.regionId } },
    ]);

    const brightened = interpret({
      ...steer(less, 'also brighten them'),
      attempt: { ...base.attempt, intentRevision: 4 },
      brief: { ...less.brief, intentRevision: 4 },
      conversation: {
        lastChange: { before: { ...base.graph, regions: [region] }, after: first.graph, wordings: ['sharpen the eyes'] },
        lastStep: { before: more.graph, after: less.graph },
      },
    });
    expect(brightened.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(brightened.graph.operations).toMatchObject([
      { kind: 'exposure', exposureMilliEv: 350, scope: { kind: 'region', regionId: region.regionId } },
      { kind: 'sharpen', scalePermille: 1200, scope: { kind: 'region', regionId: region.regionId } },
    ]);
  });

  it('does not offer a regional drag for destructive or unsupported requests', () => {
    expect(canDraftCreativeAssignmentInRegionV1('remove the sign')).toBe(false);
    expect(canDraftCreativeAssignmentInRegionV1('keep the skin unchanged')).toBe(false);
    expect(canDraftCreativeAssignmentInRegionV1('her dress bluer')).toBe(false);
  });
});

// say-yes: the walk's ordinary requests each reach a draft with nothing for the person to confirm first.
describe('ordinary shop requests draft at once', () => {
  const sized = (text: string, subjectBounds: { x: number; y: number; width: number; height: number } | null) => {
    const input = request(text);
    return { ...input, attempt: { ...input.attempt, source: { ...input.attempt.source, width: 1200, height: 900 } }, subjectBounds };
  };
  it.each(['crop to the product', 'tighten on the product', 'square crop around the product'])(
    '%s compiles to one executable crop on the product', text => {
      const result = interpret(sized(text, { x: 400, y: 200, width: 300, height: 400 }));
      expect(result.graph.operations.map(op => op.kind)).toEqual(['crop']);
      expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
      const crop = result.graph.operations[0]!;
      if (crop.kind !== 'crop') throw new Error('crop');
      // The product stays whole inside the kept frame.
      expect(crop.leftPixels).toBeLessThanOrEqual(400);
      expect(1200 - crop.rightPixels).toBeGreaterThanOrEqual(700);
      expect(crop.topPixels).toBeLessThanOrEqual(200);
      expect(900 - crop.bottomPixels).toBeGreaterThanOrEqual(600);
    },
  );
  it('centre the product is the project look\'s product framing, read for the subject matte with no question', () => {
    expect(readSubjectBackgroundRequest('centre the product', 'local')).toEqual([
      { target: 'subject', operations: [{ kind: 'frame-subject', marginPermille: 75, square: 0 }] },
    ]);
  });
  it('crops in from the centre when the product could not be measured, still as a draft', () => {
    const result = interpret(sized('crop to the product', null));
    expect(result.graph.operations.map(op => op.kind)).toEqual(['crop']);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
  });
  it.each(['remove the background', 'make the background white', 'blur the background'])(
    '%s compiles to an executable background draft with no area question left', text => {
      const attempt = creativeAssignmentAttemptFixtureV1(), region = creativeAssignmentRegionFixtureV1();
      const result = interpretSubjectBackgroundRequestV1({ attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
        currentDraft: null, scope: { kind: 'whole-photo' }, text,
        subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region])! }, [{ target: 'background', region }]);
      expect(result.code).toBe('interpreted');
      if (result.code !== 'interpreted') return;
      expect(result.graph.operations).toHaveLength(1);
      expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
    },
  );
});

// Requests the way people type them. Each row names the whole-photo steps a right reading makes ('' = none:
// the request needs a marked part or cannot run on the device). `kind.field>0` / `<0` also pins the direction, because
// a reading the wrong way round ("to dark" made darker, "a bit blurry" blurred) is worse than no reading.
describe('everyday wording', () => {
  it.each([
    ['brighter please', 'exposure.exposureMilliEv>0'], ['to dark', 'exposure.exposureMilliEv>0'], ['its overexposed', 'exposure.exposureMilliEv<0'],
    ['a little darker please', 'exposure.exposureMilliEv<0'], ['too yellow inside', 'temperature.temperaturePermille<0'],
    ['fix the yellow light', 'temperature.temperaturePermille<0'], ['too cold', 'temperature.temperaturePermille>0'],
    ['hi! can u make it warmer', 'temperature.temperaturePermille>0'], ['warmmer pls', 'temperature.temperaturePermille>0'],
    ['make it pop', 'brightness-contrast vibrance'], ['contrastier', 'brightness-contrast.contrastPermille>0'],
    ['not so contrasty', 'brightness-contrast.contrastPermille<0'], ['colours look dull', 'vibrance.vibrancePermille>0'],
    ['colours are too much', 'vibrance.saturationPermille<0'], ['make it moer vibrant', 'vibrance.vibrancePermille>0'],
    ['b&w please', 'vibrance.saturationPermille<0'], ['make it a warm sepia', 'sepia'], ['old photo look', 'brightness-contrast temperature vibrance'],
    ['dark corners', 'vignette'], ['show more detail in the dark bits', 'shadows-highlights.shadowsPermille>0'],
    ['a bit blurry', 'sharpen'], ['a bit blurry, can you fix', 'sharpen'], ['less noisy', 'denoise'], ['too grainy', 'denoise'],
    ['more detail', 'clarity'], ['more vivid greens', 'color-range'], ['make the sky bluer', 'color-range'],
    ['crop to square', 'crop'], ['make it 4:5', 'crop'], ['add film grain', 'film-grain'],
    ['sunset vibe', 'exposure temperature vibrance'], ['make it brigther and sharpr', 'exposure sharpen'],
    ['cooler and darker', 'temperature exposure'], ['black and white with grain', 'vibrance film-grain'],
    ['make her hair less red', ''], ['get rid of the red eyes', ''], ['remove the person in the back', ''], ['blur the background', ''],
    ["don't make it darker", ''], ['make his shirt blue', ''],
    // Each of these once read wrong or not at all: a typo before the everyday words, a limit read as a second wish,
    // an "and" added after the split, a bare "soft" read as a focus complaint.
    ['a bit blury', 'sharpen'], ['to brigth', 'exposure.exposureMilliEv<0'], ['too yelow inside', 'temperature.temperaturePermille<0'],
    ['high contrast black and white', 'brightness-contrast.contrastPermille>0 vibrance.saturationPermille<0'],
    ['high-contrast b&w', 'brightness-contrast.contrastPermille>0 vibrance.saturationPermille<0'],
    ['more contrast less saturation', 'brightness-contrast.contrastPermille>0 vibrance.saturationPermille<0'],
    ['brighter but not too warm', 'exposure.exposureMilliEv>0'], ['warmer but not too bright', 'temperature.temperaturePermille>0'],
    ['make it warmer, not too orange', 'temperature.temperaturePermille>0'], ['too much noise', 'denoise'],
    ['underexposed, fix it', 'exposure.exposureMilliEv>0'],
    ['soft, please', 'brightness-contrast.contrastPermille<0 clarity.amountPermille<0'], ['square for insta', 'crop'],
    ['more detail please', 'clarity'], ['get rid of the noise', 'denoise'],
    // Wishes that share words with a complaint: grain asked for, dark corners to be rid of, light rather than a lamp.
    ['i want lots of grain', 'film-grain'], ['there is a lot of grain', 'denoise'], ['less dark corners', 'vignette.vignettePermille>0'],
    ['add dark corners', 'vignette.vignettePermille<0'], ['a bit more light', 'exposure.exposureMilliEv>0'],
    ['more light less contrast', 'exposure.exposureMilliEv>0 brightness-contrast.contrastPermille<0'], ['high contrast', 'brightness-contrast.contrastPermille>0'],
  ] as const)('%s', (text, expected) => {
    const result = interpretCreativeAssignmentLocallyV1(request(text));
    const ops = result.code === 'interpreted' ? result.graph.operations.filter(op => op.scope.kind === 'whole-photo') : [];
    const wanted = expected ? expected.split(' ') : [];
    expect(ops.map(op => op.kind).sort()).toEqual(wanted.map(item => item.split('.')[0]!).sort());
    for (const item of wanted) {
      const signed = /^([\w-]+)\.(\w+)([<>])0$/u.exec(item);
      if (!signed) continue;
      const value = Number((ops.find(op => op.kind === signed[1]) as unknown as Record<string, number>)[signed[2]!]);
      expect(signed[3] === '>' ? value > 0 : value < 0).toBe(true);
    }
  });

  // Readings the table cannot hold: a marked area, the geometry readers, a part left out, and the answer to a
  // request no area can serve, which must not send the person to mark one.
  it('reaches the readers that read a request whole', () => {
    expect(canDraftCreativeAssignmentInRegionV1('cut out the product to a new layer')).toBe(true);
    expect(readStraightenIntentV1('its crooked')).toEqual({ kind: 'auto' });
    expect(readCreativeAssignmentCompoundStepsV1('a bit brighter but keep the sky').exclusion?.target).toBe('non-sky');
    for (const wording of ['get rid of the red eyes', 'make me smile', 'swap the sky for a sunset', 'can you add snow', 'put it on a marble table']) {
      const interpreted = interpretCreativeAssignmentLocallyV1(request(wording));
      expect(interpreted.code === 'interpreted' && interpreted.brief.clauses.every(c => c.support !== 'needs-target')).toBe(true);
      expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording }])).not.toMatchObject({ reason: 'needs-area' });
    }
    expect(describeNearestOnDeviceV1('put it on a marble table')).toMatch(/^A new scene/u);
    for (const wording of ['put it in a frame', 'put it on a plain white background', 'put it in the middle']) expect(describeNearestOnDeviceV1(wording)).toBeNull();
  });

  it('handles everyday phrases, typos, selective color, follow-ups, and refusals', () => {
    const selective = interpret(request('black and white but keep the red'));
    const redRange = selective.graph.operations.find(op => op.kind === 'color-range');
    expect(redRange?.kind === 'color-range' && redRange.redsSaturationPermille === 0 && redRange.bluesSaturationPermille === -1000).toBe(true);
    // Switching selective color in a follow-up resets the newly kept range to 0 instead of turning everything grayscale.
    const switched = interpret(steer(selective, 'black and white but keep the blue'));
    const blueRange = switched.graph.operations.find(op => op.kind === 'color-range');
    expect(blueRange?.kind === 'color-range' && blueRange.bluesSaturationPermille === 0 && blueRange.redsSaturationPermille === -1000).toBe(true);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'black and white but keep the blue', before: selective.graph, after: switched.graph })?.text).toBe('Black and white with blues kept');
    // Bare "keep the <color>" never turns an unrelated request black-and-white, and compound selective color keeps its color.
    const keepBlue = interpret(request('warmer, keep the blue'));
    expect(keepBlue.graph.operations.some(op => op.kind === 'color-range')).toBe(false);
    const compound = interpret(request('warmer and black and white but keep the red'));
    const compoundRange = compound.graph.operations.find(op => op.kind === 'color-range');
    expect(compound.graph.operations.some(op => op.kind === 'temperature')).toBe(true);
    expect(compound.graph.operations.some(op => op.kind === 'vibrance' && op.saturationPermille <= -900)).toBe(false);
    expect(compoundRange?.kind === 'color-range' && compoundRange.redsSaturationPermille === 0 && compoundRange.bluesSaturationPermille === -1000).toBe(true);
    const bwTypo = interpret(request('blak and white'));
    expect(bwTypo.graph.operations.some(op => op.kind === 'vibrance' && op.saturationPermille <= -950)).toBe(true);
    const vintage = interpret(request('vintage film look'));
    expect(vintage.graph.operations.length).toBeGreaterThan(0);
    expect(readStraightenIntentV1('straghten')).toEqual({ kind: 'auto' });
    expect(readSubjectBackgroundRequest('blur behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
    expect(readSubjectBackgroundRequest('blurr behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
    expect(readEverydayAskWordsV1('blur behind the car')).toBe('blur behind the car');
    expect(readSubjectBackgroundRequest('darker background', 'local')?.[0]?.operations[0]?.kind).toBe('exposure');
    expect(creativeAssignmentFollowUpV1('drop it')?.kind).toBe('undo');
    // A bare "no" may answer an offer, so it never takes back a kept edit.
    expect(creativeAssignmentFollowUpV1('no')).toBeNull();
    expect(creativeAssignmentFollowUpV1('discard')?.kind).toBe('reset');
    expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: 'bigger', support: 'unsupported' }], conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestSize);
    expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: 'make it bigger', support: 'unsupported', scope: { kind: 'region', regionId: 'r1' } }], conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestMoveResize);
    expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: 'take the person out', support: 'unsupported' }], conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
    expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: 'a word on it', support: 'unsupported' }], conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame);
    expect(isNearestToolReplyV1(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame)).toBe(true);
    expect(describeNearestOnDeviceV1('change her outfit to a winter coat')).toMatch(/image engine/u);
    expect(describeNearestOnDeviceV1('change her shirt to blue')).toBeNull();
    expect(describeNearestOnDeviceV1('change the jacket to dark red')).toBeNull();
    expect(interpret(request('change her shirt to blue')).brief.clauses[0]?.support).toBe('needs-target');
  });
});
