/** Apply the catalogue continuation to captured winners on their original grid. */
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { outsideWrites } from '../../engine-eval/removalMaskAtlas';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { continueCatalogueEdges } from '../catalogueEdgeContinuation';
import { unpackCohortSupport, type runCatalogueRemoval } from '../cohortMaskEngine';
import { cohortMaskPython } from '../cohortMaskIO';

type Stats = Awaited<ReturnType<typeof runCatalogueRemoval>>['stats'];
type Row = { case?: { id: string }; sha: string };

const { values } = parseArgs({ options: {
  reference: { type: 'string' }, out: { type: 'string' }, fixed: { type: 'string' },
  input: { type: 'string' }, partial: { type: 'boolean' },
} });
if (!values.reference || !values.out || !values.fixed || !values.input) {
  throw new Error('Supply the frozen development pair, output, fixed review plan and source folder.');
}
const reference = await developmentPath(values.reference);
const out = await developmentPath(values.out, true);
const input = await developmentPath(values.input);
const planPath = await developmentPath(join(reference, 'mask-plan.json'));
const planBytes = await readFile(planPath);
const plan = JSON.parse(planBytes.toString('utf8')) as {
  rows: Row[]; cohorts: Record<string, { coverage: string; coverageSha256: string }>;
};
const fixed = JSON.parse(await readFile(await developmentPath(values.fixed), 'utf8')) as {
  maskPlanSha256: string; reviewCases: Record<string, { id: string; sourceSha256: string }[]>;
};
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const rows = plan.rows.filter((row): row is Row & { case: { id: string } } => !!row.case);
const data = new Map(rows.map(row => [row.case.id, row.sha]));
const reviewRows = Object.values(fixed.reviewCases).flat();
if (digest(planBytes) !== fixed.maskPlanSha256 || rows.length !== 275 || data.size !== rows.length
  || reviewRows.length !== 48 || reviewRows.some(row => data.get(row.id) !== row.sourceSha256)) {
  throw new Error('The reference and review plan must share the frozen development cohort.');
}

await mkdir(out);
for (const name of ['cases', 'estimates']) await mkdir(await developmentPath(join(out, name), true));
await copyFile(planPath, await developmentPath(join(out, 'mask-plan.json'), true));
for (const { coverage, coverageSha256 } of Object.values(plan.cohorts)) {
  if (!/^[\w.-]+\.png$/.test(coverage)) throw new Error('Expected an explicit cohort coverage file.');
  const source = await developmentPath(join(reference, 'estimates', coverage));
  if (digest(await readFile(source)) !== coverageSha256) throw new Error('The cohort coverage has changed.');
  await link(source, await developmentPath(join(out, 'estimates', coverage), true));
}

const receipts: Record<string, Stats> = {};
for (const { case: { id } } of rows) {
  if (!/^v2-catalogue-mask-\d+$/.test(id)) throw new Error('Invalid catalogue development case ID.');
  const folder = await developmentPath(join(reference, 'cases', id));
  const receipt = await developmentPath(join(folder, 'cohort-result.json'), !!values.partial);
  const raw = await readFile(receipt, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (values.partial && error.code === 'ENOENT') return null;
    throw error;
  });
  if (raw === null) {
    // Make the prepared case path available to the fixed review even before its replay.
    await mkdir(await developmentPath(join(out, 'cases', id), true));
    continue;
  }
  const stats = JSON.parse(raw) as Stats;
  const destination = await developmentPath(join(out, 'cases', id), true);
  await mkdir(destination);
  const file = (name: string) => developmentPath(join(folder, name));
  const save = (name: string) => developmentPath(join(destination, name), true);
  for (const name of ['source.png', 'cohort-mask.png']) await link(await file(name), await save(name));
  let edgeContinuation: Stats['edgeContinuation'];
  if (stats.route) {
    const kept = await file('cohort-before.png');
    await link(kept, await save('cohort-before.png'));
    const output = await save('cohort.png');
    if (stats.hardChecks && stats.route === 'op:remove-mark') {
      if (stats.nativeReplays !== 0) throw new Error('Native-grid examples must run the full paired text replay.');
      const [source, draft, packed] = await Promise.all([
        readImageRgba(await file('source.png')), readImageRgba(kept), readImageRgba(await file('cohort-mask.png')),
      ]);
      const { mask, protectedPixels } = unpackCohortSupport(packed);
      const limit = mask.map((value, i) => protectedPixels?.[i] ? 0 : value);
      const start = performance.now();
      const { raster, ...metrics } = continueCatalogueEdges(source, draft, limit, protectedPixels);
      if (outsideWrites(draft, raster, limit) || outsideWrites(source, raster, limit)) {
        throw new Error('Edge continuation wrote outside the captured cohort mask.');
      }
      edgeContinuation = { preview: metrics, native: metrics, seconds: (performance.now() - start) / 1000 };
      if (metrics.changed) await writePngRgba(output, raster);
      else await link(kept, output);
    } else {
      await link(kept, output);
    }
  }
  const final = { ...stats, edgeContinuation };
  receipts[id] = final;
  await writeFile(await save('cohort-result.json'), JSON.stringify(final) + '\n', { flag: 'wx' });
}
for (const arm of ['cohort-before', 'cohort'] as const) {
  await writeFile(await developmentPath(join(out, `${arm}-engine.json`), true), JSON.stringify(receipts) + '\n', { flag: 'wx' });
  await cohortMaskPython(['validate', '--input', input, '--out', out, '--arm', arm]);
}
console.log(`Validated ${Object.keys(receipts).length}/${rows.length} paired catalogue fills.`);
