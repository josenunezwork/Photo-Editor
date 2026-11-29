import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels, bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { resolveMatte, SceneModelCache } from '@/lib/automation/generalImage/sceneModel';
import {
  SAM31_BACKEND,
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
} from '@/lib/segmentation/sam31Protocol';
import { createWorkerSceneModelTools, resolveWorkerSceneModel, type WorkerSceneModelSegmenter } from './sceneModelWorkerAdapter';

function makePhoto(width = 160, height = 140) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 246;
    data[i * 4 + 1] = 246;
    data[i * 4 + 2] = 246;
    data[i * 4 + 3] = 255;
  }
  for (let y = 26; y < 116; y++) {
    for (let x = 36; x < 126; x++) {
      const o = (y * width + x) * 4;
      data[o] = 48;
      data[o + 1] = 88;
      data[o + 2] = 160;
      data[o + 3] = 255;
    }
  }
  const pixels = encodeGeneralImagePixels(width, height, data)!;
  const sha = createHash('sha256').update(data).digest('hex');
  return { pixels, data, sha, width, height };
}

describe('sceneModelWorkerAdapter', () => {
  it('grounds PartQuery via SAM text with within scoping and resolves MatteExpr through PartAtlas', async () => {
    const photo = makePhoto();
    const handleMask = new Uint8Array(photo.width * photo.height);
    for (let y = 52; y < 74; y++) handleMask.fill(255, y * photo.width + 62, y * photo.width + 82);
    const outsideSpill = new Uint8Array(photo.width * photo.height);
    for (let y = 4; y < 18; y++) outsideSpill.fill(255, y * photo.width + 4, y * photo.width + 20);

    const segment = vi.fn(async (req: Sam31Request): Promise<Sam31Response> => {
      expect(req.mode).toBe('text');
      return {
        version: SAM31_VERSION,
        requestId: req.requestId,
        sourceSha256: photo.sha,
        width: photo.width,
        height: photo.height,
        mode: 'text',
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: SAM31_BACKEND,
        detectedCount: 2,
        hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
        masks: [
          {
            alpha8Base64: bytesToBase64(outsideSpill),
            score: 0.95,
            scoreKind: 'detector-confidence',
          },
          {
            alpha8Base64: bytesToBase64(handleMask),
            score: 0.91,
            scoreKind: 'detector-confidence',
          },
        ],
      };
    });
    const segmenter: WorkerSceneModelSegmenter = { segment };
    const cache = new SceneModelCache(4);
    const scene = resolveWorkerSceneModel({
      source: photo.pixels,
      documentRevision: 'worker-rev-1',
      sourceSha256: photo.sha,
      segmenter,
      cache,
    })!;

    // #1 is product, #2 is backdrop.
    expect(scene.getPartByPick(1)?.name).toBe('product');
    expect(scene.getPartByPick(2)?.name).toBe('backdrop');

    // `within: { pick: 1 }` rejects the higher-scoring outsideSpill mask and selects the handle inside product.
    const grounded = await scene.groundPartQuery('door_handle', {
      kind: 'find',
      noun: 'metal handle',
      count: 'one',
      within: { pick: 1 },
    });
    expect(grounded.status).toBe('resolved');
    if (grounded.status !== 'resolved') throw new Error('expected resolved');
    expect(grounded.parts[0]?.name).toBe('door_handle');

    const atlas = scene.toPartAtlas();
    const resolved = resolveMatte({ minus: [{ pick: 1 }, { part: 'door_handle' }] }, undefined, atlas, 'working');
    expect(resolved.reliable).toBe(true);
    // Inside handle is excluded (0), inside product outside handle is included (255).
    expect(resolved.alpha[60 * photo.width + 70]).toBe(0);
    expect(resolved.alpha[35 * photo.width + 45]).toBe(255);
    expect(resolved.alpha[5 * photo.width + 5]).toBe(0);

    // Second call hits the worker cache for the same revision and source digest.
    const cached = resolveWorkerSceneModel({
      source: photo.pixels,
      documentRevision: 'worker-rev-1',
      sourceSha256: photo.sha,
      segmenter,
      cache,
    });
    expect(cached).toBe(scene);
  });

  it('keeps small glyph components and projects cropped detector replies onto the full grid', async () => {
    const photo = makePhoto();
    const segmenter: WorkerSceneModelSegmenter = {
      async segment(req) {
        const { width, height, sha256 } = req.source;
        const mask = new Uint8Array(width * height);
        for (const x of [2, 7, 12]) {
          for (let y = 3; y < 7; y++) mask.fill(255, y * width + x, y * width + x + 4);
        }
        expect([width, height]).toEqual([24, 20]);
        expect(sha256).not.toBe(photo.sha);
        return {
          version: SAM31_VERSION, requestId: req.requestId, sourceSha256: sha256, width, height, mode: 'text',
          modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
          detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
          masks: [{ alpha8Base64: bytesToBase64(mask), score: 0.57, scoreKind: 'detector-confidence' }],
        };
      },
    };
    const tools = createWorkerSceneModelTools(photo.pixels, photo.sha, segmenter);
    const [result] = await tools.segmentTextNear!('watermark',
      { x: 37, y: 50, width: 12, height: 10 }, new AbortController().signal) ?? [];
    expect(result).toMatchObject({ width: photo.width, height: photo.height, score: 0.57, cleanupGuarded: true });
    expect(result?.unreliable).toBeUndefined();
    expect(result?.alpha[48 * photo.width + 33]).toBe(255);
    expect(result?.alpha.filter(value => value >= 128)).toHaveLength(48);
  });

  it('returns a completed empty text search separately from a failed search', async () => {
    const photo = makePhoto();
    const segmenter: WorkerSceneModelSegmenter = {
      async segment(req) {
        if (req.mode === 'text' && req.text === 'face') throw new Error('Detector unavailable');
        return {
          version: SAM31_VERSION, requestId: req.requestId, sourceSha256: photo.sha,
          width: photo.width, height: photo.height, mode: 'text', modelId: SAM31_MODEL_ID,
          checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
          detectedCount: 0, hasMore: false, elapsedMs: { encode: 1, decode: 1 }, masks: [],
        };
      },
    };
    const tools = createWorkerSceneModelTools(photo.pixels, photo.sha, segmenter);
    const signal = new AbortController().signal;
    expect(await tools.segmentText!('person', signal)).toEqual([]);
    expect(await tools.segmentText!('face', signal)).toBeNull();
  });

  it('degrades cleanly to Tier-0 when segmenter is failed or absent', () => {
    const photo = makePhoto();
    const cache = new SceneModelCache(2);
    const scene = resolveWorkerSceneModel({
      source: photo.pixels,
      documentRevision: 'worker-rev-no-sam',
      sourceSha256: photo.sha,
      segmenter: { segment: vi.fn(), failed: true },
      cache,
    })!;
    expect(scene.hasPart('product')).toBe(true);
    expect(scene.toPartAtlas().listPicks()).toContain(1);
  });
});
