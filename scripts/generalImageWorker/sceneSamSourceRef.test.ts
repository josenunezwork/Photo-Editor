import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  parseGeneralImageSceneSamRequest,
  parseGeneralImageSceneSamResult,
  parseGeneralImageSceneSamSourceRefRequest,
  SceneSamAnswerCache,
  sceneSamSourceRef,
  withSceneSamSource,
  type GeneralImageSceneSamRequest,
  type GeneralImageSceneSamResult,
} from '@/lib/automation/generalImage/sceneSamProtocol';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { SceneSamMemo, SceneSamSourceStore } from './sceneModelWorkerAdapter';
import { createGeneralImageWorkerService } from './service';

const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'f'.repeat(64);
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

function photo(fill: number): { source: GeneralImagePixels; sourceSha256: string } {
  const rgba = new Uint8Array(W * H * 4).fill(fill);
  return { source: encodeGeneralImagePixels(W, H, rgba)!, sourceSha256: createHash('sha256').update(rgba).digest('hex') };
}

const target = new Uint8Array(W * H);
for (let y = 10; y < 30; y++) target.fill(255, y * W + 12, y * W + 40);

interface Sent { readonly body: Record<string, unknown>; readonly bytes: number; status: number; reply: string }

const services: ReturnType<typeof createGeneralImageWorkerService>[] = [];
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  for (const service of services.splice(0)) await service.close();
});

