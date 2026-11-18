import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { LOCAL_OBJECT_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { localMethodFixture } from '@/test/localMethodFixture';
import { prepareCatalogueMethod } from './localMethod';

const W = 400, H = 320;
const inProduct = (x: number, y: number) => (x - 200) ** 2 / 90 ** 2 + (y - 160) ** 2 / 110 ** 2 <= 1;
/** A near-black product on dark checked cloth, which the classical routes refuse as not separated. */
function darkOnDarkCloth() {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
    data.set(inProduct(x, y) ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], (y * W + x) * 4);
  }
  return encodeRgba8Png({ width: W, height: H, data });
}
function objectModel(): LocalObjectModelPorts {
  const size = SALIENT_OBJECT_MODEL.size;
  return {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: Uint8Array.from({ length: size * size }, (_, i) => inProduct(((i % size) + 0.5) * W / size, (Math.floor(i / size) + 0.5) * H / size) ? 255 : 0) })),
    segmentPeople: vi.fn(async () => null),
  };
}
async function nounMethod(noun: string | null) {
  const method = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
  method.artifact = { ...method.artifact, subjectPrompt: noun };
  return method;
}

describe('command-line methods with the on-device object model and no SAM worker', () => {
  it('a dark-on-dark product passes through the object model and the receipt names the route', async () => {
    const bytes = darkOnDarkCloth();
    expect((await prepareCatalogueMethod({ method: await localMethodFixture(), bytes, subject: {} })).status).toBe('needs-check');
    const model = objectModel();
    const result = await prepareCatalogueMethod({ method: await localMethodFixture(), bytes, subject: { objectModel: model } });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subject: { route: LOCAL_OBJECT_ROUTE }, subjectAdmission: { route: LOCAL_OBJECT_ROUTE, classicalReason: 'not-separated' } });
    expect(model.segmentObject).toHaveBeenCalledOnce();
  });

  it('runs IS-Net after an unavailable SAM attempt', async () => {
    const model = objectModel();
    const segmenter = { segment: vi.fn(async () => { throw new Error('offline'); }) };
    const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes: darkOnDarkCloth(), subject: { objectModel: model, segmenter } });
    expect(result.status).toBe('checks-passed');
    expect(segmenter.segment).toHaveBeenCalledOnce();
    expect(model.segmentObject).toHaveBeenCalledOnce();
    expect(result.receipt).toMatchObject({ subjectAdmission: { route: LOCAL_OBJECT_ROUTE, attempts: [
      { route: 'sam31-text', reason: 'local-segmenter-unavailable' },
      { route: LOCAL_OBJECT_ROUTE, reason: null },
    ] } });
  });

  it.each(['admitted', 'excluded', 'low-score-excluded'])('keeps the SAM decision when its subject is %s', async verdict => {
    const model = objectModel();
    const alpha8Base64 = Buffer.from(Uint8Array.from({ length: W * H }, (_, i) => inProduct(i % W, Math.floor(i / W)) ? 255 : 0)).toString('base64');
    const segmenter = { segment: vi.fn(async (request: MethodSamRequest): Promise<MethodSamResponse> => {
      const masks = request.mode === 'interactive' || request.text === 'jar' || (verdict !== 'admitted' && request.text === 'animal')
        ? [{ alpha8Base64, score: verdict === 'low-score-excluded' ? 0.7 : 0.98,
          scoreKind: request.mode === 'interactive' ? 'predicted-iou' as const : 'detector-confidence' as const }]
        : [];
      return { version: METHOD_SAM_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
        width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps', mode: request.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
    }) };
    const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes: darkOnDarkCloth(), subject: { objectModel: model, segmenter } });
    expect(model.segmentObject).not.toHaveBeenCalled();
    if (verdict !== 'admitted') {
      expect(result.status).toBe('needs-check');
      expect(result.receipt.failures.join()).toContain('person-or-animal');
    } else {
      expect(result.status).toBe('checks-passed');
      expect(result.receipt).toMatchObject({ subject: { route: 'sam31-box' } });
    }
  });

  it('does not ask either model once a classical matte is admitted', async () => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([12, 12, 14, inProduct(i % W, Math.floor(i / W)) ? 255 : 0], i * 4);
    const bytes = encodeRgba8Png({ width: W, height: H, data });
    const model = objectModel();
    const segmenter = { segment: vi.fn(async () => { throw new Error('unexpected SAM call'); }) };
    const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes, subject: { objectModel: model, segmenter } });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subject: { route: 'source-alpha' } });
    expect(segmenter.segment).not.toHaveBeenCalled();
    expect(model.segmentObject).not.toHaveBeenCalled();
  });

  it('keeps an admitted opaque classical matte even when the map names a subject', async () => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set(inProduct(i % W, Math.floor(i / W)) ? [12, 12, 14, 255] : [255, 255, 255, 255], i * 4);
    const bytes = encodeRgba8Png({ width: W, height: H, data });
    const model = objectModel();
    const segmenter = { segment: vi.fn(async () => { throw new Error('unexpected SAM call'); }) };
    const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes, subjectOverride: 'bottle', subject: { objectModel: model, segmenter } });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subjectAdmission: { route: 'plain-background', attempts: [] } });
    expect(segmenter.segment).not.toHaveBeenCalled();
    expect(model.segmentObject).not.toHaveBeenCalled();
  });
});
