import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { outsideWrites, removalMaskAtlas } from '../../engine-eval/removalMaskAtlas';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { rehearsalWorkingRaster } from '../../engine-eval/rehearseStructuredRemoval';
import { unpackCohortSupport } from '../cohortMaskEngine';
import { suppressCatalogueInkGhosts, type CohortInk } from '../cohortGhostSuppression';
import { hash } from '../identity';

const { values } = parseArgs({ options: {
  batch: { type: 'string' }, archive: { type: 'string' }, census: { type: 'string' }, fresh: { type: 'string' },
  mailboxes: { type: 'string' }, 'native-photo': { type: 'string' }, out: { type: 'string' },
} });
if (!values.batch || !values.archive || !values.census || !values.mailboxes || !values.out) {
  throw new Error('Supply --batch, --archive, --census, --mailboxes and --out. --fresh adds the saved fresh control pairs.');
}
const [batch, archive, census, mailboxes, out] = await Promise.all([
  developmentPath(values.batch), developmentPath(values.archive), developmentPath(values.census),
  developmentPath(values.mailboxes), developmentPath(values.out, true),
]);
if (!mailboxes.endsWith('/catalogue-full/mailboxes') || relative(process.cwd(), out).split(sep)[0] !== '.tmp') {
  throw new Error('Use the named development mailbox directory and write under the worktree .tmp directory.');
}
const fresh = values.fresh && await developmentPath(values.fresh);
const read = async (path: string) => readFile(await developmentPath(path));
const json = async <T>(path: string) => JSON.parse((await read(path)).toString('utf8')) as T;
const raster = async (path: string, sha?: string) => readImageRgba(await developmentPath(path), sha);
const save = async (name: string, image: Raster) => writePngRgba(await developmentPath(join(out, name), true), image);

interface PlanRow {
  readonly path: string;
  readonly sha: string;
  readonly labelled: boolean;
  readonly cohort?: string;
  readonly case?: { readonly id: string };
}
interface CensusRow {
  readonly id: string;
  readonly artwork: string;
  readonly sourceSha256: string;
  readonly sourcePngSha256: string;
  readonly maskSha256: string;
  readonly afterSha256?: string;
  readonly route: string | null;
  readonly cropBoxes?: readonly (readonly [number, number, number, number])[];
}
type GhostStats = ReturnType<typeof suppressCatalogueInkGhosts>['stats'];
type ReplayCase = Partial<GhostStats> & {
  readonly id: string;
  readonly fixed: boolean;
  readonly artwork: string;
  readonly route: string | null;
  readonly cpuMs?: number;
  readonly cropBoxes?: CensusRow['cropBoxes'];
  readonly outside: number;
  readonly alpha: number;
  readonly inputRgbaSha256: string;
  readonly resultRgbaSha256: string;
};
const planBytes = await read(join(batch, 'mask-plan.json'));
const censusBytes = await read(join(census, 'replay.json'));
const plan = JSON.parse(planBytes.toString('utf8')) as {
  rows: PlanRow[]; cohorts: Record<string, { inkRgb: CohortInk['rgb']; opacity: number }>;
};
const fixed = await splitFixedBank();
const saved = JSON.parse(censusBytes.toString('utf8')) as { planSha256: string; fixedSha256: string; rows: CensusRow[] };
if (saved.planSha256 !== hash(planBytes) || saved.fixedSha256 !== fixed.digest) {
  throw new Error('The saved rail comparison does not bind to this mask plan and fixed bank.');
}
const railReceipt = await json<{
  planSha256: string; fixedReceiptSha256: string; censusSha256: string;
  repairs: { id: string; control: string; afterSha256?: string; afterRgbaSha256?: string; freshRoute?: string }[];
}>(join(import.meta.dirname, 'catalogueRailCrossingResults.json'));
if (railReceipt.planSha256 !== saved.planSha256 || railReceipt.fixedReceiptSha256 !== fixed.digest
  || railReceipt.censusSha256 !== hash(censusBytes)) {
  throw new Error('Expected the rail lane’s committed mask, fixed review, and final census bindings.');
}
const freshReceipts = new Map(fresh ? railReceipt.repairs.filter(row => row.control === 'fresh-control')
  .map(row => [row.id, row]) : []);