/** A real worker service with a counting SAM stub, and a paired client whose scene-query bodies are recorded. */
async function harness(options: {
  sceneSamSources?: SceneSamSourceStore;
  failSam?: () => boolean;
  /** Answers every source-reference body 400, as a worker from before source references does. */
  oldWorker?: boolean;
} = {}) {
  const status: Sam31Status = {
    version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', capabilities: ['interactive', 'text'],
  };
  const samCalls: Sam31Request[] = [];
  const segment = async (req: Sam31Request): Promise<Sam31Response> => {
    samCalls.push(req);
    if (options.failSam?.()) throw new Error('sam failed');
    const empty = req.mode === 'text' && req.text === 'door';
    return {
      version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256, width: W, height: H,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: req.mode,
      masks: empty ? [] : [{ alpha8Base64: bytesToBase64(target), score: 0.91, scoreKind: req.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence' }],
      detectedCount: empty ? 0 : 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
    };
  };
  const port = await freePort();
  const service = createGeneralImageWorkerService({
    origin: TEST_ORIGIN, port, token: TEST_TOKEN,
    backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
    runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
    sam31: { snapshot: () => status, status: async () => status, segment, close: async () => {} },
    sceneSamMemo: new SceneSamMemo(),
    ...(options.sceneSamSources ? { sceneSamSources: options.sceneSamSources } : {}),
  });
  services.push(service);
  await service.listen();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const sent: Sent[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    headers.set('Origin', TEST_ORIGIN);
    let record: Sent | null = null;
    if (rawUrl.endsWith('/v1/sam/scene-query') && typeof init?.body === 'string') {
      record = { body: JSON.parse(init.body) as Record<string, unknown>, bytes: Buffer.byteLength(init.body), status: 0, reply: '' };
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
  /** What a client before this change sent: the parsed full request, every time. */
  const askInline = async (request: GeneralImageSceneSamRequest): Promise<string> => {
    const response = await originalFetch(`http://127.0.0.1:${port}/v1/sam/scene-query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
      body: JSON.stringify(parseGeneralImageSceneSamRequest(request)),
    });
    return await response.text();
  };
  return { worker, sent, samCalls, askInline, port };
}

const signal = () => new AbortController().signal;
const text = (p: ReturnType<typeof photo>, t: string): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', ...p, text: t });
const box = (p: ReturnType<typeof photo>, left = 500): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-box', ...p, box: { left, top: 500, right: 9500, bottom: 9500 }, label: 'sign' });
const points = (p: ReturnType<typeof photo>): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-points', ...p, prompt: { foreground: [[4000, 4000]], background: [] } });

describe('scene-query source references', () => {
  it('a reference is the full request minus its pixels, and resolving it rebuilds the exact full request', () => {
    const p = photo(90);
    for (const request of [text(p, ' door '), box(p), points(p), { version: GENERAL_IMAGE_PROTOCOL, kind: 'count-glass-panes', ...p } as const]) {
      const full = parseGeneralImageSceneSamRequest(request)!;
      const ref = sceneSamSourceRef(full);
      expect('source' in ref).toBe(false);
      expect(parseGeneralImageSceneSamSourceRefRequest(JSON.parse(JSON.stringify(ref)))).toEqual(ref);
      expect(JSON.stringify(withSceneSamSource(ref, full.source))).toBe(JSON.stringify(full));
      // A body with pixels is never read as a reference, and a reference is never read as a full request.
      expect(parseGeneralImageSceneSamSourceRefRequest(full)).toBeNull();
      expect(parseGeneralImageSceneSamRequest(ref)).toBeNull();
    }
  });

  it('sends the source once, names it afterwards, never re-asks an answered question, and answers byte-equal to inline requests', async () => {
    const p = photo(120);
    const { worker, sent, askInline } = await harness();
    // The es-samreuse t2 order: 15 questions, 7 distinct (repeats of one text and of one box, as the live run asked).
    const A = text(p, "red text 'Custom Colors Available' overlaid on the mailbox");
    const B = box(p);
    const seq = [A, B, A, B, text(p, 'door'), text(p, "red text 'Available' on the lower mailbox door"), B,
      text(p, "red letters 'Custom Colors Available'"), B, A, B, text(p, 'person'), text(p, 'human face'), A, points(p)];
    const answers: GeneralImageSceneSamResult[] = [];
    for (const request of seq) answers.push(await worker.sceneSamQuery!(request, signal()));

    const distinct = new Set(seq.map(r => JSON.stringify({ ...r, source: undefined }))).size;
    expect(sent.length).toBe(distinct);
    expect(sent.every(s => s.status === 200)).toBe(true);
    expect('source' in sent[0]!.body).toBe(true);
    expect(sent.slice(1).every(s => !('source' in s.body) && s.body.sourceSha256 === p.sourceSha256)).toBe(true);
    expect(Math.max(...sent.slice(1).map(s => s.bytes))).toBeLessThan(400);

    // The worker's reply to a referenced question is byte-equal to its reply to the same question sent inline (as
    // before this change), and every answer the client returns, cached or not, equals what it returned before.
    const distinctSeq = seq.filter((r, i) => seq.findIndex(q => JSON.stringify({ ...q, source: 0 }) === JSON.stringify({ ...r, source: 0 })) === i);
    for (const [i, request] of distinctSeq.entries()) expect(sent[i]!.reply).toBe(await askInline(request));
    for (const [i, request] of seq.entries()) {
      expect(JSON.stringify(answers[i])).toBe(JSON.stringify(parseGeneralImageSceneSamResult(JSON.parse(await askInline(request)))));
    }
    // The empty search is a confirmed empty answer, remembered like a found one.
    expect(answers[4]).toEqual({ kind: 'masks', masks: [], confirmedEmpty: true });
  });

  it('on a named miss (source evicted from the worker) sends the source once and gets the real answer', async () => {
    const a = photo(30);
    const b = photo(60);
    const { worker, sent } = await harness({ sceneSamSources: new SceneSamSourceStore(1) });
    await worker.sceneSamQuery!(text(a, 'sign'), signal());
    await worker.sceneSamQuery!(text(b, 'sign'), signal()); // evicts photo a from the worker's one-entry store
    const answer = await worker.sceneSamQuery!(box(a), signal());
    expect(sent.map(s => [s.body.sourceSha256 === a.sourceSha256 ? 'a' : 'b', 'source' in s.body ? 'full' : 'ref', s.status])).toEqual([
      ['a', 'full', 200], ['b', 'full', 200], ['a', 'ref', 409], ['a', 'full', 200],
    ]);
    expect(answer.kind === 'masks' && answer.masks.length).toBe(1);
    // The resent source is held again: the next new question about it goes by reference.
    await worker.sceneSamQuery!(points(a), signal());
    expect(sent.at(-1)).toMatchObject({ status: 200 });
    expect('source' in sent.at(-1)!.body).toBe(false);
  });

  it('a worker from before source references gets the source again once, and is never sent a reference after', async () => {
    const p = photo(200);
    const { worker, sent } = await harness({ oldWorker: true });
    await worker.sceneSamQuery!(text(p, 'sign'), signal());
    const answer = await worker.sceneSamQuery!(box(p), signal());
    await worker.sceneSamQuery!(points(p), signal());
    expect(sent.map(s => ['source' in s.body ? 'full' : 'ref', s.status])).toEqual([
      ['full', 200], ['ref', 400], ['full', 200], ['full', 200],
    ]);
    expect(answer.kind === 'masks' && answer.masks.length).toBe(1);
  });

  it('never caches an unavailable answer: a failed search is asked again', async () => {
    const p = photo(15);
    let fail = true;
    const { worker, sent, samCalls } = await harness({ failSam: () => fail });
    expect(await worker.sceneSamQuery!(text(p, 'sign'), signal())).toEqual({ kind: 'masks', masks: [], unavailable: true });
    fail = false;
    const second = await worker.sceneSamQuery!(text(p, 'sign'), signal());
    expect(second.kind === 'masks' && second.masks.length).toBe(1);
    expect(sent.length).toBe(2);
    expect(samCalls.length).toBe(2);
  });

  it('a reference resolves only to a source the worker digest-checked: a wrong digest is refused and never stored', async () => {
    const p = photo(77);
    const { port } = await harness();
    const post = async (body: unknown) => {
      const response = await originalFetch(`http://127.0.0.1:${port}/v1/sam/scene-query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
        body: JSON.stringify(body),
      });
      return [response.status, await response.json()] as const;
    };
    const lie = { ...parseGeneralImageSceneSamRequest(text(p, 'sign'))!, sourceSha256: 'a'.repeat(64) };
    expect(await post(lie)).toEqual([400, { code: 'invalid-request' }]);
    expect(await post(sceneSamSourceRef(lie))).toEqual([409, { code: 'scene-source-unknown' }]);
    expect(await post(sceneSamSourceRef(parseGeneralImageSceneSamRequest(text(p, 'sign'))!))).toEqual([409, { code: 'scene-source-unknown' }]);
  });

  it('an aborted question is not answered from the cache', async () => {
    const p = photo(44);
    const { worker } = await harness();
    await worker.sceneSamQuery!(text(p, 'sign'), signal());
    const controller = new AbortController();
    controller.abort();
    await expect(worker.sceneSamQuery!(text(p, 'sign'), controller.signal)).rejects.toBeDefined();
  });
});

