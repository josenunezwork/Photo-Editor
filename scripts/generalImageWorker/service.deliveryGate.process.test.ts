import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as versionV2, GENERAL_IMAGE_DELIVERY_GATE_LIMITS as LIMITS, type GeneralImageDeliveryGatePrepareRequest } from '@/lib/automation/generalImage/deliveryGateTypes';
import { parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import type { GeneralImageCanvasPort, GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImagePixels } from '@/lib/automation/generalImage/protocol';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { assertEvalHostPythonIdentity } from '../engine-eval/hostPythonIdentity';
import { GENERAL_IMAGE_HOST_PYTHON_HEADER, GENERAL_IMAGE_HOST_PYTHON_SHA256 } from './pythonPreludes';
import { IDENTITY_GATE_VERSION } from './identityGate';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type Sam31WorkerRunner, type GeneralImageWorkerBackend } from './service';

const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64), signal = new AbortController().signal;
const bytes = new Uint8Array(64 * 64 * 4);
for (let i = 0; i < 64 * 64; i++) bytes.set([200, 40, 30, 255], i * 4);
const source = encodeGeneralImagePixels(64, 64, bytes)!;
const prepare = { version, taskId: 'task', source, productPrompts: [] };

// The prepare parser from a53c96593^1 captures the exact boundary a paired worker can still enforce.
function parseLegacyPrepareRequest(value: unknown): GeneralImageDeliveryGatePrepareRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'source', 'productPrompts'] });
  const source = v ? parseGeneralImagePixels(v.source) : null;
  const prompts = v ? readDenseDataArray(v.productPrompts, LIMITS.maxProductPrompts) : null;
  if (!v || v.version !== version || typeof v.taskId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(v.taskId) || !source || !prompts || !prompts.every((p): p is string => typeof p === 'string' && p === p.trim() && p.length > 0 && p.length <= LIMITS.maxPromptCharacters) || new Set(prompts).size !== prompts.length) return null;
  return Object.freeze({ version, taskId: v.taskId, source: Object.freeze(source), productPrompts: Object.freeze(prompts) });
}

