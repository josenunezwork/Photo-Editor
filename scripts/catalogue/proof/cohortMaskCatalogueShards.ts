/** Replay independent rows of one prepared catalogue and verify the partition before validation. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import {
  cohortMaskPython, replayCatalogueMaskRows, resolveLocalRemovalWorker, type CatalogueMaskArm, type CatalogueMaskCase,
} from '../cohortMaskIO';

type Results = Awaited<ReturnType<typeof replayCatalogueMaskRows>>['results'];
type Shard = { planSha256: string; imageId: string; maxPackedCharacters: number; results: Results };

const { values } = parseArgs({ options: {
  input: { type: 'string' }, batch: { type: 'string' }, image: { type: 'string' }, arm: { type: 'string' },
  shard: { type: 'string' }, shards: { type: 'string' }, finish: { type: 'boolean' },
} });
const arm = values.arm;
const count = Number(values.shards);
const index = Number(values.shard);
if (!values.batch || !values.image || !values.input || (arm !== 'main' && arm !== 'cohort')
    || !Number.isSafeInteger(count) || count < 1 || (values.finish && values.shard !== undefined)
    || (!values.finish && (!Number.isSafeInteger(index) || index < 0 || index >= count))) {
  throw new Error('Supply development input and batch, local image, main or cohort arm, and shard index/count or --finish.');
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

const baseline = arm === 'cohort' ? await read<Record<string, { accepted: boolean }>>('main-validation.json') : {};
const selected = rows.filter(row => row.case && (arm === 'main' || (row.cohort && !row.reason && !baseline[row.case.id]?.accepted)));
const ids = selected.map(row => row.case!.id);
if (new Set(ids).size !== ids.length || ids.some(id => !/^v2-catalogue-mask-\d+$/.test(id))) {
  throw new Error('Invalid or duplicate catalogue removal case ID.');
}

const part = (partIndex: number) => selected.filter((_, ordinal) => ordinal % count === partIndex);
const shardFile = (which: CatalogueMaskArm, partIndex: number) => `${which}-shard-${partIndex}-of-${count}.json`;
if (!values.finish) {
  const { results, maxPackedCharacters } = await replayCatalogueMaskRows(out, imageId, arm, part(index));
  await write(shardFile(arm, index), { planSha256, imageId, maxPackedCharacters, results } satisfies Shard);
  console.log(`${arm} shard ${index}: ${Object.keys(results).length} cases.`);
} else {
  const results: Results = {};
  let maxPackedCharacters = 0;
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
  }
  await write(`${arm}-engine.json`, results);
  const args = ['--input', input, '--out', out];
  await cohortMaskPython(['validate', ...args, '--arm', arm]);
  if (arm === 'cohort') {
    const ordinary = await read<{ maxPackedCharacters: number }>('main-worker.json');
    await write('engine-worker.json', { imageId, maxPackedCharacters: Math.max(ordinary.maxPackedCharacters, maxPackedCharacters) });
    console.log(await cohortMaskPython(['publish', ...args]));
  } else {
    await write('main-worker.json', { imageId, maxPackedCharacters });
  }
}
