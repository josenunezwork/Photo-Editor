/** Replay tone harmonisation on frozen development drafts and clean photographic truth. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { outsideWrites } from '../../engine-eval/removalMaskAtlas';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { unpackCohortSupport } from '../cohortMaskEngine';
import { harmoniseCatalogueTone } from '../cohortToneHarmonise';

const { values } = parseArgs({ options: {
  batch: { type: 'string' }, rail: { type: 'string' }, mailboxes: { type: 'string' },
  native: { type: 'string' }, out: { type: 'string' }, 'reuse-fixed': { type: 'boolean' },
} });
if (!values.batch || !values.rail || !values.mailboxes || !values.out) throw new Error('Supply the frozen development inputs and a new output directory.');
const batch = await developmentPath(values.batch), rail = await developmentPath(values.rail);
const mailboxes = await developmentPath(values.mailboxes), out = await developmentPath(values.out, !values['reuse-fixed']);
if (!mailboxes.endsWith('/catalogue-full/mailboxes') || relative(process.cwd(), out).split('/')[0] !== '.tmp') {
  throw new Error('Use the named development mailbox catalogue and a fresh output under this worktree’s .tmp.');
}
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const plan = await readFile(await developmentPath(join(batch, 'mask-plan.json')));
const replay = await readFile(await developmentPath(join(rail, 'replay.json')));
type PlanRow = { path: string; sha: string; labelled: boolean; case?: { id: string } };
type ReplayRow = { id: string; artwork: string; route: string | null; sourceSha256: string; sourcePngSha256: string;
  maskSha256: string; afterSha256?: string; cropBoxes?: readonly number[][] };
const sources = (JSON.parse(plan.toString('utf8')) as { rows: PlanRow[] }).rows;
const archive = JSON.parse(replay.toString('utf8')) as { planSha256: string; rows: ReplayRow[] };
const fixed = archive.rows.filter(row => row.cropBoxes);
if (sha(plan) !== archive.planSha256 || fixed.length !== 48 || new Set(fixed.map(row => row.id)).size !== 48) {
  throw new Error('Expected the original mask plan and all fixed review pairs.');
}
const png = async (leaf: string, image: Raster) => writePngRgba(await developmentPath(join(out, leaf), true), image);
const leaf = async (root: string, name: string, hash?: string) => readImageRgba(await developmentPath(join(root, name)), hash);
async function measureFixed(row: ReplayRow) {
  if (!/^v2-catalogue-mask-\d{4}$/.test(row.id) || !row.afterSha256) throw new Error('Invalid fixed review case.');
  const match = sources.find(source => source.case?.id === row.id);
  if (match?.sha !== row.sourceSha256) throw new Error('Fixed draft source differs from the frozen plan.');
  const { id, artwork, route } = row;
  const draft = await leaf(rail, `${id}-after.png`, row.afterSha256);
  const source = await leaf(batch, `cases/${id}/source.png`, row.sourcePngSha256);
  const support = unpackCohortSupport(await leaf(batch, `cases/${id}/cohort-mask.png`, row.maskSha256));
  const permission = support.mask.map((value, p) => support.protectedPixels?.[p] ? 0 : value);
  const start = performance.now();
  const cpu = process.cpuUsage();
  const tone = route ? harmoniseCatalogueTone({ source, draft, permission, protectedPixels: support.protectedPixels }) : undefined;
  const charge = process.cpuUsage(cpu);
  const milliseconds = performance.now() - start;
  const corrected = tone?.raster ?? draft;
  const exterior = outsideWrites(draft, corrected, permission);
  const sourceExterior = outsideWrites(source, corrected, permission);
  const alphaChanges = draft.data.reduce((sum, value, i) => sum + Number(i % 4 === 3 && corrected.data[i] !== value), 0);
  if (exterior || sourceExterior || alphaChanges) throw new Error(`Tone escaped the admitted support on ${id}.`);
  await png(`${id}-before.png`, draft);
  await png(`${id}-after.png`, corrected);
  return { id, artwork, route, cropBoxes: row.cropBoxes!, sourcePngSha256: row.sourcePngSha256,
    maskSha256: row.maskSha256, draftPngSha256: row.afterSha256, resultRgbaSha256: sha(corrected.data),
    metrics: tone?.metrics ?? null, exterior, sourceExterior, alphaChanges, milliseconds,
    cpuMilliseconds: (charge.user + charge.system) / 1000 };
}
type FixedResult = Awaited<ReturnType<typeof measureFixed>>;
const fixedReceipt = await developmentPath(join(out, 'fixed.json'), !values['reuse-fixed']);
const fixedResults: FixedResult[] = [];
if (values['reuse-fixed']) {
  const saved = JSON.parse(await readFile(fixedReceipt, 'utf8')) as FixedResult[];
  if (saved.length !== fixed.length) throw new Error('The saved fixed receipt is incomplete.');
  for (const [i, row] of fixed.entries()) {
    const old = saved[i]!;
    if (old.id !== row.id || old.sourcePngSha256 !== row.sourcePngSha256 || old.maskSha256 !== row.maskSha256
      || old.draftPngSha256 !== row.afterSha256 || old.resultRgbaSha256 !== sha((await leaf(out, `${row.id}-after.png`)).data)) {
      throw new Error(`The saved tone result differs from its fixed input or output digest for ${row.id}.`);
    }
    fixedResults.push(old);
  }
  console.log(`Fixed review verified: ${fixedResults.length} cases.`);
} else {
  await mkdir(out);
  for (const row of fixed) fixedResults.push(await measureFixed(row));
  await writeFile(fixedReceipt, JSON.stringify(fixedResults, null, 2) + '\n', { flag: 'wx' });
  console.log(`Fixed review measured: ${fixedResults.length} cases.`);
}

function luma(image: Raster, x: number, y: number) {
  const i = 4 * (y * image.width + x);
  return (image.data[i]! + image.data[i + 1]! + image.data[i + 2]!) / 3;
}

function plant(photo: Raster, variant: number) {
  const clean = { ...photo, data: new Uint8Array(photo.data) };
  const scale = Math.max(1, Math.round(Math.max(clean.width, clean.height) / 1000));
  const width = 96 * scale, height = 24 * scale;
  let x0 = 0, y0 = 0, best = -Infinity;
  // Locate a product panel using the clean photo before any tone bias is applied.
  for (let y = Math.round(clean.height * 0.16); y + height < clean.height * 0.85; y += 17 * scale) {
    for (let x = Math.round(clean.width * 0.16); x + width < clean.width * 0.87; x += 17 * scale) {
      let smooth = 0, backdrop = 0;
      for (let k = 0; k < width; k += 2 * scale) for (const [a, b] of [[y, y - 1], [y + height - 1, y + height]]) {
        const outer = luma(clean, x + k, b!);
        const step = Math.abs(luma(clean, x + k, a!) - outer);
        smooth += Number(outer > 16 && outer < 244 && step < 6);
        backdrop += Number(outer > 247);
      }
      const score = smooth - 3 * backdrop;
      if (smooth && score > best) {
        best = score;
        x0 = x;
        y0 = y;
      }
    }
  }
  if (!x0) return null;
  // A fixed dark trim contacts the fill from outside, independently of which hardware the photo already has.
  const trimX = x0 + width * 3 / 4;
  for (let y = y0 - 4 * scale; y < y0; y++) for (let x = trimX; x < trimX + 12 * scale; x++) {
    const i = 4 * (y * clean.width + x);
    for (let c = 0; c < 3; c++) clean.data[i + c] = Math.round(clean.data[i + c]! * 0.3);
  }
  const permission = new Uint8Array(clean.width * clean.height);
  const marked = { ...clean, data: clean.data.slice() }, draft = { ...clean, data: clean.data.slice() };
  const halo: number[] = [];
  for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) {
    const p = y * clean.width + x;
    permission[p] = 255;
    const bias = (variant % 2 ? -1 : 1) * (8 + 6 * Math.cos(2 * Math.PI * (x - x0) / width)
      * Math.cos(Math.PI * (y - y0) / height));
    marked.data.set([212, 33, 59], p * 4);
    for (let c = 0; c < 3; c++) draft.data[p * 4 + c] = Math.max(0, Math.min(255, Math.round(clean.data[p * 4 + c]! + bias)));
    if (y < y0 + 4 * scale && x >= trimX && x < trimX + 12 * scale) halo.push(p);
  }
  if (!halo.length) throw new Error('A planted photo did not witness a physical boundary edge.');
  return { clean, marked, draft, permission, halo, box: [x0, y0, x0 + width, y0 + height] as const };
}

const quantile = (values: readonly number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (sorted.length - 1) * q;
  return sorted[Math.floor(rank)]! + (sorted[Math.ceil(rank)]! - sorted[Math.floor(rank)]!) * (rank % 1);
};
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const error = (a: Raster, b: Raster, p: number) => (Math.abs(a.data[4 * p]! - b.data[4 * p]!)
  + Math.abs(a.data[4 * p + 1]! - b.data[4 * p + 1]!) + Math.abs(a.data[4 * p + 2]! - b.data[4 * p + 2]!)) / 3;

async function truth(clean: Raster, id: string, inputSha256: string, variant: number) {
  const fixture = plant(clean, variant);
  if (!fixture) return null;
  const { clean: expected, marked: source, draft, permission, halo, box } = fixture;
  const start = performance.now();
  const stopped = harmoniseCatalogueTone({ source, draft, permission });
  const milliseconds = performance.now() - start;
  const naive = harmoniseCatalogueTone({ source, draft, permission }, 'unweighted');
  const exact = harmoniseCatalogueTone({ source, draft: expected, permission });
  const mae = (raster: Raster) => {
    let sum = 0, count = 0;
    for (let p = 0; p < permission.length; p++) if (permission[p]) { sum += error(raster, expected, p); count++; }
    return sum / count;
  };
  if ([stopped, naive, exact].some(result => outsideWrites(expected, result.raster, permission))) throw new Error('The plant detected an exterior write.');
  return { id, inputSha256, box, width: clean.width, height: clean.height, milliseconds, metrics: stopped.metrics,
    naiveStatus: naive.metrics.status, exactStatus: exact.metrics.status, drift: mae(exact.raster), before: mae(draft), after: mae(stopped.raster),
    haloPixels: halo.length, naiveHaloP95: quantile(halo.map(p => error(naive.raster, expected, p)), 0.95),
    stoppedHaloP95: quantile(halo.map(p => error(stopped.raster, expected, p)), 0.95), corrected: stopped.raster, draft };
}

const candidates = sources.filter(row => row.labelled === false).map(row => ({ ...row,
  order: sha(Buffer.from(`20261201-${row.sha}`)) })).sort((a, b) => a.order.localeCompare(b.order));
const planted = [];
const unsuitablePanels: string[] = [];
for (const entry of candidates) {
  if (planted.length === 20) break;
  if (entry.path !== `${entry.sha}.jpg` || !/^[a-f0-9]{64}$/.test(entry.sha)) throw new Error('Invalid unmarked development filename.');
  const clean = await leaf(mailboxes, entry.path, entry.sha);
  const sample = await truth(clean, `planted-${planted.length + 1}`, entry.sha, planted.length);
  if (!sample) {
    unsuitablePanels.push(entry.sha);
    continue;
  }
  const { corrected, draft, ...score } = sample;
  planted.push(score);
}
if (planted.length !== 20) throw new Error('Expected twenty independently chosen clean product panels.');
await writeFile(await developmentPath(join(out, 'planted.json'), true), JSON.stringify(planted, null, 2) + '\n', { flag: 'wx' });
console.log(`Planted truth measured: ${planted.length} cases.`);
let native;
if (values.native) {
  const path = await developmentPath(values.native);
  const digest = sha(await readFile(path));
  const clean = await readImageRgba(path, digest);
  if (clean.width * clean.height < 12_000_000) throw new Error('The native photograph must be at least 12 MP.');
  const sample = await truth(clean, 'native-photo', digest, 0);
  if (!sample) throw new Error('Choose a native photograph with a smooth surface.');
  const { corrected, draft, ...score } = sample;
  native = score;
  await png('native-photo-before.png', draft);
  await png('native-photo-after.png', corrected);
}
const group = (select: (row: typeof fixedResults[number]) => boolean) => {
  const rows = fixedResults.filter(select).flatMap(row => row.metrics ? [row] : []);
  return { count: rows.length, before: mean(rows.map(row => row.metrics!.before.mean)), after: mean(rows.map(row => row.metrics!.after.mean)),
    beforeP90: mean(rows.map(row => row.metrics!.before.p90)), afterP90: mean(rows.map(row => row.metrics!.after.p90)),
    medianMs: quantile(rows.map(row => row.milliseconds), 0.5),
    medianCpuMs: quantile(rows.map(row => row.cpuMilliseconds), 0.5) };
};
const stacked = 'custom-colors-available';
const summary = { fixed: group(() => true), stacked: group(row => row.artwork === stacked),
  diagonal: group(row => row.artwork === 'custom-diagonal'),
  stackedRing: group(row => row.artwork === stacked && row.route === 'fill:match-ring'),
  planted: { count: planted.length, before: mean(planted.map(p => p.before)), after: mean(planted.map(p => p.after)),
    naiveHaloP95: mean(planted.map(p => p.naiveHaloP95)), stoppedHaloP95: mean(planted.map(p => p.stoppedHaloP95)),
    drift: mean(planted.map(p => p.drift)), maxDrift: Math.max(...planted.map(p => p.drift)) } };
await writeFile(await developmentPath(join(out, 'receipt.json'), true),
  JSON.stringify({ planSha256: sha(plan), railReplaySha256: sha(replay), summary, fixed: fixedResults, planted, unsuitablePanels, native }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(summary, null, 2));
