import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  SAM31_BACKEND,
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
} from '@/lib/segmentation/sam31Protocol';
import { createWorkerSceneModelTools, SceneSamMemo, type WorkerSceneModelSegmenter } from './sceneModelWorkerAdapter';

const W = 100;
const H = 80;

function photo(shade = 200) {
  const data = new Uint8Array(W * H * 4).fill(shade);
  return { pixels: encodeGeneralImagePixels(W, H, data)!, sha: createHash('sha256').update(data).digest('hex') };
}

function rect(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) alpha.fill(255, y * W + x0, y * W + x1);
  return alpha;
}

function stubSegmenter(sha: string, fail?: (req: Sam31Request) => boolean) {
  const segment = vi.fn(async (req: Sam31Request): Promise<Sam31Response> => {
    if (fail?.(req)) throw new Error('segmenter failed');
    const interactive = req.mode === 'interactive';
    return {
      version: SAM31_VERSION, requestId: req.requestId, sourceSha256: sha, width: W, height: H,
      mode: req.mode, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
      detectedCount: 2, hasMore: false, elapsedMs: { encode: 0, decode: 1 },
      masks: [
        { alpha8Base64: bytesToBase64(rect(20, 20, 50, 50)), score: 0.93, scoreKind: interactive ? 'predicted-iou' : 'detector-confidence' },
        { alpha8Base64: bytesToBase64(rect(60, 10, 90, 30)), score: 0.3, scoreKind: interactive ? 'predicted-iou' : 'detector-confidence' },
      ],
    } as Sam31Response;
  });
  const segmenter: WorkerSceneModelSegmenter = { segment };
  return { segment, segmenter };
}

const live = () => new AbortController().signal;

describe('worker scene tools: SAM point prompts', () => {
  it('segmentPoints sends foreground, background and box as unit coordinates in one interactive request', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha);
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter);
    const masks = await tools.segmentPoints!({
      foreground: [[3500, 4000], [4000, 4500]],
      background: [[7500, 2500]],
      box: { left: 2000, top: 2500, right: 5000, bottom: 6250 },
    }, 'plug', live());
    expect(segment).toHaveBeenCalledTimes(1);
    const sent = segment.mock.calls[0]![0];
    expect(sent.mode).toBe('interactive');
    if (sent.mode !== 'interactive') throw new Error('expected interactive');
    expect(sent.requestId).toMatch(/^scene-points-\d+$/);
    expect(sent.prompts).toEqual({
      foreground: [[0.35, 0.4], [0.4, 0.45]],
      background: [[0.75, 0.25]],
      box: [[0.2, 0.25], [0.5, 0.625]],
    });
    // Same admission as segmentBox: predicted-iou only, the 0.30 candidate is below the name-check floor.
    expect(masks?.map(m => [m.score, m.scoreKind])).toEqual([[0.93, 'predicted-iou']]);
    expect(masks?.[0]?.alpha[30 * W + 30]).toBe(255);
    expect(masks?.[0]?.alpha[5 * W + 5]).toBe(0);
  });

  it('segmentPoints without a box sends box null; an invalid prompt never reaches the segmenter', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha);
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter);
    expect(await tools.segmentPoints!({ foreground: [[5000, 5000]], background: [] }, undefined, live())).not.toBeNull();
    const sent = segment.mock.calls[0]![0];
    expect(sent.mode === 'interactive' && sent.prompts).toEqual({ foreground: [[0.5, 0.5]], background: [], box: null });
    expect(await tools.segmentPoints!({ foreground: [], background: [[1, 1]] }, undefined, live())).toBeNull();
    expect(await tools.segmentPoints!({ foreground: [[20000, 1]], background: [] }, undefined, live())).toBeNull();
    expect(await tools.segmentPoints!({
      foreground: Array.from({ length: 17 }, (_, i) => [i, i] as const), background: [],
    }, undefined, live())).toBeNull();
    expect(segment).toHaveBeenCalledTimes(1);
  });
});

