import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as jpeg from 'jpeg-js';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { ENGINE_PICTURES_PATH } from '@/lib/platform/host/desktopBridgeContract';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import type { MethodAuthorTransport } from './methodAuthoring';
import { RESTART_QUIET_MS } from './restartHold';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageWorkerServiceOptions } from './service';

const origin = 'http://127.0.0.1:38483';
const token = 'c'.repeat(64);
const policy = {
  policyId: 'd'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 10 },
  repair: { model: 'repair', maxCostMicrosPerCall: 20 },
  critic: { model: 'critic', maxCostMicrosPerCall: 10 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
};
const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-v4' };
const jpegUrl = (shade: number) => `data:image/jpeg;base64,${Buffer.from(jpeg.encode({ width: 2, height: 2, data: Buffer.alloc(16, shade) }, 85).data).toString('base64')}`;
const methodRequest = () => ({
  version: PROJECT_METHOD_AUTHORING.version, runId: randomUUID(), samples: [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample', width: 2, height: 2, dataUrl: jpegUrl(n * 80) })),
  request: 'Centre the products on white', recipient: 'openai', capMicros: PROJECT_METHOD_AUTHORING.capMicros, confirmed: true,
});
const turn = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', assignmentId: 'task-1', assignmentAllowanceMicros: 2_000_000, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Warm the lighting.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }],
  journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
  imageServicesAllowed: true, imageService, maxImageCostMicros: 2_000_000, requirements: [{ id: 'req-1', text: 'Warm the lighting.', status: 'open' }], step: 1,
};

let service = null as GeneralImageWorkerService | null;
let directory = '';
afterEach(async () => { vi.restoreAllMocks(); await service?.close(); service = null; await rm(directory, { recursive: true, force: true }); });

/** Past the quiet time, so only what is really open can say no. */
async function later(): Promise<void> {
  // The engine notes the end of a request just after its reply arrives here.
  await new Promise(resolve => setTimeout(resolve, 50));
  const real = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(real + RESTART_QUIET_MS + 1);
}

async function start(dispatch: MethodAuthorTransport['dispatch']) {
  directory = await mkdtemp(join(tmpdir(), 'restart-hold-'));
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const address = probe.address(); probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port')))); });
  });
  const backend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'w', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService }),
    // The task stops here and waits for the person's answer.
    propose: async (request: { taskId: string; intentEpoch: number }) => ({
      proposal: { kind: 'question', question: 'Ready?', options: [] },
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: 'routine', model: 'routine', reservedMicros: 10,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    }),
  } as unknown as GeneralImageWorkerBackend;
  service = createGeneralImageWorkerService({ origin, token, port, backend, methodAuthoringDirectory: directory,
    methodAuthor: { recipient: 'openai', model: 'test', reserveMicros: 500_000, dispatch },
    runner: { available: async () => true, cancel: async () => undefined, close: async () => undefined } as unknown as GeneralImageWorkerServiceOptions['runner'] });
  await service.listen();
  const post = (path: string, body: unknown, authorization = `Bearer ${token}`) => fetch(`http://127.0.0.1:${port}/v1/${path}`,
    { method: 'POST', headers: { Origin: origin, Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const pictures = async (authorization = `Bearer ${token}`) => { const reply = await fetch(`http://127.0.0.1:${port}${ENGINE_PICTURES_PATH}`, { headers: { Origin: origin, Authorization: authorization } }); return [reply.status, await reply.json()]; };
  return { post, pictures, backend, hold: async (authorization?: string) => (await post('restart-hold', {}, authorization)).status };
}

it('says what it makes pictures with to the app’s own link only, and never counts as work', async () => {
  const f = await start(vi.fn<MethodAuthorTransport['dispatch']>());
  expect(await f.pictures()).toEqual([404, { code: 'not-found' }]);
  for (const pictures of ['checking', { uses: ['agy'], holds: ['agy'] }] as const) {
    f.backend.picturesInUse = async () => pictures;
    expect(await f.pictures()).toEqual([200, { pictures }]);
  }
  expect((await f.pictures('Bearer wrong'))[0]).toBe(403);
  expect(await f.hold()).toBe(200);
});

it('an unused engine agrees to a restart once, then takes no new work', async () => {
  const dispatch = vi.fn<MethodAuthorTransport['dispatch']>();
  const f = await start(dispatch);
  expect(await f.hold('Bearer wrong')).toBe(403);
  expect(await f.hold()).toBe(200);
  expect((await f.post(PROJECT_METHOD_AUTHORING.path, methodRequest())).status).toBe(503);
  expect(dispatch).not.toHaveBeenCalled();
});

it('a Method being written is work: no restart, and its paid call goes on', async () => {
  let sent = () => undefined as void, finish = () => undefined as void, aborted = false, waited = false;
  const dispatched = new Promise<void>(resolve => { sent = resolve; });
  const f = await start(async (_admission, _samples, signal, onPaidDispatch) => {
    await onPaidDispatch?.();
    signal.addEventListener('abort', () => { aborted = true; });
    sent();
    // Only the first call is held; an empty answer is asked again.
    if (!waited) { waited = true; await new Promise<void>(resolve => { finish = resolve; }); }
    return { method: null, actualMicros: 1234 };
  });
  const reply = f.post(PROJECT_METHOD_AUTHORING.path, methodRequest());
  await dispatched;
  await later();
  expect(await f.hold()).toBe(409);
  expect(aborted).toBe(false);
  finish();
  expect((await reply).status).toBe(200);
  await (await reply).text();
  // Between two calls of the same run the engine holds nothing, and is still in use.
  expect(await f.hold()).toBe(409);
});

it('a task waiting for the person’s answer is work', async () => {
  const f = await start(vi.fn());
  expect((await f.post('turn', turn)).status).toBe(200);
  await later();
  expect(await f.hold()).toBe(409);
});
