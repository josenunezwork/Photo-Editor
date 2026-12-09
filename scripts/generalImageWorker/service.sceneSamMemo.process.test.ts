import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageSceneSamRequest } from '@/lib/automation/generalImage/sceneSamProtocol';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { SceneSamMemo } from './sceneModelWorkerAdapter';
import { createGeneralImageWorkerService } from './service';

// A remembered scene SAM answer is served before the single native slot is taken, so a repeat question does not queue
// behind a running SAM or LaMa job. Stub SAM, synthetic masks; no model runs.
const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'e'.repeat(64);
const W = 160;
const H = 120;
// Long enough that a request queued behind the held slot is clearly waiting, short enough to keep the test quick.
const WAIT_MS = 600;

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

let activeService: ReturnType<typeof createGeneralImageWorkerService> | undefined;
const originalFetch = globalThis.fetch;

afterEach(async () => {
  await activeService?.close();
  activeService = undefined;
});

const readyStatus: Sam31Status = {
  version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
  backend: 'mps', capabilities: ['interactive', 'text'],
};

/** A blob mask whose shape depends on the question, so different questions get different bytes. */
function blob(seed: number): Uint8Array {
  const alpha = new Uint8Array(W * H);
  const cx = 30 + (seed * 17) % 100;
  const cy = 25 + (seed * 11) % 70;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if ((x - cx) ** 2 + 1.4 * (y - cy) ** 2 < 18 ** 2) alpha[y * W + x] = 255;
  }
  return alpha;
}

function seedOf(req: Sam31Request): number {
  const text = req.mode === 'text' ? req.text : JSON.stringify(req.prompts);
  let h = 7;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return h;
}

function answer(req: Sam31Request): Sam31Response {
  return {
    version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256,
    width: req.source.width, height: req.source.height, modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: req.mode,
    masks: [{
      alpha8Base64: bytesToBase64(blob(seedOf(req))),
      score: 0.91,
      scoreKind: req.mode === 'text' ? 'detector-confidence' : 'predicted-iou',
    }],
    detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
  } as Sam31Response;
}

const isHold = (req: Sam31Request) => req.mode === 'interactive' && req.prompts.box?.[0]?.[0] === 0;

