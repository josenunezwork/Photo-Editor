import { expect, it } from 'vitest';
import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { finishLocalMethodReview, runLocalMethod, type LocalMethodCandidate, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createMethodCandidateRecord, materializeProjectMethodCandidate, validateMethodCandidate } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { buildProjectMethodResources, projectMethodResultDocument } from './projectMethodResultResources';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

const SIZE = 900, SIDES = { left: 190, right: 710, top: 100, bottom: 770 };
const inBox = (x: number, y: number) => x >= SIDES.left && x < SIDES.right && y >= SIDES.top && y < SIDES.bottom;

/** A brown box on a pale sweep, with soft shade on the floor below it. */
function photo(): LocalMethodSource {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const shade = y >= SIDES.bottom && x >= SIDES.left && x < SIDES.right ? Math.round(80 * Math.max(0, 1 - (y - SIDES.bottom) / 60)) : 0;
    rgba.set(inBox(x, y) ? [150, 90, 30, 255] : [246 - shade, 246 - shade, 246 - shade, 255], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

/** The layers Keep files, flattened in linear light as the canvas does, against the approved picture, off the product. */
function keptAgainstApproved(candidate: LocalMethodCandidate) {
  const { width, height, source, transform, preview } = candidate;
  const before = createDocument({ name: 'Photo', width: source.width, height: source.height,
    layers: [createRasterLayer({ name: 'Original', width: source.width, height: source.height })] });
  const { after, rasters } = buildProjectMethodResources(candidate, before);
  const layers = after.layers.filter(layer => layer.visible).map(layer => ({ layer, raster: rasters.find(({ id }) => id === layer.id)! }));
  let worst = 0, shaded = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x > transform.placedBox.left - 3 && x < transform.placedBox.right + 3 && y > transform.placedBox.top - 3 && y < transform.placedBox.bottom + 3) continue;
    let light = 0;
    for (const { layer, raster } of layers) {
      const size = 'size' in layer && layer.size ? layer.size : { w: raster.width, h: raster.height };
      const sx = Math.floor((x + 0.5 - layer.offset.x) * raster.width / size.w), sy = Math.floor((y + 0.5 - layer.offset.y) * raster.height / size.h);
      if (sx < 0 || sy < 0 || sx >= raster.width || sy >= raster.height) continue;
      const i = sy * raster.width + sx, cover = raster.mask ? raster.mask[i]! : 1;
      light = light * (1 - cover) + srgbToLinearChannel(raster.data[i * 4]! / 255) * cover;
    }
    const approved = preview.rgba[(y * width + x) * 4]!;
    worst = Math.max(worst, Math.abs(Math.round(255 * linearToSrgbChannel(light)) - approved));
    if (approved < 250) shaded++;
  }
  return { worst, shaded };
}

it.each([600, 720])('Keep files the shadow of the approved picture, not another one, at %i px', async edge => {
  const { definition } = await sampleTestVersion(edge);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  const drawn = photo(), { evidence } = await resolveMethodSubject(definition.artifact, drawn);
  const alpha = Uint8Array.from({ length: SIZE * SIZE }, (_, i) => inBox(i % SIZE, Math.floor(i / SIZE)) ? 255 : 0);
  const source = { ...drawn, evidence: { ...evidence!, alpha, route: 'local-object' as const, confidence: 0.99 } };
  const direct = await runLocalMethod(definition, source);
  const draft = await runLocalMethod(definition, source, {}, undefined, undefined, 'review');
  // Up to 640 px the draft is the full picture already; above it Keep draws the full size from the draft.
  const kept = draft.status === 'review-draft' ? await finishLocalMethodReview(draft.candidate, draft.receipt, definition.artifact.checks, {}) : draft;
  if (direct.status !== 'checks-passed' || kept.status !== 'checks-passed') throw new Error(kept.receipt.failures.join());
  expect(draft.status).toBe(edge > 640 ? 'review-draft' : 'checks-passed');
  expect(kept.candidate.preview.rgba).toEqual(direct.candidate.preview.rgba);
  expect(kept.candidate.shadowAlpha).toEqual(direct.candidate.shadowAlpha);
  const { worst, shaded } = keptAgainstApproved(kept.candidate);
  expect(shaded).toBeGreaterThan(2000);
  expect(worst).toBeLessThanOrEqual(1);
});

it('still opens a shadow that was stored on the photo grid, and never sizes a new one by the photo', () => {
  const before = createDocument({ name: 'Photo', width: 900, height: 700, layers: [createRasterLayer({ name: 'Original', width: 900, height: 700 })] });
  const layout = { width: 300, height: 200, source: { width: 900, height: 700 }, hasShadow: true, shadow: 'keep' as const };
  expect(projectMethodResultDocument(before, layout).shadow?.sourceSize).toEqual({ w: 900, h: 700 });
  expect(projectMethodResultDocument(before, { ...layout, shadowOnOutput: true }).shadow?.sourceSize).toEqual({ w: 300, h: 200 });
  expect(projectMethodResultDocument(before, { ...layout, hasShadow: false, shadowOnOutput: true }).shadow).toBeNull();
});

it('a record says which grid its shadow is on, and is refused when that is changed', async () => {
  const setup = await methodJobTestSetup(() => 1_000, false, [], { targetEdge: 720, sourceScale: 14 });
  const claim = await setup.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected an active method job.');
  const { plan } = claim.job, target = plan.projectMethod!.targets[0]!;
  const prepared = await prepareProjectMethodItem({ source: setup.sources[0]!, expected: projectMethodSource(target),
    definition: setup.version.definition, parameters: setup.proof.parameters, markSet: null, assertActive: () => undefined, reviewDraft: true });
  if (prepared.kind !== 'passed') throw new Error('Expected a draft.');
  const made = await materializeProjectMethodCandidate(plan, await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target)));
  if (made.kind !== 'full') throw new Error('Expected the full size.');
  const { candidate, receipt } = made.record, { shadowOnOutput: _grid, ...bare } = candidate;
  const shadowAlpha = new Uint8Array(candidate.width * candidate.height).fill(9);
  expect(shadowAlpha.length).not.toBe(candidate.mask.length);
  const record = await createMethodCandidateRecord(claim.job.id, 0, { status: 'checks-passed', receipt, candidate: { ...bare, shadowAlpha, shadowOnOutput: true } });
  expect(await validateMethodCandidate(plan, record)).toBe(true);
  expect(await validateMethodCandidate(plan, { ...record, candidate: { ...bare, shadowAlpha } })).toBe(false);
  // The digest covers the grid even where both grids have as many pixels.
  const old = await createMethodCandidateRecord(claim.job.id, 0, { status: 'checks-passed', receipt, candidate: { ...bare, shadowAlpha: new Uint8Array(candidate.mask.length) } });
  expect(await validateMethodCandidate(plan, old)).toBe(true);
  expect(record.payloadDigest).not.toBe((await createMethodCandidateRecord(claim.job.id, 0, { status: 'checks-passed', receipt, candidate: { ...bare, shadowAlpha } })).payloadDigest);
});
