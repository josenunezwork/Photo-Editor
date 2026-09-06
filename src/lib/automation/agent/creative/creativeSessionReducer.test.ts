import { describe, expect, it } from 'vitest';
import { createCreativeSessionV1, reduceCreativeSessionV1 } from './creativeSessionReducer';
import { correctionCandidateFixture, initialCandidateFixture, proofFixture, regionFixture, sourceFixture } from './creativeSessionTestFixtures';
import type { CreativeCandidateRecordV1, CreativeSessionStateV1 } from './creativeSessionTypes';

const start = (): CreativeSessionStateV1 => createCreativeSessionV1({ sessionId: 'session-1', assignmentId: 'assignment-1', documentId: 'doc-1', generation: 1 }, sourceFixture())!;
function requested(state: CreativeSessionStateV1, candidate: CreativeCandidateRecordV1): CreativeSessionStateV1 {
  return reduceCreativeSessionV1(state, { type: 'request', candidate: candidate.identity, intent: { revision: candidate.identity.intentRevision, previousRevision: state.intent?.revision ?? null, userText: 'warmth', intent: candidate.intent } });
}
function preview(): CreativeSessionStateV1 {
  const initial = initialCandidateFixture();
  let state = reduceCreativeSessionV1(requested(start(), initial), { type: 'candidate-ready', candidate: initial });
  state = reduceCreativeSessionV1(state, { type: 'region-accepted', binding: regionFixture() });
  const candidate = correctionCandidateFixture();
  return reduceCreativeSessionV1(requested(state, candidate), { type: 'candidate-ready', candidate });
}
function accepting(): CreativeSessionStateV1 {
  const state = preview();
  return reduceCreativeSessionV1(state, { type: 'accept-started', candidate: state.currentCandidate!.identity, proof: proofFixture() });
}
function committed(state: CreativeSessionStateV1): CreativeSessionStateV1 {
  const candidate = state.accepting!;
  return reduceCreativeSessionV1(state, { type: 'accept-finished', candidate: candidate.identity, outcome: { code: 'committed', commandId: 'command-1', source: { ...sourceFixture(), revision: 2, generation: 2, snapshotId: 'snapshot-2' }, ownership: { ...candidate.ownership, status: 'committed' } } });
}