async function startService(sceneSamMemo?: SceneSamMemo) {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = (i >> 2) % 251; rgba[i + 1] = 90; rgba[i + 2] = 140; rgba[i + 3] = 255; }
  const source = encodeGeneralImagePixels(W, H, rgba)!;
  const sourceSha256 = createHash('sha256').update(rgba).digest('hex');
  const calls: Sam31Request[] = [];
  let releaseHold = () => {};
  let holdStarted = () => {};
  const holdSeen = new Promise<void>(resolve => { holdStarted = resolve; });
  const failing = new Set<string>();
  const segment = async (req: Sam31Request, signal: AbortSignal): Promise<Sam31Response> => {
    calls.push(req);
    if (req.mode === 'text' && failing.has(req.text)) throw new Error('sam31-failed');
    if (isHold(req)) {
      holdStarted();
      await new Promise<void>((resolve, reject) => {
        releaseHold = resolve;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return answer(req);
  };
  const port = await freePort();
  activeService = createGeneralImageWorkerService({
    origin: TEST_ORIGIN, port, token: TEST_TOKEN,
    backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
    runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
    sam31: { snapshot: () => readyStatus, status: async () => readyStatus, segment, close: async () => {} },
    ...(sceneSamMemo ? { sceneSamMemo } : {}),
  });
  await activeService.listen();
  const base = { version: GENERAL_IMAGE_PROTOCOL, source, sourceSha256 } as const;
  /** Sends one question as plain JSON and resolves with the exact reply body the worker sent. */
  const ask = async (query: Partial<GeneralImageSceneSamRequest>, signal = new AbortController().signal): Promise<string> => {
    const response = await originalFetch(`http://127.0.0.1:${port}/v1/sam/scene-query`, {
      method: 'POST', signal, body: JSON.stringify({ ...base, ...query }),
      headers: { Origin: TEST_ORIGIN, Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' },
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`scene-query ${response.status} ${text}`);
    return text;
  };
  const hold = () => ask({ kind: 'segment-box', box: { left: 0, top: 0, right: 4000, bottom: 4000 } });
  return {
    ask, hold, calls, failing, holdSeen,
    release: () => releaseHold(),
  };
}

/** Resolves with how long `promise` took, or 'waiting' when it is still pending after `ms`. */
async function settlesWithin<T>(promise: Promise<T>, ms: number): Promise<{ value: T; ms: number } | 'waiting'> {
  const started = performance.now();
  // A request still queued when the test ends is cancelled by close(); that rejection is not this test's result.
  promise.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    promise.then(value => ({ value, ms: performance.now() - started })),
    new Promise<'waiting'>(resolve => { timer = setTimeout(() => resolve('waiting'), ms); }),
  ]);
  clearTimeout(timer);
  return result;
}

const QUESTIONS: Record<string, Partial<GeneralImageSceneSamRequest>> = {
  text: { kind: 'segment-text', text: 'price tag' },
  box: { kind: 'segment-box', box: { left: 2000, top: 2500, right: 5000, bottom: 6250 }, label: 'tag' },
  points: { kind: 'segment-points', prompt: { foreground: [[3500, 4000]], background: [[7500, 2500]] }, label: 'tag' },
};

describe('scene SAM memo hit while the native slot is held', () => {
  it('answers a remembered text, box and point question without waiting, with the first answer\'s exact bytes', async () => {
    const h = await startService();
    const first: Record<string, string> = {};
    for (const [mode, query] of Object.entries(QUESTIONS)) first[mode] = await h.ask(query);
    expect(h.calls).toHaveLength(3);
    const held = h.hold();
    await h.holdSeen;
    for (const [mode, query] of Object.entries(QUESTIONS)) {
      const repeat = await settlesWithin(h.ask(query), WAIT_MS);
      expect(repeat, `${mode}: a remembered answer must not wait for the held native slot`).not.toBe('waiting');
      if (repeat === 'waiting') continue;
      expect(repeat.value, `${mode}: a hit returns the first answer's bytes`).toBe(first[mode]);
      if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo ${mode} hit while held: ${repeat.ms.toFixed(1)} ms\n`);
    }
    expect(h.calls, 'no repeat reached SAM').toHaveLength(4);
    h.release();
    await held;
  });

  it('a new question still takes the slot and waits behind the running job, as on main', async () => {
    const h = await startService();
    const held = h.hold();
    await h.holdSeen;
    const miss = h.ask({ kind: 'segment-text', text: 'never asked' });
    expect(await settlesWithin(miss, WAIT_MS)).toBe('waiting');
    h.release();
    await held;
    expect(JSON.parse(await miss)).toMatchObject({ kind: 'masks', masks: [{ scoreKind: 'detector-confidence' }] });
    expect(h.calls).toHaveLength(2);
  });

  it('never remembers a failed search or an aborted one', async () => {
    const h = await startService();
    h.failing.add('broken');
    expect(JSON.parse(await h.ask({ kind: 'segment-text', text: 'broken' }))).toMatchObject({ unavailable: true, masks: [] });
    h.failing.delete('broken');
    expect(JSON.parse(await h.ask({ kind: 'segment-text', text: 'broken' })).masks).toHaveLength(1);
    expect(h.calls.filter(req => req.mode === 'text')).toHaveLength(2);

    const aborted = new AbortController();
    const cancelled = h.ask({ kind: 'segment-box', box: { left: 0, top: 0, right: 4000, bottom: 4000 } }, aborted.signal);
    await h.holdSeen;
    aborted.abort();
    await expect(cancelled).rejects.toBeDefined();
    const before = h.calls.length;
    const again = h.hold();
    await vi.waitFor(() => expect(h.calls.length).toBe(before + 1));
    h.release();
    expect(JSON.parse(await again).masks, 'an aborted search is asked again, not replayed').toHaveLength(1);
  });

  it('times a remembered hit on an idle worker', async () => {
    const h = await startService();
    const timings: Record<string, number> = {};
    for (const [mode, query] of Object.entries(QUESTIONS)) {
      await h.ask(query);
      const started = performance.now();
      for (let i = 0; i < 10; i++) await h.ask(query);
      timings[mode] = (performance.now() - started) / 10;
    }
    expect(h.calls).toHaveLength(3);
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo idle hit ms: ${JSON.stringify(timings)}\n`);
  });
});

describe('a text question the SAM text cache already holds, but the memo does not', () => {
  /**
   * Asks `text` once (it lands in both the text cache and the memo), then pushes it out of the memo with 64 box
   * questions, which only the memo keeps. 64 evicts it under main's 64-entry cap; the injected 4-entry memo evicts it
   * after this change. The text cache still holds the detection.
   */
  async function evictedFromMemo() {
    const h = await startService(new SceneSamMemo(4));
    const first = await h.ask({ kind: 'segment-text', text: 'price tag' });
    for (let i = 0; i < 64; i++) await h.ask({ kind: 'segment-box', box: { left: 100 + i * 10, top: 200, right: 3000, bottom: 4000 } });
    return { h, first };
  }

  it('is answered without waiting for the held native slot, with the bytes the slot path gave', async () => {
    const { h, first } = await evictedFromMemo();
    const asked = h.calls.length;
    const held = h.hold();
    await h.holdSeen;
    const repeat = await settlesWithin(h.ask({ kind: 'segment-text', text: 'price tag' }), WAIT_MS);
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo text-cache hit while held: ${repeat === 'waiting' ? 'waiting' : `${repeat.ms.toFixed(1)} ms`}\n`);
    expect(repeat, 'a text-cache answer must not wait for the held native slot').not.toBe('waiting');
    if (repeat !== 'waiting') expect(Buffer.from(repeat.value).equals(Buffer.from(first)), 'same reply bytes as the first answer').toBe(true);
    expect(h.calls, 'the repeat reached no SAM').toHaveLength(asked + 1);
    h.release();
    await held;
  });

  it('the same question on an idle worker gives the same bytes through either path', async () => {
    const { h, first } = await evictedFromMemo();
    const asked = h.calls.length;
    const started = performance.now();
    const again = await h.ask({ kind: 'segment-text', text: 'price tag' });
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo text-cache hit idle: ${(performance.now() - started).toFixed(1)} ms\n`);
    expect(Buffer.from(again).equals(Buffer.from(first))).toBe(true);
    expect(h.calls).toHaveLength(asked);
  });

  it('an aborted text-cache question sends nothing and stores nothing; a failed search is still asked again', async () => {
    const { h } = await evictedFromMemo();
    const aborted = new AbortController();
    aborted.abort();
    await expect(h.ask({ kind: 'segment-text', text: 'price tag' }, aborted.signal)).rejects.toBeDefined();
    h.failing.add('broken');
    expect(JSON.parse(await h.ask({ kind: 'segment-text', text: 'broken' }))).toMatchObject({ unavailable: true, masks: [] });
    h.failing.delete('broken');
    expect(JSON.parse(await h.ask({ kind: 'segment-text', text: 'broken' })).masks).toHaveLength(1);
    expect(h.calls.filter(req => req.mode === 'text' && req.text === 'broken')).toHaveLength(2);
  });
});
