import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { createPathGuard } from '../../engine-eval/imggenCoreFlowPilot';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { decodePilotCandidateImage } from '../../engine-eval/imggenPilotRegistration';
import { removalMaskAtlas } from '../../engine-eval/removalMaskAtlas';
import { resolveRehearsalRemoval, type RehearsalCase } from '../../engine-eval/rehearseStructuredRemoval';
import { groundCatalogueRemoval, unpackCohortSupport } from '../cohortMaskEngine';
import type { CohortInk } from '../cohortGhostSuppression';
import { finishCleanPlate, measureCleanPlateSeams, opaqueCleanPlatePermission, prepareCleanPlateFrame, registerCleanPlate } from '../generatedCleanPlate';
import { cleanPlateDigest, writeCleanPlateCrops } from '../generatedCleanPlateReview';
import { catalogueWriteScope } from '../shopReadyRubric';

type PilotRow = {
  id: string; roi: PixelRect; stageSha256: { plate: string; native: string };
  sourceSha256: string; maskSha256: string; returnedSha256: string; shopReady: boolean;
};
type CaseReceipt = {
  id: string; roi: PixelRect; inputSha256: string; permissionSha256: string; reviewBoxes: PixelRect[];
};
const { values } = parseArgs({ options: {
  bank: { type: 'string' }, proof: { type: 'string' }, out: { type: 'string' },
} });
if (!values.bank || !values.proof || !values.out) throw new Error('Supply --bank, --proof and a fresh --out under .tmp.');
const guard = createPathGuard();
const checked = async (path: string, create = false) => {
  const absolute = resolve(path);
  if (await guard.resolveDevPath(path, create) !== absolute) throw new Error('Replay paths must be canonical.');
  return absolute;
};
const out = resolve(values.out);
if (!out.startsWith(resolve('.tmp') + '/') || out.includes('..')) throw new Error('Keep replay output under .tmp.');
const bank = await checked(values.bank);
const { rows: labels, rawReceipts } = JSON.parse(await readFile(await checked(values.proof), 'utf8')) as {
  rows: PilotRow[]; rawReceipts: { pilotSha256: string };
};
const ids = ['0180', '0083', '0486', '0046', '0131', '0239', '0534', '0291'].map(suffix => 'v2-catalogue-mask-' + suffix);
if (labels.length !== ids.length || ids.some(id => labels.filter(row => row.id === id).length !== 1)) {
  throw new Error('Expected the original eight development pilot IDs.');
}
const archived = join(homedir(), '.gimpshop-tools/paid-receipts/ig-red/live');
const pilotBytes = await readFile(await checked(join(archived, 'pilot.json')));
if (cleanPlateDigest(pilotBytes) !== rawReceipts.pilotSha256) throw new Error('Pilot receipt digest mismatch.');
const { rows: pilotRows } = JSON.parse(pilotBytes.toString('utf8')) as {
  rows: { id: string; inputSha256: string; permissionSha256: string; nativeSha256: string }[];
};
const { rows: bankRows, cohorts } = JSON.parse(await readFile(await checked(join(bank, 'mask-plan.json')), 'utf8')) as {
  rows: { case?: RehearsalCase; cohort?: string; sha: string }[];
  cohorts: Record<string, { inkRgb: CohortInk['rgb']; opacity: number }>;
};
await mkdir(await checked(out, true));
await mkdir(join(out, 'cases'));

const stats = (source: Raster, permission: Uint8Array, result: Awaited<ReturnType<typeof finishCleanPlate>>) => {
  const { final } = result.metrics.shopReady.native;
  return {
    rgbaSha256: cleanPlateDigest(result.native.data), gates: final.gates, shopReady: final.shopReady,
    boundaryP90: final.evidence?.boundaryP90, bandJump: final.evidence?.bandJump,
    smoothSeamP95: measureCleanPlateSeams(source, result.native, permission).p95,
    shadeP90: final.evidence?.shadeP90, shadeP98: final.evidence?.shadeP98,
    footprintCorrelation: final.evidence?.footprintCorrelation,
    previewOutsideWrites: result.metrics.shopReady.preview.final.outsideWrites,
    previewAlphaChanges: result.metrics.shopReady.preview.final.alphaChanges,
  };
};

