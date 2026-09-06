import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createCreativeSessionV1 } from '@/lib/automation/agent/creative/creativeSessionReducer';
import { initialCandidateFixture, sourceFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativeDisplayedCandidateHandleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativeSessionCoordinatorV1, type CreativeCoordinatorHostV1, type CreativePreparedCandidateV1, type CreativeSessionCoordinatorPortsV1 } from './creativeSessionCoordinator';

function fixture() {
  const source = sourceFixture();
  const initialState = createCreativeSessionV1({ sessionId: 'session-1', assignmentId: 'assignment-1', documentId: source.documentId, generation: 1 }, source)!;
  const head = { kind: 'creative-source-head-v1' as const, token: {} };
  const frame: CreativeDisplayedCandidateHandleV1 = { kind: 'creative-displayed-candidate-v1', token: {} };
  const host: CreativeCoordinatorHostV1 = { sourceHeadIsCurrent: () => true,
    showCandidate: vi.fn(async () => frame), displayedCandidateIsCurrent: () => true,
    bindPreservationProof: () => true, clear: vi.fn(() => true), recoveryRequired: () => false };
  const ports: CreativeSessionCoordinatorPortsV1 = { initialState, host,
    prepare: async (_state, identity, intent) => {
      const candidate = { ...initialCandidateFixture(), identity, intent,
        ownership: { ...initialCandidateFixture().ownership, referenceCandidateId: identity.referenceCandidateId } };
      return { candidate, head, document: createDocument({ id: source.documentId, name: 'Fixture', width: 2, height: 2 }), resources: [], affectedEffectNodeIds: [] };
    },
    prove: vi.fn(async () => null), publish: vi.fn(async () => ({ code: 'uncertain' as const })),
  };
  return { ports, host };
}

describe('creative session coordinator', () => {
  it('routes initial request through prepare and actual preview without publishing', async () => {
    const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
    expect(await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening')).toBe(true);
    expect(coordinator.getState().phase).toBe('preview-ready');
    expect(coordinator.getView().actions.keep.enabled).toBe(false);
    expect(coordinator.getView().actions['request-region'].enabled).toBe(true);
    expect(h.ports.prove).not.toHaveBeenCalled();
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

  it('refuses Keep on a whole-photo audition and preserves source correlation', async () => {
    const h = fixture(); const coordinator = createCreativeSessionCoordinatorV1(h.ports);
    await coordinator.request({ kind: 'initial', templateId: 'cc-warm-evening-v1' }, 'Warm evening');
    expect(await coordinator.keep(coordinator.getView().displayedBinding!)).toBe(false);
    expect(coordinator.getState().source).toEqual(sourceFixture());
    expect(h.ports.publish).not.toHaveBeenCalled();
  });
});
