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

describe('worker scene tools: SAM memo', () => {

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
});