const plans = new Map(plan.rows.filter(row => row.case).map(row => [row.case!.id, row]));
await mkdir(out);

async function splitFixedBank() {
  const bytes = await read(join(archive, 'fixed-pairs.json'));
  const bank = JSON.parse(bytes.toString('utf8')) as { id: string }[];
  const ids = new Set(bank.map(({ id }) => id));
  if (ids.size !== 48) throw new Error('Expected 48 fixed review photos.');
  return { ids, digest: hash(bytes) };
}

function checkScope(before: Raster, after: Raster, permission: Uint8Array) {
  const outside = outsideWrites(before, after, permission);
  let alpha = 0;
  for (let i = 3; i < after.data.length; i += 4) alpha += Number(after.data[i] !== before.data[i]);
  if (outside || alpha) throw new Error('Ghost suppression exceeded the admitted RGBA scope.');
  return { outside, alpha };
}

const cases: ReplayCase[] = [];
for (const row of saved.rows) {
  const fixedCase = fixed.ids.has(row.id);
  const receipt = freshReceipts.get(row.id);
  if (!fixedCase && !receipt) continue;
  const spec = plans.get(row.id);
  if (!/^v2-catalogue-mask-\d{4}$/u.test(row.id) || !spec?.cohort || spec.sha !== row.sourceSha256) {
    throw new Error('Saved case differs from the registered plan.');
  }
  const local = join(batch, 'cases', row.id);
  const [source, mask] = await Promise.all([
    raster(join(local, 'source.png'), row.sourcePngSha256), raster(join(local, 'cohort-mask.png'), row.maskSha256),
  ]);
  const path = join(fixedCase ? census : fresh!, `${row.id}-after.png`);
  const expectedPng = fixedCase ? row.afterSha256 : receipt?.afterSha256;
  const draft = await raster(path, expectedPng);
  if (!expectedPng || (receipt && hash(draft.data) !== receipt.afterRgbaSha256)) {
    throw new Error(`Saved rail result differs for ${row.id}.`);
  }
  const { inkRgb: rgb, opacity } = plan.cohorts[spec.cohort]!;
  const { mask: support, protectedPixels } = unpackCohortSupport(mask);
  const permission = support.map((value, i) => protectedPixels?.[i] ? 0 : value);
  const route = receipt?.freshRoute ?? row.route;
  const startCpu = process.cpuUsage();
  const result = route ? suppressCatalogueInkGhosts(source, draft, permission, { rgb, opacity }, protectedPixels) : undefined;
  const cpu = process.cpuUsage(startCpu);
  const after = result?.raster ?? draft;
  cases.push({ id: row.id, fixed: fixedCase, artwork: row.artwork, route, ...result?.stats,
    cpuMs: result && (cpu.user + cpu.system) / 1000, cropBoxes: fixedCase ? row.cropBoxes : undefined,
    ...checkScope(draft, after, permission), inputRgbaSha256: hash(draft.data), resultRgbaSha256: hash(after.data) });
  if (fixedCase && result?.stats.corrected) {
    await save(`${row.id}-before.png`, draft);
    await save(`${row.id}-after.png`, after);
  }
}
if (cases.filter(row => row.fixed).length !== 48 || cases.length !== 48 + freshReceipts.size) {
  throw new Error('The fixed or fresh replay is incomplete.');
}

const diagonal = cases.filter(c => c.fixed && c.route && c.artwork === 'custom-diagonal');
const stacked = cases.filter(c => c.fixed && c.route && c.artwork === 'custom-colors-available');
function summarize(rows: readonly ReplayCase[]) {
  const measured = rows.flatMap(row => row.milliseconds ?? []);
  const sum = (key: 'residualBefore' | 'residualAfter' | 'envelopeRejected' | 'hueRejected' | 'sourceRejected' | 'corrected') =>
    rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  const median = (values: number[]) => values.length ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)] : undefined;
  return { photos: rows.length, entered: measured.length, changed: rows.filter(row => row.corrected).length,
    residualBefore: sum('residualBefore'), residualAfter: sum('residualAfter'),
    medianBefore: median(rows.flatMap(row => row.residualBefore ?? [])),
    medianAfter: median(rows.flatMap(row => row.residualAfter ?? [])),
    over50Before: rows.filter(row => (row.residualBefore ?? 0) > 50).length,
    over50After: rows.filter(row => (row.residualAfter ?? 0) > 50).length,
    envelopeRejected: sum('envelopeRejected'), hueRejected: sum('hueRejected'), sourceRejected: sum('sourceRejected'),
    corrected: sum('corrected'), medianMs: median(measured), medianCpuMs: median(rows.flatMap(row => row.cpuMs ?? [])) };
}

