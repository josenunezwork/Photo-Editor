import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { Sam2CleanupUncertainError } from './sam2Runner';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageComputeRunner, type GeneralImageWorkerService } from './service';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, type Sam2Response } from '@/lib/segmentation/sam2Protocol';
const origin = 'http://127.0.0.1:38481'; const token = 'a'.repeat(64);
const payload: GeneralImageModelRequest = { version: 'general-image-v5', taskId: 'task', intentEpoch: 0, role: 'planner', planAllowed: true, goal: 'Restore color', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, maxImageCostMicros: 250000, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1 };
let service: GeneralImageWorkerService | null = null;
const freePort = () => new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); const port = address.port; server.close(() => resolve(port)); }); });
async function fixture() {
 const port = await freePort();
 const backend: GeneralImageWorkerBackend = { status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({ version: 'general-image-v5', workerId: 'fixture', runtime: 'ready', provider: 'fixture', model: 'fixture', providerReady: true, imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 250000 } })), propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => request.role === 'critic' ? ({ kind: 'critique', verdict: 'accept', summary: 'checked', issues: [] }) : ({ kind: 'question', question: 'Which color?', options: [] })), imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async request => ({ pixels: { width: request.source.width, height: request.source.height, rgbaBase64: request.source.rgbaBase64 }, summary: 'edited', measurements: {}, chargedMicros: 250000, costStatus: 'upper-bound' })) };
 const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn<GeneralImageComputeRunner['experiment']>(async request => ({ kind: 'candidate', pixels: { width: request.assets[0]!.width, height: request.assets[0]!.height, rgbaBase64: request.assets[0]!.rgbaBase64 }, report: { summary: 'computed', measurements: {} } })), cancel: vi.fn(async () => undefined) };
 const samResponse: Sam2Response = { version: SAM2_VERSION, requestId: 'sam_1', sourceSha256: 'a'.repeat(64), width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: 0.9 }], elapsedMs: { encode: 1, decode: 1 } };
 const sam2 = { status: vi.fn(async () => ({ version: SAM2_VERSION, state: 'ready' as const, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps' as const })), segment: vi.fn(async () => samResponse), close: vi.fn(async () => undefined) };
 service = createGeneralImageWorkerService({ backend, runner, sam2, port, origin, token }); await service.listen();
 const call = (path: string, body: unknown = null, headers: Record<string,string> = {}) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: body === null ? null : JSON.stringify(body) });
 return { call, backend, runner, sam2, port };
}
afterEach(async () => { await service?.close(); service = null; vi.unstubAllGlobals(); });
describe('paired worker HTTP boundary', () => {
 it('closes further admission when native process cleanup is uncertain', async () => {
  const { call, sam2, backend } = await fixture();
  sam2.segment.mockRejectedValueOnce(new Sam2CleanupUncertainError());
  const request = { version: SAM2_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/segment', request)).status).toBe(502);
  expect((await call('turn', payload)).status).toBe(503);
  expect((await call('status')).status).toBe(503);
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it.each(['general-image-v1', 'general-image-v2', 'general-image-v3', 'general-image-v4'])('refuses obsolete %s requests before granting a task', async (version) => {
  const { call, backend } = await fixture();
  const response = await call('turn', { ...payload, version });
  expect(response.status).toBe(426);
  expect(await response.json()).toEqual({ code: 'worker-update-required' });
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it('requires exact authentication and Origin and sends direct inert proposals', async () => {
  const {call} = await fixture();
  expect((await call('status', null, { Origin: 'https://untrusted.example' })).status).toBe(403);
  expect((await call('status', null, { Authorization: 'Bearer wrong' })).status).toBe(403);
  expect((await call('status')).status).toBe(200);
  expect(await (await call('turn', payload)).json()).toMatchObject({kind:'question'});
  expect((await call('turn', {...payload,role:'critic',planAllowed:false,requirements:[{ id: 'req-1', text: 'Restore color' }],imageServicesAllowed:false})).status).toBe(200);
 });
 it('keeps SAM metadata and prompted masks behind the same paired boundary', async () => {
  const { call, sam2 } = await fixture();
  expect((await call('sam/status')).status).toBe(200);
  const request = { version: SAM2_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/segment', request)).status).toBe(200);
  expect(sam2.segment).toHaveBeenCalledTimes(1);
  expect((await call('sam/segment', { ...request, extra: true })).status).toBe(400);
  expect((await call('sam/status', null, { Authorization: 'Bearer wrong' })).status).toBe(403);
 });
  it('stores task-bound effective SAM regions without changing the original task asset manifest', async () => {
   const { call, sam2 } = await fixture();
   expect((await call('turn', payload)).status).toBe(200);
   const bytes = Buffer.from([10, 20, 30, 255]);
   const sha256 = createHash('sha256').update(bytes).digest('hex');
   sam2.segment.mockResolvedValueOnce({ version: SAM2_VERSION, requestId: 'region_1', sourceSha256: sha256, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: 0.9 }], elapsedMs: { encode: 1, decode: 1 } });
   const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: bytes.toString('base64') };
   const request = { version: 'general-image-v5', taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM2_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } };
   const response = await call('region', request);
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({ regions: [{ taskId: 'task', intentEpoch: 1, sourceSha256: sha256, modelId: SAM2_MODEL_ID, scoreKind: 'predicted-iou', alpha8Base64: '/w==' }] });
   expect((await call('region', { ...request, assets: [{ ...source, rgbaBase64: Buffer.from([1, 2, 3, 255]).toString('base64') }] })).status).toBe(409);
  });
 it('round-trips native and derived regions through the HTTP service and actual worker client', async () => {
  const { sam2, port } = await fixture();
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
   const url = new URL(String(input));
   if (url.origin !== 'http://127.0.0.1:48732') throw new Error('unexpected worker origin');
   url.port = String(port);
   const headers = new Headers(init?.headers);
   headers.set('Origin', origin);
   return nativeFetch(url, { ...init, headers });
  });
  const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
  const signal = new AbortController().signal;
  await client.propose(payload, signal);
  const bytes = Buffer.from([10, 20, 30, 255]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  sam2.segment.mockResolvedValueOnce({ version: SAM2_VERSION, requestId: 'region_1', sourceSha256: sha256, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: 0.9 }], elapsedMs: { encode: 1, decode: 1 } });
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: bytes.toString('base64') };
  const request = { version: 'general-image-v5' as const, taskId: 'task', intentEpoch: 1, assets: [source] };
  const result = await client.region!({ ...request, operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM2_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } }, signal);
  expect(result).toMatchObject({ outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false }, regions: [{ taskId: 'task', sourceSha256: sha256, provenance: 'model', modelId: SAM2_MODEL_ID, alpha8Base64: '/w==' }] });
  expect(result.regions[0]?.maskSha256).toBe(createHash('sha256').update(Buffer.from([255])).digest('hex'));
  const derived = await client.region!({ ...request, operation: { kind: 'derive', operation: 'dilate', regionIds: [result.regions[0]!.id], radiusPx: 1 } }, signal);
  expect(derived).toMatchObject({ outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false }, regions: [{ provenance: 'derived', modelId: 'derived', parentIds: [result.regions[0]!.id], alpha8Base64: '/w==' }] });
 });
 it('refuses a wholly protected target region before local or billed dispatch', async () => {
  const { call, sam2, backend, runner } = await fixture();
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
  const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, width: 1, height: 1, rgbaBase64: Buffer.from([0, 0, 0, 0]).toString('base64') };
  const task = { ...payload, assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }, { id: mask.id, name: mask.name, role: mask.role, width: 1, height: 1 }] };
  expect((await call('turn', task)).status).toBe(200);
  const sha256 = createHash('sha256').update(Buffer.from([10, 20, 30, 255])).digest('hex');
  sam2.segment.mockResolvedValueOnce({ version: SAM2_VERSION, requestId: 'region_1', sourceSha256: sha256, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: 0.9 }], elapsedMs: { encode: 1, decode: 1 } });
  const region = { version: 'general-image-v5', taskId: 'task', intentEpoch: 1, assets: [source, mask], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM2_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } };
  expect((await call('region', region)).status).toBe(200);
  const edit = { version: 'general-image-v5', taskId: 'task', intentEpoch: 1, prompt: 'Change it.', source, mask, targetRegionId: 'region_1_1', maxCostMicros: 250000 };
  expect((await call('image-edit', edit)).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
  const experiment = { version: 'general-image-v5', taskId: 'task', intentEpoch: 1, program: 'def edit(images, context): return {}', targetRegionId: 'region_1_1', assets: [source, mask] };
  expect((await call('experiment', experiment)).status).toBe(409);
  expect(runner.experiment).not.toHaveBeenCalled();
 });
 it('retains task revocation and independently enforces model-call limits', async () => {
  const {call,backend} = await fixture();
  for(let i=0;i<24;i+=1) expect((await call('turn',payload)).status).toBe(200);
  expect((await call('turn',payload)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(24);
  expect((await call('cancel',{taskId:'future'})).status).toBe(200);
  expect((await call('turn',{...payload,taskId:'future'})).status).toBe(409);
 });
 it('keeps the operation slot while cancellation waits for provider settlement', async () => {
  const {call,backend} = await fixture();
  let finish!:()=>void;
  backend.propose = vi.fn<GeneralImageWorkerBackend['propose']>(async (_request,signal) => { await new Promise<void>(resolve => {finish=resolve;signal.addEventListener('abort',()=>resolve(),{once:true});}); return {kind:'question',question:'stale',options:[]}; });
  const turn=call('turn',payload); await vi.waitFor(()=>expect(backend.propose).toHaveBeenCalledTimes(1));
  expect((await call('turn',{...payload,taskId:'second'})).status).toBe(409);
  expect((await call('status')).status).toBe(200);
  expect((await call('turn',{...payload,taskId:'second'})).status).toBe(409);
  expect((await call('cancel',{taskId:'task'})).status).toBe(200);
  expect((await turn).status).toBe(409); finish();
  expect((await call('turn',payload)).status).toBe(409);
 });
 it('reserves a complete external image allowance before a billed request', async () => {
  const {call,backend} = await fixture(); await call('turn',payload);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:'general-image-v5',taskId:'task',intentEpoch:0,prompt:'edit',source,mask:null,maxCostMicros:249999};
  expect((await call('image-edit',edit)).status).toBe(409);expect(backend.imageEdit).not.toHaveBeenCalled();
  await call('image-edit',{...edit,maxCostMicros:250000});
  expect((await call('image-edit',{...edit,maxCostMicros:250000})).status).toBe(409);expect(backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('returns only a typed model refusal record for a rejected model turn', async () => {
  const {call,backend} = await fixture();
  backend.propose = vi.fn(async () => { throw new GeneralImageModelTurnError('invalid-json'); });
  const response = await call('turn', payload);
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ code: 'model-turn-refused', reason: 'invalid-json' });
 });
 it('returns an observation as a closed successful experiment outcome', async () => {
  const {call,runner} = await fixture();
  runner.experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async () => ({ kind: 'observation', report: { summary: 'The defect is local.', measurements: { 'area pixels': 1 } } }));
  expect((await call('turn', payload)).status).toBe(200);
  const experiment = { version: 'general-image-v5', taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] };
  const response = await call('experiment', experiment);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ kind: 'observation', report: { summary: 'The defect is local.', measurements: { 'area pixels': 1 } } });
 });
 it('admits code-only repair under the original paired task without visual sharing', async () => {
  const {call,backend} = await fixture();
  const initial = { ...payload, shareEvidence: false };
  expect((await call('turn', initial)).status).toBe(200);
  const repair = { ...initial, previousProgram: 'def edit(images, context): return {}' };
  expect((await call('turn', repair)).status).toBe(200);
  expect(vi.mocked(backend.propose).mock.calls[1]![0]).toEqual({ ...repair, browserMeasurement: null });
 });
 it('keeps the initial asset identity while admitting a later candidate preview to critic and planner turns', async () => {
  const {call} = await fixture();
  expect((await call('turn', payload)).status).toBe(200);
  const experiment = { version: 'general-image-v5', taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] };
  expect((await call('experiment', experiment)).status).toBe(200);
  const preview = { assetId: 'candidate', role: 'candidate', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1, height: 1 };
  expect((await call('turn', { ...payload, role: 'critic', planAllowed: false, requirements: [{ id: 'req-1', text: 'Restore color' }], imageServicesAllowed: false, previews: [preview] })).status).toBe(200);
  expect((await call('turn', { ...payload, previews: [preview], previousProgram: 'def edit(images, context): return {}' })).status).toBe(200);
 });
});
