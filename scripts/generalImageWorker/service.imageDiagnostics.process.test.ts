import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
import { ImageServiceFailure } from './imageServiceFailure';

const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64);
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AQID/w==' };
const context: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Tint the source', assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService: descriptor, maxImageCostMicros: 100, requirements: [{ id: 'req-1', text: 'Tint the source', status: 'open' }], step: 1 };
const edit = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Tint', source, mask: null, imageService: descriptor, maxCostMicros: 100 };
const diagnostic = { revision, reason: 'image-geometry' as const, expectedWidth: 2048, expectedHeight: 512, observedWidth: 2064, observedHeight: 512 };
const legacy = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' };
let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });
async function fixture(maxImageCostMicros=100) {
  const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(new Error('Port unavailable.')); server.close(() => resolve(address.port)); }); });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: descriptor }),
    propose: async request => ({ proposal: { kind: 'question', question: 'Which tint?', options: [] }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 10, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } }),
    imageEdit: vi.fn(async () => { throw new ImageServiceFailure('invalid', 'sent', 'Private backend message is never serialized.', diagnostic); }),
  };
  service = createGeneralImageWorkerService({ backend, runner: { available: async () => true, experiment: async () => ({ kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, report: { summary: 'Computed', measurements: {} } }), cancel: async () => {} }, origin, token, port });
  await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) }, body: body === null ? null : JSON.stringify(body) });
  expect((await call('turn', {...context,maxImageCostMicros})).status).toBe(200);
  expect((await call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', turnId: 0 })).status).toBe(200);
  return { backend, call };
}

describe('negotiated image response diagnostics over authenticated HTTP', () => {
  it.each([
    ['', false], [`?features=${revision}`, true], [`?features=${revision}&features=${revision}`, false], ['?features=unknown', false],
    [`?features=${revision},unknown`, false], [`?features=${revision}&extra=1`, false], [`?extra=${revision}`, false], ['?features=', false],
  ] as const)('keeps the exact legacy response unless the one query parameter opts in (%s)', async (query, opted) => {
    const { backend, call } = await fixture();
    const response = await call(`image-edit${query}`, edit);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ ...legacy, ...(opted ? { diagnostic } : {}) });
    expect((await call(`image-edit${query}`, edit)).status).toBe(409);
    expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  });
  it.each([{ ...diagnostic, observedWidth: 0 }, { ...diagnostic, providerBody: 'private provider body' }])('drops malformed diagnostic fields rather than changing full-hold accounting (%j)', async invalid => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('invalid', 'sent', 'Private', invalid));
    const response = await call(`image-edit?features=${revision}`, edit);
    expect(await response.json()).toEqual(legacy);
    expect((await call('image-edit', edit)).status).toBe(409);
    expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  });
  it('does not add diagnostics to success or unrelated paths', async () => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockResolvedValueOnce({ pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, summary: 'Candidate', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' });
    const result = await call(`image-edit?features=${revision}`, edit);
    expect(result.status).toBe(200); expect(await result.json()).not.toHaveProperty('diagnostic');
    const wrongPath = await call(`image-edit/?features=${revision}`, edit);
    expect(wrongPath.status).toBe(404); expect(await wrongPath.json()).not.toHaveProperty('diagnostic');
    const wrongMethod = await call(`image-edit?features=${revision}`);
    expect(wrongMethod.status).toBe(404); expect(await wrongMethod.json()).not.toHaveProperty('diagnostic');
  });
  it('keeps untyped uncertain backend failures conservative', async () => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockRejectedValueOnce(new Error('Private uncertain decoder cleanup'));
    const response = await call(`image-edit?features=${revision}`, edit);
    expect(await response.json()).toEqual({ code: 'image-service-failed', kind: 'unknown', dispatch: 'unknown' });
    expect((await call('image-edit', edit)).status).toBe(409);
  });
  it('Stop suppresses a late closed refusal and never revives the image task', async () => {
    const { backend, call } = await fixture();
    let entered!: () => void, release!: () => void, aborted!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; }), cancelled = new Promise<void>(resolve => { aborted = resolve; });
    vi.mocked(backend.imageEdit).mockImplementationOnce(async (_request, signal) => { signal.addEventListener('abort', aborted, { once: true }); entered(); await gate; throw new ImageServiceFailure('invalid', 'sent', 'Closed refusal.', diagnostic); });
    const pending = call(`image-edit?features=${revision}`, edit); await started;
    const stopping = call('cancel', { taskId: 'task' }); await cancelled; release();
    expect((await stopping).status).toBe(200);
    const response = await pending; expect(response.status).toBe(409); expect(await response.json()).toEqual({ code: 'task-cancelled' });
    expect((await call('image-edit', edit)).status).toBe(409); expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  });
});

it('sends only the closed pricing failure reason and releases a not-sent reservation', async () => {
  const { backend, call } = await fixture();
  vi.mocked(backend.imageEdit).mockRejectedValue(new ImageServiceFailure('input', 'notSent', 'PRIVATE PROVIDER BODY', undefined, 'token-count-rejected'));
  const response = await call(`image-edit?features=${revision}`, edit);
  expect(await response.json()).toEqual({ code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'token-count-rejected' });
  expect((await call(`image-edit?features=${revision}`, edit)).status).toBe(422);
  expect(backend.imageEdit).toHaveBeenCalledTimes(2);
});

it.each(['throw','invalid-pixels'] as const)('sends the receipt and blocks another image after post-response %s',async mode=>{
 const {backend,call}=await fixture(1000);
 const receipt={chargedMicros:120,reservedMicros:100,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:4}};
 if(mode==='throw')vi.mocked(backend.imageEdit).mockRejectedValue(new ImageServiceFailure('invalid','sent','PRIVATE',undefined,undefined,receipt));
 else vi.mocked(backend.imageEdit).mockResolvedValue({ ...receipt,pixels:{width:0,height:1,rgbaBase64:''},summary:'Unusable',measurements:{} });
 const response=await call('image-edit',edit);
 expect(response.status).toBe(mode==='throw'?422:502);
 expect(await response.json()).toMatchObject({code:'image-service-failed',kind:'invalid',dispatch:'sent',receipt});
 expect((await call('image-edit',edit)).status).toBe(409);
 expect(backend.imageEdit).toHaveBeenCalledOnce();
});
