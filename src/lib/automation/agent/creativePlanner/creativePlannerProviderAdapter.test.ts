import { describe, expect, it, vi } from 'vitest';
import type { CreativeCritiqueRequestV1, CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { requestCreativePlannerCandidatesV1, requestCreativePlannerCritiqueV1 } from './creativePlannerProviderAdapter';

function plan(): CreativePlanningRequestV1 {
  return { version: 'creative-planning-request-v1', mode: 'initial', requestId: 'request-1', sessionId: 'session-1', source: { documentId: 'doc-1', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'source-1' }, referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 0, sequence: 1, admissionDigest: 'admission-1', goal: 'A warm evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo', images: [{ partId: 'image-1', role: 'current', candidateId: null, digest: 'image-digest', width: 100, height: 100 }] };
}
function critique(): CreativeCritiqueRequestV1 {
  const p = plan();
  return { version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: p.sessionId, source: p.source, referenceCandidateId: 'reference-1', candidateId: 'candidate-1', intentRevision: 1, sequence: 2, admissionDigest: 'review-admission', clauses: [{ clauseId: 'clause-1', text: 'Keep the food natural' }], images: [{ ...p.images[0]!, role: 'reference', candidateId: 'reference-1' }, { ...p.images[0]!, partId: 'image-2', role: 'candidate', candidateId: 'candidate-1' }] };
}
const proposal = { version: 'creative-candidates-v1', requestId: 'request-1', candidates: [{ templateId: 'temperature-v1', temperaturePermille: 180 }, { templateId: 'exposure-v1', exposureMilliEv: 300 }] };
const judgment = { version: 'creative-critique-v1', requestId: 'review-1', judgments: [{ clauseId: 'clause-1', verdict: 'tradeoff', observation: 'The warmer plate may compete with its natural color' }] };
const signal = () => new AbortController().signal;

describe('admitted creative provider adapter', () => {
  it('dispatches one immutable request and returns inert candidates', async () => {
    const requestCandidates = vi.fn(async (request: CreativePlanningRequestV1) => {
      expect(Object.isFrozen(request.images[0])).toBe(true);
      expect(request.images).toEqual(plan().images);
      return proposal;
    });
    expect((await requestCreativePlannerCandidatesV1(plan(), { requestCandidates }, () => true, signal())).code).toBe('proposed');
    expect(requestCandidates).toHaveBeenCalledTimes(1);
  });
  it('refuses stale, invalid and insufficient requests before dispatch', async () => {
    const requestCandidates = vi.fn(async () => proposal);
    expect(await requestCreativePlannerCandidatesV1(plan(), { requestCandidates }, () => false, signal())).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(await requestCreativePlannerCandidatesV1({ ...plan(), script: 'anything' }, { requestCandidates }, () => true, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    expect(await requestCreativePlannerCandidatesV1({ ...plan(), maxCandidates: 1 }, { requestCandidates }, () => true, signal())).toEqual({ code: 'refused', reason: 'insufficient-alternatives' });
    expect(requestCandidates).not.toHaveBeenCalled();
  });
  it('does not accept extra current images even if the generic manifest parser does', async () => {
    const p = plan(), requestCandidates = vi.fn(async () => proposal);
    expect(await requestCreativePlannerCandidatesV1({ ...p, images: [...p.images, { ...p.images[0]!, partId: 'extra-1' }] }, { requestCandidates }, () => true, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    expect(requestCandidates).not.toHaveBeenCalled();
  });
  it('discards a reply when the request input mutates while in flight', async () => {
    const request = plan();
    let resolve!: (value: unknown) => void;
    const pending = requestCreativePlannerCandidatesV1(request, { requestCandidates: () => new Promise((done) => { resolve = done; }) }, () => true, signal());
    Object.assign(request, { admissionDigest: 'changed-admission' });
    resolve(proposal);
    expect(await pending).toEqual({ code: 'refused', reason: 'stale-request' });
  });
  it('discards a reply when the live source changes', async () => {
    let live = true;
    expect(await requestCreativePlannerCandidatesV1(plan(), { requestCandidates: async () => { live = false; return proposal; } }, () => live, signal())).toEqual({ code: 'refused', reason: 'stale-request' });
  });
  it('settles cancellation even when an injected provider ignores it', async () => {
    const controller = new AbortController();
    let resolve!: (value: unknown) => void;
    const requestCandidates = vi.fn(() => new Promise((done) => { resolve = done; }));
    const pending = requestCreativePlannerCandidatesV1(plan(), { requestCandidates }, () => true, controller.signal);
    controller.abort();
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    resolve(proposal);
    expect(requestCandidates).toHaveBeenCalledTimes(1);
  });
  it('settles critique cancellation even when an injected provider ignores it', async () => {
    const controller = new AbortController();
    let resolve!: (value: unknown) => void;
    const requestCritique = vi.fn(() => new Promise((done) => { resolve = done; }));
    const pending = requestCreativePlannerCritiqueV1(critique(), { requestCritique }, () => true, controller.signal);
    controller.abort();
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    resolve(judgment);
    expect(requestCritique).toHaveBeenCalledTimes(1);
  });
  it('never dispatches either request kind for an already-aborted caller', async () => {
    const controller = new AbortController(), requestCandidates = vi.fn(), requestCritique = vi.fn();
    controller.abort();
    expect(await requestCreativePlannerCandidatesV1(plan(), { requestCandidates }, () => true, controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(await requestCreativePlannerCritiqueV1(critique(), { requestCritique }, () => true, controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(requestCandidates).not.toHaveBeenCalled();
    expect(requestCritique).not.toHaveBeenCalled();
  });
  it('never retries a failed provider call', async () => {
    const requestCandidates = vi.fn(async () => { throw new Error('provider unavailable'); });
    expect(await requestCreativePlannerCandidatesV1(plan(), { requestCandidates }, () => true, signal())).toEqual({ code: 'refused', reason: 'provider-unavailable' });
    expect(requestCandidates).toHaveBeenCalledTimes(1);
  });
  it('runs critique independently with exactly two named captures', async () => {
    const requestCritique = vi.fn(async () => judgment);
    expect(await requestCreativePlannerCritiqueV1(critique(), { requestCritique }, () => true, signal())).toEqual({ code: 'reviewed', reply: judgment });
    const q = critique();
    expect(await requestCreativePlannerCritiqueV1({ ...q, images: [...q.images, { ...plan().images[0]!, partId: 'extra-current' }] }, { requestCritique }, () => true, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    expect(requestCritique).toHaveBeenCalledTimes(1);
  });
  it('rejects advisory replies with unknown clauses or candidate actions', async () => {
    for (const judgments of [[{ ...judgment.judgments[0], clauseId: 'unknown' }], [{ ...judgment.judgments[0], temperaturePermille: 180 }]]) {
      expect(await requestCreativePlannerCritiqueV1(critique(), { requestCritique: async () => ({ ...judgment, judgments }) }, () => true, signal())).toEqual({ code: 'refused', reason: 'invalid-response' });
    }
  });
});
