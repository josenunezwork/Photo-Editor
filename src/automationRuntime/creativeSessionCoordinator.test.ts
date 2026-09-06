import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createCreativeSessionV1 } from '@/lib/automation/agent/creative/creativeSessionReducer';
import { initialCandidateFixture, sourceFixture, regionFixture, correctionIntentFixture, proofFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativeDisplayedCandidateHandleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativeSessionCoordinatorV1, type CreativeCoordinatorHostV1, type CreativePreparedCandidateV1, type CreativeSessionCoordinatorPortsV1 } from './creativeSessionCoordinator';

function fixture() {
  const source = sourceFixture();
  const initialState = createCreativeSessionV1({ sessionId: 'session-1', assignmentId: 'assignment-1', documentId: source.documentId, generation: 1 }, source)!;
  const head = { kind: 'creative-source-head-v1' as const, token: {} };
  const frame: CreativeDisplayedCandidateHandleV1 = { kind: 'creative-displayed-candidate-v1', token: {} };
  const host: CreativeCoordinatorHostV1 = { sourceHeadIsCurrent: () => true,
    showCandidate: vi.fn(async () => frame), displayedCandidateIsCurrent: () => true,
    bindWholePhotoEvidence: () => true, bindCompositionProof: () => true, bindPreservationProof: () => true, clear: vi.fn(() => true), recoveryRequired: () => false };
  const ports: CreativeSessionCoordinatorPortsV1 = { initialState, host,
    prepare: async (_state, identity, intent) => {
      const candidate = { ...initialCandidateFixture(), identity, intent,
        ownership: { ...initialCandidateFixture().ownership, referenceCandidateId: identity.referenceCandidateId } };
      return { candidate, head, document: createDocument({ id: source.documentId, name: 'Fixture', width: 2, height: 2 }), resources: [], affectedEffectNodeIds: [] };
    },
    prove: vi.fn(async (prepared) => prepared.candidate.intent.kind === 'initial' ? ({ handle: null,
      evidence: { kind: 'whole-photo-exact' as const, candidate: prepared.candidate.identity,
        recipeDigest: prepared.candidate.recipeDigest, source: prepared.candidate.identity.source, rendererGeneration: 1 } }) : null), publish: vi.fn(async () => ({ code: 'uncertain' as const })),
  };
  return { ports, host };
}