describe('worker scene tools: SAM memo', () => {
  it('three identical text, box and point questions reach the segmenter once each', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha);
    const memo = new SceneSamMemo();
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter, memo);
    const box = { left: 2000, top: 2500, right: 5000, bottom: 6250 };
    const prompt = { foreground: [[3500, 4000]] as const, background: [[7500, 2500]] as const, box };
    const answers = [];
    for (let i = 0; i < 3; i++) {
      answers.push(await tools.segmentText!('price tag', live()));
      answers.push(await tools.segmentBox!(box, i === 0 ? 'tag' : undefined, live()));
      answers.push(await tools.segmentPoints!(prompt, 'tag', live()));
    }
    expect(segment).toHaveBeenCalledTimes(3);
    expect(memo.hits).toBe(6);
    // Repeats return the same bytes and metadata as the first answer of the same kind.
    for (let i = 3; i < answers.length; i++) expect(answers[i]).toEqual(answers[i % 3]);
  });

  it('a different prompt, a different photo or a different click is a new question', async () => {
    const a = photo(200);
    const b = photo(201);
    const memo = new SceneSamMemo();
    const stubA = stubSegmenter(a.sha);
    const stubB = stubSegmenter(b.sha);
    const toolsA = createWorkerSceneModelTools(a.pixels, a.sha, stubA.segmenter, memo);
    const toolsB = createWorkerSceneModelTools(b.pixels, b.sha, stubB.segmenter, memo);
    await toolsA.segmentText!('tag', live());
    await toolsA.segmentText!('tags', live());
    await toolsB.segmentText!('tag', live());
    await toolsA.segmentPoints!({ foreground: [[3500, 4000]], background: [] }, undefined, live());
    await toolsA.segmentPoints!({ foreground: [[3500, 4000]], background: [[100, 100]] }, undefined, live());
    await toolsA.segmentPoints!({ foreground: [], background: [[3500, 4000]], box: { left: 0, top: 0, right: 9000, bottom: 9000 } }, undefined, live());
    await toolsA.segmentBox!({ left: 0, top: 0, right: 9000, bottom: 9000 }, undefined, live());
    expect(stubA.segment).toHaveBeenCalledTimes(6);
    expect(stubB.segment).toHaveBeenCalledTimes(1);
    expect(memo.hits).toBe(0);
  });

  it('one memo shared by per-request tools (the service pattern) answers the repeat without SAM', async () => {
    const { pixels, sha } = photo();
    const { segment, segmenter } = stubSegmenter(sha);
    const memo = new SceneSamMemo();
    const first = await createWorkerSceneModelTools(pixels, sha, segmenter, memo).segmentText!('scuff', live());
    const second = await createWorkerSceneModelTools(pixels, sha, segmenter, memo).segmentText!('scuff', live());
    expect(segment).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('never remembers a failure, and an aborted call stays a failure', async () => {
    const { pixels, sha } = photo();
    let failing = true;
    const { segment, segmenter } = stubSegmenter(sha, () => failing);
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter);
    expect(await tools.segmentText!('tag', live())).toBeNull();
    failing = false;
    expect(await tools.segmentText!('tag', live())).not.toBeNull();
    expect(segment).toHaveBeenCalledTimes(2);
    const aborted = new AbortController();
    aborted.abort();
    expect(await tools.segmentText!('tag', aborted.signal), 'a remembered answer does not outlive an abort').toBeNull();
    expect(segment).toHaveBeenCalledTimes(2);
  });

  it('remembers a completed empty search, so the empty-versus-failed distinction survives a repeat', async () => {
    const { pixels, sha } = photo();
    const segment = vi.fn(async (req: Sam31Request): Promise<Sam31Response> => ({
      version: SAM31_VERSION, requestId: req.requestId, sourceSha256: sha, width: W, height: H, mode: 'text',
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
      detectedCount: 0, hasMore: false, elapsedMs: { encode: 0, decode: 1 }, masks: [],
    }));
    const tools = createWorkerSceneModelTools(pixels, sha, { segment });
    expect(await tools.segmentText!('person', live())).toEqual([]);
    expect(await tools.segmentText!('person', live())).toEqual([]);
    expect(segment).toHaveBeenCalledTimes(1);
  });

  it('a caller that edits a returned mask cannot change a later answer', async () => {
    const { pixels, sha } = photo();
    const { segmenter } = stubSegmenter(sha);
    const tools = createWorkerSceneModelTools(pixels, sha, segmenter);
    const first = await tools.segmentText!('tag', live());
    first![0]!.alpha.fill(7);
    const second = await tools.segmentText!('tag', live());
    second![0]!.alpha.fill(9);
    const third = await tools.segmentText!('tag', live());
    expect(third![0]!.alpha[30 * W + 30]).toBe(255);
    expect(third![0]!.alpha[0]).toBe(0);
  });

  it('stays inside its entry and byte bounds, dropping the least recently used answer', async () => {
    // Noise does not compress, so each mask's packed size is close to its raw size and the byte bound bites.
    const noise = (seed: number, length = 100) => Uint8Array.from({ length }, (_, i) => (i * 131 + seed * 977 + (i * i) % 251) & 255);
    const mask = (fill: number, length = 100) => Object.freeze([Object.freeze({
      alpha: noise(fill, length), width: 10, height: length / 10, score: 0.9, scoreKind: 'predicted-iou' as const,
    })]);
    const memo = new SceneSamMemo(2, 10_000);
    memo.set('a', mask(1));
    memo.set('b', mask(2));
    expect(memo.get('a')?.[0]?.alpha).toEqual(noise(1)); // a is now most recent
    memo.set('c', mask(3));
    expect(memo.size).toBe(2);
    expect(memo.get('b')).toBeUndefined();
    expect(memo.get('a')?.[0]?.alpha).toEqual(noise(1));
    expect(memo.get('c')?.[0]?.alpha).toEqual(noise(3));
    const one = new SceneSamMemo(8, 10_000);
    one.set('x', mask(1));
    const packedOne = one.retainedBytes;
    expect(packedOne).toBeGreaterThan(100);
    const big = new SceneSamMemo(8, packedOne + 50);
    big.set('x', mask(1));
    big.set('y', mask(2));
    expect(big.size).toBe(1);
    expect(big.retainedBytes).toBeLessThanOrEqual(packedOne + 50);
    expect(big.get('x')).toBeUndefined();
    const held = big.retainedBytes;
    big.set('huge', mask(4, 1000));
    expect(big.get('huge'), 'an answer bigger than the whole budget is not kept').toBeUndefined();
    expect(big.retainedBytes).toBe(held);
  });
});
