import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE as feature } from '@/lib/automation/generalImage/localCriticTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
import { ImageServiceFailure } from './imageServiceFailure';

const W = 60, H = 40;
const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64);
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };
function photo(): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i - x) / W, value = Math.round(80 + 2 * y + 30 * Math.sin(0.7 * x + 0.3 * y) + ((x - 35) ** 2 + (y - 22) ** 2 < 80 ? -50 : 0));
    bytes.set([value + 20, value, Math.max(0, value - 20), 255], i * 4);
  }
  return bytes;
}
const sourceBytes = photo();
const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(W, H, sourceBytes)! };
/** The photo drawn smaller inside white padding, as a model whose output shape differs returns it. */
function padded(): Uint8Array {
  const out = new Uint8Array(W * H * 4).fill(255), left = 6, top = 4, width = W - 12, height = H - 8;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(W - 1, Math.floor((x + 0.5) * W / width)), sy = Math.min(H - 1, Math.floor((y + 0.5) * H / height));
    out.set(sourceBytes.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), ((top + y) * W + left + x) * 4);
  }
  return out;
}
function checkered(): Uint8Array {
  const out = sourceBytes.slice();
  for (let y = 8; y < 32; y++) for (let x = 16; x < 48; x++) out.set((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? [204, 204, 204, 255] : [255, 255, 255, 255], (y * W + x) * 4);
  return out;
}
const context: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Tint the source', assets: [{ id: source.id, name: source.name, role: source.role, width: W, height: H }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService: descriptor, maxImageCostMicros: 1000, requirements: [{ id: 'req-1', text: 'Tint the source', status: 'open' }], step: 1 };
const edit = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Tint', source, mask: null, imageService: descriptor, maxCostMicros: 100 };
const resultOf = (bytes: Uint8Array) => ({ pixels: encodeGeneralImagePixels(W, H, bytes)!, summary: 'Candidate', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' as const });
let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });
async function fixture(goal = context.goal, userDirections: readonly string[] = []) {
  const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(new Error('Port unavailable.')); server.close(() => resolve(address.port)); }); });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: descriptor }),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => ({ proposal: { kind: 'question' as const, question: 'Which tint?', options: [] }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 10, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } })),
    imageEdit: vi.fn(async () => resultOf(sourceBytes)),
  };
  service = createGeneralImageWorkerService({ backend, runner: { available: async () => true, experiment: async () => ({ kind: 'candidate', pixels: { width: W, height: H, rgbaBase64: source.rgbaBase64 }, report: { summary: 'Computed', measurements: {} } }), cancel: async () => {} }, origin, token, port });
  await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) }, body: body === null ? null : JSON.stringify(body) });
  expect((await call('turn', { ...context, goal, userDirections })).status).toBe(200);
  expect((await call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', turnId: 0 })).status).toBe(200);
  return { backend, call };
}
const meanDifference = (a: Uint8Array, b: Uint8Array): number => { let sum = 0; for (let i = 0; i < a.length; i++) if (i % 4 !== 3) sum += Math.abs(a[i]! - b[i]!); return sum / (a.length * 0.75); };

describe('the worker checks every image result before it leaves', () => {
  it('advertises the check in its status only when the page asks', async () => {
    const { call } = await fixture();
    const asked = await (await call(`status?features=${feature},${GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA}`)).json();
    expect(asked).toMatchObject({ localCritic: { version: feature, ready: true } });
    expect(await (await call(`status?features=${GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA}`)).json()).not.toHaveProperty('localCritic');
    expect(await (await call('status')).json()).not.toHaveProperty('localCritic');
  });

  it('crops a padded result back into place and reports it when the page asked and the prompt asked for no framing', async () => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(padded()));
    const response = await call(`image-edit?features=${revision},${feature}`, edit);
    expect(response.status).toBe(200);
    const body = await response.json() as { pixels: { width: number; height: number; rgbaBase64: string }; localCritic: { verdict: string; repairs: string[]; measurements: Record<string, number> } };
    expect(body.localCritic).toMatchObject({ repairs: ['frame-cropped'], measurements: { frameTop: 4, frameLeft: 6 } });
    expect(body.localCritic.verdict).not.toBe('broken');
    expect(meanDifference(decodeGeneralImagePixels(body.pixels)!, sourceBytes)).toBeLessThan(meanDifference(padded(), sourceBytes) / 4);
    expect(backend.imageEdit).toHaveBeenCalledTimes(1);
    expect(backend.propose).toHaveBeenCalledTimes(1);
  });

  it('never crops for an older page, and never sends it the report', async () => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(padded()));
    const body = await (await call(`image-edit?features=${revision}`, edit)).json() as { pixels: { width: number; height: number; rgbaBase64: string } };
    expect(body).not.toHaveProperty('localCritic');
    expect(decodeGeneralImagePixels(body.pixels)).toEqual(padded());
  });

  it.each(['Add a thin white border', 'Letterbox it with black bars', 'Zoom out and give the product room on the backdrop'])('leaves a frame the prompt asked for unchanged and uncertain (%s)', async prompt => {
    const { backend, call } = await fixture();
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(padded()));
    const body = await (await call(`image-edit?features=${revision},${feature}`, { ...edit, prompt })).json() as { pixels: { width: number; height: number; rgbaBase64: string }; localCritic: { verdict: string; defects: string[]; repairs: string[] } };
    expect(body.localCritic).toMatchObject({ verdict: 'uncertain', defects: expect.arrayContaining(['frame']), repairs: [] });
    expect(decodeGeneralImagePixels(body.pixels)).toEqual(padded());
  });

  it.each([
    ['Make the background solid red', 'Make the background solid red', 'clean', []],
    ['Fill it with white', 'Fill it with white', 'clean', []],
    ['A flat colour card', 'A flat colour card', 'clean', []],
    ['Replace the photo with a solid colour', 'Replace the photo with a solid colour', 'clean', []],
    ['Fill it with white', 'Sharpen the photo', 'clean', []],
    ['Make it warmer', 'Make it warmer', 'broken', ['blank']],
    ['Remove the background', 'Remove the background', 'broken', ['blank']],
    ['Make a black and white photo', 'Make a black and white photo', 'broken', ['blank']],
    ['Make it white', 'Make it white', 'clean', []],
    ['Haz el fondo blanco', 'Haz el fondo blanco', 'uncertain', ['blank']],
    ['Rends le fond blanc', 'Rends le fond blanc', 'uncertain', ['blank']],
    ['Mach den Hintergrund rot', 'Mach den Hintergrund rot', 'uncertain', ['blank']],
    ['Remplis-le de blanc', 'Fill it with white', 'uncertain', ['blank']],
    ['背景を白くして', 'Sharpen the photo', 'uncertain', ['blank']],
    ['Make it warmer', 'Añade contraste', 'uncertain', ['blank']],
    ['Make el fondo white', 'Make el fondo white', 'uncertain', ['blank']],
    ['Change the background', 'Change the background', 'uncertain', ['blank']],
  ] as const)('checks a flat result for goal %s and image prompt %s', async (goal, prompt, verdict, defects) => {
    const { backend, call } = await fixture(goal);
    const flat = resultOf(new Uint8Array(W * H * 4).fill(255));
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(flat);
    const response = await call(`image-edit?features=${revision},${feature}`, { ...edit, prompt });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.localCritic).toMatchObject({ verdict, defects, repairs: [] });
    expect(body.pixels).toEqual(flat.pixels);
    expect(backend.imageEdit).toHaveBeenCalledOnce();
    expect(backend.propose).toHaveBeenCalledOnce();
  });

  it('reads the person’s steering even when the planner’s prompt omits it', async () => {
    const { backend, call } = await fixture('Make it warmer', ['Fill it with white']);
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(new Uint8Array(W * H * 4).fill(255)));
    const response = await call(`image-edit?features=${revision},${feature}`, { ...edit, prompt: 'Sharpen the photo' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ localCritic: { verdict: 'clean', defects: [] } });
  });

  it.each(['Tint', 'Fill it with white', 'Haz el fondo blanco'])('marks a painted checkerboard broken for %s', async prompt => {
    const { backend, call } = await fixture(prompt);
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(checkered()));
    const body = await (await call(`image-edit?features=${revision},${feature}`, { ...edit, prompt })).json() as { localCritic: { verdict: string; defects: string[] } };
    expect(body.localCritic).toMatchObject({ verdict: 'broken', defects: expect.arrayContaining(['checkerboard']) });
  });

  it('keeps the failure diagnostic when the page also asks for the report, and refuses features out of order', async () => {
    const { backend, call } = await fixture();
    const diagnostic = { revision, reason: 'image-geometry' as const, expectedWidth: 2048, expectedHeight: 512, observedWidth: 2064, observedHeight: 512 };
    vi.mocked(backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('invalid', 'sent', 'Private backend message.', diagnostic));
    const failed = await call(`image-edit?features=${revision},${feature}`, edit);
    expect(failed.status).toBe(422);
    expect(await failed.json()).toMatchObject({ code: 'image-service-failed', diagnostic });
    vi.mocked(backend.imageEdit).mockResolvedValueOnce(resultOf(padded()));
    const reversed = await (await call(`image-edit?features=${feature},${revision}`, edit)).json();
    expect(reversed).not.toHaveProperty('localCritic');
  });

  it('refuses a candidate whose uniform background boundary drift could not be reconciled', async () => {
    const { backend, call } = await fixture();
    const base = resultOf(padded());
    vi.mocked(backend.imageEdit).mockResolvedValueOnce({
      ...base,
      measurements: { ...base.measurements, driftSkipCode: 7, driftDeltaEOutsideBefore: 16.2, driftDeltaEOutsideAfter: 16.2 },
    });
    const refused = await call(`image-edit?features=${revision},${feature}`, edit);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      code: 'image-service-failed',
      kind: 'invalid',
      dispatch: 'sent',
      reason: 'boundary-spill-rejected',
    });
  });
});
