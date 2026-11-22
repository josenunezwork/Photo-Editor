import { randomBytes } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import {
  assertDevPath, calibrationCorpusReceipt, describeTone, digest, loadDevOutputs, loadJudgeInput,
  type ArchiveCoverage, type CalibrationOutput,
} from './calibrationData';
import { parseCalibrationChecks } from './calibrationJudge';
import { prepareJudgeEvidence, type JudgeInput } from './judge';
import { assertExternalKey, LABEL_ITEM_ID, LABEL_REPLAY_FAMILIES, LABELS_DIR, type LabelKeyItem, type LabelPackKey } from './labelInterchange';
import { checkType, indexVotes, majoritiesFor, selectLabelPack } from './labelPack';
import type { CalibrationVote } from './rejudge';

const INSTRUCTIONS = `# Blind photo labels

Open each item’s item.json. Use its request and inspect every PNG listed there, including native crop pairs. The captions identify the photos and areas. Use the native dimensions in item.json for checks about size. For corrections, compare the corrected draft with the first draft and use the original photo to check preservation.

Label each check independently. Use **pass** when the full check is visibly met, **fail** when the evidence contradicts it, and **uncertain** when the supplied evidence cannot resolve it. For preservation checks, inspect for collateral edits, blur, smears, and invented details. A defect in a native crop can contradict a check even if the whole photo looks fine. Give one short reason tied to the visible evidence for each answer, on one line and at most 500 characters.

Write one strict JSON file at labels/<itemId>.json. Copy the itemId and every check id from that item’s item.json. Include each id exactly once and use only the fields shown below. Complete every item.

\`\`\`json
{
  "itemId": "<itemId>",
  "checks": [
    { "id": "<check id>", "label": "pass", "reason": "The corner is visibly clean." }
  ]
}
\`\`\`
`;

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const randomId = () => randomBytes(16).toString('hex');

