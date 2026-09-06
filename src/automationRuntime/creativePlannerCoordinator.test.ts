import { describe, expect, it, vi } from 'vitest';
import type { CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativePlannerCoordinatorV1 } from './creativePlannerCoordinator';

const request = (requestId: string): CreativePlanningRequestV1 => ({ version: 'creative-planning-request-v1', mode: 'initial', requestId, sessionId: 'session-1', source: { documentId: 'doc-1', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'source-1' }, referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 0, sequence: 1, admissionDigest: 'admission-1', goal: 'A warm evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo', images: [{ partId: 'image-1', role: 'current', candidateId: null, digest: 'image-digest', width: 100, height: 100 }] });
const reply = (requestId: string) => ({ version: 'creative-candidates-v1', requestId, candidates: [{ templateId: 'temperature-v1', temperaturePermille: 180 }, { templateId: 'exposure-v1', exposureMilliEv: 300 }] });

describe('latest creative request coordinator', () => {
  it('supersedes an older request without publishing its late result or starting a critique', async () => {
    const resolvers = new Map<string, (value: unknown) => void>();
    const requestCandidates = vi.fn((input: CreativePlanningRequestV1) => new Promise((resolve) => resolvers.set(input.requestId, resolve)));
    const requestCritique = vi.fn();
    const coordinator = createCreativePlannerCoordinatorV1({ requestCandidates, requestCritique }, () => true);
    const first = coordinator.plan(request('first'), new AbortController().signal);
    const second = coordinator.plan(request('second'), new AbortController().signal);
    expect(await first).toEqual({ code: 'refused', reason: 'cancelled' });
    resolvers.get('second')!(reply('second'));
    expect((await second).code).toBe('proposed');
    resolvers.get('first')!(reply('first'));
    expect(requestCandidates).toHaveBeenCalledTimes(2);
    expect(requestCritique).not.toHaveBeenCalled();
  });
  it('stops in-flight work without modifying the last rendered candidate', async () => {
    const coordinator = createCreativePlannerCoordinatorV1({ requestCandidates: () => new Promise(() => {}), requestCritique: vi.fn() }, () => true);
    const pending = coordinator.plan(request('first'), new AbortController().signal);
    coordinator.stop();
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    // There is deliberately no execution/preview callback in this API.
    expect(Object.keys(coordinator).sort()).toEqual(['plan', 'review', 'stop']);
  });
  it('does not dispatch an already cancelled caller request', async () => {
    const requestCandidates = vi.fn(), controller = new AbortController();
    controller.abort();
    const coordinator = createCreativePlannerCoordinatorV1({ requestCandidates, requestCritique: vi.fn() }, () => true);
    expect(await coordinator.plan(request('cancelled'), controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(requestCandidates).not.toHaveBeenCalled();
  });
});