function plantWindow(clean: Raster, scale: number) {
  const { width, height, data } = clean;
  const brightness = (x: number, y: number) => {
    const at = 4 * (y * width + x);
    return (data[at]! + data[at + 1]! + data[at + 2]!) / 3;
  };
  let cx = Math.round(width / 2), cy = Math.round(height / 2), magnitude = -1;
  for (let y = Math.floor(height * 0.3); y < height * 0.7; y += 5) {
    for (let x = Math.floor(width * 0.3); x < width * 0.7; x += 5) {
      const step = Math.abs(brightness(x - 2, y) - brightness(x + 2, y));
      if (step > magnitude) { magnitude = step; cx = x; cy = y; }
    }
  }
  const permission = new Uint8Array(width * height);
  for (let y = cy - 20 * scale; y <= cy + 20 * scale; y++) {
    permission.fill(255, y * width + cx - 25 * scale, y * width + cx + 25 * scale + 1);
  }
  return { cx, cy, permission };
}

const plantedInk = { rgb: [209, 74, 54] as const, opacity: 0.69 };

function plantSliver(clean: Raster, scale = 1) {
  const { width } = clean;
  const { cx, cy, permission } = plantWindow(clean, scale);
  const source = { ...clean, data: clean.data.slice() };
  const draft = { ...clean, data: clean.data.slice() };
  const plant: number[] = [];
  for (let y = cy - 15 * scale; y <= cy + 15 * scale; y++) {
    const center = cx + Math.floor((y - cy) / 4);
    for (let x = center - 2 * scale; x <= center + 2 * scale; x++) {
      const p = y * width + x;
      const residual = 0.48 - 0.06 * Math.abs(x - center) / scale;
      for (let c = 0; c < 3; c++) {
        const i = p * 4 + c;
        source.data[i] = Math.round(0.35 * clean.data[i]! + 0.65 * plantedInk.rgb[c]!);
        draft.data[i] = Math.round((1 - residual) * clean.data[i]! + residual * plantedInk.rgb[c]!);
        plant.push(i);
      }
    }
  }
  const mae = (raster: Raster) => plant.reduce((sum, i) => sum + Math.abs(raster.data[i]! - clean.data[i]!), 0) / plant.length;
  return { cx, cy, source, draft, permission, mae };
}

const plantSources = plan.rows.filter(row => !row.labelled).slice(0, 20);
if (plantSources.length !== 20) throw new Error('Expected twenty clean plant sources.');
const plants: { sourceSha256: string; beforeMae: number; afterMae: number;
  positive: GhostStats; negative: GhostStats; warmNegative: GhostStats }[] = [];
for (const item of plantSources) {
  if (!/^[a-f0-9]{64}\.jpg$/u.test(item.path)) throw new Error('Expected a clean development JPEG leaf.');
  const clean = await raster(join(mailboxes, item.path), item.sha);
  const { width } = clean;
  const { cx, cy, source, draft, permission, mae } = plantSliver(clean);
  const positive = suppressCatalogueInkGhosts(source, draft, permission, plantedInk);
  checkScope(draft, positive.raster, permission);
  const negative = suppressCatalogueInkGhosts(clean, clean, permission, plantedInk);
  checkScope(clean, negative.raster, permission);

  const warm = { ...clean, data: clean.data.slice() };
  // Half the ring lies on a white sweep while the other half samples the warm material.
  for (let y = cy - 34; y <= cy + 34; y++) {
    for (let x = cx - 39; x <= cx + 39; x++) {
      warm.data.set(x < cx ? [249, 249, 249, 255] : [163, 117, 103, 255], 4 * (y * width + x));
    }
  }
  warm.data.set([231, 166, 58, 255], 4 * (cy * width + cx - 8));
  warm.data.set([119, 106, 89, 255], 4 * (cy * width + cx - 7));
  const warmNegative = suppressCatalogueInkGhosts(warm, warm, permission, plantedInk);
  checkScope(warm, warmNegative.raster, permission);
  plants.push({ sourceSha256: item.sha, beforeMae: mae(draft), afterMae: mae(positive.raster),
    positive: positive.stats, negative: negative.stats, warmNegative: warmNegative.stats });
}

