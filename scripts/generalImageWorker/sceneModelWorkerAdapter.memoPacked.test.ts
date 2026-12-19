import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModelTypes';
import {
  SAM31_BACKEND,
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
} from '@/lib/segmentation/sam31Protocol';
import {
  createWorkerSceneModelTools,
  rememberedSceneSamAnswer,
  SceneSamMemo,
  sceneSamMemoKey,
  type WorkerSceneModelSegmenter,
} from './sceneModelWorkerAdapter';

// Full product-photo size: on main the memo budgeted raw bytes (1.5 MB a mask under 32 MB), about twenty answers.
const W = 1536;
const H = 1024;
const ANSWERS = 64;

function photo() {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = (i >> 2) % 253; data[i + 1] = 120; data[i + 2] = 60; data[i + 3] = 255; }
  return { pixels: encodeGeneralImagePixels(W, H, data)!, sha: createHash('sha256').update(data).digest('hex') };
}

/** A clean ellipse, placed by `seed`, so every question has its own bytes and cleanup leaves it alone. */
function blob(seed: number): Uint8Array {
  const alpha = new Uint8Array(W * H);
  const cx = 200 + (seed * 37) % 1100;
  const cy = 150 + (seed * 53) % 700;
  const rx = 80 + seed % 60;
  const ry = 60 + seed % 45;
  for (let y = Math.max(0, cy - ry); y < Math.min(H, cy + ry); y++) {
    for (let x = Math.max(0, cx - rx); x < Math.min(W, cx + rx); x++) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) alpha[y * W + x] = 255;
    }
  }
  return alpha;
}

function boxFor(i: number) {
  return { left: 100 + i * 10, top: 200, right: 3000 + i * 10, bottom: 4000 };
}

function stubSegmenter(sha: string, alphaFor: (req: Sam31Request) => Uint8Array) {
  const segment = vi.fn(async (req: Sam31Request): Promise<Sam31Response> => ({
    version: SAM31_VERSION, requestId: req.requestId, sourceSha256: sha, width: W, height: H,
    mode: req.mode, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
    detectedCount: 1, hasMore: false, elapsedMs: { encode: 0, decode: 1 },
    masks: [{ alpha8Base64: bytesToBase64(alphaFor(req)), score: 0.9, scoreKind: req.mode === 'interactive' ? 'predicted-iou' : 'detector-confidence' }],
  } as Sam31Response));
  const segmenter: WorkerSceneModelSegmenter = { segment };
  return { segment, segmenter };
}

const live = () => new AbortController().signal;

/** Deep-equality on 1.5M-element typed arrays is very slow in `toEqual`; compare alpha bytes directly. */
function expectSameMasks(actual: readonly SceneRawSegmentMask[] | null | undefined, expected: readonly SceneRawSegmentMask[] | null | undefined) {
  expect(actual?.length).toBe(expected?.length);
  for (const [index, mask] of (expected ?? []).entries()) {
    const { alpha, ...metadata } = actual![index]!;
    const { alpha: expectedAlpha, ...expectedMetadata } = mask;
    expect(metadata).toEqual(expectedMetadata);
    expect(Buffer.from(alpha).equals(Buffer.from(expectedAlpha)), `mask ${index} bytes`).toBe(true);
  }
}
const seedOfBox = (req: Sam31Request) => req.mode === 'interactive' ? Math.round((req.prompts.box![0][0] * 10_000 - 100) / 10) : 0;