describe('creative session continuity', () => {
  it('detaches retained intent/candidate records from mutable event inputs', () => {
    const initial = initialCandidateFixture();
    const waiting = requested(start(), initial);
    Object.assign(initial.identity, { sequence: 100 });
    expect(waiting.pending?.sequence).toBe(1);
    const original = initialCandidateFixture();
    const ready = reduceCreativeSessionV1(waiting, { type: 'candidate-ready', candidate: original });
    Object.assign(original.ownership, { baseLayerId: 'foreign' });
    Object.assign(original.identity.source, { generation: 999 });
    expect(ready.ownership?.baseLayerId).toBe('base-1');
    expect(ready.currentCandidate?.identity.source.generation).toBe(1);
  });
  it('retains frozen reference and owned pair through Keep and a second correction', () => {
    const kept = committed(accepting());
    expect(kept.phase).toBe('kept'); expect(kept.source.revision).toBe(2);
    expect(kept.referenceCandidateId).toBe('candidate-1'); expect(kept.region?.source.revision).toBe(1);
    const previous = kept.currentCandidate!;
    const candidate: CreativeCandidateRecordV1 = { ...previous, identity: { ...previous.identity, candidateId: 'candidate-3', parentCandidateId: 'candidate-2', source: kept.source, intentRevision: 3, sequence: 3 }, intent: { ...correctionCandidateFixture().intent, kind: 'correction', parentCandidateId: 'candidate-2' } as CreativeCandidateRecordV1['intent'], recipeDigest: 'recipe-3', ownership: { ...previous.ownership, status: 'candidate', nodeFingerprint: 'node-3' } };
    const next = reduceCreativeSessionV1(requested(kept, candidate), { type: 'candidate-ready', candidate });
    expect(next.phase).toBe('preview-ready'); expect(next.referenceCandidateId).toBe('candidate-1');
    expect(next.ownership?.correctionLayerId).toBe(previous.ownership.correctionLayerId);
    expect(next.currentCandidate?.identity.parentCandidateId).toBe('candidate-2');
  });
  it('admits an explicit first publication remap, then refuses any later remap', () => {
    const state = accepting(), candidate = state.accepting!, prior = candidate.ownership;
    const from = { baseLayerId: prior.baseLayerId, baseEffectId: prior.baseEffectId, correctionLayerId: prior.correctionLayerId!, correctionEffectId: prior.correctionEffectId! };
    const to = { ...from, correctionLayerId: 'published-layer', correctionEffectId: 'published-effect' };
    const ownership = { ...prior, ...to, status: 'committed' as const, nodeFingerprint: 'published-node' };
    const outcome = { code: 'committed' as const, commandId: 'command-1', source: { ...sourceFixture(), revision: 2 }, ownership, identityRemap: { candidateId: candidate.identity.candidateId, from, to } };
    const kept = reduceCreativeSessionV1(state, { type: 'accept-finished', candidate: candidate.identity, outcome });
    expect(kept.phase).toBe('kept'); expect(kept.committedOwnership?.correctionLayerId).toBe('published-layer');
    const knownPairState = { ...state, committedOwnership: ownership };
    expect(reduceCreativeSessionV1(knownPairState, { type: 'accept-finished', candidate: candidate.identity, outcome }).phase).toBe('recovery-required');
    expect(reduceCreativeSessionV1(state, { type: 'accept-finished', candidate: candidate.identity, outcome: { ...outcome, identityRemap: { ...outcome.identityRemap, from: { ...from, correctionLayerId: 'wrong-preview' } } } }).phase).toBe('recovery-required');
  });
  it('discards late initial results, replaced source generation and foreign sessions', () => {
    const first = initialCandidateFixture();
    const waiting = requested(start(), first);
    const second = { ...first, identity: { ...first.identity, candidateId: 'candidate-new', referenceCandidateId: 'candidate-new', intentRevision: 2, sequence: 2 } };
    const newer = requested(waiting, second);
    expect(reduceCreativeSessionV1(newer, { type: 'candidate-ready', candidate: first })).toBe(newer);
    const stale = reduceCreativeSessionV1(waiting, { type: 'source-changed', source: { ...sourceFixture(), generation: 2 } });
    expect(stale.phase).toBe('stale'); expect(reduceCreativeSessionV1(stale, { type: 'candidate-ready', candidate: first })).toBe(stale);
    expect(requested(start(), { ...first, identity: { ...first.identity, sessionId: 'old-session' } })).toEqual(start());
  });
  it('rejects wrong preservation evidence and owned-node replacement', () => {
    const state = preview(), proof = proofFixture();
    expect(reduceCreativeSessionV1(state, { type: 'accept-started', candidate: state.currentCandidate!.identity, proof: { ...proof, maskDigest: 'wrong' } })).toBe(state);
    const initial = initialCandidateFixture();
    const ready = reduceCreativeSessionV1(requested(start(), initial), { type: 'candidate-ready', candidate: initial });
    expect(reduceCreativeSessionV1(ready, { type: 'region-accepted', binding: { ...regionFixture(), source: { ...sourceFixture(), generation: 9 } } })).toBe(ready);
  });
  it('Stop invalidates pending work and preserves an already-published result without resuming', () => {
    const state = accepting();
    const stopped = reduceCreativeSessionV1(state, { type: 'stop' });
    expect(stopped.phase).toBe('stopped');
    const result = committed(stopped);
    expect(result.phase).toBe('stopped'); expect(result.source.revision).toBe(2); expect(result.ownership?.status).toBe('committed');
    expect(requested(result, initialCandidateFixture())).toBe(result);
  });
  it('does not overwrite manual successor state with an earlier publication callback', () => {
    const state = accepting();
    const laterSource = { ...sourceFixture(), revision: 8, generation: 8, snapshotId: 'manual-8' };
    const changed = reduceCreativeSessionV1(state, { type: 'source-changed', source: laterSource });
    const result = committed(changed);
    expect(result.phase).toBe('stale'); expect(result.source).toEqual(laterSource);
    expect(result.ownership?.status).toBe('committed');
  });
  it('quarantines uncertain publication even after Stop and ignores duplicate settlements', () => {
    const state = accepting();
    const result = reduceCreativeSessionV1(reduceCreativeSessionV1(state, { type: 'stop' }), { type: 'accept-finished', candidate: state.accepting!.identity, outcome: { code: 'uncertain' } });
    expect(result.phase).toBe('recovery-required');
    expect(reduceCreativeSessionV1(result, { type: 'accept-finished', candidate: state.accepting!.identity, outcome: { code: 'uncertain' } })).toBe(result);
  });
});
