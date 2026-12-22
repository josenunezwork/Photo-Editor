import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { executeMethodWork } from './methodWorker';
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

  it('releases a photo whose smaller frame would be under 1000 px on the Look frame, enlarged to the limit, when the product fills it', async () => {
    const method = await look1200();
    const bytes = squarePhoto(900, 720);
    const strict = await prepareCatalogueMethod({ method, bytes });
    expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: true } });
    const run = vi.spyOn(runner, 'runLocalMethod');
    const release = await prepareCatalogueMethod({ method, bytes, allowSmaller: true, catalogueRelease: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(release).toMatchObject({
      status: 'checks-passed',
      framingFallback: { kind: 'limited-enlargement', method: { artifact: { targetProfile: { width: 1200, height: 1200 } } } },
      candidate: { width: 1200, height: 1200 },
    });
    if (release.status !== 'checks-passed') throw new Error('Missing candidate.');
    // HAND_BUILT_DEFAULTS sets no limit, so the Look's default of 1.25x applies.
    expect(release.candidate.transform.scale).toBeGreaterThan(1.23);
    expect(release.candidate.transform.scale).toBeLessThanOrEqual(1.25);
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

describe('catalogue release of a product just past the enlargement limit', () => {
  afterEach(() => vi.restoreAllMocks());
  // The release's fallback Look and its compiled program, as `runMethodFiles` hands them to a worker. Logos are kept: a
  // folder with no learned logo ends on the keep Look anyway, but that retry drops the program this must exercise.
  const releaseWork = async (product: number, extra: { maxEnlargement?: number; catalogueRelease?: boolean; baseline?: number } = {}) => {
    const { definition: method } = await handBuiltMethodVersion({ name: 'Catalogue fallback', request: '', size: { width: 1000, height: 1000 },
      background: '#ffffff', margin: 0.075, shadow: 'keep', maxEnlargement: extra.maxEnlargement ?? 1.5, logos: { policy: 'keep' } });
    if (method.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
    const parameters = { margin: 0.075 };
    return { method, parameters, bytes: squarePhoto(1000, product), allowSmaller: true, captureProgram: true,
      ...(extra.catalogueRelease === false ? {} : { catalogueRelease: true }),
      ...(extra.baseline !== undefined ? { baseline: extra.baseline } : {}),
      roleProgram: compileMethodV6ToRoleProgram(method, { parameters }) };
  };

  it.each([
    { product: 566, fallback: undefined, scale: 1.496 },
    { product: 560, fallback: 'limited-enlargement', scale: 1.48 },
    { product: 540, fallback: 'limited-enlargement', scale: 1.48 },
    { product: 430, fallback: 'limited-enlargement', scale: 1.47 },
  ])('releases a $product px product near the size of its neighbours', async ({ product, fallback, scale }) => {
    const result = await executeMethodWork(await releaseWork(product));
    expect(result.receipt.failures).toEqual([]);
    expect(result.status).toBe('checks-passed');
    expect(result.fallback).toBe(fallback);
    const placed = result.captured!.scale;
    expect(placed).toBeGreaterThan(scale);
    expect(placed).toBeLessThanOrEqual(1.5);
    // The outline's soft edge adds a few pixels to the span.
    if (fallback) expect(Math.abs(result.outputFill! - product * placed / 1000)).toBeLessThan(0.01);
    expect(result.outputs).toHaveLength(2);
  }, 120_000);

  it('still holds a product that needs more than twice its size', async () => {
    const result = await executeMethodWork(await releaseWork(420));
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
    expect(result.fallback).toBeUndefined();
  }, 120_000);

  it.each([
    { name: 'the Look allows no enlargement', extra: { maxEnlargement: 1 } },
    { name: 'the run aligns ground lines', extra: { baseline: 0.9 } },
    { name: 'the run is not a release', extra: { catalogueRelease: false } },
  ])('keeps the native-scale answer when $name', async ({ extra }) => {
    const result = await executeMethodWork(await releaseWork(560, extra));
    expect(result).toMatchObject({ status: 'checks-passed', fallback: 'keep-size', captured: { scale: 1 } });
  }, 120_000);
});