describe('scene SAM memo: packed masks at full size', () => {
  it(`keeps ${ANSWERS} full-size answers resident and replays each with the bytes it was given`, () => {
    const memo = new SceneSamMemo();
    const key = (i: number) => SceneSamMemo.key('a'.repeat(64), W, H, 'box', String(i));
    const answer = (i: number) => Object.freeze([Object.freeze({ alpha: blob(i), width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const })]);
    for (let i = 0; i < ANSWERS; i++) memo.set(key(i), answer(i));
    expect(memo.size).toBe(ANSWERS);
    expect(memo.retainedBytes, 'packed bytes stay well under the budget').toBeLessThan(memo.maxBytes / 4);
    let resident = 0;
    for (let i = 0; i < ANSWERS; i++) {
      const again = memo.get(key(i));
      if (!again) continue;
      resident += 1;
      expectSameMasks(again, answer(i));
      expect(Buffer.from(again[0]!.alpha).equals(blob(i)), `answer ${i} unpacks to the exact mask`).toBe(true);
    }
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo resident ${resident}/${ANSWERS} answers, ${memo.retainedBytes} retained bytes\n`);
    expect(resident).toBe(ANSWERS);
  });

  it('a full-size answer through the tools replays with the bytes SAM first gave', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha, req => blob(seedOfBox(req)));
    const memo = new SceneSamMemo();
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter, memo);
    const first = await tools.segmentBox!(boxFor(7), undefined, live());
    const again = await tools.segmentBox!(boxFor(7), undefined, live());
    expect(segment).toHaveBeenCalledTimes(1);
    expectSameMasks(again, first);
    expect(Buffer.from(again![0]!.alpha).equals(blob(7))).toBe(true);
    expect(again![0]!.alpha).not.toBe(first![0]!.alpha);
  });

  it('keeps a guarded mask with values other than 0 and 255 byte-exact', () => {
    const alpha = new Uint8Array(W * H);
    for (let i = 0; i < alpha.length; i++) alpha[i] = (i * 7) % 256;
    const memo = new SceneSamMemo();
    memo.set('k', Object.freeze([Object.freeze({ alpha, width: W, height: H, cleanupGuarded: true as const, score: 0.8, scoreKind: 'detector-confidence' as const })]));
    const out = memo.get('k')!;
    expect(Buffer.from(out[0]!.alpha).equals(Buffer.from(alpha))).toBe(true);
    expectSameMasks(out, [{ alpha, width: W, height: H, cleanupGuarded: true, score: 0.8, scoreKind: 'detector-confidence' }]);
    expect(Object.keys(out[0]!), 'metadata keeps its key order').toEqual(['alpha', 'width', 'height', 'cleanupGuarded', 'score', 'scoreKind']);
  });

  it('the slot-free lookup uses the tools\' key, counts once, and answers only what is held', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha, () => blob(3));
    const memo = new SceneSamMemo();
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter, memo);
    const prompt = { foreground: [[3500, 4000]] as const, background: [] as const };
    expect(rememberedSceneSamAnswer(memo, pixels, sha, { mode: 'text', text: 'tag' })).toBeUndefined();
    expect(memo.misses, 'a slot-free miss is not counted; the tools count it after the slot').toBe(0);
    const text = await tools.segmentText!('tag', live());
    const box = await tools.segmentBox!(boxFor(1), 'label is not part of the key', live());
    const points = await tools.segmentPoints!(prompt, undefined, live());
    expectSameMasks(rememberedSceneSamAnswer(memo, pixels, sha, { mode: 'text', text: 'tag' }), text);
    expectSameMasks(rememberedSceneSamAnswer(memo, pixels, sha, { mode: 'box', box: boxFor(1) }), box);
    expectSameMasks(rememberedSceneSamAnswer(memo, pixels, sha, { mode: 'points', prompt }), points);
    expect(rememberedSceneSamAnswer(memo, pixels, 'f'.repeat(64), { mode: 'text', text: 'tag' }), 'another photo').toBeUndefined();
    expect(rememberedSceneSamAnswer(memo, pixels, sha, { mode: 'text', text: 'tags' })).toBeUndefined();
    expect(sceneSamMemoKey(sha, W, H, { mode: 'points', prompt: { foreground: [], background: [] } }), 'a refused prompt has no key').toBeNull();
    expect(memo.hits).toBe(3);
    expect(segment).toHaveBeenCalledTimes(3);
  });

  it('keeps 200 distinct full-size answers: the byte budget, not an entry count, is the limit that binds', () => {
    const memo = new SceneSamMemo();
    const key = (i: number) => SceneSamMemo.key('b'.repeat(64), W, H, 'text', `part ${i}`);
    const answer = (i: number) => Object.freeze([Object.freeze({ alpha: blob(i), width: W, height: H, score: 0.9, scoreKind: 'detector-confidence' as const })]);
    for (let i = 0; i < 200; i++) memo.set(key(i), answer(i));
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo after 200 full-size answers: ${memo.size} resident, ${memo.retainedBytes} packed bytes\n`);
    expect(memo.size, 'every answer is still held').toBe(200);
    const perAnswer = memo.retainedBytes / memo.size;
    expect(memo.maxEntries * perAnswer, 'full-size answers reach the byte budget before the entry cap').toBeGreaterThanOrEqual(memo.maxBytes);
    for (const i of [0, 1, 99, 199]) expect(Buffer.from(memo.get(key(i))![0]!.alpha).equals(blob(i)), `answer ${i}`).toBe(true);
  });

  it('times a full-size hit (unpack and copy)', async () => {
    const memo = new SceneSamMemo();
    const masks = Object.freeze([Object.freeze({ alpha: blob(5), width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const })]);
    memo.set('k', masks);
    const perHit = measureBestCpuMs(() => {
      for (let i = 0; i < 50; i++) memo.get('k');
    }, { runs: 3, warmup: 1 }) / 50;
    expect(perHit).toBeLessThan(cpuBudgetMs(50));
    if (process.env.SAMMEMO_TIMING) process.stdout.write(`sammemo full-size hit ${perHit.toFixed(2)} ms CPU, packed ${memo.retainedBytes} bytes\n`);
  });
});