async function auditNativePhoto(path: string) {
  const resolved = await developmentPath(path);
  const sourceSha256 = hash(await read(resolved));
  const clean = await raster(resolved, sourceSha256);
  if (clean.width * clean.height < 12_000_000) throw new Error('The native audit requires a 12 MP or larger development photo.');
  const scale = Math.max(1, Math.floor(Math.max(clean.width, clean.height) / 1000));
  const { cx, cy, source, draft, permission, mae } = plantSliver(clean, scale);
  const protection = new Uint8Array(permission.length);
  for (let y = cy - 5 * scale; y <= cy + 5 * scale; y++) {
    const center = cx + Math.floor((y - cy) / 4);
    protection.fill(255, y * clean.width + center - scale, y * clean.width + center + scale + 1);
  }
  const working = rehearsalWorkingRaster(source, true);
  const workDraft = rehearsalWorkingRaster(draft, true);
  const atlas = { workingSize: working, nativeSize: source, getMask: () => null, isReliable: () => false,
    listParts: () => [], listPicks: () => [] };
  const { work, limit, workProtected } = removalMaskAtlas(atlas, 'plant', source, working, permission, protection);
  const preview = suppressCatalogueInkGhosts(working, workDraft, work, plantedInk, workProtected);
  const kept = suppressCatalogueInkGhosts(source, draft, limit, plantedInk, protection);
  if (!preview.stats.corrected || !kept.stats.corrected) throw new Error('Both grids must reach ink correction.');
  function crop(raster: Raster) {
    const size = 128 * scale;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const start = 4 * ((cy - size / 2 + y) * raster.width + cx - size / 2);
      data.set(raster.data.subarray(start, start + size * 4), 4 * y * size);
    }
    return { width: size, height: size, data };
  }
  const previewScope = checkScope(workDraft, preview.raster, work);
  const nativeScope = checkScope(draft, kept.raster, limit);
  await save('native-before.png', crop(draft));
  await save('native-after.png', crop(kept.raster));
  return { sourceSha256, size: [clean.width, clean.height], previewSize: [working.width, working.height],
    beforeMae: mae(draft), afterMae: mae(kept.raster), preview: { ...preview.stats, ...previewScope },
    native: { ...kept.stats, ...nativeScope } };
}

const native = values['native-photo'] && await auditNativePhoto(values['native-photo']);
const mean = (key: 'beforeMae' | 'afterMae') => plants.reduce((sum, row) => sum + row[key], 0) / plants.length;
const withheld = cases.filter(c => c.fixed && !c.route);
const summary = { fixedDiagonal: summarize(diagonal), fixedStacked: summarize(stacked),
  fixedWithheld: { photos: withheld.length, entered: 0,
    byteIdentical: withheld.filter(c => c.inputRgbaSha256 === c.resultRgbaSha256).length },
  delivered: summarize(cases.filter(c => c.route)),
  plants: { photos: plants.length, entered: plants.length, changed: plants.filter(p => p.positive.corrected).length,
    beforeMae: mean('beforeMae'), afterMae: mean('afterMae'), cleanTriggers: plants.filter(p => p.negative.corrected).length,
    warmTriggers: plants.filter(p => p.warmNegative.corrected).length }, native };
console.log(JSON.stringify(summary, null, 2));
await writeFile(await developmentPath(join(out, 'receipt.json'), true), JSON.stringify({
  planSha256: hash(planBytes), censusSha256: hash(censusBytes), summary, cases, plants,
}, null, 2) + '\n', { flag: 'wx' });
