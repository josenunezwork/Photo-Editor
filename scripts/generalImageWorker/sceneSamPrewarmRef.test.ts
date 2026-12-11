import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageSceneSamRequest, type GeneralImageSceneSamRequest } from '@/lib/automation/generalImage/sceneSamProtocol';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { SceneSamMemo, SceneSamSourceStore } from './sceneModelWorkerAdapter';
import { createGeneralImageWorkerService } from './service';

const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'e'.repeat(64);
const PAIRED = 'http://127.0.0.1:48732';
const W = 64;
const H = 48;

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(err => (err || !addr || typeof addr === 'string' ? reject(err ?? new Error('No port')) : resolve(addr.port)));
    });
  });
}

function photo(fill: number): { source: GeneralImagePixels; sourceSha256: string; asset: GeneralImageAsset } {
  const rgba = new Uint8Array(W * H * 4).fill(fill);
  const source = encodeGeneralImagePixels(W, H, rgba)!;
  return { source, sourceSha256: createHash('sha256').update(rgba).digest('hex'), asset: { ...source, id: 'source', name: 'photo', role: 'source' } };
}

const target = new Uint8Array(W * H);
for (let y = 10; y < 30; y++) target.fill(255, y * W + 12, y * W + 40);

interface Sent { readonly body: Record<string, unknown>; status: number; reply: string }

const services: ReturnType<typeof createGeneralImageWorkerService>[] = [];
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  for (const service of services.splice(0)) await service.close();
});

/**
 * A real worker service with a counting SAM stub (optionally held open until released), and a paired client whose
 * scene-query bodies are recorded. `restart()` replaces the worker with a fresh one (empty stores) at the same pairing.
 */
