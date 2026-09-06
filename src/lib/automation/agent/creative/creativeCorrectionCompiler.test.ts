import { describe, expect, it } from 'vitest';
import { compileCreativeCorrectionIntentV1, compileCreativeInitialIntentV1 } from './creativeCorrectionCompiler';
import { correctionIntentFixture, initialCandidateFixture, ownershipFixture, regionFixture, sourceFixture } from './creativeSessionTestFixtures';

const context = () => ({ parent: initialCandidateFixture(), ownership: ownershipFixture(), region: regionFixture(), source: sourceFixture() });
describe('creative phrase and ownership compiler', () => {
  it('recognizes only closed initial warmth requests and never guesses arbitrary goals', () => {
    expect(compileCreativeInitialIntentV1('Make this feel like the end of a summer evening.')).toEqual({ code: 'compiled', request: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
    expect(compileCreativeInitialIntentV1('Remove the person and upload it')).toEqual({ code: 'refused', reason: 'unsupported-intent' });
  });
  it('produces a phrase token without deciding a numerical value', () => {
    const result = compileCreativeCorrectionIntentV1('Less here, keep outside', context());
    expect(result).toMatchObject({ code: 'compiled', request: { kind: 'correction-phrase', direction: 'less', parentCandidateId: 'candidate-1', regionAcceptanceId: 'region-1' } });
    if (result.code === 'compiled') expect(result.request).not.toHaveProperty('temperaturePermille');
  });
  it('carries absolute user values unchanged and rejects stale target bindings', () => {
    expect(compileCreativeCorrectionIntentV1(correctionIntentFixture(), context())).toEqual({ code: 'compiled', request: correctionIntentFixture() });
    for (const [field, reason] of [['parentCandidateId', 'stale-candidate'], ['referenceCandidateId', 'stale-reference'], ['regionAcceptanceId', 'stale-region'], ['semanticEditId', 'ownership-changed']] as const) {
      expect(compileCreativeCorrectionIntentV1({ ...correctionIntentFixture(), [field]: 'changed' }, context())).toEqual({ code: 'refused', reason });
    }
  });
  it('refuses manual changes and ownership adoption by labels', () => {
    const current = context();
    expect(compileCreativeCorrectionIntentV1('less', { ...current, source: { ...current.source, generation: 2 } })).toMatchObject({ reason: 'stale-document' });
    expect(compileCreativeCorrectionIntentV1('less', { ...current, ownership: { ...current.ownership, nodeFingerprint: 'changed' } })).toMatchObject({ reason: 'ownership-changed' });
    expect(compileCreativeCorrectionIntentV1('less', { ...current, region: { ...current.region, referenceCandidateId: 'other' } })).toMatchObject({ reason: 'stale-reference' });
  });
  it('does not treat unrecognized spatial text or malformed structured input as numeric authority', () => {
    expect(compileCreativeCorrectionIntentV1('Less on the other person', context())).toMatchObject({ reason: 'unsupported-intent' });
    expect(compileCreativeCorrectionIntentV1({ ...correctionIntentFixture(), coordinates: [1, 2] }, context())).toMatchObject({ reason: 'unsupported-intent' });
  });
});
