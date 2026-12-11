import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOGUE_RELEASE_MIN_EDGE, prepareCatalogueMethod } from './localMethod';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import * as runner from '@/lib/automation/generalImage/methodLocalRunner';

const squarePhoto = (edge: number, product: number) => {
  const data = new Uint8Array(edge * edge * 4).fill(255);
  const start = (edge - product) / 2;
  for (let y = start; y < start + product; y++) {
    for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], 4 * (y * edge + x));
  }
  return encodeRgba8Png({ width: edge, height: edge, data });
};
const look1200 = async () => (await handBuiltMethodVersion({
  ...HAND_BUILT_DEFAULTS, name: 'Square studio 1200', request: '', size: { width: 1200, height: 1200 }, margin: 0.075,
})).definition;

describe('catalogue release minimum for a smaller frame', () => {
  afterEach(() => vi.restoreAllMocks());
  it('is the 1000 px marketplace zoom minimum', () => expect(CATALOGUE_RELEASE_MIN_EDGE).toBe(1000));

  it('holds a release photo whose smaller frame would be under 1000 px and whose product is too small for native scale', async () => {
    const method = await look1200();
    const bytes = squarePhoto(900, 400);
    const strict = await prepareCatalogueMethod({ method, bytes });
    expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: false } });
    const run = vi.spyOn(runner, 'runLocalMethod');
    const release = await prepareCatalogueMethod({ method, bytes, allowSmaller: true, catalogueRelease: true });
    expect(run).toHaveBeenCalledOnce();
    expect(release).toEqual(strict);
    expect(release).not.toHaveProperty('framingFallback');
  });

  it('releases a photo whose smaller frame would be under 1000 px on the Look frame at native scale when the product fills it', async () => {
    const method = await look1200();
    const bytes = squarePhoto(900, 720);
    const strict = await prepareCatalogueMethod({ method, bytes });
    expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: true } });
    const run = vi.spyOn(runner, 'runLocalMethod');
    const release = await prepareCatalogueMethod({ method, bytes, allowSmaller: true, catalogueRelease: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(release).toMatchObject({
      status: 'checks-passed',
      framingFallback: { kind: 'keep-size', method: { artifact: { whenTooSmall: 'keep-size', targetProfile: { width: 1200, height: 1200 } } } },
      candidate: { width: 1200, height: 1200 },
    });
    if (release.status !== 'checks-passed') throw new Error('Missing keep-size candidate.');
    expect(release.candidate.transform.scale).toBeLessThanOrEqual(1);
  });

  it('still gives method run --allow-smaller (not a release) the smaller frame below 1000 px', async () => {
    const method = await look1200();
    const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(900, 720), allowSmaller: true });
    expect(result).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'smaller-frame' }, candidate: { width: 900, height: 900 } });
  });

  it('releases on a smaller frame whose shorter edge is exactly 1000 px', async () => {
    const method = await look1200();
    const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(1000, 800), allowSmaller: true, catalogueRelease: true });
    expect(result).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'smaller-frame' }, candidate: { width: 1000, height: 1000 } });
  });
});
