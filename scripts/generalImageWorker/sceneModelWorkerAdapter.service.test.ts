import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { decodeSceneSamMasks } from '@/lib/automation/generalImage/sceneSamProtocol';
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
import { createGeneralImageWorkerService } from './service';

const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'e'.repeat(64);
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

let activeService: ReturnType<typeof createGeneralImageWorkerService> | undefined;
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  await activeService?.close();
  activeService = undefined;
});

describe('/v1/sam/scene-query point prompts and repeat questions', () => {
  it('forwards segment-points to SAM interactive mode once, and answers repeated box and point questions without SAM', async () => {
    const rgba = new Uint8Array(W * H * 4).fill(180);
    const source = encodeGeneralImagePixels(W, H, rgba)!;
    const sourceSha256 = createHash('sha256').update(rgba).digest('hex');
    const target = new Uint8Array(W * H);
    for (let y = 10; y < 30; y++) target.fill(255, y * W + 12, y * W + 40);
    const status: Sam31Status = {
      version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
      backend: 'mps', capabilities: ['interactive', 'text'],
    };
    const seen: Sam31Request[] = [];
    const segment = async (req: Sam31Request): Promise<Sam31Response> => {
      seen.push(req);
      return {
        version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256, width: W, height: H,
        modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: req.mode,
        masks: [{ alpha8Base64: bytesToBase64(target), score: 0.91, scoreKind: req.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence' }],
        detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
      };
    };
    const port = await freePort();
    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN, port, token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: { snapshot: () => status, status: async () => status, segment, close: async () => {} },
    });
    await activeService.listen();
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      headers.set('Origin', TEST_ORIGIN);
      return originalFetch(rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`), { ...init, headers });
    }) as typeof fetch;
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    const signal = new AbortController().signal;
    const prompt = { foreground: [[4000, 4000]] as const, background: [[9000, 9000]] as const, box: { left: 1000, top: 1000, right: 7000, bottom: 7000 } };
    const box = { left: 500, top: 500, right: 9500, bottom: 9500 };

    const pointAnswers = [];
    for (let i = 0; i < 3; i++) {
      pointAnswers.push(await worker.sceneSamQuery!({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-points', source, sourceSha256, prompt, label: 'tag' }, signal));
      await worker.sceneSamQuery!({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-box', source, sourceSha256, box }, signal);
    }

    const interactive = seen.filter(req => req.mode === 'interactive');
    expect(interactive.map(req => req.mode === 'interactive' && req.prompts)).toEqual([
      { foreground: [[0.4, 0.4]], background: [[0.9, 0.9]], box: [[0.1, 0.1], [0.7, 0.7]] },
      { foreground: [], background: [], box: [[0.05, 0.05], [0.95, 0.95]] },
    ]);
    const decoded = pointAnswers.map(answer => decodeSceneSamMasks(answer));
    expect(decoded[0]?.map(mask => [mask.score, mask.scoreKind])).toEqual([[0.91, 'predicted-iou']]);
    expect(decoded[0]?.[0]?.alpha[20 * W + 20]).toBe(255);
    expect(decoded[1]).toEqual(decoded[0]);
    expect(decoded[2]).toEqual(decoded[0]);
  });
});
