import { describe, expect, it } from 'vitest';
import { createCreativeSessionV1, reduceCreativeSessionV1 } from './creativeSessionReducer';
import { parseCreativeIntentV1 } from './creativeSessionValidation';
import { compileCreativeInitialIntentV1, compileCreativeLightBalanceIntentV1 } from './creativeCorrectionCompiler';
import { correctionCandidateFixture, initialCandidateFixture, proofFixture, regionFixture, sourceFixture } from './creativeSessionTestFixtures';
import type { CreativeCandidateRecordV1, CreativeSessionStateV1, CreativeWholePhotoExactEvidenceV1 } from './creativeSessionTypes';

function start(): CreativeSessionStateV1 {
  return createCreativeSessionV1({ sessionId: 'session-1', assignmentId: 'assignment-1', documentId: 'doc-1', generation: 1 }, sourceFixture())!;
}
function ready(state: CreativeSessionStateV1, candidate: CreativeCandidateRecordV1): CreativeSessionStateV1 {
  const requested = reduceCreativeSessionV1(state, { type: 'request', candidate: candidate.identity, intent: { revision: candidate.identity.intentRevision, previousRevision: state.intent?.revision ?? null, userText: 'explicit creative choice', intent: candidate.intent } });
  return reduceCreativeSessionV1(requested, { type: 'candidate-ready', candidate });
}
function wholeEvidence(candidate: CreativeCandidateRecordV1): CreativeWholePhotoExactEvidenceV1 {
  return { kind: 'whole-photo-exact', candidate: candidate.identity, source: candidate.identity.source, recipeDigest: candidate.recipeDigest, rendererGeneration: 1 };
}

