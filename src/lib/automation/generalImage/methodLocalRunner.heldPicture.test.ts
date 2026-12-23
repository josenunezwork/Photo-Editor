import { expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { buildLocalMethodMarkEvidence, learnBrandMarks } from './methodBrandMarks';
import * as renderer from './methodLocalPixels';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { sampleTestVersion } from './methodSampleTestFixtures';

const SIZE = 240;
type Box = readonly [x: number, y: number, width: number, height: number];

/** A plain product on white with a shop's badge in the bottom right corner. */
function drawnPhoto([left, top, width, height]: Box, rgb: readonly [number, number, number]): LocalMethodSource {
  const rgba = new Uint8Array(SIZE * SIZE * 4).fill(255);
  const paint = (x: number, y: number, colour: readonly number[]) => rgba.set(colour, (y * SIZE + x) * 4);
  for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) paint(x, y, rgb);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 48; x++) {
    const lettering = y >= 5 && y < 11 && x >= 8 && x < 40 && x % 6 < 4;
    paint(SIZE - 56 + x, SIZE - 22 + y, lettering ? [255, 255, 255] : x % 47 && y % 15 ? [20, 88, 156] : [12, 42, 82]);
  }
  return { width: SIZE, height: SIZE, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

it('keeps the picture behind every hold found on the finished raster, and holds it for the same reason', async () => {
  const photos = [drawnPhoto([44, 24, 152, 168], [62, 78, 98]), drawnPhoto([80, 50, 80, 100], [130, 60, 50]), drawnPhoto([48, 70, 130, 70], [40, 110, 75])];
  const photo = { ...photos[0]!, markEvidence: await buildLocalMethodMarkEvidence(photos[0]!, learnBrandMarks(photos)) };
  const { definition } = await sampleTestVersion(SIZE);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  const look = (policy: 'keep' | 'remove') => ({ ...definition, artifact: { ...definition.artifact, logos: { policy }, maxEnlargement: 1.25 } });
  type Rendered = Awaited<ReturnType<typeof renderer.renderLocalBackground>>;
  const paint = (output: Rendered, left: number, top: number, size: number, grey: number, alpha?: number) => {
    for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) {
      output.rgba.set([grey, grey, grey, 255], (y * SIZE + x) * 4);
      if (alpha !== undefined) output.alpha[y * SIZE + x] = alpha;
    }
    return output;
  };
  // Each of these holds is a fault in the picture the Look drew, so the drawing step is where it is planted.
  const planted: readonly (readonly [string, 'keep' | 'remove', (output: Rendered) => Rendered])[] = [
    ['logo-residual', 'remove', output => paint(output, 236, 236, 4, 232)],
    ['mark-overlap', 'keep', output => paint(output, 200, 222, 10, 60, 1)],
    ['product-body-altered', 'remove', output => ({ ...output, bodyAltered: true })],
    ['adjacent-text-or-marks', 'remove', output => ({ ...output, shadowStrokeDetected: true })],
    ['detached-ink-islands', 'remove', output => paint(output, 12, 12, 8, 40, 1)],
  ];
  const draw = renderer.renderLocalBackground;
  for (const [hold, policy, plant] of planted) {
    const spy = vi.spyOn(renderer, 'renderLocalBackground').mockImplementationOnce(async options => plant(await draw(options)));
    const held = await runLocalMethod(look(policy), photo);
    spy.mockRestore();
    if (held.status !== 'needs-check') throw new Error(`Expected ${hold}.`);
    expect(held.receipt.failures).toEqual([hold]);
    expect(held.receipt.checks.map(({ status, value, reason }) => ({ status, value, reason })), hold)
      .toEqual(look(policy).artifact.checks.map(() => ({ status: 'unavailable', value: null, reason: hold })));
    expect(held.draft?.preview, hold).toMatchObject({ width: SIZE, height: SIZE });
    expect(await sha256Bytes(held.draft!.preview.rgba), hold).toBe(held.receipt.outputPixelDigest);
  }
  // A hold found before anything was drawn still has no picture.
  const early = await runLocalMethod(look('remove'), photos[0]!);
  expect(early).toMatchObject({ status: 'needs-check', receipt: { failures: ['more-than-one-product'] } });
  expect('draft' in early).toBe(false);
});