describe('bounded stores', () => {
  const pixels = (chars: number): GeneralImagePixels => ({ width: 1, height: 1, rgbaBase64: 'A'.repeat(chars) });

  it('SceneSamSourceStore drops the least recently used source by count and by characters held', () => {
    const store = new SceneSamSourceStore(2, 100);
    store.set('a', pixels(40));
    store.set('b', pixels(40));
    expect(store.get('a')).toBeDefined(); // a is now the most recent
    store.set('c', pixels(40)); // count 3 > 2: b goes
    expect(store.get('b')).toBeUndefined();
    expect([store.size, store.retainedChars]).toEqual([2, 80]);
    store.set('d', pixels(90)); // 170 > 100 chars: a and c go
    expect([store.get('a'), store.get('c')]).toEqual([undefined, undefined]);
    expect([store.size, store.retainedChars]).toEqual([1, 90]);
    store.set('e', pixels(101)); // larger than the whole budget: not held, nothing else dropped
    expect([store.get('e'), store.size]).toEqual([undefined, 1]);
    store.set('d', pixels(10)); // replacing an entry recounts it
    expect(store.retainedChars).toBe(10);
  });

  it('SceneSamAnswerCache holds only completed mask answers, least recently used first', () => {
    const masks = (chars: number): GeneralImageSceneSamResult => ({
      kind: 'masks', masks: [{ alpha8Base64: 'A'.repeat(chars), width: 1, height: 1, score: 0.9, scoreKind: 'predicted-iou' }],
    });
    const cache = new SceneSamAnswerCache(2, 100);
    cache.set('unavailable', { kind: 'masks', masks: [], unavailable: true });
    cache.set('panes', { kind: 'glass-panes', panes: null });
    expect(cache.size).toBe(0);
    cache.set('empty', { kind: 'masks', masks: [], confirmedEmpty: true });
    cache.set('x', masks(60));
    expect(cache.get('empty')).toBeDefined();
    cache.set('y', masks(30)); // count 3 > 2: x goes
    expect([cache.get('x'), cache.size, cache.retainedChars]).toEqual([undefined, 2, 30]);
    cache.set('z', masks(80)); // 110 > 100 chars: empty (0 chars, oldest) then y go
    expect([cache.get('empty'), cache.get('y'), cache.size, cache.retainedChars]).toEqual([undefined, undefined, 1, 80]);
  });
});
