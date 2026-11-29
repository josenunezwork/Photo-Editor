import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { createWorkerSceneModelTools } from '../generalImageWorker/sceneModelWorkerAdapter';
import { maskUnion, measureSamMask, rehearsalSamFixture, rehearsalSourceSha } from './rehearsalSamFixtures';

it('replays an exact worker response through the production adapter and distinguishes missing prompts from no matches', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rehearsal-sam-'));
  try {
    const rgba = Buffer.alloc(16 * 16 * 4, 255);
    const source = { width: 16, height: 16, rgbaBase64: rgba.toString('base64') };
    const sha = rehearsalSourceSha(rgba);
    const native = {
      segment: vi.fn(async (request: Sam31Request): Promise<Sam31Response> => ({
        version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
        modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps',
        width: 16, height: 16, mode: request.mode, detectedCount: 0, hasMore: false, masks: [],
        elapsedMs: { encode: 50, decode: 25 },
      })),
    };
    const signal = new AbortController().signal;
    const capture = await rehearsalSamFixture(directory, 'mark-01', native);
    const captureTools = createWorkerSceneModelTools(source, sha, capture.segmenter);
    await expect(captureTools.segmentText!('red overlay text', signal)).resolves.toEqual([]);
    await capture.finish();
    const replay = await rehearsalSamFixture(directory, 'mark-01');
    const replayTools = createWorkerSceneModelTools(source, sha, replay.segmenter);
    await expect(replayTools.segmentText!('red overlay text', signal)).resolves.toEqual([]);
    await expect(replay.finish()).resolves.toBeUndefined();
    expect(native.segment).toHaveBeenCalledTimes(1);

    await expect(replayTools.segmentText!('different text', signal)).resolves.toBeNull();
    await expect(replay.finish()).rejects.toThrow('Missing SAM fixture response');
    const changed = await rehearsalSamFixture(directory, 'mark-01');
    const changedTools = createWorkerSceneModelTools(source, '0'.repeat(64), changed.segmenter);
    await changedTools.segmentText!('red overlay text', signal);
    await expect(changed.finish()).rejects.toThrow('Missing SAM fixture response');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('counts ink, shadow or bevel, and collateral on the model grid', () => {
  const width = 5, height = 1;
  const mask = (values: number[]) => ({
    width, height, alpha: Uint8Array.from(values), score: 0.9, scoreKind: 'detector-confidence' as const,
  });
  const labels = (values: number[]) => ({
    width, height, data: Uint8Array.from(values.flatMap(value => [value, value, value, 255])),
  });
  const alpha = maskUnion([mask([128, 0, 255, 0, 0]), mask([255, 127, 0, 0, 128])], width, height);
  const ink = labels([90, 80, 0, 0, 0]);
  const footprint = labels([90, 80, 22, 14, 4]);
  expect(measureSamMask(alpha, ink, footprint))
    .toEqual({ mask: 3, ink: 2, companion: 2, inkHit: 1, companionHit: 1, footprintHit: 2 });
});
