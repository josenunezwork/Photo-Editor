/** Recompute the rail witness on frozen catalogue masks before replaying any worker fills. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { fitRailExtrusion } from '@/lib/automation/generalImage/sources/railExtrusion';
import { readImageRgba } from '../../engine-eval/imageIo';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { resolveRehearsalRemoval } from '../../engine-eval/rehearseStructuredRemoval';
import { removalMaskAtlas } from '../../engine-eval/removalMaskAtlas';
import { groundCatalogueRemoval, unpackCohortSupport } from '../cohortMaskEngine';
import type { CatalogueMaskCase } from '../cohortMaskIO';

const { values } = parseArgs({ options: {
  batch: { type: 'string' }, sibling: { type: 'string' }, out: { type: 'string' },
} });
if (!values.batch || !values.sibling || !values.out) throw new Error('Supply a development batch, mask receipt and new output.');
const batch = await developmentPath(values.batch);
const path = await developmentPath(values.out, true);
const sibling = JSON.parse(await readFile(await developmentPath(values.sibling), 'utf8')) as {
  rows: { id: string; sourceSha256: string; maskSha256: string }[];
};
const masks = new Map(sibling.rows.map(row => [row.id, row]));
const planBytes = await readFile(await developmentPath(join(batch, 'mask-plan.json')));
const { rows } = JSON.parse(planBytes.toString('utf8')) as { rows: (CatalogueMaskCase & { sha: string })[] };
const selected = rows.filter(row => row.case);
if (selected.length !== 275 || masks.size !== selected.length) throw new Error('Expected the frozen 275-photo bank.');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const results = [];
for (const row of selected) {
  const item = row.case!;
  const saved = masks.get(item.id);
  if (!/^v2-catalogue-mask-\d+$/.test(item.id) || !saved || saved.sourceSha256 !== row.sha || row.reason) {
    throw new Error('A catalogue mask input differs from the recorded case.');
  }
  const directory = await developmentPath(join(batch, 'cases', item.id));
  const mask = await developmentPath(join(directory, 'cohort-mask.png'));
  if (digest(await readFile(mask)) !== saved.maskSha256) throw new Error('A catalogue mask differs from the recorded bytes.');
  const ground = await groundCatalogueRemoval(item, directory, await developmentPath(join(directory, 'source.png')));
  const { native, working, scene, near } = ground;
  const support = unpackCohortSupport(await readImageRgba(mask));
  const { atlas } = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working, support.mask, support.protectedPixels);
  const { matte } = resolveRehearsalRemoval(atlas, near, item.group === 'native' ? 'preserve-hf' : 'none', true);
  if (!matte.reliable || !matte.alpha.some(Boolean)) throw new Error('The frozen support did not reach the fitter.');
  const { roi, alpha } = matte;
  const crop = { ...roi, roi, data: sliceDestinationRoi(working, roi) };
  const started = performance.now();
  const witnessed = fitRailExtrusion(crop, alpha) !== null;
  results.push({ id: item.id, sourceSha256: row.sha, maskSha256: saved.maskSha256, roi,
    witnessed, milliseconds: performance.now() - started });
  if (results.length % 25 === 0) console.log(`fitRailExtrusion: ${results.length}/${selected.length}`);
}
const witnessed = results.filter(row => row.witnessed).map(row => row.id);
await writeFile(path, JSON.stringify({ planSha256: digest(planBytes), witnessed, rows: results }, null, 2) + '\n', { flag: 'wx' });
console.log(`fitRailExtrusion: ${results.length}/${selected.length}, ${witnessed.length} witnessed.`);
