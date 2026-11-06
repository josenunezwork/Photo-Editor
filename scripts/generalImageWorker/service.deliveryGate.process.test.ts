import { parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version } from '@/lib/automation/generalImage/deliveryGateTypes';
import { parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA } from '@/lib/automation/generalImage/intermediateTaskTypes';
import { parseGeneralImageIntermediateGenerateResult } from '@/lib/automation/generalImage/intermediateTaskProtocol';
import { IntermediateArtifactTaskHost } from './intermediateArtifactTaskHost';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type Sam31WorkerRunner, type GeneralImageWorkerBackend } from './service';

const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64), signal = new AbortController().signal;
const bytes = new Uint8Array(64 * 64 * 4);
for (let i = 0; i < 64 * 64; i++) bytes.set([200, 40, 30, 255], i * 4);
const source = encodeGeneralImagePixels(64, 64, bytes)!;
const prepare = { version, taskId: 'task', source, productPrompts: [] };
const services: GeneralImageWorkerService[] = [];
const freePort = () => new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); server.close(() => resolve(address.port)); }); });
async function fixture(withSam = true) {
  const alpha = new Uint8Array(64 * 64); for (let y = 16; y < 40; y++) alpha.fill(255, y * 64 + 16, y * 64 + 40);
  const sam31 = {
    status: vi.fn<Sam31WorkerRunner['status']>(async () => ({ version: SAM31_VERSION, state: 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: null, capabilities: ['interactive', 'text'] })),
    segment: vi.fn<Sam31WorkerRunner['segment']>(async input => ({ version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: input.source.width, height: input.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks: [{ alpha8Base64: Buffer.from(alpha).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } })),
    close: vi.fn(async () => undefined),
  };
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fake', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] }), imageEdit: vi.fn(),
  };
  const runner = { available: async () => true, experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
  const port = await freePort(), service = createGeneralImageWorkerService({ backend, runner, port, origin, token, ...(withSam ? { sam31 } : {}) });
  services.push(service); await service.listen();
  const serviceFetch = globalThis.fetch;
  const call = (path: string, body: unknown = null, authorization = `Bearer ${token}`, signal?: AbortSignal) => serviceFetch(`http://127.0.0.1:${port}/v1/${path}`, { signal, method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: authorization, ...(body === null ? {} : { 'Content-Type': 'application/json' }) }, body: body === null ? null : JSON.stringify(body) });
  const connectClient = () => {
    const transportFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('http://127.0.0.1:48732');
      url.port = String(port);
      return transportFetch(url, { ...init, headers: { ...init?.headers, Origin: origin } });
    }));
    return createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
  };
  return { call, sam31, runner, backend, connectClient };
}
function liveTask() {
    const asset = { id: 'source', name: 'Photo', role: 'source' as const, ...source };
    const turn: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: 'Restore color', assets: [{ id: asset.id, name: asset.name, role: asset.role, width: asset.width, height: asset.height }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1 };
  return { asset, turn };
}
async function admitTask(f: Awaited<ReturnType<typeof fixture>>, intermediate: boolean) {
  const { asset, turn } = liveTask();
  if (!intermediate) { expect((await f.call('turn', turn)).status).toBe(200); return turn; }
  const status = await f.backend.status(signal);
  const imageService = { provider: 'openai', model: 'fake-image', maxCostMicrosPerCall: 10, executionRevision: 'fake-v1' };
  f.backend.status = async () => ({ ...status, imageService, modelRouting: parseGeneralImageModelRoutingPolicy({ ...GENERAL_IMAGE_TEST_POLICY, 'expert-critic': { model: 'gpt-6-luna', maxCostMicrosPerCall: 210000 } })! });
  f.backend.reviewIntermediate = vi.fn();
  vi.mocked(f.backend.imageEdit).mockResolvedValue({ pixels: source, summary: 'Fake edit.', measurements: {}, chargedMicros: 1, costStatus: 'reported' });
  Object.assign(f.runner, { qualifiedPythonTools: () => ({ imageId: `sha256:${'a'.repeat(64)}`, matteForeground: { revision: 'pymatting-cf-ml-v1' } }) });
  const fullSupport = createHash('sha256').update(new Uint8Array(bytes.length).fill(255)).digest('hex');
  const admitted: GeneralImageModelRequest = { ...turn, imageServicesAllowed: true, maxImageCostMicros: 100, imageService,
    intermediateAdmission: { version: GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA, auxiliaryScope: 'source-extent', sourceSha256: createHash('sha256').update(bytes).digest('hex'), auxiliaryEnvelopeSha256: fullSupport, finalSupportSha256: fullSupport } };
  expect((await f.call('turn', admitted)).status).toBe(200);
  const regions = await f.call('region', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, assets: [asset], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'mailbox', exemplarBox: null } } });
  expect(regions.status).toBe(200);
  const region = parseGeneralImageRegionResult(await regions.json())?.regions[0];
  expect(region).toBeDefined();
  const generated = await f.call('intermediate/generate', { version: GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA, taskId: 'task', intentEpoch: 0, source: asset, mask: null, synthesisRegionId: region!.id, prompt: 'Fake intermediate' });
  expect(generated.status).toBe(200);
  expect(parseGeneralImageIntermediateGenerateResult(await generated.json())?.state.stage).toBe('ready');
  return admitted;
}
afterEach(async () => { await Promise.all(services.splice(0).map(service => service.close())); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('delivery gate HTTP capability', () => {
  it('advertises method availability independently of warmup and preserves bearer authentication', async () => {
    const f = await fixture();
    expect(await (await f.call('delivery-gate/status')).json()).toEqual({ version, ready: true, segmentation: SAM31_MODEL_ID, gateVersion: 1 });
    expect(f.sam31.status).not.toHaveBeenCalled();
    expect((await f.call('delivery-gate/status', null, 'Bearer wrong')).status).toBe(403);
    const absent = await fixture(false);
    expect(await (await absent.call('delivery-gate/status')).json()).toEqual({ version, ready: false, segmentation: null, gateVersion: 1 });
  });
  it('prepares and evaluates without a task grant even when SAM status is unavailable', async () => {
    const f = await fixture(); expect((await f.sam31.status(signal)).state).toBe('unavailable');
    const response = await f.call('delivery-gate/prepare', prepare); expect(response.status).toBe(200);
    const p = parseGeneralImageDeliveryGatePrepareResult(await response.json()); expect(p).not.toBeNull();
    const changed = bytes.slice(); for (let y = 16; y < 40; y++) for (let x = 16; x < 40; x++) changed.set([20, 180, 40, 255], (y * 64 + x) * 4);
    const r = await f.call('delivery-gate/evaluate', { version, taskId: 'task', sourceSha256: p!.sourceSha256, promptsSha256: p!.promptsSha256, candidate: encodeGeneralImagePixels(64, 64, changed)!, targetAlpha8Base64: null });
    expect(r.status).toBe(200); expect(parseGeneralImageDeliveryGateEvaluateResult(await r.json())).toMatchObject({ pass: false, failures: ['product-hue', 'person-identity'] });
    expect(f.sam31.segment).toHaveBeenCalledTimes(9);
  });
  it('returns 409 for an unknown preparation, 400 for invalid bodies and 503 for unavailable SAM', async () => {
    const f = await fixture();
    const unknown = await f.call('delivery-gate/evaluate', { version, taskId: 'task', sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), candidate: source, targetAlpha8Base64: null });
    expect(unknown.status).toBe(409); expect(await unknown.json()).toEqual({ code: 'delivery-gate-unprepared' });
    for (const path of ['prepare', 'evaluate']) expect((await f.call(`delivery-gate/${path}`, { ...prepare, thresholds: {} })).status).toBe(400);
    f.sam31.segment.mockRejectedValueOnce(Error('unavailable'));
    const failure = await f.call('delivery-gate/prepare', prepare); expect(failure.status).toBe(503); expect(await failure.json()).toEqual({ code: 'delivery-gate-unavailable' });
    expect((await f.call('delivery-gate/prepare', prepare)).status).toBe(200);
    const absent = await fixture(false); expect((await absent.call('delivery-gate/prepare', prepare)).status).toBe(503);
  });
  it('rejects substituted SAM identity over HTTP', async () => {
    const f = await fixture(), segment = f.sam31.segment.getMockImplementation()!;
    f.sam31.segment.mockImplementationOnce(async (input, signal) => ({ ...await segment(input, signal), sourceSha256: 'f'.repeat(64) }));
    expect((await f.call('delivery-gate/prepare', prepare)).status).toBe(503);
  });
  it('keeps all eight task region operations available after the nine-prompt gate preparation', async () => {
    const f = await fixture();
    const { asset, turn } = liveTask();
    expect((await f.call('turn', turn)).status).toBe(200);
    expect((await f.call('delivery-gate/prepare', prepare)).status).toBe(200);
    const region = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, assets: [asset], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'mailbox', exemplarBox: null } } };
    for (let i = 0; i < 8; i++) expect((await f.call('region', region)).status).toBe(200);
    expect((await f.call('region', region)).status).toBe(409);
  });
  it.each([{ intermediate: false, timeout: false }, { intermediate: true, timeout: false }, { intermediate: false, timeout: true }, { intermediate: true, timeout: true }])('keeps the admitted grant usable after a client disconnect during gate preparation ($intermediate, timeout: $timeout)', async ({ intermediate, timeout }) => {
    const f = await fixture(), turn = await admitTask(f, intermediate);
    const retire = vi.spyOn(IntermediateArtifactTaskHost.prototype, 'retire');
    const worker = f.connectClient();
    let started!: () => void, cancelled!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const aborted = new Promise<void>(resolve => { cancelled = resolve; });
    f.sam31.segment.mockImplementationOnce(async (_input, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { cancelled(); reject(signal.reason); }, { once: true }); started();
    }));
    const client = new AbortController();
    if (timeout) {
      const gate = createGeneralImageWorkerDeliveryGate(worker, { timeoutMs: 20 });
      const pending = gate({ pixels: source } as GeneralImageCandidate, { taskId: 'task', intentEpoch: 0, source: liveTask().asset, target: null, signal: client.signal });
      await entered;
      expect(await pending).toMatchObject({ pass: false });
    } else {
      const pending = worker.prepareDeliveryGate!(prepare, client.signal);
      const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await entered; client.abort(); await rejection;
    }
    await aborted;
    const next = await f.call('turn', { ...turn, step: 2 });
    expect(next.status).toBe(200);
    expect((await f.call('delivery-gate/prepare', prepare)).status).toBe(200);
    expect(f.runner.cancel).not.toHaveBeenCalled();
    expect(retire).not.toHaveBeenCalled();
  });
  it.each([false, true])('cancels an in-flight preparation by task id and releases the native slot for retry (intermediate: %s)', async intermediate => {
    const f = await fixture(), turn = await admitTask(f, intermediate);
    const retire = vi.spyOn(IntermediateArtifactTaskHost.prototype, 'retire');
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    f.sam31.segment.mockImplementationOnce(async (_input, signal) => new Promise((_resolve, reject) => { started(); signal.addEventListener('abort', () => reject(signal.reason), { once: true }); }));
    const pending = f.call('delivery-gate/prepare', prepare); await entered;
    expect((await f.call('cancel', { taskId: 'task' })).status).toBe(200);
    expect((await pending).status).toBe(409);
    if (intermediate) expect(retire).toHaveBeenCalled();
    expect((await f.call('turn', { ...turn, step: 2 })).status).toBe(409);
    expect((await f.call('delivery-gate/prepare', prepare)).status).toBe(200);
  });
});
