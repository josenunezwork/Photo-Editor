/** Replay saved, digest-bound catalogue rasters without a provider or a worker. */
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { encodePngBytes, readImageRgba } from '../../engine-eval/imageIo';
import { createPathGuard } from '../../engine-eval/imggenCoreFlowPilot';
import { removalMaskAtlas } from '../../engine-eval/removalMaskAtlas';
import { resolveRehearsalRemoval, type RehearsalCase } from '../../engine-eval/rehearseStructuredRemoval';
import { measureCatalogueRails, extrudeCatalogueCrossings } from '../catalogueRailCrossings';
import { groundCatalogueRemoval, unpackCohortSupport } from '../cohortMaskEngine';
import type { CohortInk } from '../cohortGhostSuppression';
import { finishCleanPlate } from '../generatedCleanPlate';
import { cleanPlateDigest } from '../generatedCleanPlateReview';
import { reviewCatalogueDraft } from '../shopReadyRubric';

interface LocalRow {
  id: string;
  sourcePngSha256: string;
  maskSha256: string;
  after: { png: string };
  before: { png: string };
  present: boolean;
}
interface PilotRow {
  id: string;
  inputSha256: string;
  permissionSha256: string;
  nativeSha256: string;
}
interface PilotLabel {
  id: string;
  shopReady: boolean;
  maskSha256: string;
  stageSha256: { plate: string; native: string };
}
const idFor = (suffix: string) => 'v2-catalogue-mask-' + suffix;
const paths = createPathGuard();
const { values } = parseArgs({ options: {
  bank: { type: 'string' }, pairs: { type: 'string' }, pilot: { type: 'string' },
  'pilot-proof': { type: 'string' }, 'local-proof': { type: 'string' },
  sibling: { type: 'string' }, out: { type: 'string' }, case: { type: 'string', multiple: true }, 'shelf-out': { type: 'string' },
} });
const { bank, pairs, pilot, out, sibling } = values;
const pilotProof = values['pilot-proof'], localProof = values['local-proof'];
if (!bank || !pairs || !pilot || !pilotProof || !localProof || !out
  || !relative(process.cwd(), resolve(out)).startsWith('.tmp/')) {
  throw new Error('Supply the named development bank, pairs, pilot, pilot-proof, local-proof and a fresh .tmp output.');
}
const read = async (path: string, digest?: string) => {
  const bytes = await readFile(await paths.resolveDevPath(path));
  if (digest && cleanPlateDigest(bytes) !== digest) throw new Error('Saved replay digest mismatch.');
  return bytes;
};
const output = async (path: string) => {
  const resolved = await paths.resolveDevPath(path, true);
  if (!relative(await realpath(process.cwd()), resolved).startsWith('.tmp/')) {
    throw new Error('Replay evidence must stay inside this worktree’s .tmp directory.');
  }
  return resolved;
};
const json = async <T>(path: string, digest?: string) => JSON.parse((await read(path, digest)).toString()) as T;
const proof = (name: string) => join(import.meta.dirname, name);
const combined = await json<{ catalogue: { replaySha256: string }; retained: { receipt: { planSha256: string } } }>(localProof);
const labelled = await json<{ rawReceipts: { pilotSha256: string }; rows: PilotLabel[] }>(pilotProof);
const plan = await json<{
  rows: { case?: RehearsalCase; cohort?: string }[];
  cohorts: Record<string, { inkRgb: CohortInk['rgb']; opacity: number }>;
}>(join(bank, 'mask-plan.json'), combined.retained.receipt.planSha256);
const localRows = await json<{ rows: LocalRow[] }>(join(pairs, 'replay.json'), combined.catalogue.replaySha256);
const pilotRows = await json<{ rows: PilotRow[] }>(join(pilot, 'pilot.json'), labelled.rawReceipts.pilotSha256);
const fixed = await json<{ review: { id: string }[] }>(proof('cohortMaskNativeReview.json'));
const siblings = await json<{ rows: { id: string; candidateSha256?: string; shopReady?: boolean }[] }>(proof('siblingFillResults.json'));
const selection = new Set(values.case ?? []);
if ([...selection].some(id => !/^v2-catalogue-mask-\d{4}$/.test(id))) throw new Error('Invalid replay case filter.');
const selected = (id: string) => !selection.size || selection.has(id);

async function load(id: string) {
  if (!/^v2-catalogue-mask-\d{4}$/.test(id)) throw new Error('Invalid catalogue replay ID.');
  const row = localRows.rows.find(item => item.id === id);
  const planRow = plan.rows.find(item => item.case?.id === id);
  if (!row || !planRow?.case || !planRow.cohort) throw new Error('Missing source-bound replay row.');
  const directory = join(bank!, 'cases', id);
  const sourcePath = await paths.resolveDevPath(join(directory, 'source.png'));
  await read(sourcePath, row.sourcePngSha256);
  const ground = await groundCatalogueRemoval(planRow.case, directory, sourcePath);
  const { native, working, scene, near } = ground;
  if (native !== working) throw new Error('This replay expects the registered native catalogue dimensions.');
  const support = unpackCohortSupport(await readImageRgba(await paths.resolveDevPath(join(directory, 'cohort-mask.png')), row.maskSha256));
  const { limit, atlas } = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working,
    support.mask, support.protectedPixels);
  const { matte } = resolveRehearsalRemoval(atlas, near, 'none', true);
  const { inkRgb, opacity } = plan.cohorts[planRow.cohort]!;
  const ink = { rgb: inkRgb, opacity };
  return { row, native, ink, matte, permission: limit, protectedPixels: support.protectedPixels, footprint: support.footprint };
}

