import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';

const origin = 'http://127.0.0.1:38481'; const token = 'a'.repeat(64);
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 } as const;
const size = 40;
const payload: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: 'Select the pot', assets: [{ id: 'source', name: 'Photo', role: 'source', width: size, height: size }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Select the pot', status: 'open' }], step: 1 };
const pixels = Buffer.alloc(size * size * 4, 200);
const source = { id: 'source', name: 'Photo', role: 'source', width: size, height: size, rgbaBase64: pixels.toString('base64') };
const box = [[0.1, 0.1], [0.9, 0.9]] as const;

function mask(fill: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (fill(x, y)) alpha[y * size + x] = 255;
  return alpha;
}
const rect = (x0: number, y0: number, x1: number, y1: number) => mask((x, y) => x >= x0 && x < x1 && y >= y0 && y < y1);
const b64 = (alpha: Uint8Array) => Buffer.from(alpha).toString('base64');
// The pot: 16 x 16. The wrong box answer takes the backdrop with it; the box covers 4..35, grown to 1..38 for the clip.
const pot = rect(12, 12, 28, 28); const backdrop = rect(4, 4, 36, 36); const lid = rect(12, 12, 28, 18);
/** Isolated pixels everywhere: cleanup would remove them all (more than 5 %), so it keeps them, and they are rough. */
const scattered = mask((x, y) => x % 2 === 0 && y % 2 === 0);

/** The answer body as these tests read it. */
type RegionJson = Record<string, unknown> & { alpha8Base64: string; unreliable?: true; detectionUnion?: unknown };
interface RegionBody { regions: RegionJson[]; outcome: unknown; [key: string]: unknown }
type Masks = readonly Readonly<{ alpha: Uint8Array; score: number }>[];
function answer(request: Sam31Request, masks: Masks, detectedCount = masks.length): Sam31Response {
  return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: size, height: size, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: request.mode, masks: masks.map(item => ({ alpha8Base64: b64(item.alpha), score: item.score, scoreKind: request.mode === 'text' ? 'detector-confidence' as const : 'predicted-iou' as const })), detectedCount, hasMore: detectedCount > masks.length, elapsedMs: { encode: 1, decode: 1 } };
}

let service: GeneralImageWorkerService | null = null;
const closeService = async () => { await service?.close(); service = null; };
afterEach(closeService);

async function fixture(options: { box?: Masks; text?: Masks | Error; textDetected?: number; capabilities?: readonly ('interactive' | 'text')[] } = {}) {
  const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); server.close(() => resolve(address.port)); }); });
  const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({ proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } });
  const backend: GeneralImageWorkerBackend = { status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null })), propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => turn(request, { kind: 'question', question: 'Which pot?', options: [] })), imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async () => { throw new Error('No image service.'); }) };
  const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn<GeneralImageComputeRunner['experiment']>(async () => { throw new Error('No experiments.'); }), cancel: vi.fn(async () => undefined) };
  const sam = {
    status: vi.fn<Sam31WorkerRunner['status']>(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: options.capabilities ?? ['interactive', 'text'] })),
    segment: vi.fn<Sam31WorkerRunner['segment']>(async request => {
      if (request.mode === 'interactive') return answer(request, options.box ?? [{ alpha: backdrop, score: 0.95 }, { alpha: lid, score: 0.7 }, { alpha: pot, score: 0.6 }]);
      if (request.text === 'person') return answer(request, [], 0);
      if (options.text instanceof Error) throw options.text;
      return answer(request, options.text ?? [{ alpha: pot, score: 0.92 }], options.textDetected);
    }),
    close: vi.fn(async () => undefined),
  };
  service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token }); await service.listen();
  const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect((await call('turn', payload)).status).toBe(200);
  const region = async (prompt: unknown) => { const response = await call('region', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt } }); return { status: response.status, body: await response.json() as RegionBody }; };
  return { sam, region };
}
const labelled = { kind: 'geometric', foreground: [], background: [], box, label: 'pressure cooker' };
const unlabelled = { kind: 'geometric', foreground: [], background: [], box };
/** Handle ids and versions are the registry's own sequence; everything else must match. */
const withoutIds = (body: RegionBody) => ({ ...body, regions: body.regions.map(({ id: _id, version: _version, ...region }) => region) });

