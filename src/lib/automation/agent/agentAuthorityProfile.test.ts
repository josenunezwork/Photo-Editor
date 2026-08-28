import { describe, expect, it } from 'vitest';
import { AGENT_AUTHORITY_PROFILES, hasExactDataKeys, isDenseDataArray, parseAgentAuthorityProfile, readDenseDataArray } from './agentAuthorityProfile';

describe('agent authority profile boundary', () => {
  const wire = { version: 'agent-authority-profile-v1', id: 'interactive-s' };
  it.each([
    ['accepts exact', wire, true], ['rejects unknown id', { ...wire, id: 'unknown' }, false], ['rejects extra', { ...wire, extra: true }, false],
    ['rejects inherited id', Object.assign(Object.create({ id: 'interactive-s' }), { version: wire.version }), false], ['rejects null prototype', Object.assign(Object.create(null), wire), false],
    ['rejects symbol', Object.assign({ ...wire }, { [Symbol('x')]: 1 }), false],
    ['rejects accessor', Object.defineProperty({ version: wire.version }, 'id', { enumerable: true, get: () => 'interactive-s' }), false],
    ['rejects hidden own property', Object.defineProperty({ ...wire }, 'hidden', { value: 1 }), false],
    ['rejects proxy', new Proxy(wire, { getOwnPropertyDescriptor: () => { throw new Error('no reads'); } }), false],
    ['rejects a prototype-trap proxy', new Proxy(wire, { getPrototypeOf: () => { throw new Error('no prototype'); } }), false],
  ])('%s', (_name, value, accepted) => expect(parseAgentAuthorityProfile(value)).toSatisfy(result => accepted ? result !== null : result === null));

  it('does not consult Object.prototype names and exposes frozen exact limits', () => {
    expect(parseAgentAuthorityProfile({ version: 'agent-authority-profile-v1', id: 'toString' })).toBeNull();
    const profile = parseAgentAuthorityProfile(wire)!;
    expect(profile).toBe(AGENT_AUTHORITY_PROFILES['interactive-s']);
    expect(profile.id).toBe('interactive-s'); if (profile.id === 'interactive-s') expect(profile.maxTurns).toBe(20); expect(Object.isFrozen(profile)).toBe(true); expect(Object.isFrozen(AGENT_AUTHORITY_PROFILES)).toBe(true);
  });

  it('ADR 0060: project-l stays byte-identical and project-review-l is additive with interactive-scale ceilings', () => {
    expect(AGENT_AUTHORITY_PROFILES['project-l']).toEqual({
      version: 'agent-authority-profile-v1', id: 'project-l', surface: 'project-batch',
      maxTargets: 1000, maxMutationsPerTarget: 16, maxMilestoneTargets: 25, proofRule: 'canary-target-milestones',
    });
    const reviewProfile = parseAgentAuthorityProfile({ version: 'agent-authority-profile-v1', id: 'project-review-l' });
    expect(reviewProfile).toEqual({
      version: 'agent-authority-profile-v1', id: 'project-review-l', surface: 'agent-run',
      maxTargets: 24, maxMutationsPerTarget: 4, proofRule: 'each-target-review',
    });
    expect(reviewProfile?.proofRule).not.toBe('canary-target-milestones');
  });
  it('uses own descriptor values rather than a proxy get trap', () => {
    const hostile = new Proxy(wire, { get: () => { throw new Error('parser must not read properties'); } });
    expect(parseAgentAuthorityProfile(hostile)?.id).toBe('interactive-s');
  });
  it('accepts only dense ordinary data arrays', () => {
    // eslint-disable-next-line no-sparse-arrays -- the hole IS the subject under test: the reader rejects a missing own index, and `[undefined, 2]` is dense and would pass.
    expect(isDenseDataArray([1, 2], 2)).toBe(true); expect(isDenseDataArray([, 2], 2)).toBe(false);
    expect(isDenseDataArray(Object.assign([1], { x: 2 }), 2)).toBe(false); expect(hasExactDataKeys(wire, ['version', 'id'])).toBe(true);
  });
  it('copies dense descriptor values without invoking a poisoned numeric Array prototype setter', () => {
    const input = ['descriptor value'];
    const original = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    let setterCalls = 0;
    let copied: unknown[] | null = null;
    let parsed: ReturnType<typeof parseAgentAuthorityProfile> = null;
    try {
      Object.defineProperty(Array.prototype, '0', { configurable: true, set: () => { setterCalls += 1; } });
      copied = readDenseDataArray(input, 1);
      parsed = parseAgentAuthorityProfile(wire);
    } finally {
      if (original) Object.defineProperty(Array.prototype, '0', original);
      else delete (Array.prototype as unknown as Record<string, unknown>)['0'];
    }
    expect(setterCalls).toBe(0);
    expect(copied).toEqual(['descriptor value']);
    expect(parsed?.id).toBe('interactive-s');
  });
});
