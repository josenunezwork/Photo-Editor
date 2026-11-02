import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { createGeneralImagePreview, encodeGeneralImagePixels } from './pixels';
import { createGeneralImageQualityReviewContext } from './qualityEvidenceClient';
import { parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageWorkerStatus } from './protocol';
import { generalImageWorkerFeatureReadiness } from './featureCapabilities';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as repairVersion } from './repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as version } from './qualityEvidenceTypes';
const hash = 'a'.repeat(64);
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
async function request(): Promise<GeneralImageModelRequest> {
  const pixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
  const previews = [await createGeneralImagePreview(pixels, 'source', 'source'), await createGeneralImagePreview(pixels, 'candidate', 'candidate')];
  const qualityEvidence = (await createGeneralImageQualityReviewContext({ taskId: 'task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: hash, candidateSha256: hash, sourceWidth: 2, sourceHeight: 2 }, previews, [{ viewId: 'source-view', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-view', previewIndex: 1, kind: 'individual-full' }]))!;
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'critic', goal: 'Fix the contact gap', assets: [{ id: 'source', name: 'Source', role: 'source', width: 2, height: 2 }], journal: [], previews, feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 4, remainingInspections: 2, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 1000, routingPolicyId: policy.policyId, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'Fix contact gap' }], step: 1, planAllowed: false, qualityEvidence };
}
afterEach(() => vi.unstubAllGlobals());
describe('negotiated retained quality evidence integration', () => {
  it('preserves legacy status and independently negotiates read-only quality without image consent', () => {
    expect(parseGeneralImageWorkerStatus(status)).toEqual(status);
    expect(generalImageWorkerFeatureReadiness(status, 'quality-evidence').status).toBe('update-required');
    const ready = { ...status, qualityEvidence: { version, ready: true } };
    expect(parseGeneralImageWorkerStatus(ready)?.qualityEvidence).toEqual(ready.qualityEvidence);
    expect(generalImageWorkerFeatureReadiness(ready, 'quality-evidence').status).toBe('ready');
    expect(generalImageWorkerFeatureReadiness(ready, 'repair-input').status).toBe('update-required');
    expect(parseGeneralImageWorkerStatus({ ...ready, qualityEvidence: { version, ready: true, edit: true } })).toBeNull();
  });
  it('admits host-bound critic-only context and preserves localized canonical nonissues', async () => {
    const input = await request();
    expect(parseGeneralImageModelRequest(input)?.qualityEvidence).toEqual(input.qualityEvidence);
    for (const change of [{ shareEvidence: false }, { intentEpoch: 1 }, { assets: [{ ...input.assets[0], width: 3 }] }, { role: 'planner', routing: { route: 'routine', reason: 'routine' } }]) expect(parseGeneralImageModelRequest({ ...input, ...change })).toBeNull();
    const finding = { requirementId: 'req-1', viewIds: ['source-view', 'candidate-view'], bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'assembly', sourceObservation: 'Hardware is visible.', candidateObservation: 'Same legitimate hardware remains.', origin: 'intentional-or-valid', disposition: 'nonissue', severity: 'none', confidence: 'high', suggestedIntervention: 'none' };
    const qualityEvidence = { version, viewSetDigest: input.qualityEvidence!.viewSetDigest, findings: [finding] };
    const proposal = { kind: 'critique', verdict: 'accept', summary: 'Requested result is visible', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence };
    expect(parseGeneralImageProposal(proposal)).toMatchObject({ qualityEvidence });
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const turn = { proposal, receipt: { taskId: 'task', intentEpoch: 0, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: 1000, usage: null } };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(turn))); vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    expect((await worker.propose(input, new AbortController().signal)).proposal).toMatchObject({ qualityEvidence });
    const { qualityEvidence: _context, ...legacy } = input;
    await expect(worker.propose(legacy, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...turn, proposal: { ...proposal, qualityEvidence: { ...qualityEvidence, viewSetDigest: hash } } }))));
    await expect(worker.propose(input, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
  });
  it('uses bounded truthful fallbacks for older repair-capable workers and never merges capabilities', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const repaired = { ...status, repairInput: { version: repairVersion, ready: true } };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith(`features=${repairVersion}`) ? repaired : status))); vi.stubGlobal('fetch', fetcher);
    const result = await createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal);
    expect(result).toEqual(repaired); expect(result).not.toHaveProperty('qualityEvidence'); expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`http://127.0.0.1:48732/v1/status?features=${repairVersion},${version},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA}`, `http://127.0.0.1:48732/v1/status?features=${repairVersion},${version}`, `http://127.0.0.1:48732/v1/status?features=${repairVersion}`]);
    for (const capability of [{ qualityEvidence: { version, ready: false } }, { repairInput: { version: repairVersion, ready: false } }]) {
      const known = vi.fn(async () => new Response(JSON.stringify({ ...status, ...capability }))); vi.stubGlobal('fetch', known);
      await createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal);
      expect(known).toHaveBeenCalledOnce();
    }
  });
});
