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
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { SceneSamMemo } from '../../../../scripts/generalImageWorker/sceneModelWorkerAdapter';
import { createGeneralImageWorkerService } from '../../../../scripts/generalImageWorker/service';

// Concurrent first scene questions about a photo that was never warmed: one sends the photo, the rest name it.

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

/**
 * A real worker service with a SAM stub that can be held open, and a paired client whose scene-query bodies are
 * recorded. `failFull` makes the worker fail the next full-source question with a 500 before it reaches SAM.
 */
async function harness() {
  const status: Sam31Status = {
    version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', capabilities: ['interactive', 'text'],
  };
  const samCalls: Sam31Request[] = [];
  let gate = null as Promise<void> | null;
  let open = () => {};
  const segment = async (req: Sam31Request): Promise<Sam31Response> => {
    samCalls.push(req);
    if (gate) await gate;
    return {
      version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256, width: W, height: H,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: req.mode,
      masks: [{ alpha8Base64: bytesToBase64(target), score: 0.91, scoreKind: req.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence' }],
      detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
    };
  };
  let port = 0;
  const start = async () => {
    port = await freePort();
    const service = createGeneralImageWorkerService({
      origin: TEST_ORIGIN, port, token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: { snapshot: () => status, status: async () => status, segment, close: async () => {} },
      sceneSamMemo: new SceneSamMemo(),
    });
    services.push(service);
    await service.listen();
  };
  await start();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const sent: Sent[] = [];
  let failFull = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    headers.set('Origin', TEST_ORIGIN);
    let record = null as Sent | null;
    if (rawUrl.endsWith('/v1/sam/scene-query') && typeof init?.body === 'string') {
      record = { body: JSON.parse(init.body) as Record<string, unknown>, bytes: new TextEncoder().encode(init.body).length, status: 0, reply: '' };
      sent.push(record);
      if (failFull > 0 && 'source' in record.body) {
        failFull -= 1;
        record.status = 500;
        return new Response(JSON.stringify({ code: 'internal-error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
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
  const restart = async () => { await services.pop()!.close(); await start(); };
  return {
    worker, sent, samCalls, askInline, restart,
    hold: () => { gate = new Promise<void>(resolve => { open = resolve; }); },
    release: () => { gate = null; open(); },
    failNextFull: () => { failFull += 1; },
  };
}

const signal = () => new AbortController().signal;
const text = (p: ReturnType<typeof photo>, t: string): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source: p.source, sourceSha256: p.sourceSha256, text: t });
const box = (p: ReturnType<typeof photo>): GeneralImageSceneSamRequest =>
  ({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-box', source: p.source, sourceSha256: p.sourceSha256, box: { left: 500, top: 500, right: 9500, bottom: 9500 }, label: 'sign' });
const shape = (s: Sent) => ['source' in s.body ? 'full' : 'ref', s.status];
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

describe('concurrent first scene questions about a photo that was not warmed', () => {
  it('three different questions send the photo once and name it twice; answers are byte-equal to inline answers', async () => {
    const p = photo(110);
    const { worker, sent, askInline, hold, release } = await harness();
    hold();
    const questions = [text(p, 'sign'), text(p, 'door'), box(p)];
    const asked = questions.map(q => worker.sceneSamQuery!(q, signal()));
    await settle();
    release();
    const answers = await Promise.all(asked);
    expect(answers.every(a => a.kind === 'masks' && a.masks.length === 1)).toBe(true);
    expect(sent.map(shape)).toEqual([['full', 200], ['ref', 200], ['ref', 200]]);
    const full = sent.filter(s => 'source' in s.body).reduce((n, s) => n + s.bytes, 0);
    const refs = sent.filter(s => !('source' in s.body)).reduce((n, s) => n + s.bytes, 0);
    console.info(`[sceneFirstUpload] requests=${sent.length} fullBytes=${full} refBytes=${refs} total=${full + refs}`);
    for (const record of sent) {
      const question = questions.find(q => q.kind === record.body.kind && (q.kind !== 'segment-text' || q.text === record.body.text))!;
      expect(record.reply).toBe(await askInline(question));
    }
  });

  it('an aborted first uploader does not strand the waiters: the next one sends the photo', async () => {
    const p = photo(111);
    const { worker, sent, hold, release } = await harness();
    hold();
    const stopped = new AbortController();
    const first = worker.sceneSamQuery!(text(p, 'sign'), stopped.signal);
    await settle();
    const second = worker.sceneSamQuery!(text(p, 'door'), signal());
    const third = worker.sceneSamQuery!(box(p), signal());
    await settle();
    expect(sent.map(shape)).toEqual([['full', 0]]);
    stopped.abort();
    await expect(first).rejects.toBeDefined();
    await settle();
    release();
    const [b, c] = await Promise.all([second, third]);
    expect(b.kind === 'masks' && b.masks.length).toBe(1);
    expect(c.kind === 'masks' && c.masks.length).toBe(1);
    expect(sent.slice(1).map(shape)).toEqual([['full', 200], ['ref', 200]]);
  });

  it('a waiter that stops while waiting leaves without a request', async () => {
    const p = photo(114);
    const { worker, sent, hold, release } = await harness();
    hold();
    const first = worker.sceneSamQuery!(text(p, 'sign'), signal());
    await settle();
    const stopped = new AbortController();
    const waiter = worker.sceneSamQuery!(text(p, 'door'), stopped.signal);
    await settle();
    stopped.abort();
    await expect(waiter).rejects.toBeDefined();
    release();
    await first;
    expect(sent.map(shape)).toEqual([['full', 200]]);
  });

  it('a failed first upload lets the next one upload, and the last names it', async () => {
    const p = photo(112);
    const { worker, sent, failNextFull } = await harness();
    failNextFull();
    const asked = [text(p, 'sign'), text(p, 'door'), box(p)].map(q => worker.sceneSamQuery!(q, signal()).then(a => a, e => e as Error));
    const [a, b, c] = await Promise.all(asked);
    expect(a).toBeInstanceOf(Error);
    expect(!(b instanceof Error) && b.kind === 'masks' && b.masks.length).toBe(1);
    expect(!(c instanceof Error) && c.kind === 'masks' && c.masks.length).toBe(1);
    expect(sent.map(shape)).toEqual([['full', 500], ['full', 200], ['ref', 200]]);
  });

  it('a worker restart still answers a named miss and the question resends once', async () => {
    const p = photo(113);
    const { worker, sent, restart } = await harness();
    await worker.sceneSamQuery!(text(p, 'sign'), signal());
    await restart();
    const answer = await worker.sceneSamQuery!(text(p, 'door'), signal());
    expect(answer.kind === 'masks' && answer.masks.length).toBe(1);
    await worker.sceneSamQuery!(box(p), signal());
    expect(sent.map(shape)).toEqual([['full', 200], ['ref', 409], ['full', 200], ['ref', 200]]);
  });
});