describe('the name cross-check on a labelled box', () => {
  it('returns the name\'s union in the top mask\'s place when the two disagree, as one region operation', async () => {
    const { sam, region } = await fixture();
    const result = await region(labelled);
    expect(result.status).toBe(200);
    expect(parseGeneralImageRegionResult(result.body)).not.toBeNull();
    const [union, ...rest] = result.body.regions;
    expect(union).toMatchObject({ alpha8Base64: b64(pot), maskSha256: createHash('sha256').update(pot).digest('hex'), score: 0.92, scoreKind: 'detector-confidence', detectionUnion: { basis: 'name-cross-check', instances: 1 }, bounds: { x: 12, y: 12, width: 16, height: 16 } });
    expect(union.unreliable).toBeUndefined();
    // The flagged top (the backdrop) is gone; the other alternatives follow in their order.
    expect(rest.map(item => item.alpha8Base64)).toEqual([b64(lid), b64(pot)]);
    expect(rest.every(item => item.detectionUnion === undefined && item.scoreKind === 'predicted-iou')).toBe(true);
    expect(result.body.outcome).toEqual({ kind: 'alternatives', matchedCount: 3, returnedCount: 3, hasMore: false });
    expect(sam.segment.mock.calls.map(([request]) => request.mode === 'text' ? ['text', request.text] : ['interactive'])).toEqual([['interactive'], ['text', 'pressure cooker'], ['text', 'person']]);
  });
  it('keeps the box answer exactly when the name agrees, and the same answer an unlabelled box gets', async () => {
    const agreeing: Masks = [{ alpha: pot, score: 0.95 }, { alpha: lid, score: 0.7 }];
    const { region } = await fixture({ box: agreeing, text: [{ alpha: rect(12, 12, 28, 27), score: 0.9 }] });
    const named = await region(labelled); const plain = await region(unlabelled);
    expect(named.status).toBe(200);
    expect(named.body.regions[0]).toMatchObject({ alpha8Base64: b64(pot), score: 0.95, scoreKind: 'predicted-iou' });
    expect(named.body.regions.some(item => item.detectionUnion !== undefined)).toBe(false);
    expect(withoutIds(named.body)).toEqual(withoutIds(plain.body));
  });
  it('falls back to the box answer when the name fails, finds nothing in the box, or text is not advertised', async () => {
    const failing = await fixture({ text: new Error('sam31-timeout') });
    const failed = await failing.region(labelled);
    expect(failed.status).toBe(200);
    expect(failed.body.regions.map(item => item.alpha8Base64)).toEqual([b64(backdrop), b64(lid), b64(pot)]);
    await closeService();
    const outside = await fixture({ text: [{ alpha: rect(39, 0, 40, 40), score: 0.99 }, { alpha: pot, score: 0.4 }] });
    expect((await outside.region(labelled)).body.regions[0].alpha8Base64).toBe(b64(backdrop));
    await closeService();
    const interactiveOnly = await fixture({ capabilities: ['interactive'] });
    const interactiveRes = await interactiveOnly.region(labelled);
    // Without text capability, person detection is unavailable so engine-derived region finalization fails closed (422).
    expect(interactiveRes.status).toBe(422);
    expect(interactiveRes.body).toMatchObject({
      code: 'people-check-failed',
      dispatch: 'notSent',
      message: "Couldn't check this photo for people, so nothing was sent.",
    });
    expect(interactiveOnly.sam.segment.mock.calls.every(([request]) => request.mode === 'interactive')).toBe(true);
  });
  it('unites cleaned detections: a speck inside the box never reaches the union', async () => {
    const specked = new Uint8Array(pot); specked[6 * size + 6] = 255;
    const { region } = await fixture({ text: [{ alpha: specked, score: 0.9 }] });
    expect((await region(labelled)).body.regions[0]).toMatchObject({ alpha8Base64: b64(pot), detectionUnion: { basis: 'name-cross-check', instances: 1 } });
  });
  it('charges one region operation per labelled box, cross-check or not', async () => {
    const { sam, region } = await fixture();
    for (let call = 0; call < 8; call += 1) expect((await region(call % 2 ? labelled : unlabelled)).status).toBe(200);
    expect((await region(labelled)).status).toBe(409);
    // 8 primary calls + 4 name cross-checks + 1 cached per-source person check.
    expect(sam.segment).toHaveBeenCalledTimes(13);
  });
});

