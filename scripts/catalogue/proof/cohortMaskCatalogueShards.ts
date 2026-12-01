/** Replay independent rows of one prepared catalogue and verify the partition before validation. */
import { createHash } from 'node:crypto';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import {
  cohortMaskPython, replayCatalogueMaskRows, resolveLocalRemovalWorker, type CatalogueMaskArm, type CatalogueMaskCase,
} from '../cohortMaskIO';

type Results = Awaited<ReturnType<typeof replayCatalogueMaskRows>>['results'];
type Binding = { planSha256: string; imageId: string; compareEdges?: boolean; compareRail?: boolean; reviewSha256?: string };
type Shard = Binding & { maxPackedCharacters: number; retained?: number; results: Results };

const { values } = parseArgs({ options: {
  input: { type: 'string' }, batch: { type: 'string' }, image: { type: 'string' }, arm: { type: 'string' },
  shard: { type: 'string' }, shards: { type: 'string' }, finish: { type: 'boolean' }, resume: { type: 'boolean' },
  'compare-edges': { type: 'boolean' }, 'fixed-review': { type: 'string' }, 'validate-only': { type: 'boolean' },
  'compare-rail': { type: 'boolean' },
} });
const arm = values.arm;
const count = Number(values.shards);
const index = Number(values.shard);
const compareEdges = values['compare-edges'] === true;
const compareRail = values['compare-rail'] === true;
const compare = compareRail ? 'rail' : compareEdges ? 'edges' : undefined;
if (!values.batch || !values.image || !values.input || (arm !== 'main' && arm !== 'cohort')
    || !Number.isSafeInteger(count) || count < 1 || (values.finish && (values.shard !== undefined || values.resume))
    || (values['validate-only'] && !values.finish) || (compare && arm !== 'cohort') || (compareEdges && compareRail)
    || (compareRail && values.finish && !values['validate-only'])
    || (!values.finish && (!Number.isSafeInteger(index) || index < 0 || index >= count))) {
  throw new Error('Supply development input and batch, local image, main or cohort arm, and shard index/count or --finish. Use --resume for a started shard.');
}
const input = await developmentPath(values.input);
const out = await developmentPath(values.batch);
const imageId = await resolveLocalRemovalWorker(values.image);
const planBytes = await readFile(await developmentPath(join(out, 'mask-plan.json')));
const planSha256 = createHash('sha256').update(planBytes).digest('hex');
const { rows } = JSON.parse(planBytes.toString('utf8')) as { rows: (CatalogueMaskCase & { sha: string })[] };
const reviewBytes = values['fixed-review'] && await readFile(await developmentPath(values['fixed-review']));
const reviewSha256 = reviewBytes ? createHash('sha256').update(reviewBytes).digest('hex') : undefined;
const binding = { planSha256, imageId, compareEdges, compareRail, reviewSha256 } satisfies Binding;
const matches = (saved: Binding) => saved.planSha256 === planSha256 && saved.imageId === imageId
  && (saved.compareEdges ?? false) === compareEdges && (saved.compareRail ?? false) === compareRail
  && saved.reviewSha256 === reviewSha256;

async function read<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(await developmentPath(join(out, name)), 'utf8')) as T;
}

async function write(name: string, data: unknown) {
  await writeFile(await developmentPath(join(out, name), true), JSON.stringify(data) + '\n', { flag: 'wx' });
}

async function exists(name: string) {
  return stat(await developmentPath(join(out, name), true))
    .then(value => {
      if (!value.isFile()) throw new Error('Expected a regular catalogue artifact.');
      return true;
    })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
}

const baseline = arm === 'cohort' && !compare
  ? await read<Record<string, { accepted: boolean }>>('main-validation.json') : {};
const selected = rows.filter(row => row.case && (arm === 'main' || (row.cohort && !row.reason && !baseline[row.case.id]?.accepted)));
const ids = selected.map(row => row.case!.id);
if (new Set(ids).size !== ids.length || ids.some(id => !/^v2-catalogue-mask-\d+$/.test(id))) {
  throw new Error('Invalid or duplicate catalogue removal case ID.');
}

