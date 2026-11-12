import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { describe, expect, it } from 'vitest';
import { parseStoredGeneralImageMethodQualification, GENERAL_IMAGE_QUALIFICATION_SCHEMA, digestGeneralImageMethodQualificationScope, matchesGeneralImageMethodQualification, issueGeneralImageMethodQualification, isIssuedGeneralImageMethodQualification, parseGeneralImageMethodQualification, parseGeneralImageMethodQualificationScope, sameGeneralImageMethodQualification } from './methodQualification';
import { parseGeneralImageRouting } from './modelRouting';

const scope = { goal: 'Recolor the truck', visualRequirements: [{ id: 'req-1', text: 'Truck is blue' }, { id: 'req-2', text: 'Windows remain visible' }] };
const receipt = { taskId: 'task-1', intentEpoch: 2, policyId: 'a'.repeat(64), route: 'expert-critic', model: 'sol-latest', reservedMicros: 4000, usage: null };
const base = { schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: 'b'.repeat(64), serviceContextDigest: null, scopeDigest: 'c'.repeat(64), sourceDigest: 'd'.repeat(64), candidateDigest: 'e'.repeat(64) };

describe('method qualification contracts', () => {
  it('binds optional preparation to the qualified source and method without replacing expert review', () => {
    const preparation = { methodContentDigest: base.methodContentDigest, originalInvocationDigest: '1'.repeat(64), resolvedInvocationDigest: '2'.repeat(64), sourceDigest: base.sourceDigest,
      sourceSha256: base.sourceDigest, protectionDigest: null, effectiveMaskSha256: '3'.repeat(64), model: { modelId: 'sam', checkpointSha256: '4'.repeat(64), executionRevision: 'sam-text-v1' }, completedOperations: 1 };
    const qualified = { ...base, basis: 'expert', expertReceipt: receipt, preparation };
    expect(parseGeneralImageMethodQualification(qualified)?.preparation).toEqual(preparation);
    expect(parseGeneralImageMethodQualification({ ...qualified, preparation: { ...preparation, sourceDigest: '5'.repeat(64) } })).toBeNull();
    expect(parseGeneralImageMethodQualification({ ...qualified, preparation: { ...preparation, methodContentDigest: '5'.repeat(64) } })).toBeNull();
    expect(parseGeneralImageMethodQualification({ ...qualified, expertReceipt: { ...receipt, route: 'critic' } })).toBeNull();
    expect(matchesGeneralImageMethodQualification(qualified, { methodContentDigest: base.methodContentDigest, serviceContextDigest: null, scopeDigest: base.scopeDigest, preparation })).toBe(true);
    expect(matchesGeneralImageMethodQualification(qualified, { methodContentDigest: base.methodContentDigest, serviceContextDigest: null, scopeDigest: base.scopeDigest, preparation: { ...preparation, effectiveMaskSha256: '6'.repeat(64) } })).toBe(false);
  });
  it('binds the canonical visible goal and requirement text while refusing process identifiers', async () => {
    const first = await digestGeneralImageMethodQualificationScope(scope);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(await digestGeneralImageMethodQualificationScope({ ...scope, userDirections: [] })).toBe(first);
    const directed = await digestGeneralImageMethodQualificationScope({ ...scope, userDirections: ['Preserve shadows', 'Keep windows visible'] });
    expect(directed).not.toBe(first);
    expect(await digestGeneralImageMethodQualificationScope({ ...scope, userDirections: ['Keep windows visible', 'Preserve shadows'] })).not.toBe(directed);
    expect(parseGeneralImageMethodQualificationScope({ ...scope, userDirections: Array(33).fill('x') })).toBeNull();
    expect(parseGeneralImageMethodQualificationScope({ ...scope, userDirections: ['x'.repeat(8065)] })).toBeNull();
    expect(parseGeneralImageMethodQualificationScope({ ...scope, userDirections: ['x'.repeat(8064)] })).not.toBeNull();
    await expect(digestGeneralImageMethodQualificationScope({ ...scope, userDirections: Array(32).fill('\u0001'.repeat(8064)) })).resolves.toMatch(/^[a-f0-9]{64}$/);
    expect(await digestGeneralImageMethodQualificationScope({ ...scope, goal: 'Recolor the car' })).not.toBe(first);
    expect(await digestGeneralImageMethodQualificationScope({ ...scope, visualRequirements: [...scope.visualRequirements].reverse() })).not.toBe(first);
    expect(parseGeneralImageMethodQualificationScope({ ...scope, visualRequirements: [{ id: 'method-req-1', text: 'Test method' }] })).toBeNull();
    expect(parseGeneralImageMethodQualificationScope({ ...scope, visualRequirements: [scope.visualRequirements[0], scope.visualRequirements[0]] })).toBeNull();
    expect(parseGeneralImageMethodQualificationScope({ ...scope, methodCode: 'private' })).toBeNull();
  });
  it('keeps expert receipts and human acceptance separate and closes the record', () => {
    const expert = { ...base, basis: 'expert', expertReceipt: receipt };
    const human = { ...base, basis: 'human', expertReceipt: null };
    expect(parseGeneralImageMethodQualification(expert)).toEqual(expert);
    expect(parseGeneralImageMethodQualification(human)).toEqual(human);
    expect(parseGeneralImageMethodQualification({ ...expert, expertReceipt: { ...receipt, route: 'critic' } })).toBeNull();
    expect(parseGeneralImageMethodQualification({ ...human, expertReceipt: receipt })).toBeNull();
    expect(parseGeneralImageMethodQualification({ ...expert, selfCertified: true })).toBeNull();
    expect(matchesGeneralImageMethodQualification(expert, { methodContentDigest: base.methodContentDigest, serviceContextDigest: null, scopeDigest: base.scopeDigest })).toBe(true);
    expect(matchesGeneralImageMethodQualification(expert, { methodContentDigest: base.methodContentDigest, serviceContextDigest: 'f'.repeat(64), scopeDigest: base.scopeDigest })).toBe(false);
    expect(sameGeneralImageMethodQualification(expert, { ...expert, candidateDigest: 'f'.repeat(64) })).toBe(false);
  });
  it('issues immutable same-object provenance instead of accepting copies', () => {
    const input = { ...base, basis: 'expert', expertReceipt: { ...receipt, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
    const issued = issueGeneralImageMethodQualification(input);
    expect(issued).not.toBeNull();
    expect(isIssuedGeneralImageMethodQualification(issued)).toBe(true);
    expect(isIssuedGeneralImageMethodQualification({ ...issued })).toBe(false);
    expect(Object.isFrozen(issued)).toBe(true);
    expect(Object.isFrozen(issued?.expertReceipt)).toBe(true);
    expect(Object.isFrozen(issued?.expertReceipt?.usage)).toBe(true);
    expect(issueGeneralImageMethodQualification({ ...input, basis: 'human' })).toBeNull();
  });
  it('admits qualification and canary routing only to the expert critic', () => {
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'method-qualification' })).not.toBeNull();
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'collection-canary' })).not.toBeNull();
    expect(parseGeneralImageRouting({ route: 'critic', reason: 'collection-canary' })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'repair', reason: 'method-qualification' })).toBeNull();
  });
});


describe('V5 support-set qualification compatibility', () => {
  it('admits the worst legal complete proof only with the separate actual capability', async () => {
    const fixture = await createGeneralImageSupportSetFixture([2, 2, 2]);
    expect(parseStoredGeneralImageMethodQualification(fixture.qualification)).not.toBeNull();
    expect(parseGeneralImageMethodQualification(fixture.qualification)).toBeNull();
    const issued = issueGeneralImageMethodQualification(fixture.qualification, undefined, fixture.capability);
    expect(issued).not.toBeNull(); expect(isIssuedGeneralImageMethodQualification(issued)).toBe(true);
    expect(isIssuedGeneralImageMethodQualification({ ...issued })).toBe(false);
    expect(parseGeneralImageMethodQualification(fixture.qualification, undefined, { ...fixture.capability, ready: false })).toBeNull();
    expect(sameGeneralImageMethodQualification(fixture.qualification, structuredClone(fixture.qualification), undefined, fixture.capability)).toBe(true);
  });
});
