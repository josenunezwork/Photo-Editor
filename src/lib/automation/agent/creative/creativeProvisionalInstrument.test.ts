import { describe, expect, it } from 'vitest';
import { parseCreativeProvisionalInstrumentV1 } from './creativeProvisionalInstrument';
import { correctionCandidateFixture } from './creativeSessionTestFixtures';
import type { CreativeProvisionalInstrumentV1 } from './creativeSessionTypes';

function fixture(): CreativeProvisionalInstrumentV1 {
  const candidate = correctionCandidateFixture();
  return { parentCandidate: candidate.identity, parentRecipeDigest: candidate.recipeDigest,
    intent: { kind: 'light-balance', semanticEditId: 'edit-1', parentCandidateId: 'candidate-1', referenceCandidateId: 'candidate-1', regionAcceptanceId: 'region-1', target: 'both-regions', balanceMillistops: 200, liftMillistops: 100 },
    temperaturePermille: 180,
    ownership: { baseLayerId: 'base-1', baseEffectId: 'base-effect', correctionLayerId: 'correction-1', correctionEffectId: 'correction-effect' },
    insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside', inheritedEffectIds: ['inherited'],
  };
}
describe('closed provisional instrument parent descriptor', () => {
  it('detaches exact parent identity, coordinates and owned slots without minting authority', () => {
    const input = fixture(), parsed = parseCreativeProvisionalInstrumentV1(input)!;
    expect(parsed).toEqual(input); expect(Object.isFrozen(parsed.inheritedEffectIds)).toBe(true);
    Object.assign(input.parentCandidate.source, { revision: 999 });
    Object.assign(input.intent, { balanceMillistops: 999 });
    expect(parsed.parentCandidate.source.revision).toBe(1); expect(parsed.intent.balanceMillistops).toBe(200);
    expect('token' in parsed).toBe(false);
  });
  it('allows an intervening warmth candidate to retain the original explicit instrument coordinates', () => {
    const input = fixture();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, parentCandidate: { ...input.parentCandidate, candidateId: 'candidate-3', parentCandidateId: 'candidate-2', sequence: 3, intentRevision: 3 } })).not.toBeNull();
  });
  it('rejects authority-shaped extras, mismatched reference, reused slots and invalid coordinates', () => {
    const input = fixture();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, parentPreviewDocument: {} })).toBeNull();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, parentCandidate: { ...input.parentCandidate, referenceCandidateId: 'foreign' } })).toBeNull();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, outsideExposureEffectId: input.insideExposureEffectId })).toBeNull();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, intent: { ...input.intent, balanceMillistops: 1001 } })).toBeNull();
    expect(parseCreativeProvisionalInstrumentV1({ ...input, parentCandidate: { ...input.parentCandidate, sequence: 0 } })).toBeNull();
  });
  it('refuses sparse and accessor-bearing inherited arrays without invoking accessors', () => {
    let calls = 0;
    const ids: string[] = [];
    Object.defineProperty(ids, '0', { get() { calls++; return 'effect'; }, enumerable: true });
    expect(parseCreativeProvisionalInstrumentV1({ ...fixture(), inheritedEffectIds: ids })).toBeNull();
    expect(calls).toBe(0);
    expect(parseCreativeProvisionalInstrumentV1({ ...fixture(), inheritedEffectIds: new Array<string>(1) })).toBeNull();
  });
});
