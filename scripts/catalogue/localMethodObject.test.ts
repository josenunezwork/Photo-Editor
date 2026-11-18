import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { LOCAL_OBJECT_ROUTE, type LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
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

  it('stays out of the way when the method names a noun and a SAM worker is configured', async () => {
    const model = objectModel();
    const segmenter = { segment: vi.fn(async () => { throw new Error('offline'); }) };
    const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes: darkOnDarkCloth(), subject: { objectModel: model, segmenter } });
    expect(result.status).toBe('needs-check');
    expect(model.segmentObject).not.toHaveBeenCalled();
    expect(segmenter.segment).toHaveBeenCalled();
  });
});