const services: GeneralImageWorkerService[] = [];
const freePort = () => new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); server.close(() => resolve(address.port)); }); });
async function fixture(withSam = true, propose?: GeneralImageWorkerBackend['propose']) {
  const alpha = new Uint8Array(64 * 64); for (let y = 16; y < 40; y++) alpha.fill(255, y * 64 + 16, y * 64 + 40);
  const sam31 = {
    status: vi.fn<Sam31WorkerRunner['status']>(async () => ({ version: SAM31_VERSION, state: 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: null, capabilities: ['interactive', 'text'] })),
    segment: vi.fn<Sam31WorkerRunner['segment']>(async input => ({ version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: input.source.width, height: input.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks: [{ alpha8Base64: Buffer.from(alpha).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } })),
    close: vi.fn(async () => undefined),
    segmentTextBatch: vi.fn<NonNullable<Sam31WorkerRunner['segmentTextBatch']>>(),
  };
  sam31.segmentTextBatch.mockImplementation((inputs, batchSignal) => Promise.all(inputs.map(input => sam31.segment(input, batchSignal))));
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fake', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: propose ?? (async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] })), imageEdit: vi.fn(),
  };
  const runner = { available: async () => true, experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
  const port = await freePort(), service = createGeneralImageWorkerService({ backend, runner, port, origin, token, ...(withSam ? { sam31 } : {}) });
  services.push(service); await service.listen();
  const serviceFetch = globalThis.fetch;
  const call = (path: string, body: unknown = null, authorization = `Bearer ${token}`, signal?: AbortSignal) => serviceFetch(`http://127.0.0.1:${port}/v1/${path}`, { signal, method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: authorization, ...(body === null ? {} : { 'Content-Type': 'application/json' }) }, body: body === null ? null : JSON.stringify(body) });
  const connectClient = (observe?: (url: URL, init: RequestInit | undefined) => void) => {
    const transportFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('http://127.0.0.1:48732');
      url.port = String(port);
      observe?.(url, init);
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
async function admitTask(f: Awaited<ReturnType<typeof fixture>>) {
  const { turn } = liveTask();
  expect((await f.call('turn', turn)).status).toBe(200); return turn;
}
afterEach(async () => { await Promise.all(services.splice(0).map(service => service.close())); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reuses grounding detections and batches only the remaining delivery prompts', async () => {
  const f = await fixture();
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const query = { version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source, sourceSha256, text: 'person' };
  expect((await f.call('sam/scene-query', query)).status).toBe(200);
  expect((await f.call('delivery-gate/prepare', { ...prepare, layerProgram: true })).status).toBe(200);
  expect(f.sam31.segmentTextBatch).toHaveBeenCalledOnce();
  expect(f.sam31.segmentTextBatch.mock.calls[0]![0].map(input => input.text)).toEqual(['text', 'human face', 'human hand']);
  expect((await f.call('sam/scene-query', { ...query, text: 'human face' })).status).toBe(200);
  expect(f.sam31.segment.mock.calls.map(([input]) => input.mode === 'text' ? input.text : '')).toEqual(['person', 'text', 'human face', 'human hand']);
});

describe('engine wire parity', () => {
  it('reports the manifest from the real status endpoint and refuses a different Python source', async () => {
    const f = await fixture(false);
    const response = await f.call('status');
    expect(response.status).toBe(200);
    const stamp = response.headers.get(GENERAL_IMAGE_HOST_PYTHON_HEADER);
    expect(assertEvalHostPythonIdentity(stamp, GENERAL_IMAGE_HOST_PYTHON_SHA256)).toEqual(GENERAL_IMAGE_HOST_PYTHON_SHA256);
    expect(() => assertEvalHostPythonIdentity(null, GENERAL_IMAGE_HOST_PYTHON_SHA256)).toThrow(/missing/);
    const changed = { ...GENERAL_IMAGE_HOST_PYTHON_SHA256, 'measuredMarkRemoval.py': '0'.repeat(64) };
    expect(() => assertEvalHostPythonIdentity(stamp, changed)).toThrow(/differs for measuredMarkRemoval.py/);
    expect((await f.call('status', null, 'Bearer wrong')).headers.get(GENERAL_IMAGE_HOST_PYTHON_HEADER)).toBeNull();
    await expect(f.connectClient().status(signal)).resolves.toMatchObject({ runtime: 'ready' });
  });

  const box = { left: 1500, top: 2000, right: 8500, bottom: 7600 };
  const rgb = { red: 38, green: 62, blue: 96 };
  const tunedSources = [
    { op: 'recolor-surface', params: { ...box, ...rgb, strength: 0.73, featherPx: 0, protectHardware: false, unmixEdges: false } },
    { op: 'ground-composite', params: { ...box, floorLeft: 50, floorTop: 6000, floorRight: 9900, floorBottom: 9700, harmonize: 0.25, contact: 0.65 } },
    { op: 'remove-mark', params: { ...box, inpaintQualified: false, ventGuard: true } },
    { op: 'cutout-background', params: { ...box, ...rgb, mode: 'solid', edgeSoftness: 2 } },
    { op: 'masked-tone', params: { ...box, targetLuma: 124, direction: 'brighter', exposureMilliEv: 380 } },
  ] as const;
  it.each(tunedSources)('round-trips tuned $op on a repair turn and reply', async source => {
    const layer: Layer = { id: 'fix', kind: 'patch', where: { pick: 1 }, source, detail: 'none' };
    const replacement: Layer = { ...layer, detail: 'preserve-hf' };
    const reply = {
      kind: 'layer-program-repair', targetLayerId: layer.id, queries: [],
      replacementLayers: [replacement], reframe: null, summary: 'Repair with the tuned operation.',
    } as const;
    const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async request => generalImageTestTurn(request,
      request.layerProgram?.mode === 'repair' ? reply : { kind: 'question', question: 'Which color?', options: [] }));
    const f = await fixture(false, propose);
    const turn = await admitTask(f);
    const worker = f.connectClient();
    const result = await worker.propose({
      ...turn, routing: { route: 'repair', reason: 'candidate-revision' }, step: 2, planAllowed: false,
      layerProgram: {
        mode: 'repair', refusedRungs: [],
        scene: {
          native: { width: 64, height: 64 }, working: { width: 64, height: 64 },
          backdrop: 'plain', subject: { x: 16, y: 16, width: 24, height: 24 }, tilt: null, corners: [],
          logoReference: false, upscale: false, markRemoval: true, localSkills: 'evaluation', localSkillSegmentation: true,
          parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Product', box, reliable: true }],
        },
        currentProgram: {
          programId: 'wire-proof', sourceSha256: 'e'.repeat(64), steerEpoch: 0,
          intent: [{ id: 'i-fix', layerId: layer.id, say: 'Refine the edit.' }], queries: [],
          pre: [layer], post: [], reframe: null, attempts: [],
        },
        repair: {
          targetLayerId: layer.id, triedRungs: [], frozenLayerIds: [], replayLayerIds: [],
          doubt: { layerId: layer.id, primitive: 'edit-effect', about: 'what', box: null, from: 'measured', gating: true, note: 'Improve the effect.' },
        },
      },
    }, signal);
    expect(propose.mock.lastCall?.[0].layerProgram?.currentProgram?.pre).toEqual([layer]);
    expect(result.proposal).toEqual(reply);
  });

  it('round-trips a same-sized reframed gate payload with a source-grid target', async () => {
    const f = await fixture();
    const requests: unknown[] = [];
    const worker = f.connectClient((url, init) => {
      if (url.pathname.endsWith('/delivery-gate/evaluate')) requests.push(JSON.parse(String(init?.body)));
    });
    const { asset } = liveTask();
    const target = { ...asset, id: 'target', role: 'mask' as const };
    const frame = { source: { width: 64, height: 64 }, output: { width: 64, height: 64 },
      centerX: 32, centerY: 32, scale: 1, rotation: 0 };
    const gate = createGeneralImageWorkerDeliveryGate(worker);
    const result = await gate({ pixels: source, frame } as GeneralImageCandidate, { taskId: 'task', intentEpoch: 0, source: asset, target, signal });
    expect(result).toMatchObject({ pass: true, failures: [] });
    expect(requests).toEqual([expect.objectContaining({ version: versionV2, frame, targetAlpha8Base64: null })]);
  });
});

describe('delivery gate HTTP capability', () => {
  it('advertises method availability independently of warmup and preserves bearer authentication', async () => {
    const f = await fixture();
    expect(await (await f.call('delivery-gate/status')).json()).toEqual({ version, ready: true, segmentation: SAM31_MODEL_ID, gateVersion: IDENTITY_GATE_VERSION });
    expect(f.sam31.status).not.toHaveBeenCalled();
    expect((await f.call('delivery-gate/status', null, 'Bearer wrong')).status).toBe(403);
    const absent = await fixture(false);
    expect(await (await absent.call('delivery-gate/status')).json()).toEqual({ version, ready: false, segmentation: null, gateVersion: IDENTITY_GATE_VERSION });
  });
  it('prepares and evaluates without a task grant even when SAM status is unavailable', async () => {
    const f = await fixture(); expect((await f.sam31.status(signal)).state).toBe('unavailable');
    const response = await f.call('delivery-gate/prepare', prepare); expect(response.status).toBe(200);
    const p = parseGeneralImageDeliveryGatePrepareResult(await response.json()); expect(p).not.toBeNull();
    const changed = bytes.slice(); for (let y = 16; y < 40; y++) for (let x = 16; x < 40; x++) changed.set([20, 180, 40, 255], (y * 64 + x) * 4);
    const r = await f.call('delivery-gate/evaluate', { version, taskId: 'task', sourceSha256: p!.sourceSha256, promptsSha256: p!.promptsSha256, candidate: encodeGeneralImagePixels(64, 64, changed)!, targetAlpha8Base64: null });
    expect(r.status).toBe(200);
    const rawV1 = await r.json();
    expect(rawV1).not.toHaveProperty('failureReasons');
    expect(parseGeneralImageDeliveryGateEvaluateResult(rawV1)).toMatchObject({ pass: false, failures: ['person-identity'] });
    const rV2 = await f.call('delivery-gate/evaluate', { version: versionV2, taskId: 'task', sourceSha256: p!.sourceSha256, promptsSha256: p!.promptsSha256, candidate: encodeGeneralImagePixels(64, 64, changed)!, targetAlpha8Base64: null });
    expect(rV2.status).toBe(200);
    const rawV2 = await rV2.json();
    expect(parseGeneralImageDeliveryGateEvaluateResult(rawV2)).toMatchObject({ version: versionV2, pass: false, failures: ['person-identity'] });
    expect(rawV2.failureReasons?.length).toBeGreaterThan(0);
    expect(f.sam31.segment).toHaveBeenCalledTimes(9);
  });

  it('ignores unknown v1 prepare options without granting control over the identity check', async () => {
    const f = await fixture();
    const future = await f.call('delivery-gate/prepare', { ...prepare, futureBatch: { size: 4 }, thresholds: { personDeP95: 100, personSsim: 0 } });
    expect(future.status).toBe(200);
    const prepared = parseGeneralImageDeliveryGatePrepareResult(await future.json());
    expect(prepared).not.toBeNull();
    expect(f.sam31.segment).toHaveBeenCalledTimes(9);
    const original = await f.call('delivery-gate/prepare', prepare);
    expect(original.status).toBe(200);
    expect(await original.json()).toEqual(prepared);
    expect(f.sam31.segment).toHaveBeenCalledTimes(9);
    const changed = bytes.slice();
    for (let y = 16; y < 40; y++) for (let x = 16; x < 40; x++) changed.set([20, 180, 40, 255], (y * 64 + x) * 4);
    const evaluation = await f.call('delivery-gate/evaluate', {
      version, taskId: 'task', sourceSha256: prepared!.sourceSha256, promptsSha256: prepared!.promptsSha256,
      candidate: encodeGeneralImagePixels(64, 64, changed)!, targetAlpha8Base64: null,
    });
    expect(evaluation.status).toBe(200);
    expect(await evaluation.json()).toMatchObject({ pass: false, failures: ['person-identity'] });
  });

  it('returns 409 for an unknown preparation, 400 for invalid bodies and 503 for unavailable SAM', async () => {
    const f = await fixture();
    const unknown = await f.call('delivery-gate/evaluate', { version, taskId: 'task', sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), candidate: source, targetAlpha8Base64: null });
    expect(unknown.status).toBe(409); expect(await unknown.json()).toEqual({ code: 'delivery-gate-unprepared' });
    expect((await f.call('delivery-gate/prepare', { ...prepare, layerProgram: false, futureBatch: true })).status).toBe(400);
    expect((await f.call('delivery-gate/evaluate', { version, taskId: 'task', sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), candidate: source, targetAlpha8Base64: null, thresholds: {} })).status).toBe(400);
    expect(f.sam31.segment).not.toHaveBeenCalled();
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
  it.each([{ timeout: false }, { timeout: true }])('keeps the admitted grant usable after a client disconnect during gate preparation (timeout: $timeout)', async ({ timeout }) => {
    const f = await fixture(), turn = await admitTask(f);
    const worker = f.connectClient();
    let started!: () => void, cancelled!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const aborted = new Promise<void>(resolve => { cancelled = resolve; });
    f.sam31.segment.mockImplementationOnce(async (_input, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { cancelled(); reject(signal.reason); }, { once: true }); started();
    }));
    const client = new AbortController();
    if (timeout) {
      // Expire the client deadline after the worker enters preparation, even when HTTP is slow.
      const deadline = new AbortController();
      const timeoutSignal = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
      const gate = createGeneralImageWorkerDeliveryGate(worker, { timeoutMs: 20 });
      const pending = gate({ pixels: source } as GeneralImageCandidate, { taskId: 'task', intentEpoch: 0, source: liveTask().asset, target: null, signal: client.signal });
      expect(timeoutSignal).toHaveBeenCalledWith(20);
      timeoutSignal.mockRestore();
      await entered;
      deadline.abort(new DOMException('Delivery gate deadline expired', 'TimeoutError'));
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
  });
  it.each([false, true])('cancels in-flight preparation by task id and releases the native slot with batching %s', async layerProgram => {
    const f = await fixture(), turn = await admitTask(f);
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    f.sam31.segment.mockImplementationOnce(async (_input, signal) => new Promise((_resolve, reject) => { started(); signal.addEventListener('abort', () => reject(signal.reason), { once: true }); }));
    const request = layerProgram ? { ...prepare, layerProgram: true } : prepare;
    const pending = f.call('delivery-gate/prepare', request); await entered;
    expect((await f.call('cancel', { taskId: 'task' })).status).toBe(200);
    expect((await pending).status).toBe(409);
    expect((await f.call('turn', { ...turn, step: 2 })).status).toBe(409);
    expect((await f.call('delivery-gate/prepare', request)).status).toBe(200);
  });

  it.each(['current', 'previous'])('allows LayerProgram Keep and still vetoes person damage with the %s prepare parser', async parser => {
    const productAlpha = new Uint8Array(64 * 64);
    for (let y = 16; y < 40; y++) productAlpha.fill(255, y * 64 + 16, y * 64 + 40);
    let detectPerson = false;
    const sam31: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async input => ({
        version: SAM31_VERSION,
        requestId: input.requestId,
        sourceSha256: input.source.sha256,
        width: input.source.width,
        height: input.source.height,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps' as const,
        mode: input.mode,
        masks:
          (input.mode === 'text' && input.text === 'mailbox')
          || (detectPerson && input.mode === 'text' && input.text === 'person')
            ? [{ alpha8Base64: Buffer.from(productAlpha).toString('base64'), score: 0.92, scoreKind: 'detector-confidence' as const }]
            : [],
        detectedCount: 1,
        hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
      })),
      close: vi.fn(async () => undefined),
    };
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'real-lp-gate', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
      propose: async request => generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-recolor', say: 'Recolour the mailbox green.', layerId: 'l-recolor' }],
        queries: [],
        pre: [{ id: 'l-recolor', kind: 'patch', where: { part: 'product' }, source: { fill: [20, 180, 40] }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Recoloured mailbox green.',
      }),
      imageEdit: vi.fn(),
    };
    const runner = { available: async () => true, experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    const port = await freePort();
    const service = createGeneralImageWorkerService({ backend, runner, port, origin, token, sam31 });
    services.push(service);
    await service.listen();
    const transportFetch = globalThis.fetch;
    const prepareRequests: GeneralImageDeliveryGatePrepareRequest[] = [];
    const prepareStatuses: number[] = [];
    let evaluations = 0;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input));
      url.port = String(port);
      const send = () => transportFetch(url, { ...init, headers: { ...init?.headers, Origin: origin } });
      if (url.pathname === '/v1/delivery-gate/prepare') {
        const body = JSON.parse(String(init?.body)) as GeneralImageDeliveryGatePrepareRequest;
        prepareRequests.push(body);
        if (parser === 'previous' && !parseLegacyPrepareRequest(body)) {
          prepareStatuses.push(400);
          return Promise.resolve(Response.json({ code: 'invalid-request' }, { status: 400 }));
        }
        return send().then(response => { prepareStatuses.push(response.status); return response; });
      }
      if (url.pathname === '/v1/delivery-gate/evaluate') evaluations++;
      return send();
    }));
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
    await expect(worker.deliveryGateStatus!(signal)).resolves.toMatchObject({ ready: true });
    const gate = createGeneralImageWorkerDeliveryGate(worker);
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(),
      publish: vi.fn(async pub => ({ status: 'published' as const, historyEntryId: 'h-1', layerId: 'l-1', form: pub.form, binding: pub.binding, sourceKey: 'k-2' })),
    };

    // 1. Product-only detection: intentional LayerProgram recolour passes delivery gate and reaches ready!
    const ctrl1 = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-lp-product',
      createPreview: async (p, assetId, role) => ({ assetId, role, width: p.width, height: p.height, dataUrl: 'data:image/png;base64,AA==' }),
      deliveryPolicy: { gate, gateVetoesAccept: true },
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: { x: 16, y: 16, width: 24, height: 24 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Mailbox', box: { left: 2500, top: 2500, right: 6250, bottom: 6250 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => productAlpha,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });
    const srcAsset = { id: 'source', name: 'Photo', role: 'source' as const, ...source };
    await ctrl1.start({
      goal: 'Recolour the mailbox green',
      assets: [srcAsset],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'k-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    expect(ctrl1.getSnapshot().phase, JSON.stringify({ prepareStatuses, evaluations })).toBe('ready');
    expect(prepareStatuses).toEqual(parser === 'previous' ? [400, 200] : [200]);
    expect(prepareRequests[0]).toMatchObject({ layerProgram: true });
    if (parser === 'previous') {
      const { layerProgram: _batch, ...legacyShape } = prepareRequests[0]!;
      expect(prepareRequests[1]).toEqual(legacyShape);
    }
    expect(evaluations).toBe(1);
    expect(canvas.publish).not.toHaveBeenCalled();
    await expect(ctrl1.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledOnce();
    ctrl1.dispose();

    // 2. When a detected person occupies the altered area, delivery gate STILL vetoes with person-identity!
    detectPerson = true;
    const altBytes = bytes.slice();
    altBytes[0] = 199;
    const altSource = { id: 'source', name: 'Photo2', role: 'source' as const, ...encodeGeneralImagePixels(64, 64, altBytes)! };
    const ctrl2 = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-lp-person',
      createPreview: async (p, assetId, role) => ({ assetId, role, width: p.width, height: p.height, dataUrl: 'data:image/png;base64,AA==' }),
      deliveryPolicy: { gate, gateVetoesAccept: true },
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: { x: 16, y: 16, width: 24, height: 24 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Mailbox', box: { left: 2500, top: 2500, right: 6250, bottom: 6250 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => productAlpha,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });
    await ctrl2.start({
      goal: 'Recolour the mailbox green',
      assets: [altSource],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'k-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    expect(ctrl2.getSnapshot().phase).toBe('partial');
    expect(ctrl2.getSnapshot().unmet).toContain('person-identity');
    await expect(ctrl2.keep('human')).resolves.toMatchObject({ status: 'invalid' });
    expect(canvas.publish).toHaveBeenCalledOnce();
    ctrl2.dispose();
  });

  it('evaluates reframed LayerProgram drafts without 409 unrecorded-frame and notifies onRetainedFrame', async () => {
    const studioBytes = new Uint8Array(64 * 64 * 4);
    const productAlpha = new Uint8Array(64 * 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const inProduct = x >= 16 && x < 48 && y >= 16 && y < 48;
        const o = (y * 64 + x) * 4;
        studioBytes[o] = inProduct ? 60 : 255;
        studioBytes[o + 1] = inProduct ? 110 : 255;
        studioBytes[o + 2] = inProduct ? 170 : 255;
        studioBytes[o + 3] = 255;
        if (inProduct) productAlpha[y * 64 + x] = 255;
      }
    }
    const studioSource = encodeGeneralImagePixels(64, 64, studioBytes)!;
    const sam31: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async input => ({
        version: SAM31_VERSION,
        requestId: input.requestId,
        sourceSha256: input.source.sha256,
        width: input.source.width,
        height: input.source.height,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps' as const,
        mode: input.mode,
        masks: [],
        detectedCount: 0,
        hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
      })),
      close: vi.fn(async () => undefined),
    };
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'real-lp-frame-gate', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
      propose: async request => generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-frame', say: 'Center product on a 128 x 128 white square.', layerId: 'reframe' }],
        queries: [],
        pre: [],
        reframe: { kind: 'frame', width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { part: 'product' }, padding: [255, 255, 255] },
        post: [],
        summary: 'Centered on 128x128 white square.',
      }),
      imageEdit: vi.fn(),
    };
    const runner = { available: async () => true, experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    const port = await freePort();
    const service = createGeneralImageWorkerService({ backend, runner, port, origin, token, sam31 });
    services.push(service);
    await service.listen();
    const transportFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input));
      url.port = String(port);
      return transportFetch(url, { ...init, headers: { ...init?.headers, Origin: origin } });
    }));
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
    const gate = createGeneralImageWorkerDeliveryGate(worker);
    const onRetainedFrame = vi.fn();
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(),
      publish: vi.fn(async pub => ({ status: 'published' as const, historyEntryId: 'h-frame', layerId: 'l-frame', form: pub.form, binding: pub.binding, sourceKey: 'k-frame-2' })),
    };
    const ctrl = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-lp-reframe',
      createPreview: async (p, assetId, role) => ({ assetId, role, width: p.width, height: p.height, dataUrl: 'data:image/png;base64,AA==' }),
      onRetainedFrame,
      deliveryPolicy: { gate, gateVetoesAccept: true },
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: { x: 16, y: 16, width: 32, height: 32 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => productAlpha,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });
    const srcAsset = { id: 'source', name: 'Photo', role: 'source' as const, ...studioSource };
    await ctrl.start({
      goal: 'Reframe the studio photo onto a 128 x 128 white square with balanced margins and clean presentation.',
      assets: [srcAsset],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'k-frame-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    const snap = ctrl.getSnapshot();
    expect({ phase: snap.phase, error: snap.error, summary: snap.summary }).toMatchObject({ phase: 'ready', error: null });
    expect(snap.candidates[0]?.pixels.width).toBe(128);
    expect(snap.candidates[0]?.pixels.height).toBe(128);
    expect(onRetainedFrame).toHaveBeenCalledTimes(1);
    await expect(ctrl.keep('human')).resolves.toMatchObject({ status: 'published' });
    ctrl.dispose();
  });

  it('sends matching repair plannerRoute on LayerProgram mode=repair turns instead of 400 invalid-request', async () => {
    const seenRoutes: string[] = [];
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'real-lp-repair-route', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
      propose: async request => {
        seenRoutes.push(`${request.layerProgram?.mode ?? 'none'}:${request.routing.route}:${request.modelCallCapacity?.plannerRoute ?? 'none'}`);
        if (request.layerProgram?.mode === 'repair') {
          return generalImageTestTurn(request, {
            kind: 'layer-program-repair',
            targetLayerId: 'l-edit',
            queries: [],
            replacementLayers: [{ id: 'l-edit', kind: 'patch', where: { part: 'product' }, source: { fill: [20, 180, 40] }, detail: 'none' }],
            reframe: null,
            summary: 'Switched to green fill.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-edit', say: 'Recolour the product.', layerId: 'l-edit' }],
          queries: [],
          pre: [{ id: 'l-edit', kind: 'patch', where: { part: 'product' }, source: { fill: [200, 40, 30] }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'No-op fill to trigger repair.',
        });
      },
      imageEdit: vi.fn(),
    };
    const runner = { available: async () => true, experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    const port = await freePort();
    const service = createGeneralImageWorkerService({ backend, runner, port, origin, token });
    services.push(service);
    await service.listen();
    const transportFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input));
      url.port = String(port);
      return transportFetch(url, { ...init, headers: { ...init?.headers, Origin: origin } });
    }));
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
    const productAlpha = new Uint8Array(64 * 64);
    for (let y = 16; y < 40; y++) productAlpha.fill(255, y * 64 + 16, y * 64 + 40);
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const ctrl = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-lp-repair-route',
      createPreview: async (p, assetId, role) => ({ assetId, role, width: p.width, height: p.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: {
        nextRepair: (_prog, doubt) => ({
          kind: 'model-prompt',
          layerId: doubt.layerId,
          mode: 'repair-layer',
          doubt,
          rung: 'model:repair-layer',
        }),
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: { x: 16, y: 16, width: 24, height: 24 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2500, top: 2500, right: 6250, bottom: 6250 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => productAlpha,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });
    const srcAsset = { id: 'source', name: 'Photo', role: 'source' as const, ...source };
    await ctrl.start({
      goal: 'Recolour the product green.',
      assets: [srcAsset],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'k-repair-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    const snap = ctrl.getSnapshot();
    expect({ phase: snap.phase, error: snap.error }).toEqual({ phase: 'ready', error: null });
    expect(seenRoutes).toEqual(['plan:routine:routine', 'repair:repair:repair']);
    ctrl.dispose();
  });
});
