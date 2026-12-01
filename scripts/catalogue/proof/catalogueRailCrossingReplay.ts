/** Replay the catalogue rail stage against the retained native controls, and census every frozen matte. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { resolveRehearsalRemoval } from '../../engine-eval/rehearseStructuredRemoval';
import { outsideWrites, removalMaskAtlas } from '../../engine-eval/removalMaskAtlas';
import { extrudeCatalogueCrossings, findCatalogueRailCrossings } from '../catalogueRailCrossings';
import { groundCatalogueRemoval, unpackCohortSupport } from '../cohortMaskEngine';
import type { CatalogueMaskCase } from '../cohortMaskIO';

const { values } = parseArgs({ options: {
  batch: { type: 'string' }, archive: { type: 'string' }, out: { type: 'string' }, catalogue: { type: 'string' },
} });
if (!values.batch || !values.archive || !values.out || !values.catalogue) {
  throw new Error('Supply the restored development mask bank, fixed review archive, named catalogue and fresh output.');
}
const batch = await developmentPath(values.batch);
const archive = await developmentPath(values.archive);
const catalogue = await developmentPath(values.catalogue);
if (!catalogue.endsWith('/catalogue-full/mailboxes')) throw new Error('Expected the named development mailbox catalogue.');
const out = await developmentPath(values.out, true);
if (relative(process.cwd(), out).split('/')[0] !== '.tmp') throw new Error('Write under the worktree .tmp directory.');

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytes = async (root: string, leaf: string) => readFile(await developmentPath(join(root, leaf)));
const plan = await bytes(batch, 'mask-plan.json');
const fixed = await bytes(archive, 'fixed-pairs.json');
const same = await bytes(import.meta.dirname, 'catalogueRailResults.json');
const priorRail = JSON.parse(same.toString('utf8')) as {
  rebuiltMaskPlanSha256: string; artifactSha256: Record<string, string>;
};
if (digest(plan) !== priorRail.rebuiltMaskPlanSha256 || digest(fixed) !== priorRail.artifactSha256['review/fixed-pairs.json']) {
  throw new Error('The plan or fixed review differs from the previous rail receipt.');
}
type Case = CatalogueMaskCase & { sha: string; path: string; artwork: string };
type Fixed = { id: string; beforeSha256: string; cropBoxes: number[][] };
const { rows } = JSON.parse(plan.toString('utf8')) as { rows: Case[] };
const fixedRows = JSON.parse(fixed.toString('utf8')) as Fixed[];
const review = new Map(fixedRows.map(row => [row.id, row]));
const sibling = JSON.parse((await bytes(import.meta.dirname, 'siblingPatchResults.json')).toString('utf8')) as {
  rows: { id: string; sourceSha256: string; maskSha256: string }[];
};
const measured = JSON.parse((await bytes(import.meta.dirname, 'cohortFillResults.json')).toString('utf8')) as {
  perPhoto: { id: string; route?: string; machineAcceptedBefore: boolean; readyBefore: boolean }[];
};
const prior = new Map(measured.perPhoto.map(row => [row.id, row]));
const masks = new Map(sibling.rows.map(row => [row.id, row]));
const frozen = rows.filter(row => row.case).sort((a, b) => Number(review.has(b.case!.id)) - Number(review.has(a.case!.id)));
if (frozen.length !== 275 || masks.size !== 275 || prior.size !== 275 || review.size !== 48) {
  throw new Error('Expected the frozen 275-photo bank and the fixed 48 native crops.');
}
await mkdir(out);
const results = [];
for (const row of frozen) {
  const item = row.case!;
  const id = item.id;
  const maskReceipt = masks.get(id);
  if (!/^v2-catalogue-mask-\d+$/.test(id) || !/^[a-f0-9]{64}\.jpg$/.test(row.path)
    || !maskReceipt || maskReceipt.sourceSha256 !== row.sha || row.reason || !prior.has(id)) {
    throw new Error('A catalogue source differs from the frozen cases.');
  }
  const directory = await developmentPath(join(batch, 'cases', id));
  const mask = await developmentPath(join(directory, 'cohort-mask.png'));
  if (digest(await readFile(mask)) !== maskReceipt.maskSha256 || digest(await bytes(catalogue, row.path)) !== row.sha) {
    throw new Error(`The original photo or mask differs from its frozen digest for ${id}.`);
  }
  const sourcePath = await developmentPath(join(directory, 'source.png'));
  const ground = await groundCatalogueRemoval(item, directory, sourcePath);
  const { native, working, scene, near } = ground;
  const support = unpackCohortSupport(await readImageRgba(mask));
  const { atlas, work, workProtected, limit } = removalMaskAtlas(
    scene.toPartAtlas(), 'planted-mark', native, working, support.mask, support.protectedPixels,
  );
  const { matte } = resolveRehearsalRemoval(atlas, near, item.group === 'native' ? 'preserve-hf' : 'none', true);
  if (!matte.reliable || !matte.alpha.some(Boolean)) throw new Error('The frozen support did not reach the fitter.');
  const fixedRow = review.get(id);
  const before = prior.get(id)!;
  const width = native.width, height = native.height;
  const common = { id, artwork: row.artwork, sourceSha256: row.sha, sourcePngSha256: digest(await readFile(sourcePath)),
    maskSha256: maskReceipt.maskSha256, width, height, route: before.route,
    acceptedBefore: before.machineAcceptedBefore, shopReadyBefore: before.readyBefore };
  const started = performance.now();
  if (fixedRow) {
    if (width !== working.width || height !== working.height) throw new Error('Fixed native controls require the working grid to match.');
    const draftPath = await developmentPath(join(archive, `${id}-before.png`));
    if (digest(await readFile(draftPath)) !== fixedRow.beforeSha256) throw new Error(`Fixed control differs for ${id}.`);
    const draft = await readImageRgba(draftPath);
    // The old review shows the original when no worker candidate was delivered.
    const repaired = before.route
      ? extrudeCatalogueCrossings({ working, draft, matte, permission: work, protectedPixels: workProtected })
      : { result: draft, metrics: { ...findCatalogueRailCrossings(working, matte, work, workProtected).counts,
        milliseconds: performance.now() - started, nativeChanged: 0, crossingsExtruded: 0 } };
    const exterior = outsideWrites(draft, repaired.result, limit);
    if (exterior) throw new Error(`Rail crossed the admitted scope on ${id}.`);
    const after = await developmentPath(join(out, `${id}-after.png`), true);
    await writePngRgba(after, repaired.result);
    results.push({ ...common, ...repaired.metrics, exterior, beforeSha256: fixedRow.beforeSha256,
      afterSha256: digest(await readFile(after)), cropBoxes: fixedRow.cropBoxes });
  } else {
    const { counts } = findCatalogueRailCrossings(working, matte, work, workProtected);
    results.push({ ...common, ...counts, milliseconds: performance.now() - started,
      crossingsExtruded: !before.route || counts.crossingsFound === 0 ? 0 : null });
  }
  if (results.length % 25 === 0 || results.length === 48) console.log(`Rail stage: ${results.length}/275.`);
}
await writeFile(join(out, 'replay.json'), JSON.stringify({ planSha256: digest(plan), fixedSha256: digest(fixed), rows: results }, null, 2) + '\n',
  { flag: 'wx' });