type Case = Awaited<ReturnType<typeof load>>;
async function audit(input: Case, draft: Case['native']) {
  const { native, ink, matte, permission, protectedPixels, footprint } = input;
  const witness = measureCatalogueRails({ working: native, draft, matte, permission, protectedPixels });
  const { raster: _raster, ...report } = await reviewCatalogueDraft({
    source: native, draft, permission, protectedPixels, footprint, ink, rails: witness.measureNative, recover: false,
  });
  return report;
}

if (labelled.rows.length !== 8 || pilotRows.rows.length !== 8 || fixed.review.length !== 48) {
  throw new Error('Expected the original eight pilot and 48 fixed development cases.');
}
async function replay<T, U>(items: readonly T[], measure: (item: T) => Promise<U>) {
  const results: U[] = [];
  for (let i = 0; i < items.length; i += 3) {
    const group = await Promise.allSettled(items.slice(i, i + 3).map(measure));
    for (const result of group) {
      if (result.status === 'rejected') throw result.reason;
      results.push(result.value);
    }
  }
  return results;
}

const pilotResults = await replay(labelled.rows.filter(row => selected(row.id)), async label => {
  const { id } = label;
  const input = await load(id);
  const row = pilotRows.rows.find(item => item.id === id);
  if (!row || row.nativeSha256 !== label.stageSha256.native || input.row.maskSha256 !== label.maskSha256) {
    throw new Error('Pilot identities diverge from the catalogue receipts.');
  }
  const directory = join(pilot, 'cases', id);
  const readCase = async (name: string, digest: string) => readImageRgba(await paths.resolveDevPath(join(directory, name)), digest);
  const source = await readCase('input.png', row.inputSha256);
  if (cleanPlateDigest(source.data) !== cleanPlateDigest(input.native.data)) throw new Error('Pilot source bytes disagree.');
  const permission = await read(join(directory, 'permission.bin'), row.permissionSha256);
  if (!permission.equals(input.permission)) throw new Error('Pilot permission differs from the registered mask.');
  const draft = await readCase('native.png', row.nativeSha256);
  const reviewed = await audit(input, draft);
  const plate = await readCase('plate.png', label.stageSha256.plate);
  const finished = await finishCleanPlate({ ...input, working: source, native: source, draft: plate,
    nativePermission: permission, workingPermission: permission,
    nativeProtected: input.protectedPixels, workingProtected: input.protectedPixels });
  console.error('Pilot ' + id + ' ' + JSON.stringify(reviewed.final));
  return { id, human: label.shopReady, reviewed, production: finished.metrics.shopReady.native,
    sameBytesAfterFinish: cleanPlateDigest(finished.native.data) === cleanPlateDigest(draft.data),
    sourceSha256: row.inputSha256, draftSha256: row.nativeSha256, maskSha256: label.maskSha256 };
});
const ids = new Set([...fixed.review.map(item => item.id), ...['0473', '0086', '0209'].map(idFor)]);
const localResults = await replay([...ids].filter(selected), async id => {
  const input = await load(id);
  const path = join(pairs, id, 'after.png');
  const draft = await readImageRgba(await paths.resolveDevPath(path), input.row.after.png);
  const reviewed = await audit(input, draft);
  const control = ['0473', '0086', '0209'].map(idFor).includes(id)
    ? await readImageRgba(await paths.resolveDevPath(join(pairs, id, 'before.png')), input.row.before.png) : undefined;
  const before = control && await audit(input, control);
  const repaired = id === idFor('0209') && control && extrudeCatalogueCrossings({
    working: input.native, draft: control, matte: input.matte, permission: input.permission, protectedPixels: input.protectedPixels,
  });
  if (repaired && values['shelf-out']) {
    await writeFile(await output(values['shelf-out']), encodePngBytes(repaired.result), { flag: 'wx' });
  }
  console.error('Local ' + id + ' ' + JSON.stringify({ gates: reviewed.final.gates, reached: reviewed.reached,
    duplicated: reviewed.final.evidence?.hardware.duplicatedCount }));
  return { id, fixed: fixed.review.some(row => row.id === id), draftPresent: input.row.present, reviewed, before,
    rail: repaired ? repaired.metrics : undefined,
    sourceSha256: input.row.sourcePngSha256, draftSha256: input.row.after.png, maskSha256: input.row.maskSha256 };
});
const siblingResults = await replay(siblings.rows.filter(item => item.shopReady === true && selected(item.id)), async row => {
  if (!sibling || !row.candidateSha256) {
    return { id: row.id, unavailable: 'saved-sibling-draft' };
  }
  const input = await load(row.id);
  const draft = await readImageRgba(await paths.resolveDevPath(join(sibling, row.id + '.png')), row.candidateSha256);
  return { id: row.id, draftSha256: row.candidateSha256, reviewed: await audit(input, draft) };
});
const receipt = { providerRequests: 0, pathChecks: paths.counters, pilot: pilotResults, local: localResults, siblings: siblingResults };
await writeFile(await output(out), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
