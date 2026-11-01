import { describe, expect, it } from 'vitest';
import { parseGeneralImageMethodLearningObservations, parseGeneralImageMethodLearningProjection, projectGeneralImageMethodLearning, retainGeneralImageMethodLearningObservation, type GeneralImageMethodLearningObservation } from './methodLearning';

const binding = { methodId: 'method', contentDigest: 'a'.repeat(64) };
const observation: GeneralImageMethodLearningObservation = {
  ...binding, outcome: 'failed-here', reason: 'critic-rejected', reviewBasis: 'expert', summary: 'LOCAL_PRIVATE_CRITIC_SENTINEL',
  conditions: { artifactKind: 'python', referenceCount: 1, targetMode: 'region', protectedArea: true },
};

describe('advisory exact-version method learning', () => {
  it('accepts immutable detached local observations only for an exact method version', () => {
    const parsed = parseGeneralImageMethodLearningObservations([observation], binding)!;
    expect(parsed).toEqual([observation]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed[0])).toBe(true);
    expect(Object.isFrozen(parsed[0]!.conditions)).toBe(true);
    expect(parsed[0]!.conditions).not.toBe(observation.conditions);
    expect(parseGeneralImageMethodLearningObservations([observation], { ...binding, contentDigest: 'b'.repeat(64) })).toBeNull();
    expect(parseGeneralImageMethodLearningObservations([observation], { ...binding, methodId: 'other' })).toBeNull();
  });

  it('bounds local text and rejects hidden authority, sparse arrays and executable getters', () => {
    expect(parseGeneralImageMethodLearningObservations([{ ...observation, summary: 'x'.repeat(400) }], binding)).not.toBeNull();
    expect(parseGeneralImageMethodLearningObservations([{ ...observation, summary: 'x'.repeat(401) }], binding)).toBeNull();
    for (const extra of [{ qualification: {} }, { scopeFingerprint: 'private' }, { receipt: {} }, { sourceDigest: 'b'.repeat(64) }]) {
      expect(parseGeneralImageMethodLearningObservations([{ ...observation, ...extra }], binding)).toBeNull();
    }
    expect(parseGeneralImageMethodLearningObservations(new Array(1), binding)).toBeNull();
    const hostile = Object.defineProperty({ ...observation }, 'summary', { get() { throw new Error('must not execute'); }, enumerable: true });
    expect(parseGeneralImageMethodLearningObservations([hostile], binding)).toBeNull();
  });

  it('retains only four newest observations without mutating existing entries', () => {
    const previous = Array.from({ length: 4 }, (_, index) => ({ ...observation, summary: `${index}` }));
    expect(parseGeneralImageMethodLearningObservations([...previous, observation], binding)).toBeNull();
    const next = retainGeneralImageMethodLearningObservation(previous, observation, binding)!;
    expect(next.map(item => item.summary)).toEqual(['1', '2', '3', observation.summary]);
    expect(previous.map(item => item.summary)).toEqual(['0', '1', '2', '3']);
    expect(retainGeneralImageMethodLearningObservation(previous, { ...observation, contentDigest: 'b'.repeat(64) }, binding)).toBeNull();
  });

  it('projects only structural facts and outcome codes without local text or proof authority', () => {
    const projected = projectGeneralImageMethodLearning([{ ...binding, observations: [observation] }]);
    expect(projected[0]).toEqual({ ...binding, outcome: observation.outcome, reason: observation.reason, reviewBasis: observation.reviewBasis, conditions: observation.conditions });
    expect(JSON.stringify(projected)).not.toContain('LOCAL_PRIVATE_CRITIC_SENTINEL');
    expect(projected[0]).not.toHaveProperty('summary');
    expect(projected[0]).not.toHaveProperty('qualification');
    expect(parseGeneralImageMethodLearningProjection(projected, [binding])).toEqual(projected);
    expect(parseGeneralImageMethodLearningProjection(projected, [])).toBeNull();
    expect(parseGeneralImageMethodLearningProjection([observation], [binding])).toBeNull();
    expect(projectGeneralImageMethodLearning([{ ...binding, contentDigest: 'b'.repeat(64), observations: [observation] }])).toEqual([]);
  });
});