async function replay(label: PilotRow) {
  const { id } = label;
  const row = bankRows.find(item => item.case?.id === id);
  const pilot = pilotRows.find(item => item.id === id);
  if (!row?.case || !row.cohort || row.sha !== label.sourceSha256
    || !pilot || pilot.nativeSha256 !== label.stageSha256.native) throw new Error('Pilot and bank identities disagree.');
  const folder = join(out, 'cases', id);
  await mkdir(folder);
  for (const name of ['input.png', 'provider.jpg', 'permission.bin', 'plate.png', 'native.png', 'result.json']) {
    await copyFile(await checked(join(archived, 'cases', id, name)), join(folder, name === 'native.png' ? 'archived.png' : name));
  }
  const receipt = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8')) as CaseReceipt;
  const provider = await readFile(join(folder, 'provider.jpg'));
  const permission = await readFile(join(folder, 'permission.bin'));
  if (receipt.id !== id || JSON.stringify(receipt.roi) !== JSON.stringify(label.roi)
    || cleanPlateDigest(provider) !== label.returnedSha256 || cleanPlateDigest(permission) !== pilot.permissionSha256
    || receipt.permissionSha256 !== pilot.permissionSha256 || receipt.inputSha256 !== pilot.inputSha256) {
    throw new Error('Saved frame or provider bytes disagree with the pilot.');
  }
  const bankCase = await checked(join(bank, 'cases', id));
  const sourcePath = await checked(join(bankCase, 'source.png'));
  const { native, working, scene, near } = await groundCatalogueRemoval(row.case, bankCase, sourcePath);
  const original = await readImageRgba(join(folder, 'input.png'), pilot.inputSha256);
  if (native !== working || cleanPlateDigest(native.data) !== cleanPlateDigest(original.data)) throw new Error('Pilot source grid differs.');
  const support = unpackCohortSupport(await readImageRgba(await checked(join(bankCase, 'cohort-mask.png')), label.maskSha256));
  const atlas = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working, support.mask, support.protectedPixels);
  if (!permission.equals(opaqueCleanPlatePermission(native, atlas.limit))) throw new Error('Pilot write authority differs.');
  const { matte } = resolveRehearsalRemoval(atlas.atlas, near, 'none', true);
  const { inkRgb, opacity } = cohorts[row.cohort]!;
  const finish = (draft: Raster) => finishCleanPlate({ native, working, draft, matte, ink: { rgb: inkRgb, opacity },
    nativePermission: atlas.limit, workingPermission: atlas.work, footprint: support.footprint,
    nativeProtected: support.protectedPixels, workingProtected: atlas.workProtected });
  const baselinePlate = await readImageRgba(join(folder, 'plate.png'), label.stageSha256.plate);
  const archivedNative = await readImageRgba(join(folder, 'archived.png'), pilot.nativeSha256);
  const plan = prepareCleanPlateFrame(native, permission, label.roi);
  if (!plan || !matte.reliable) throw new Error('Saved geometry did not reach the clean-plate path.');
  const candidate = await decodePilotCandidateImage(provider, 'image/jpeg');
  const start = performance.now();
  const registered = registerCleanPlate(native, plan, candidate);
  const registerMs = Math.round(performance.now() - start);
  const before = await finish(baselinePlate);
  const samePlate = cleanPlateDigest(registered.draft.data) === cleanPlateDigest(baselinePlate.data);
  const after = samePlate ? before : await finish(registered.draft);
  const audit = (draft: Raster) => catalogueWriteScope({ source: native, draft, permission, protectedPixels: support.protectedPixels });
  const plateScope = audit(registered.draft), nativeScope = audit(after.native), previewScope = audit(after.preview);
  if ([plateScope, nativeScope, previewScope].some(scope => scope.outsideWrites || scope.alphaChanges)) {
    throw new Error('Replay produced an outside or alpha write.');
  }
  await writePngRgba(join(folder, 'local.png'), before.native);
  await writePngRgba(join(folder, 'native.png'), after.native);
  await writePngRgba(join(folder, 'corrected-plate.png'), registered.draft);
  await writeCleanPlateCrops(folder, { input: native, local: before.native, native: after.native }, receipt.reviewBoxes, null);
  return { id, dimensions: [native.width, native.height], providerSha256: label.returnedSha256, registerMs,
    registration: registered.registration, drift: registered.drift, samePlate,
    sameArchivedNative: cleanPlateDigest(after.native.data) === cleanPlateDigest(archivedNative.data),
    historicalVisualPass: label.shopReady, before: stats(native, permission, before), after: stats(native, permission, after),
    plateScope, nativeScope, previewScope };
}

const rows = [];
for (const label of labels) {
  const row = await replay(label);
  rows.push(row);
  console.info(JSON.stringify(row));
}
const cloudCases = rows.filter(row => ['0239', '0534', '0046'].some(suffix => row.id.endsWith(suffix)))
  .map(row => ({ id: row.id, passed: row.after.gates.interiorCloud && row.before.shadeP90 !== undefined
    && row.after.shadeP90 !== undefined && row.after.shadeP90 < row.before.shadeP90 }));
const keeper = rows.find(row => row.id.endsWith('0291'))!;
const keeperPassed = keeper.after.shopReady && keeper.sameArchivedNative;
const passed = keeperPassed && cloudCases.every(row => row.passed);
const receipt = { verdict: passed ? 'ready' : 'blocked', cloudCases, keeperPassed,
  providerRequests: 0, spendMicros: 0, registerCleanPlateReached: rows.length, pathChecks: guard.counters, rows };
await writeFile(join(out, 'replay.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
const sections = rows.map(({ id }) => {
  const folder = 'cases/' + id;
  return `<section id="${id}"><h2>${id.slice(-4)}</h2>
<a href="${folder}/local.png"><img src="${folder}/local.png" width="400" alt="Baseline result"></a>
<a href="${folder}/native.png"><img src="${folder}/native.png" width="400" alt="Replay result"></a>
<p><a href="${folder}/crops.png">Six native crops</a> ·
<a href="${folder}/plate.png">Baseline clean plate</a> · <a href="${folder}/corrected-plate.png">Replay clean plate</a></p></section>`;
});
await writeFile(join(out, 'review.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Clean-plate drift replay</title><h1>Clean-plate drift replay</h1>
<p>Native crop columns show the input, baseline result, and replay result.</p>${sections.join('\n')}</html>\n`, { flag: 'wx' });
console.info(JSON.stringify({ verdict: receipt.verdict, cloudCases, keeperPassed }));
if (!passed) process.exitCode = 2;
