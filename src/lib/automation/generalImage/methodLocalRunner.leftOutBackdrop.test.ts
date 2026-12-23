import { expect, it } from 'vitest';
import { finishLocalMethodReview, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { resolveMethodSubject } from './methodLocalSam';
import { sampleTestVersion } from './methodSampleTestFixtures';

const SIZE = 640, PAPER = [246, 246, 246] as const;
type Colour = readonly [number, number, number];

const inBox = (x: number, y: number) => x >= 130 && x < 510 && y >= 70 && y < 550;

/** A brown box on a pale sweep; `colourAt` gives the backdrop's colour where it is not the plain paper. */
function photo(colourAt: (x: number, y: number) => Colour | null): LocalMethodSource {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    rgba.set([...inBox(x, y) ? [150, 90, 30] as const : colourAt(x, y) ?? PAPER, 255], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

/** Shade below the box. Bounced light colours it in blocks when `torn`, so only rags of it read as neutral. */
const shaded = (torn: boolean) => photo((x, y) => {
  const shade = y >= 550 && x >= 130 && x < 510 ? Math.round(70 * Math.max(0, 1 - (y - 550) / 48)) : 0;
  if (!shade) return null;
  const base = 246 - shade;
  return torn && ((x >> 3) + ((y - 550) >> 2)) % 2 === 0 ? [base + 24, base, base - 48] : [base, base, base];
});

async function look() {
  const { definition } = await sampleTestVersion(720);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  return { ...definition, artifact: { ...definition.artifact, maxEnlargement: 1.25 } };
}

it('leaves a torn shadow out of the draft, the finished picture, the kept shadow layer and the receipt alike', async () => {
  const definition = await look();
  const photoOf = async (torn: boolean) => {
    // The box alone, as a model outlines it: the on-device cutout counts shade this close to the box as product.
    const drawn = shaded(torn), { evidence } = await resolveMethodSubject(definition.artifact, drawn);
    const alpha = Uint8Array.from({ length: SIZE * SIZE }, (_, i) => inBox(i % SIZE, Math.floor(i / SIZE)) ? 255 : 0);
    return { ...drawn, evidence: { ...evidence!, alpha, route: 'local-object' as const, confidence: 0.99 } };
  };
  const source = await photoOf(true), torn = await runLocalMethod(definition, source), whole = await runLocalMethod(definition, await photoOf(false));
  const review = await runLocalMethod(definition, source, {}, undefined, undefined, 'review');
  if (review.status !== 'review-draft') throw new Error(review.receipt.failures.join());
  const kept = await finishLocalMethodReview(review.candidate, review.receipt, definition.artifact.checks, {});
  if (torn.status !== 'checks-passed' || kept.status !== 'checks-passed' || whole.status !== 'checks-passed') throw new Error('Expected finished pictures.');
  expect([torn, review, kept, whole].map(({ receipt }) => receipt.shadowLeftOut)).toEqual([true, true, true, undefined]);
  expect([torn, kept, whole].map(({ candidate }) => !!candidate.shadowAlpha?.some(value => value > 0))).toEqual([false, false, true]);
  // Just under the box, where the shade is deepest: plain white, or shade.
  expect([torn, review, kept, whole].map(({ candidate: { preview: { width, height, rgba }, transform } }) =>
    rgba[((Math.round(transform.placedBox.bottom * height / 720) + 4) * width + width / 2) * 4 + 1] === 255)).toEqual([true, true, true, false]);
});

it('does not frame an outline that took in a lit piece of the backdrop', async () => {
  // Warm light beside the box, fading out toward the frame: the cutout keeps it, and no edge of the photo ends it.
  const lit = photo((x, y) => {
    if (x < 16 || x >= 130 || y < 210 || y >= 480) return null;
    const part = Math.min(1, (x - 16) / 72, (y - 210) / 72, (480 - y) / 72);
    return [Math.round(246 - 6 * part), Math.round(246 - 42 * part), Math.round(246 - 104 * part)];
  });
  expect(await runLocalMethod(await look(), lit)).toMatchObject({ status: 'needs-check', receipt: { failures: ['not-separated'] } });
});
