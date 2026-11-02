import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from './localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageRepairInputClient } from './repairInputClient';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as version, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE as purpose, type GeneralImageRepairActivationRequest } from './repairInputTypes';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
const hash = 'a'.repeat(64);
const input: GeneralImageRepairActivationRequest = { version: GENERAL_IMAGE_PROTOCOL, purpose, taskId: 'task', intentEpoch: 1, width: 1, height: 1, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: hash, goal: 'Repair the wall', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve chair' }], outputId: 'output', reviseReviewId: 'revise-review', reviewSequence: 1, selectionRevision: 3, scopeDigest: hash, effectiveMaskSha256: null };
const activation = { ...input, activationId: 'activation', candidatePixelDigest: hash, candidatePngDigest: hash, expiresAt: 1000 };
afterEach(() => vi.unstubAllGlobals());
describe('reviewed REPAIR activation client', () => {
  it('authenticates the distinct closed endpoint and sends only host-owned context', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(activation)));
    vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    expect(await worker.activateRepairInput!(input, new AbortController().signal)).toEqual(activation);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:48732/v1/repair-input/activate');
    expect(JSON.parse(options.body as string)).toEqual(input);
    expect(options.headers).toEqual({ Authorization: `Bearer ${hash}`, 'Content-Type': 'application/json' });
    expect(options.redirect).toBe('error'); expect(options.credentials).toBe('omit'); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('rejects substituted scope, sequence, footprint and review provenance without retry', async () => {
    for (const change of [{ selectionRevision: 2 }, { reviewSequence: 2 }, { effectiveMaskSha256: hash }, { reviseReviewId: 'other' }, { serviceContextDigest: 'b'.repeat(64) }, { requirements: [{ id: 'req-1', text: 'Changed' }] }]) {
      const request = vi.fn(async () => ({ ...activation, ...change }));
      await expect(createGeneralImageRepairInputClient(request).activateRepairInput(input, new AbortController().signal)).rejects.toThrow('substituted');
      expect(request).toHaveBeenCalledOnce();
    }
  });
  it('snapshots sent context and discards Stop-raced activations', async () => {
    const mutable = { ...input, userDirections: ['Original'] };
    const request = vi.fn(async () => { mutable.userDirections[0] = 'Changed'; return { ...activation, userDirections: ['Original'] }; });
    expect((await createGeneralImageRepairInputClient(request).activateRepairInput(mutable, new AbortController().signal)).userDirections).toEqual(['Original']);
    const abort = new AbortController();
    const racing = vi.fn(async () => { abort.abort(); return activation; });
    await expect(createGeneralImageRepairInputClient(racing).activateRepairInput(input, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    const cancelled = vi.fn(async () => activation);
    await expect(createGeneralImageRepairInputClient(cancelled).activateRepairInput(input, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).not.toHaveBeenCalled();
  });
  it('reports malformed advertised repair capability as update-required before paid work', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null, repairInput: { version, ready: true, accepted: true } })));
    vi.stubGlobal('fetch', fetcher);
    await expect(createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
    expect(fetcher).toHaveBeenCalledOnce();
    expect((fetcher.mock.calls[0] as unknown as [string])[0]).toBe(`http://127.0.0.1:48732/v1/status?features=${version},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`);
  });
  it('accepts only negotiated canonical REVISE with the exact sent output and complete requirement partition', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 255]))!;
    const imageService = { provider: 'test', model: 'image', executionRevision: 'test-v1', maxCostMicrosPerCall: 1000 };
    const model: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, role: 'critic', goal: input.goal, assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 4, remainingInspections: 2, observations: [], userDirections: [], imageServicesAllowed: true, imageService, maxImageCostMicros: 1000, maxModelCostMicros: 1000, routingPolicyId: policy.policyId, routing: { route: 'critic', reason: 'critic' }, requirements: input.requirements, step: 1, planAllowed: false, workingReview: { outputId: 'output', scopeDigest: hash, candidate: pixels }, repairReviewVersion: version };
    const review = { version, purpose, verdict: 'revise', taskId: 'task', intentEpoch: 1, outputId: 'output', reviseReviewId: 'review', reviewSequence: 1, scopeDigest: hash, candidatePixelDigest: hash, candidatePngDigest: hash, effectiveMaskSha256: null, reviewInputDigest: hash, routingPolicyId: policy.policyId, route: 'critic', model: policy.critic.model, summary: 'Repair chair', issues: ['Changed chair'], metRequirementIds: [], unmetRequirementIds: ['req-1'] };
    const turn = { proposal: { kind: 'critique', verdict: 'revise', summary: review.summary, issues: review.issues, metRequirementIds: [], unmetRequirementIds: ['req-1'] }, receipt: { taskId: 'task', intentEpoch: 1, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: 1000, usage: null }, workingRepairReview: review };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(turn))));
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    expect((await worker.propose(model, new AbortController().signal)).workingRepairReview).toEqual(review);
    const { repairReviewVersion: _flag, ...legacy } = model;
    await expect(worker.propose(legacy, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    await expect(worker.propose({ ...model, requirements: [{ id: 'req-2', text: 'Other visual requirement' }] }, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    await expect(worker.propose({ ...model, workingReview: { ...model.workingReview!, outputId: 'other' } }, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
  });

});