describe('creative session coordinator', () => {
  it('routes initial request through prepare and actual preview without publishing', async () => {
    const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
    expect(await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening')).toBe(true);
    expect(coordinator.getState().phase).toBe('preview-ready');
    expect(coordinator.getView().actions.keep.enabled).toBe(true);
    expect(coordinator.getView().proofKind).toBe('whole-photo-exact');
    expect(coordinator.getView().actions['request-region'].enabled).toBe(true);
    expect(h.ports.prove).toHaveBeenCalledOnce();
    expect(h.ports.publish).not.toHaveBeenCalled();
  });

  it('does not turn pending or stopped work into a ready audition', async () => {
    const h = fixture();
    let resolve!: (value: CreativePreparedCandidateV1 | 'cancelled') => void;
    const coordinator = createCreativeSessionCoordinatorV1({ ...h.ports, prepare: () => new Promise((done) => { resolve = done; }) });
    const result = coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
    expect(coordinator.getState().phase).toBe('computing');
    coordinator.stop(); resolve('cancelled');
    expect(await result).toBe(false);
    expect(coordinator.getState().phase).toBe('stopped');
    expect(h.host.showCandidate).not.toHaveBeenCalled();
    expect(h.ports.publish).not.toHaveBeenCalled();
  });

  it('requires matching explicit Keep on a whole-photo audition and preserves source correlation', async () => {
    const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
    await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
    expect(await coordinator.keep({ ...coordinator.getView().displayedBinding!, intentSequence: 999 })).toBe(false);
    expect(coordinator.getState().source).toEqual(sourceFixture());
    expect(h.ports.publish).not.toHaveBeenCalled();
  });
});


it('withholds Keep and releases a shown correction when native preservation cannot be proved', async () => {
  const h = fixture();
  const prepareInitial = h.ports.prepare;
  const coordinator = createCreativeSessionCoordinatorV1({ ...h.ports, prepare: async (state, identity, intent, signal) => {
    const prepared = await prepareInitial(state, identity, intent, signal);
    if (typeof prepared === 'string' || intent.kind !== 'correction') return prepared;
    return { ...prepared, candidate: { ...prepared.candidate, region: state.region,
      ownership: { ...prepared.candidate.ownership, correctionLayerId: 'correction-1', correctionEffectId: 'correction-effect-1', regionAcceptanceId: state.region!.acceptanceId } } };
  } });
  await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
  const parent = coordinator.getState().currentCandidate!;
  const region = { ...regionFixture(), referenceCandidateId: parent.identity.referenceCandidateId };
  expect(coordinator.acceptRegion(region)).toBe(true);
  const intent = { ...correctionIntentFixture(), referenceCandidateId: parent.identity.referenceCandidateId, parentCandidateId: parent.identity.candidateId };
  expect(await coordinator.request(intent, 'Less warmth here')).toBe(false);
  expect(coordinator.getView().refusal).toBe('preservation-unverifiable');
  expect(coordinator.getView().proofKind).toBe('preserve-complement');
  expect(coordinator.getView().actions.keep.enabled).toBe(false);
  expect(h.host.clear).toHaveBeenCalled();
  expect(h.ports.publish).not.toHaveBeenCalled();
});

it('publishes only the proved displayed correction after an exact explicit Keep binding', async () => {
  const h = fixture();
  const prepareInitial = h.ports.prepare;
  const publish = vi.fn(async () => ({ code: 'refused' as const, reason: 'capacity-refused' as const }));
  const coordinator = createCreativeSessionCoordinatorV1({ ...h.ports, publish,
    prepare: async (state, identity, intent, signal) => {
      const prepared = await prepareInitial(state, identity, intent, signal);
      if (typeof prepared === 'string' || intent.kind !== 'correction') return prepared;
      return { ...prepared, candidate: { ...prepared.candidate, region: state.region,
        ownership: { ...prepared.candidate.ownership, correctionLayerId: 'correction-1', correctionEffectId: 'correction-effect-1', regionAcceptanceId: state.region!.acceptanceId } } };
    },
    prove: async (prepared, frame, signal) => prepared.candidate.intent.kind === 'initial' ? h.ports.prove(prepared, frame, signal) : ({ handle: { kind: 'creative-preservation-proof-v1', token: {} },
      evidence: { kind: 'preserve-complement', proof: { ...proofFixture(prepared.candidate), referenceCandidateId: prepared.candidate.identity.referenceCandidateId } } }),
  });
  await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
  const parent = coordinator.getState().currentCandidate!;
  coordinator.acceptRegion({ ...regionFixture(), referenceCandidateId: parent.identity.referenceCandidateId });
  await coordinator.request({ ...correctionIntentFixture(), referenceCandidateId: parent.identity.referenceCandidateId, parentCandidateId: parent.identity.candidateId }, 'Less warmth here');
  expect(coordinator.getView().actions.keep.enabled).toBe(true);
  const binding = coordinator.getView().displayedBinding!;
  expect(await coordinator.keep({ ...binding, intentSequence: binding.intentSequence + 1 })).toBe(false);
  expect(publish).not.toHaveBeenCalled();
  expect(await coordinator.keep(binding)).toBe(false);
  expect(publish).toHaveBeenCalledOnce();
  expect(coordinator.getView().refusal).toBe('capacity-refused');
});


it('turns a real source replacement into stale state without publishing or losing source correlation', async () => {
  const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
  await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
  const changed = { ...sourceFixture(), revision: 2, generation: 2, snapshotId: 'next-source' };
  coordinator.invalidateSource(changed);
  expect(coordinator.getView().phase).toBe('stale');
  expect(coordinator.getView().refusal).toBe('stale-document');
  expect(coordinator.getView().actions.keep.enabled).toBe(false);
  expect(coordinator.getState().source).toEqual(changed);
  expect(h.ports.publish).not.toHaveBeenCalled();
});

it('clears an actually shown candidate rejected by the owned graph guard instead of hanging', async () => {
  const h = fixture();
  const prepare = h.ports.prepare;
  const coordinator = createCreativeSessionCoordinatorV1({ ...h.ports,
    prepare: async (state, identity, intent, signal) => {
      const result = await prepare(state, identity, intent, signal);
      if (typeof result === 'string') return result;
      return { ...result, candidate: { ...result.candidate, ownership: { ...result.candidate.ownership, referenceCandidateId: 'wrong-reference' } } };
    },
  });
  expect(await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening')).toBe(false);
  expect(coordinator.getState().phase).not.toBe('computing');
  expect(coordinator.getView().refusal).toBe('ownership-changed');
  expect(coordinator.getView().actions.keep.enabled).toBe(false);
  expect(h.host.clear).toHaveBeenCalled();
  expect(h.ports.publish).not.toHaveBeenCalled();
});


it('redisplays the exact same candidate with a fresh frame binding and no new command', async () => {
  const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
  await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
  const candidate = coordinator.getState().currentCandidate;
  expect(await coordinator.redisplay()).toBe(true);
  expect(coordinator.getState().currentCandidate).toBe(candidate);
  expect(h.host.showCandidate).toHaveBeenCalledTimes(2);
  expect(h.ports.prove).toHaveBeenCalledOnce();
  expect(h.ports.publish).not.toHaveBeenCalled();
  expect(coordinator.getView().actions.keep.enabled).toBe(true);
});