describe('advanced intents in the same creative session', () => {
  it('keeps a whole-photo audition, then accepts its original region and publishes the first owned pair', () => {
    const initial = initialCandidateFixture();
    let state = ready(start(), initial);
    state = reduceCreativeSessionV1(state, { type: 'accept-started', candidate: initial.identity, evidence: wholeEvidence(initial) });
    expect(state.phase).toBe('accepting');
    state = reduceCreativeSessionV1(state, { type: 'accept-finished', candidate: initial.identity, outcome: { code: 'committed', commandId: 'whole-keep', source: { ...sourceFixture(), revision: 2 }, ownership: { ...initial.ownership, status: 'committed' } } });
    expect(state.phase).toBe('kept');
    state = reduceCreativeSessionV1(state, { type: 'region-accepted', binding: regionFixture() });
    expect(state.region?.source.revision).toBe(1);
    const correction = { ...correctionCandidateFixture(), identity: { ...correctionCandidateFixture().identity, source: state.source } };
    state = ready(state, correction);
    state = reduceCreativeSessionV1(state, { type: 'accept-started', candidate: correction.identity, proof: { ...proofFixture(), candidate: correction.identity } });
    expect(state.phase).toBe('accepting');
    const from = { baseLayerId: correction.ownership.baseLayerId, baseEffectId: correction.ownership.baseEffectId, correctionLayerId: correction.ownership.correctionLayerId!, correctionEffectId: correction.ownership.correctionEffectId! };
    const to = { ...from, correctionLayerId: 'published-layer', correctionEffectId: 'published-effect' };
    state = reduceCreativeSessionV1(state, { type: 'accept-finished', candidate: correction.identity, outcome: { code: 'committed', commandId: 'regional-keep', source: { ...state.source, revision: 3 }, ownership: { ...correction.ownership, ...to, nodeFingerprint: 'published', status: 'committed' }, identityRemap: { candidateId: correction.identity.candidateId, from, to } } });
    expect(state.phase).toBe('kept');
    expect(state.referenceCandidateId).toBe(initial.identity.candidateId);
    expect(state.region?.source.revision).toBe(1);
    expect(state.committedOwnership?.correctionLayerId).toBe('published-layer');
  });
  it('accepts the visible summer-evening placeholder as the fixed initial template', () => {
    expect(compileCreativeInitialIntentV1('Make this feel like a summer evening')).toEqual({ code: 'compiled', request: initialCandidateFixture().intent });
  });
  it('strictly parses bounded catalog and instrument intent without admitting raw document authority', () => {
    expect(parseCreativeIntentV1({ kind: 'whole-photo', treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: 500, temperaturePermille: 120 } })).not.toBeNull();
    expect(parseCreativeIntentV1({ kind: 'whole-photo', treatment: { templateId: 'light-balance-v1', balanceMillistops: 0, liftMillistops: 0 } })).toBeNull();
    expect(parseCreativeIntentV1({ kind: 'whole-photo', treatment: { templateId: 'temperature-v1', temperaturePermille: 0 }, document: {} })).toBeNull();
    expect(parseCreativeIntentV1({ kind: 'whole-photo', treatment: { templateId: 'exposure-v1', exposureMilliEv: 2001 } })).toBeNull();
  });
  it('detaches whole-photo treatment and slots, and refuses a complement proof for whole-photo Keep', () => {
    const treatment = { templateId: 'exposure-v1' as const, exposureMilliEv: 500 };
    const slot = { role: 'whole-photo-exposure' as const, layerId: 'base-1', effectId: 'base-effect-1' };
    const candidate: CreativeCandidateRecordV1 = { ...initialCandidateFixture(), intent: { kind: 'whole-photo', treatment }, ownership: { ...initialCandidateFixture().ownership, operation: 'whole-photo-catalog', ownedEffects: [slot] } };
    const state = ready(start(), candidate);
    expect(state.phase).toBe('preview-ready');
    treatment.exposureMilliEv = 999; slot.effectId = 'foreign';
    expect(state.currentCandidate?.intent).toEqual({ kind: 'whole-photo', treatment: { templateId: 'exposure-v1', exposureMilliEv: 500 } });
    expect(state.ownership?.ownedEffects?.[0].effectId).toBe('base-effect-1');
    expect(reduceCreativeSessionV1(state, { type: 'accept-started', candidate: candidate.identity, proof: { ...proofFixture(), candidate: candidate.identity } })).toBe(state);
    expect(reduceCreativeSessionV1(state, { type: 'accept-started', candidate: candidate.identity, evidence: wholeEvidence(candidate) }).phase).toBe('accepting');
  });
  it('requires two-region composition for Light Balance and keeps source drift/Stop fences', () => {
    const initial = initialCandidateFixture();
    let state = reduceCreativeSessionV1(ready(start(), initial), { type: 'region-accepted', binding: regionFixture() });
    const correction = correctionCandidateFixture();
    const intent = { kind: 'light-balance' as const, semanticEditId: correction.ownership.semanticEditId, parentCandidateId: initial.identity.candidateId, referenceCandidateId: initial.identity.candidateId, regionAcceptanceId: regionFixture().acceptanceId, target: 'both-regions' as const, balanceMillistops: 200, liftMillistops: 100 };
    const context = { source: state.source, parent: initial, ownership: initial.ownership, region: regionFixture() };
    expect(compileCreativeLightBalanceIntentV1(intent, context).code).toBe('compiled');
    expect(compileCreativeLightBalanceIntentV1({ ...intent, parentCandidateId: 'foreign' }, context)).toEqual({ code: 'refused', reason: 'stale-candidate' });
    const candidate: CreativeCandidateRecordV1 = { ...correction, intent, regionalTemperaturePermille: 180, ownership: { ...correction.ownership, operation: 'light-balance', ownedEffects: [
      { role: 'inside-exposure', layerId: correction.ownership.correctionLayerId!, effectId: 'inside-exposure' },
      { role: 'outside-exposure', layerId: correction.ownership.baseLayerId, effectId: 'outside-exposure' },
    ] } };
    state = ready(state, candidate);
    expect(state.phase).toBe('preview-ready');
    expect(reduceCreativeSessionV1(state, { type: 'accept-started', candidate: candidate.identity, proof: proofFixture() })).toBe(state);
    const evidence = { kind: 'two-region-composition' as const, proof: { ...proofFixture(), referenceRecipeDigest: 'reference-recipe', insideRecipeDigest: 'inside-recipe', outsideRecipeDigest: 'outside-recipe' } };
    expect(reduceCreativeSessionV1(state, { type: 'accept-started', candidate: candidate.identity, evidence }).phase).toBe('accepting');
    const successor: CreativeCandidateRecordV1 = { ...candidate,
      identity: { ...candidate.identity, candidateId: 'candidate-3', parentCandidateId: candidate.identity.candidateId, sequence: 3, intentRevision: 3 },
      intent: { ...intent, parentCandidateId: candidate.identity.candidateId },
      ownership: { ...candidate.ownership, ownedEffects: candidate.ownership.ownedEffects!.map((slot) => slot.role === 'outside-exposure' ? { ...slot, effectId: 'replaced-outside' } : slot) },
    };
    expect(ready(state, successor).phase).toBe('computing');
    const corrected: CreativeCandidateRecordV1 = { ...candidate, intent: correction.intent };
    const correctedState = { ...state, currentCandidate: corrected };
    expect(reduceCreativeSessionV1(correctedState, { type: 'accept-started', candidate: corrected.identity, evidence }).phase).toBe('accepting');
    expect(reduceCreativeSessionV1(correctedState, { type: 'accept-started', candidate: corrected.identity, proof: proofFixture() })).toBe(correctedState);
    const ordinaryCorrection = { ...corrected, ownership: { ...corrected.ownership, operation: 'color-temperature' as const } };
    const ordinaryState = { ...state, currentCandidate: ordinaryCorrection };
    expect(reduceCreativeSessionV1(ordinaryState, { type: 'accept-started', candidate: ordinaryCorrection.identity, evidence })).toBe(ordinaryState);
    const stopped = reduceCreativeSessionV1(state, { type: 'stop' });
    expect(reduceCreativeSessionV1(stopped, { type: 'accept-started', candidate: candidate.identity, evidence })).toBe(stopped);
    const stale = reduceCreativeSessionV1(state, { type: 'source-changed', source: { ...state.source, generation: 9 } });
    expect(reduceCreativeSessionV1(stale, { type: 'accept-started', candidate: candidate.identity, evidence })).toBe(stale);
  });
});
