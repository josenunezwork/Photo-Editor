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
type Binding = { planSha256: string; imageId: string };
type Shard = Binding & { maxPackedCharacters: number; retained?: number; results: Results };

const { values } = parseArgs({ options: {
  input: { type: 'string' }, batch: { type: 'string' }, image: { type: 'string' }, arm: { type: 'string' },
  shard: { type: 'string' }, shards: { type: 'string' }, finish: { type: 'boolean' }, resume: { type: 'boolean' },
} });
const arm = values.arm;
const count = Number(values.shards);
const index = Number(values.shard);
if (!values.batch || !values.image || !values.input || (arm !== 'main' && arm !== 'cohort')
    || !Number.isSafeInteger(count) || count < 1 || (values.finish && (values.shard !== undefined || values.resume))
    || (!values.finish && (!Number.isSafeInteger(index) || index < 0 || index >= count))) {
  throw new Error('Supply development input and batch, local image, main or cohort arm, and shard index/count or --finish. Use --resume for a started shard.');
}
const input = await developmentPath(values.input);
const out = await developmentPath(values.batch);
const imageId = await resolveLocalRemovalWorker(values.image);
const planBytes = await readFile(await developmentPath(join(out, 'mask-plan.json')));
const planSha256 = createHash('sha256').update(planBytes).digest('hex');
const { rows } = JSON.parse(planBytes.toString('utf8')) as { rows: CatalogueMaskCase[] };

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

const baseline = arm === 'cohort' ? await read<Record<string, { accepted: boolean }>>('main-validation.json') : {};
const selected = rows.filter(row => row.case && (arm === 'main' || (row.cohort && !row.reason && !baseline[row.case.id]?.accepted)));
const ids = selected.map(row => row.case!.id);
if (new Set(ids).size !== ids.length || ids.some(id => !/^v2-catalogue-mask-\d+$/.test(id))) {
  throw new Error('Invalid or duplicate catalogue removal case ID.');
}

const part = (partIndex: number) => selected.filter((_, ordinal) => ordinal % count === partIndex);
const shardFile = (which: CatalogueMaskArm, partIndex: number) => `${which}-shard-${partIndex}-of-${count}.json`;
if (!values.finish) {
  const start = `${arm}-shard-${index}-of-${count}-start.json`;
  const partRows = part(index);
  const retained: Results = {};
  if (values.resume) {
    const binding = await read<Binding>(start);
    if (binding.planSha256 !== planSha256 || binding.imageId !== imageId) throw new Error('Catalogue shard inputs changed.');
    for (const row of partRows) {
      const id = row.case!.id;
      const artifact = join('cases', id, `${arm}.png`);
      const receipt = join('cases', id, `${arm}-result.json`);
      if (await exists(receipt)) {
        const result = await read<Results[string]>(receipt);
        if (Boolean(result.route) !== await exists(artifact)) throw new Error(`Incomplete draft receipt for ${id}.`);
        retained[id] = result;
      } else if (await exists(artifact)) {
        const interrupted = await developmentPath(join(out, 'cases', id, `${arm}-interrupted-${Date.now()}.png`), true);
        await rename(await developmentPath(join(out, artifact)), interrupted);
      }
    }
  } else {
    await write(start, { planSha256, imageId } satisfies Binding);
  }
  const pending = partRows.filter(row => !retained[row.case!.id]);
  const { results, maxPackedCharacters } = await replayCatalogueMaskRows(out, imageId, arm, pending);
  await write(shardFile(arm, index), {
    planSha256, imageId, maxPackedCharacters, retained: Object.keys(retained).length, results: { ...retained, ...results },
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
    if (receipt.planSha256 !== planSha256 || receipt.imageId !== imageId || actual.length !== expected.length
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
  if (arm === 'cohort') {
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