function leakPattern(privateStrings: readonly string[]): RegExp {
  const verdicts = 'pass(?:ed)?|fail(?:ed|ure)?|uncertain|contested|verdict|critic|planner';
  const escaped = [...new Set(privateStrings)].filter(Boolean).map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?:^|[^a-z0-9])(?:${[verdicts, ...escaped].join('|')})(?=$|[^a-z0-9])`, 'i');
}

function assertMetadataFreePng(bytes: Uint8Array): void {
  const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Expected PNG judge evidence.');
  // The judge encoder emits exactly these chunks. Keeping the bytes intact preserves its crops and excludes metadata.
  let offset = 8;
  for (const type of ['IHDR', 'IDAT', 'IEND']) {
    if (offset + 12 > png.length || png.toString('ascii', offset + 4, offset + 8) !== type) {
      throw new Error('Unexpected chunk in judge PNG.');
    }
    offset += png.readUInt32BE(offset) + 12;
  }
  if (offset !== png.length) throw new Error('Unexpected bytes after judge PNG.');
}

export function buildBlindItem(input: JudgeInput, itemId: string, privateStrings: readonly string[]) {
  if (!LABEL_ITEM_ID.test(itemId)) throw new Error('Invalid blind item id.');
  const { images } = prepareJudgeEvidence(input, () => `image-${randomId()}.png`);
  images.sort((a, b) => a.name.localeCompare(b.name));
  const itemJson = json({
    itemId,
    request: input.task.prompt,
    ...(input.original && input.task.followup ? { firstRequest: input.task.followup.originalGoal } : {}),
    sourceDimensions: { width: input.source.width, height: input.source.height },
    resultDimensions: { width: input.result.width, height: input.result.height },
    checks: input.task.rubric.map(({ id, check }) => ({ id, question: check })),
    images: images.map(({ name, caption }) => ({ file: name, caption })),
  });
  const forbidden = leakPattern([input.task.id, input.runKey, ...privateStrings]);
  if ([itemId, itemJson, ...images.map(image => image.name)].some(value => forbidden.test(value))) {
    throw new Error('Private evaluation text in blind evidence.');
  }
  for (const { bytes } of images) assertMetadataFreePng(bytes);
  return { itemJson, images };
}

export async function loadLabelReplay(
  replay: string, outputs: readonly CalibrationOutput[], coverage: readonly ArchiveCoverage[],
): Promise<CalibrationVote[]> {
  assertDevPath(replay);
  const path = await realpath(replay);
  assertDevPath(path);
  const corpus: unknown = JSON.parse(await readFile(join(path, 'corpus.json'), 'utf8'));
  if (!isDeepStrictEqual(corpus, calibrationCorpusReceipt(outputs, coverage))) {
    throw new Error('DEV archives and task manifest differ from the replay corpus.');
  }
  const byOutput = new Map(outputs.map(output => [output.id, output]));
  const votes = await Promise.all(LABEL_REPLAY_FAMILIES.map(async family => {
    const raw = await readFile(join(path, `${family}.jsonl`), 'utf8');
    return raw.split(/\r?\n/).filter(line => line.trim()).flatMap((line): CalibrationVote[] => {
      const row: unknown = JSON.parse(line);
      if (!isRecord(row) || row.family !== family || typeof row.outputId !== 'string' || !byOutput.has(row.outputId)
        || (row.phase !== 'rejudge' && row.phase !== 'label')) throw new Error(`Invalid ${family} replay receipt.`);
      if (row.phase === 'label' || typeof row.error === 'string') return [];
      const { repeat, durationMs, outputId } = row;
      if ((repeat !== 1 && repeat !== 2 && repeat !== 3) || typeof durationMs !== 'number' || !Number.isFinite(durationMs)
        || durationMs < 0 || row.error !== null) throw new Error(`Invalid ${family} replay receipt.`);
      const checks = parseCalibrationChecks(JSON.stringify({ checks: row.checks }), byOutput.get(outputId)!.task.rubric.map(check => check.id));
      return [{ family, outputId, phase: 'rejudge', repeat, durationMs, checks, error: null }];
    });
  }));
  const all = votes.flat();
  indexVotes(all);
  if (votes.some(series => series.length !== 3 * outputs.length)) throw new Error('Both replay families require all three votes for every DEV output.');
  return all;
}

interface ExportOptions {
  readonly archives: readonly string[];
  readonly replay: string;
  readonly pack: string;
  readonly key: string;
}

export async function exportLabelPack(options: ExportOptions): Promise<LabelPackKey> {
  const packPath = resolve(options.pack);
  const keyPath = resolve(options.key);
  assertExternalKey(packPath, keyPath);
  const pack = join(await realpath(dirname(packPath)), basename(packPath));
  const keyFile = join(await realpath(dirname(keyPath)), basename(keyPath));
  assertExternalKey(pack, keyFile);
  await lstat(pack).then(() => {
    throw new Error('The blind pack destination already exists.');
  }, (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });

  const { outputs, coverage } = await loadDevOutputs(options.archives, 'scripts/engine-eval/tasks.json');
  const votes = await loadLabelReplay(options.replay, outputs, coverage);
  const voteIndex = indexVotes(votes);
  const tone = new Map<string, Awaited<ReturnType<typeof describeTone>>>();
  for (const output of outputs) {
    const reading = await describeTone(output);
    if (reading) tone.set(output.id, reading);
  }
  const selected = selectLabelPack(outputs, votes, tone, 60, LABEL_REPLAY_FAMILIES);
  if (!selected.length) throw new Error('No eligible blind items.');
  const privateStrings = [
    ...options.archives.map(path => basename(resolve(path))),
    ...outputs.flatMap(output => [output.id, output.task.id, output.runKey]),
  ];
  const stage = await mkdtemp(join(dirname(pack), '.blind-label-'));
  let ownsKey = false;
  try {
    await writeFile(join(stage, 'INSTRUCTIONS.md'), INSTRUCTIONS, { mode: 0o600 });
    await mkdir(join(stage, LABELS_DIR), { mode: 0o700 });
    const items: LabelKeyItem[] = [];
    for (const { output, stratum } of selected) {
      const itemId = randomId();
      const input = await loadJudgeInput(output);
      const { itemJson, images } = buildBlindItem(input, itemId, privateStrings);
      const folder = join(stage, itemId);
      await mkdir(folder, { mode: 0o700 });
      await Promise.all([
        writeFile(join(folder, 'item.json'), itemJson, { mode: 0o600 }),
        ...images.map(image => writeFile(join(folder, image.name), image.bytes, { flag: 'wx', mode: 0o600 })),
      ]);
      const checks = output.task.rubric.map(({ id }) => {
        const [sol, gemini] = majoritiesFor(voteIndex, output, id, LABEL_REPLAY_FAMILIES);
        if (!sol || !gemini) throw new Error('Missing replay majority.');
        return { id, type: checkType(output.task, id), sol, gemini };
      });
      items.push({ itemId, outputId: output.id, archive: output.archive, runKey: output.runKey, stratum,
        itemSha256: digest(itemJson), checks, tone: tone.get(output.id) ?? null });
    }
    const key: LabelPackKey = { version: 1, items };
    const handle = await open(keyFile, 'wx', 0o600);
    ownsKey = true;
    try {
      await handle.writeFile(json(key));
    } finally {
      await handle.close();
    }
    await rename(stage, pack);
    return key;
  } catch (error) {
    if (ownsKey) await unlink(keyFile);
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, replay: { type: 'string' }, out: { type: 'string' }, key: { type: 'string' },
  } });
  if (!values.archive?.length || !values.replay || !values.out || !values.key) {
    throw new Error('Usage: npx vite-node --script scripts/engine-eval/labelExport.ts --archive <DEV report> [--archive …] --replay <replay directory> --out <blind pack> --key <private key file>');
  }
  const { items } = await exportLabelPack({ archives: values.archive, replay: values.replay, pack: values.out, key: values.key });
  console.log(`Exported ${items.length} blind items with ${items.reduce((count, item) => count + item.checks.length, 0)} checks to ${resolve(values.out)}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