if (reviewBytes) {
  const { maskPlanSha256, reviewCases } = JSON.parse(reviewBytes.toString('utf8')) as {
    maskPlanSha256: string; reviewCases: Record<string, { id: string; sourceSha256: string }[]>;
  };
  const fixed = Object.values(reviewCases).flat();
  const byId = new Map(rows.filter(row => row.case).map(row => [row.case!.id, row.sha]));
  if (maskPlanSha256 !== planSha256 || fixed.some(row => byId.get(row.id) !== row.sourceSha256)) {
    throw new Error('The fixed review sample does not match the mask plan.');
  }
  const priority = new Set(fixed.map(row => row.id));
  selected.sort((a, b) => Number(priority.has(b.case!.id)) - Number(priority.has(a.case!.id)));
}

const part = (partIndex: number) => selected.filter((_, ordinal) => ordinal % count === partIndex);
const shardFile = (which: CatalogueMaskArm, partIndex: number) => `${which}-shard-${partIndex}-of-${count}.json`;
if (!values.finish) {
  const start = `${arm}-shard-${index}-of-${count}-start.json`;
  const partRows = part(index);
  const retained: Results = {};
  if (values.resume) {
    const binding = await read<Binding>(start);
    if (!matches(binding)) throw new Error('Catalogue shard inputs changed.');
    for (const row of partRows) {
      const id = row.case!.id;
      const artifact = join('cases', id, `${arm}.png`);
      const reference = join('cases', id, 'cohort-before.png');
      const receipt = join('cases', id, `${arm}-result.json`);
      if (await exists(receipt)) {
        const result = await read<Results[string]>(receipt);
        if (Boolean(result.route) !== await exists(artifact) || (compare && Boolean(result.route) !== await exists(reference))) {
          throw new Error(`Incomplete draft receipt for ${id}.`);
        }
        retained[id] = result;
      } else {
        for (const partial of compare ? [artifact, reference] : [artifact]) {
          if (!(await exists(partial))) continue;
          const interrupted = await developmentPath(join(out, partial.replace(/\.png$/, `-interrupted-${Date.now()}.png`)), true);
          await rename(await developmentPath(join(out, partial)), interrupted);
        }
      }
    }
  } else {
    await write(start, binding);
  }
  const pending = partRows.filter(row => !retained[row.case!.id]);
  const { results, maxPackedCharacters } = await replayCatalogueMaskRows(out, imageId, arm, pending, { compare });
  await write(shardFile(arm, index), {
    ...binding, maxPackedCharacters, retained: Object.keys(retained).length, results: { ...retained, ...results },
  } satisfies Shard);
  console.log(`${arm} shard ${index}: ${Object.keys(retained).length} retained, ${Object.keys(results).length} new cases.`);
} else {
  const results: Results = {};
  let maxPackedCharacters = 0;
  let retained = 0;
  for (let partIndex = 0; partIndex < count; partIndex++) {
    const receipt = await read<Shard>(shardFile(arm, partIndex));
    const expected = part(partIndex).map(row => row.case!.id);
    const actual = Object.keys(receipt.results);
    if (!matches(receipt) || actual.length !== expected.length
        || actual.some(id => !expected.includes(id))) {
      throw new Error(`Missing or mismatched ${arm} cases in shard ${partIndex}.`);
    }
    Object.assign(results, receipt.results);
    maxPackedCharacters = Math.max(maxPackedCharacters, receipt.maxPackedCharacters);
    retained += receipt.retained ?? 0;
  }
  await write(`${arm}-engine.json`, results);
  const args = ['--input', input, '--out', out];
  await cohortMaskPython(['validate', ...args, '--arm', arm]);
  if (compare) {
    const controls = compareRail ? Object.fromEntries(Object.entries(results).map(([id, stats]) => [id, {
      ...stats, hardChecks: stats.railExtrusion?.controlPassed ?? stats.hardChecks,
      route: stats.railExtrusion ? stats.railExtrusion.controlRoute : stats.route,
    }])) : results;
    await write('cohort-before-engine.json', controls);
    await cohortMaskPython(['validate', ...args, '--arm', 'cohort-before']);
  }
  if (values['validate-only']) {
    await write(`${arm}-worker.json`, { imageId, maxPackedCharacters, retained });
  } else if (arm === 'cohort') {
    const ordinary = await read<{ maxPackedCharacters: number; retained: number }>('main-worker.json');
    await write('engine-worker.json', {
      imageId, maxPackedCharacters: Math.max(ordinary.maxPackedCharacters, maxPackedCharacters),
      rowsWithoutPackingMeasurement: ordinary.retained + retained,
    });
    console.log(await cohortMaskPython(['publish', ...args]));
  } else {
    await write('main-worker.json', { imageId, maxPackedCharacters, retained });
  }
}
