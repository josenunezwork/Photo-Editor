import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { measureGlassPaneCount } from './glassPaneCount';
import { createGeneralImageWorkerService } from './service';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';

const width = 100;
const height = 100;
const rgba = Buffer.alloc(width * height * 4, 120);
const source = { width, height, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
const boxes = [
  { x: 10, y: 10, width: 20, height: 25 }, { x: 50, y: 10, width: 20, height: 25 },
  { x: 10, y: 50, width: 20, height: 25 }, { x: 50, y: 50, width: 20, height: 25 },
];
const alpha = Buffer.alloc(width * height);
for (const box of boxes) {
  for (let y = box.y; y < box.y + box.height; y++) alpha.fill(255, y * width + box.x, y * width + box.x + box.width);
}
const response: Sam31Response = {
  version: SAM31_VERSION, requestId: 'glass_pane_count', sourceSha256: source.sha256, width, height,
  modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
  mode: 'text', masks: [], detectedCount: 4, hasMore: true,
  acceptedUnion: { alpha8Base64: alpha.toString('base64'), instances: 4, minScore: 0.9, areaFraction: 0.2 },
  acceptedBoxes: boxes.map(bbox => ({ bbox, area: bbox.width * bbox.height, score: 0.9 })),
  elapsedMs: { encode: 1, decode: 1 },
};
const signal = () => new AbortController().signal;

describe('measureGlassPaneCount', () => {
  it('measures a regular repeated bank from a complete source-bound union', async () => {
    const segment = vi.fn(async () => response);
    expect(await measureGlassPaneCount(source, segment, signal())).toBe(4);
    expect(segment.mock.calls).toHaveLength(1);
  });

  it('leaves a single detection and incomplete or unbound evidence unknown', async () => {
    const missing = { ...response, acceptedUnion: undefined, acceptedBoxes: undefined, detectedCount: 1 };
    const wrongSource = { ...response, sourceSha256: 'a'.repeat(64) };
    const incomplete = { ...response, detectedCount: 5 };
    for (const value of [missing, wrongSource, incomplete]) {
      expect(await measureGlassPaneCount(source, async () => value, signal())).toBeNull();
    }
  });

  it('requires a regular bank rather than a count of detections', async () => {
    const sameColumn = response.acceptedBoxes!.map((box, index) => ({ ...box, bbox: { ...box.bbox, x: 10, y: index * 20 } }));
    expect(await measureGlassPaneCount(source, async () => ({ ...response, acceptedBoxes: sameColumn }), signal())).toBeNull();
  });

  it('rejects a source whose pixels do not match its digest', async () => {
    const segment = vi.fn(async () => response);
    expect(await measureGlassPaneCount({ ...source, sha256: 'a'.repeat(64) }, segment, signal())).toBeNull();
    expect(segment).not.toHaveBeenCalled();
  });

  it('preserves cancellation and treats unavailable segmentation as unknown', async () => {
    expect(await measureGlassPaneCount(source, async () => { throw new Error('unavailable'); }, signal())).toBeNull();
    const controller = new AbortController();
    controller.abort();
    await expect(measureGlassPaneCount(source, async () => response, controller.signal)).rejects.toThrow();
  });

  it('returns only the source-bound measurement to a paired caller without dispatching a model', async () => {
    const origin = 'http://127.0.0.1:6248';
    const token = 'e'.repeat(64);
    const propose = vi.fn();
    const imageEdit = vi.fn();
    const segment = vi.fn(async () => response);
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        probe.close(error => error || !address || typeof address === 'string'
          ? reject(error ?? new Error('No port')) : resolve(address.port));
      });
    });
    const worker = createGeneralImageWorkerService({
      port, origin, token,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit },
      runner: { available: async () => true, experiment: vi.fn(), cancel: vi.fn() },
      sam31: { segment, close: vi.fn(), status: async () => ({
        version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: SAM31_BACKEND, capabilities: ['text'],
      }) },
    });
    try {
      await worker.listen();
      const url = `http://127.0.0.1:${port}/v1/sam/glass-pane-count`;
      const body = JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, source: {
        id: 'source', role: 'source', name: 'Source', width, height, rgbaBase64: source.rgbaBase64,
      } });
      const post = (authorization: string) => fetch(url, {
        method: 'POST', headers: { Origin: origin, Authorization: authorization, 'Content-Type': 'application/json' }, body,
      });
      expect((await post('Bearer unrelated')).status).toBe(403);
      expect(segment).not.toHaveBeenCalled();
      const result = await post(`Bearer ${token}`);
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ sourceSha256: source.sha256, panes: 4 });
      expect(segment).toHaveBeenCalledOnce();
      expect(propose).not.toHaveBeenCalled();
      expect(imageEdit).not.toHaveBeenCalled();
    } finally {
      await worker.close();
    }
  });
});
