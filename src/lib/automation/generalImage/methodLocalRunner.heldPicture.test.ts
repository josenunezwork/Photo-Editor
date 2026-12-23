import { expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { buildLocalMethodMarkEvidence, learnBrandMarks } from './methodBrandMarks';
import * as renderer from './methodLocalPixels';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { resolveMethodSubject } from './methodLocalSam';
import { sampleTestVersion } from './methodSampleTestFixtures';

const SIZE = 240;
type Box = readonly [x: number, y: number, width: number, height: number];

/** A plain product on white, with a shop's badge in the bottom right corner unless `badge` is false. */
function drawnPhoto([left, top, width, height]: Box, rgb: readonly [number, number, number], badge = true): LocalMethodSource {
  const rgba = new Uint8Array(SIZE * SIZE * 4).fill(255);
  const paint = (x: number, y: number, colour: readonly number[]) => rgba.set(colour, (y * SIZE + x) * 4);
  for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) paint(x, y, rgb);
  if (badge) for (let y = 0; y < 16; y++) for (let x = 0; x < 48; x++) {
    const lettering = y >= 5 && y < 11 && x >= 8 && x < 40 && x % 6 < 4;
    paint(SIZE - 56 + x, SIZE - 22 + y, lettering ? [255, 255, 255] : x % 47 && y % 15 ? [20, 88, 156] : [12, 42, 82]);
  }
  return { width: SIZE, height: SIZE, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

const PRODUCT = [[44, 24, 152, 168], [62, 78, 98]] as const;
const photos = [drawnPhoto(...PRODUCT), drawnPhoto([80, 50, 80, 100], [130, 60, 50]), drawnPhoto([48, 70, 130, 70], [40, 110, 75])];
async function looks() {
  const { definition } = await sampleTestVersion(SIZE);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  const { artifact } = definition;
  return (policy: 'keep' | 'remove') => ({ ...definition, artifact: { ...artifact, logos: { policy }, maxEnlargement: 1.25 } });
}
type Look = ReturnType<Awaited<ReturnType<typeof looks>>>;
/** The photo as a project's run gives it to a Look: with the marks the run learned, and the cutout made with them. */
async function inRun(photo: LocalMethodSource, look: Look): Promise<LocalMethodSource> {
  const marked = { ...photo, markEvidence: await buildLocalMethodMarkEvidence(photo, learnBrandMarks(photos)) };
  return { ...marked, evidence: (await resolveMethodSubject(look.artifact, marked)).evidence };
}

type Rendered = Awaited<ReturnType<typeof renderer.renderLocalBackground>>;
type Plant = (output: Rendered) => Rendered;
const paint = (output: Rendered, left: number, top: number, size: number, grey: number, alpha?: number) => {
  for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) {
    output.rgba.set([grey, grey, grey, 255], (y * SIZE + x) * 4);
    if (alpha !== undefined) output.alpha[y * SIZE + x] = alpha;
  }
  return output;
};
// Each of these holds is a fault in the picture the Look drew, so the drawing step is where it is planted.
const bodyAltered: Plant = output => ({ ...output, bodyAltered: true });
const inkIsland: Plant = output => paint(output, 12, 12, 8, 40, 1);
const markCovered: Plant = output => paint(output, 200, 222, 10, 60, 1);

const draw = renderer.renderLocalBackground;
async function runHeld(look: Look, photo: LocalMethodSource, plant: Plant) {
  const spy = vi.spyOn(renderer, 'renderLocalBackground').mockImplementation(async options => plant(await draw(options)));
  const held = await runLocalMethod(look, photo);
  spy.mockRestore();
  if (held.status !== 'needs-check') throw new Error('Expected a held photo.');
  return { ...held, pictureDigest: held.draft && await sha256Bytes(held.draft.preview.rgba) };
}

it('keeps the picture behind every hold found on the finished raster, and holds it for the same reason', async () => {
  const look = await looks();
  const planted: readonly (readonly [string, 'keep' | 'remove', Plant])[] = [
    ['logo-residual', 'remove', output => paint(output, 236, 236, 4, 232)],
    ['mark-overlap', 'keep', markCovered],
    ['product-body-altered', 'remove', bodyAltered],
    ['adjacent-text-or-marks', 'remove', output => ({ ...output, shadowStrokeDetected: true })],
    ['detached-ink-islands', 'remove', inkIsland],
  ];
  for (const [hold, policy, plant] of planted) {
    const held = await runHeld(look(policy), await inRun(photos[0]!, look(policy)), plant);
    expect(held.receipt.failures).toEqual([hold]);
    expect(held.receipt.checks.map(({ status, value, reason }) => ({ status, value, reason })), hold)
      .toEqual(look(policy).artifact.checks.map(() => ({ status: 'unavailable', value: null, reason: hold })));
    expect(held.draft?.preview, hold).toMatchObject({ width: SIZE, height: SIZE });
  }
  // A hold found before anything was drawn still has no picture.
  const early = await runLocalMethod(look('remove'), photos[0]!);
  expect(early).toMatchObject({ status: 'needs-check', receipt: { failures: ['more-than-one-product'] } });
  expect('draft' in early).toBe(false);
});

// Review draws a photo again when its receipt names a picture, without the marks and the cutout the run had
// (ProjectMethodNeedCheckGroups.tsx), and shows what comes out as that photo's After.
it('names a held picture in the receipt only when the photo and the Look alone draw the same one again', async () => {
  const look = await looks(), plain = drawnPhoto(...PRODUCT, false), cutOut = { ...plain, rgba: plain.rgba.slice() };
  for (let i = 0; i < cutOut.rgba.length; i += 4) if (cutOut.rgba[i] === 255) cutOut.rgba[i + 3] = 0;
  const compare = async (policy: 'keep' | 'remove', photo: LocalMethodSource, plant: Plant, cutout?: (alpha: Uint8Array) => void) => {
    const given = await inRun(photo, look(policy));
    if (cutout) { cutout(given.evidence!.alpha!); Object.assign(given.evidence!, { route: 'local-object', confidence: 0.99 }); }
    const held = await runHeld(look(policy), given, plant);
    const again = await runHeld(look(policy), photo, plant);
    const name = held.receipt.outputPixelDigest;
    expect(held.pictureDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(name ?? held.pictureDigest).toBe(held.pictureDigest);
    return { named: !!name, redrawnTheSame: again.pictureDigest === held.pictureDigest };
  };
  for (const plant of [bodyAltered, inkIsland]) {
    for (const photo of [plain, cutOut]) expect(await compare('keep', photo, plant)).toEqual({ named: true, redrawnTheSame: true });
    for (const [policy, photo] of [['keep', photos[0]!], ['remove', photos[0]!], ['remove', plain]] as const) {
      expect(await compare(policy, photo, plant)).toEqual({ named: false, redrawnTheSame: false });
    }
    // A model's cutout, two rows shorter than the one the photo gives.
    expect(await compare('keep', plain, plant, alpha => alpha.fill(0, 0, 26 * SIZE))).toEqual({ named: false, redrawnTheSame: false });
  }
  expect(await compare('keep', photos[0]!, markCovered)).toEqual({ named: false, redrawnTheSame: false });
});