describe('region reliability and text answers', () => {
  it('marks a scattered region unreliable and leaves a compact one unmarked', async () => {
    const { region } = await fixture({ box: [{ alpha: scattered, score: 0.9 }, { alpha: pot, score: 0.8 }] });
    const result = await region({ kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null });
    expect(result.status).toBe(200);
    expect(result.body.regions[0]).toMatchObject({ alpha8Base64: b64(scattered), unreliable: true });
    expect(result.body.regions[1].unreliable).toBeUndefined();
    expect(parseGeneralImageRegionResult(result.body)).not.toBeNull();
  });
  it('answers more than four detections with the union of all of them first, then the three strongest', async () => {
    const twelve = Array.from({ length: 12 }, (_, index) => ({ alpha: rect((index % 4) * 10, Math.floor(index / 4) * 10, (index % 4) * 10 + 6, Math.floor(index / 4) * 10 + 6), score: 0.9 - index * 0.01 }));
    const { region } = await fixture({ text: twelve, textDetected: 14 });
    const result = await region({ kind: 'text', text: 'bottle', exemplarBox: null });
    expect(result.status).toBe(200);
    expect(parseGeneralImageRegionResult(result.body)).not.toBeNull();
    const all = mask((x, y) => twelve.some(item => item.alpha[y * size + x] === 255));
    expect(result.body.regions[0]).toMatchObject({ alpha8Base64: b64(all), detectionUnion: { basis: 'all-instances', instances: 12 }, scoreKind: 'detector-confidence', score: twelve[11]!.score });
    expect(result.body.regions.slice(1).map(item => item.alpha8Base64)).toEqual(twelve.slice(0, 3).map(item => b64(item.alpha)));
    expect(result.body.outcome).toEqual({ kind: 'instances', matchedCount: 14, returnedCount: 4, hasMore: true });
  });
  it('keeps four or fewer detections as plain instances', async () => {
    const { region } = await fixture({ text: [{ alpha: pot, score: 0.9 }, { alpha: rect(0, 0, 6, 6), score: 0.8 }] });
    const result = await region({ kind: 'text', text: 'pot', exemplarBox: null });
    expect(result.body.regions).toHaveLength(2);
    expect(result.body.regions.some(item => item.detectionUnion !== undefined)).toBe(false);
    expect(result.body.outcome).toEqual({ kind: 'instances', matchedCount: 2, returnedCount: 2, hasMore: false });
  });
  it('uses acceptedUnion over all instances (beyond 12), filters lattice outliers, and subtracts person occluders', async () => {
    // 16 regular 4x6 panes on a 4x4 grid + 2 wide square outliers = 18 accepted instances (> 12 shortlist cap).
    const panes: { x: number; y: number; width: number; height: number }[] = [];
    for (let c = 0; c < 4; c += 1) {
      for (let r = 0; r < 4; r += 1) {
        panes.push({ x: 2 + c * 7, y: 2 + r * 9, width: 4, height: 6 });
      }
    }
    const outliers = [
      { x: 32, y: 2, width: 6, height: 6 },
      { x: 32, y: 12, width: 6, height: 6 },
    ];
    const allBoxes = [...panes, ...outliers].map((bbox, index) => ({
      score: 0.92 - index * 0.005,
      bbox,
      area: bbox.width * bbox.height,
    }));
    const fullUnion = new Uint8Array(size * size);
    for (const item of allBoxes) {
      for (let y = item.bbox.y; y < item.bbox.y + item.bbox.height; y += 1) {
        for (let x = item.bbox.x; x < item.bbox.x + item.bbox.width; x += 1) {
          fullUnion[y * size + x] = 255;
        }
      }
    }
    const personMask = rect(25, 11, 31, 25); // overlaps rightmost column panes
    const top12 = allBoxes.slice(0, 12).map(item => ({ alpha: rect(item.bbox.x, item.bbox.y, item.bbox.x + item.bbox.width, item.bbox.y + item.bbox.height), score: item.score }));

    const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); server.close(() => resolve(address.port)); }); });
    const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({ proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } });
    const backend: GeneralImageWorkerBackend = { status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null })), propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => turn(request, { kind: 'question', question: 'Which panes?', options: [] })), imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async () => { throw new Error('No image service.'); }) };
    const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn<GeneralImageComputeRunner['experiment']>(async () => { throw new Error('No experiments.'); }), cancel: vi.fn(async () => undefined) };
    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'text' && request.text === 'person') {
          return answer(request, [{ alpha: personMask, score: 0.96 }], 1);
        }
        if (request.mode === 'text' && request.text === 'keypad') {
          return answer(request, [], 0);
        }
        return {
          ...answer(request, top12, allBoxes.length),
          acceptedUnion: { alpha8Base64: b64(fullUnion), instances: allBoxes.length, minScore: allBoxes[allBoxes.length - 1]!.score, areaFraction: fullUnion.filter(v => v > 0).length / fullUnion.length },
          acceptedBoxes: allBoxes,
        };
      }),
      close: vi.fn(async () => undefined),
    };
    service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token }); await service.listen();
    const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await call('turn', payload)).status).toBe(200);
    const res = await call('region', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'locker window', exemplarBox: null } } });
    expect(res.status).toBe(200);
    const body = await res.json() as RegionBody;
    expect(parseGeneralImageRegionResult(body)).not.toBeNull();
    // Union covers all 16 panes (beyond the top-12 cut!), excludes the 2 square outliers, and subtracts the person mask.
    expect(body.regions[0]).toMatchObject({ detectionUnion: { basis: 'all-instances', instances: 16 } });
    const unionAlpha = Buffer.from(body.regions[0]!.alpha8Base64, 'base64');
    // Pane #15 (col 3, row 3, beyond index 12) is covered!
    expect(unionAlpha[(2 + 3 * 9 + 2) * size + (2 + 3 * 7 + 1)]).toBe(255);
    // Square outliers at x=32..37 are excluded!
    expect(unionAlpha[4 * size + 34]).toBe(0);
    // Person pixels overlapping rightmost column are excluded!
    expect(unionAlpha[15 * size + 26]).toBe(0);
  });
});
