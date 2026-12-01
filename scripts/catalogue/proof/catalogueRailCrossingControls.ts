/** Regenerate missing before/after pairs from one network-disabled worker run per photo. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { groundCatalogueRemoval, runCatalogueRemoval, unpackCohortSupport } from '../cohortMaskEngine';
import { resolveLocalRemovalWorker, startCatalogueWorker, type CatalogueMaskCase } from '../cohortMaskIO';

const { values } = parseArgs({ options: {
  batch: { type: 'string' }, census: { type: 'string' }, out: { type: 'string' }, image: { type: 'string' },
  minutes: { type: 'string' }, workers: { type: 'string', default: '1' }, prior: { type: 'string' },
} });
const workers = Number(values.workers), minutes = Number(values.minutes);
if (!values.batch || !values.census || !values.out || !values.image
  || !Number.isSafeInteger(workers) || workers < 1 || workers > 3 || !Number.isSafeInteger(minutes) || minutes < 1) {
  throw new Error('Supply the frozen batch and census, fresh output, local worker image, minutes and 1–3 local workers.');
}
const cutoff = performance.now() + minutes * 60_000;
const batch = await developmentPath(values.batch);
const out = await developmentPath(values.out, true);
if (relative(process.cwd(), out).split('/')[0] !== '.tmp') throw new Error('Write under the worktree .tmp directory.');
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const jsonBytes = async (path: string) => readFile(await developmentPath(path));
const plan = await jsonBytes(join(batch, 'mask-plan.json'));
const census = await jsonBytes(values.census);
const { rows } = JSON.parse(plan.toString('utf8')) as { rows: (CatalogueMaskCase & { sha: string })[] };
type CensusRow = { id: string; sourceSha256: string; sourcePngSha256: string; maskSha256: string;
  crossingsFound: number; crossingsExtruded: number | null; route?: string };
const frozen = JSON.parse(census.toString('utf8')) as { planSha256: string; rows: CensusRow[] };
if (frozen.planSha256 !== digest(plan) || frozen.rows.length !== 275) throw new Error('Expected the frozen catalogue census.');
const aligned = JSON.parse((await jsonBytes(join(import.meta.dirname, 'cohortMaskCatalogueMeasurements.json'))).toString('utf8')) as {
  catalogue: { alignedPlacements: Record<string, { cases: string[] }> };
};
const priority = new Set(Object.values(aligned.catalogue.alignedPlacements).flatMap(group => group.cases));
const missing = frozen.rows.filter(row => row.route && row.crossingsExtruded === null)
  .sort((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)));
const cases = new Map(rows.filter(row => row.case).map(row => [row.case!.id, row]));
const image = await resolveLocalRemovalWorker(values.image);
const binding = { planSha256: digest(plan), censusSha256: digest(census), image };
const completed = new Set<string>();
if (values.prior) {
  const prior = await developmentPath(values.prior);
  const receipt = JSON.parse((await jsonBytes(join(prior, 'inputs.json'))).toString('utf8')) as typeof binding;
  if (receipt.planSha256 !== binding.planSha256 || receipt.censusSha256 !== binding.censusSha256 || receipt.image !== image) {
    throw new Error('Prior pairs must use the same catalogue, census and worker image.');
  }
  for (const row of missing) {
    if (!/^v2-catalogue-mask-\d+$/.test(row.id)) throw new Error('Invalid catalogue development case id.');
    const bytes = await jsonBytes(join(prior, `${row.id}.json`)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!bytes) continue;
    const saved = JSON.parse(bytes.toString('utf8')) as { beforeRgbaSha256?: string; afterRgbaSha256?: string;
      railExtrusion?: { crossingsFound: number } };
    if (saved.beforeRgbaSha256 && saved.afterRgbaSha256 && saved.railExtrusion?.crossingsFound === row.crossingsFound) {
      completed.add(row.id);
    }
  }
}
const selected = missing.filter(row => !completed.has(row.id));
await mkdir(out);
const write = (name: string, data: unknown) => writeFile(join(out, name), JSON.stringify(data) + '\n', { flag: 'wx' });
await write('inputs.json', { ...binding, workers, minutes, retained: completed.size, ids: selected.map(row => row.id) });

let next = 0, finished = 0;
const writePng = async (id: string, side: string, raster: NonNullable<Awaited<ReturnType<typeof runCatalogueRemoval>>['result']>) => {
  await writePngRgba(await developmentPath(join(out, `${id}-${side}.png`), true), raster);
  return digest(raster.data);
};

async function replay() {
  const sandbox = startCatalogueWorker(image);
  try {
    while (next < selected.length && performance.now() < cutoff) {
      const row = selected[next++]!;
      const caseRow = cases.get(row.id);
      if (!caseRow?.case || caseRow.sha !== row.sourceSha256 || !/^v2-catalogue-mask-\d+$/.test(row.id)) {
        throw new Error('Invalid source binding in the census.');
      }
      const directory = await developmentPath(join(batch, 'cases', row.id));
      const source = await developmentPath(join(directory, 'source.png'));
      const mask = await developmentPath(join(directory, 'cohort-mask.png'));
      if (digest(await readFile(source)) !== row.sourcePngSha256 || digest(await readFile(mask)) !== row.maskSha256) {
        throw new Error(`Input bytes changed for ${row.id}.`);
      }
      const ground = await groundCatalogueRemoval(caseRow.case, directory, source);
      const support = unpackCohortSupport(await readImageRgba(mask));
      const attempt = await runCatalogueRemoval(caseRow.case, directory, sandbox.worker, ground, support,
        AbortSignal.timeout(300_000), { railExtrusion: true });
      sandbox.assertHealthy();
      const { stats, reference, result } = attempt;
      if (stats.railExtrusion && stats.railExtrusion.crossingsFound !== row.crossingsFound) {
        throw new Error(`Census and worker pipeline disagreed on the witness count for ${row.id}.`);
      }
      const beforeRgbaSha256 = reference && await writePng(row.id, 'before', reference);
      const afterRgbaSha256 = result && await writePng(row.id, 'after', result);
      await write(`${row.id}.json`, { id: row.id, originalRoute: row.route, beforeRgbaSha256, afterRgbaSha256, ...stats });
      finished++;
      console.log(`Fresh control ${finished}/${selected.length} ${row.id} ${stats.route ?? 'withheld'} ${stats.railExtrusion?.crossingsExtruded ?? 0} extruded.`);
    }
    return sandbox.maxPackedCharacters();
  } finally {
    await sandbox.close();
  }
}

const done = await Promise.allSettled(Array.from({ length: workers }, () => replay()));
const failures = done.filter(result => result.status === 'rejected');
await write('summary.json', { finished, planned: selected.length, wallSeconds: minutes * 60 + (performance.now() - cutoff) / 1000,
  maxPackedCharacters: Math.max(0, ...done.map(result => result.status === 'fulfilled' ? result.value : 0)), failures: failures.length });
for (const failure of failures) console.error(failure.reason);
if (failures.length || finished !== selected.length) process.exitCode = 1;