async function harness(options: { sceneSamSources?: SceneSamSourceStore; oldWorker?: boolean; failSam?: () => boolean } = {}) {
  const status: Sam31Status = {
    version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', capabilities: ['interactive', 'text'],
  };
  const samCalls: Sam31Request[] = [];
  const prewarmed: string[] = [];
  let gate: Promise<void> | null = null;
  let open = () => {};
  const hold = () => { gate = new Promise<void>(resolve => { open = resolve; }); };
  const segment = async (req: Sam31Request): Promise<Sam31Response> => {
    samCalls.push(req);
    if (gate) await gate;
    if (options.failSam?.()) throw new Error('sam failed');
    return {
      version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256, width: W, height: H,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: req.mode,
      masks: [{ alpha8Base64: bytesToBase64(target), score: 0.91, scoreKind: req.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence' }],
      detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
    };
  };
  let port = 0;
  const start = async (sources = options.sceneSamSources) => {
    port = await freePort();
    const service = createGeneralImageWorkerService({
      origin: TEST_ORIGIN, port, token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: {
        snapshot: () => status, status: async () => status, segment, close: async () => {},
        prewarmPhoto: async source => { prewarmed.push(source.sha256); },
      },
      sceneSamMemo: new SceneSamMemo(),
      ...(sources ? { sceneSamSources: sources } : {}),
    });
    services.push(service);
    await service.listen();
  };
  await start();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const sent: Sent[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    headers.set('Origin', TEST_ORIGIN);
    let record: Sent | null = null;
    if (rawUrl.endsWith('/v1/sam/scene-query') && typeof init?.body === 'string') {
      record = { body: JSON.parse(init.body) as Record<string, unknown>, status: 0, reply: '' };
      sent.push(record);
      if (options.oldWorker && !('source' in record.body)) {
        record.status = 400;
        return new Response(JSON.stringify({ code: 'invalid-request' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
    }
    const response = await originalFetch(rawUrl.replace(PAIRED, `http://127.0.0.1:${port}`), { ...init, headers });
    if (record) { record.status = response.status; record.reply = await response.clone().text(); }
    return response;
  }) as typeof fetch;
  const worker = createGeneralImageWorkerClient(`${PAIRED}#${TEST_TOKEN}`);
  const askInline = async (request: GeneralImageSceneSamRequest): Promise<string> => {
    const response = await originalFetch(`http://127.0.0.1:${port}/v1/sam/scene-query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
      body: JSON.stringify(parseGeneralImageSceneSamRequest(request)),
    });
    return await response.text();
  };
  const restart = async () => { await services.pop()!.close(); await start(undefined); };
  return { worker, sent, samCalls, prewarmed, askInline, restart, hold, release: () => { gate = null; open(); } };
}

const signal = () => new AbortController().signal;
const text = (p: ReturnType<typeof photo>, t: string): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source: p.source, sourceSha256: p.sourceSha256, text: t });
const box = (p: ReturnType<typeof photo>): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-box', source: p.source, sourceSha256: p.sourceSha256, box: { left: 500, top: 500, right: 9500, bottom: 9500 }, label: 'sign' });
const shape = (s: Sent) => ['source' in s.body ? 'full' : 'ref', s.status];
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

describe('scene questions after a photo warm-up', () => {
  it('the first question names the warmed photo by digest, and its answer is byte-equal to the inline answer', async () => {
    const p = photo(120);
    const { worker, sent, prewarmed, askInline } = await harness();
    await worker.prewarmPhoto!(p.asset, signal());
    expect(prewarmed).toEqual([p.sourceSha256]);
    await worker.sceneSamQuery!(text(p, 'sign'), signal());
    await worker.sceneSamQuery!(box(p), signal());
    expect(sent.map(shape)).toEqual([['ref', 200], ['ref', 200]]);
    expect(sent[0]!.body.sourceSha256).toBe(p.sourceSha256);
    expect(sent[0]!.reply).toBe(await askInline(text(p, 'sign')));
    expect(sent[1]!.reply).toBe(await askInline(box(p)));
  });

  it('a worker restarted after the warm-up answers a named miss, and the question sends the source exactly once', async () => {
    const p = photo(40);
    const { worker, sent, restart } = await harness();
    await worker.prewarmPhoto!(p.asset, signal());
    await restart();
    const answer = await worker.sceneSamQuery!(text(p, 'sign'), signal());
    expect(answer.kind === 'masks' && answer.masks.length).toBe(1);
    await worker.sceneSamQuery!(box(p), signal());
    expect(sent.map(shape)).toEqual([['ref', 409], ['full', 200], ['ref', 200]]);
  });

  it('a warmed photo evicted from the worker store is resent once; the photo still held goes by reference', async () => {
    const a = photo(30);
    const b = photo(60);
    const { worker, sent } = await harness({ sceneSamSources: new SceneSamSourceStore(1) });
    await worker.prewarmPhoto!(a.asset, signal());
    await worker.prewarmPhoto!(b.asset, signal()); // evicts photo a from the worker's one-entry store
    await worker.sceneSamQuery!(text(a, 'sign'), signal());
    await worker.sceneSamQuery!(text(b, 'sign'), signal());
    expect(sent.map(s => [s.body.sourceSha256 === a.sourceSha256 ? 'a' : 'b', ...shape(s)])).toEqual([
      ['a', 'ref', 409], ['a', 'full', 200], ['b', 'ref', 409], ['b', 'full', 200],
    ]);
  });

  it('a worker from before source references gets the source after one refusal, and no reference after', async () => {
    const p = photo(200);
    const { worker, sent } = await harness({ oldWorker: true });
    await worker.prewarmPhoto!(p.asset, signal());
    await worker.sceneSamQuery!(text(p, 'sign'), signal());
    await worker.sceneSamQuery!(box(p), signal());
    expect(sent.map(shape)).toEqual([['ref', 400], ['full', 200], ['full', 200]]);
  });
});

describe('identical scene questions in flight', () => {
  it('share one request and one answer', async () => {
    const p = photo(90);
    const { worker, sent, samCalls, hold, release } = await harness();
    hold();
    const first = worker.sceneSamQuery!(text(p, 'sign'), signal());
    const second = worker.sceneSamQuery!(text(p, 'sign'), signal());
    await settle();
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(sent.length).toBe(1);
    expect(samCalls.length).toBe(1);
  });

  it('one caller stopping does not cancel the request the other is waiting on', async () => {
    const p = photo(91);
    const { worker, sent, samCalls, hold, release } = await harness();
    hold();
    const stopped = new AbortController();
    const first = worker.sceneSamQuery!(text(p, 'sign'), stopped.signal);
    const second = worker.sceneSamQuery!(text(p, 'sign'), signal());
    await settle();
    stopped.abort();
    await expect(first).rejects.toBeDefined();
    release();
    const answer = await second;
    expect(answer.kind === 'masks' && answer.masks.length).toBe(1);
    expect(sent.map(s => s.status)).toEqual([200]);
    expect(samCalls.length).toBe(1);
  });

  it('when every caller stops, the request is cancelled and a later identical question asks afresh', async () => {
    const p = photo(92);
    const { worker, sent, hold, release } = await harness();
    hold();
    const one = new AbortController();
    const two = new AbortController();
    const first = worker.sceneSamQuery!(text(p, 'sign'), one.signal);
    const second = worker.sceneSamQuery!(text(p, 'sign'), two.signal);
    await settle();
    one.abort();
    two.abort();
    await expect(first).rejects.toBeDefined();
    await expect(second).rejects.toBeDefined();
    release();
    const again = await worker.sceneSamQuery!(text(p, 'sign'), signal());
    expect(again.kind === 'masks' && again.masks.length).toBe(1);
    expect(sent.length).toBe(2);
  });

  it('a shared unavailable answer is not remembered: the next question asks again', async () => {
    const p = photo(93);
    let fail = true;
    const { worker, sent, hold, release } = await harness({ failSam: () => fail });
    hold();
    const first = worker.sceneSamQuery!(text(p, 'sign'), signal());
    const second = worker.sceneSamQuery!(text(p, 'sign'), signal());
    await settle();
    release();
    expect(await first).toEqual({ kind: 'masks', masks: [], unavailable: true });
    expect(await second).toEqual({ kind: 'masks', masks: [], unavailable: true });
    expect(sent.length).toBe(1);
    fail = false;
    const later = await worker.sceneSamQuery!(text(p, 'sign'), signal());
    expect(later.kind === 'masks' && later.masks.length).toBe(1);
    expect(sent.length).toBe(2);
  });
});
