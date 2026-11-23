import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { JudgeInput } from './judge';
import { readImageRgba } from './imageIo';
import { scoreEvalMeasures } from './measures';
import { evalTaskSplit } from './taskSets';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskDefinition, type EvalTaskRunRecord } from './types';

export const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export interface CalibrationOutput {
  readonly id: string;
  readonly archive: number;
  readonly runKey: string;
  readonly task: EvalTaskDefinition;
  readonly ready: boolean;
  readonly savedPass: boolean | null;
  readonly savedTonePass: boolean | null;
  readonly pixels: string;
  readonly assets: Readonly<{ source: Asset; result: Asset; original?: Asset }>;
  readonly scoreEvidence?: Pick<EvalTaskRunRecord, 'measures' | 'outsideChange' | 'modelRefusal'>;
}

interface Asset {
  readonly path: string;
  readonly sha256: string;
}

export interface ArchiveCoverage {
  readonly receipts: number;
  readonly outputs: number;
}

export function calibrationCorpusReceipt(outputs: readonly CalibrationOutput[], coverage: readonly ArchiveCoverage[]) {
  return { coverage, outputs: outputs.map(({ id, runKey, task, pixels, archive, ready, savedPass }) => ({
    id, runKey, task: digest(JSON.stringify(task)), pixels, archive, ready, savedPass,
  })) };
}

export function assertDevPath(path: string): void {
  if (resolve(path).split(sep).some(segment => /^held[-_]?out$/i.test(segment))) throw new Error('Calibration requires DEV paths.');
}

async function regularFile(path: string, directory: string): Promise<string> {
  assertDevPath(path);
  const actual = await realpath(path);
  assertDevPath(actual);
  const child = relative(directory, actual);
  if (actual !== path || !child || child === '..' || child.startsWith(`..${sep}`) || !(await lstat(actual)).isFile()) {
    throw new Error('Expected an ordinary file inside the DEV report.');
  }
  return actual;
}

async function asset(path: string, directory: string): Promise<Asset> {
  const actual = await regularFile(path, directory);
  return { path: actual, sha256: digest(await readFile(actual)) };
}

export function findDevTask(file: string, tasks: ReadonlyMap<string, EvalTaskDefinition>): EvalTaskDefinition | undefined {
  const match = /^([a-z0-9-]+)(?:__r[1-3])?(?:__p[0-9]{2})?\.json$/i.exec(file);
  if (!match?.[1]) return undefined;
  const task = tasks.get(match[1]);
  return task && evalTaskSplit(task) === 'dev' ? task : undefined;
}

async function loadOutput(record: EvalTaskRunRecord, directory: string, archive: number, task: EvalTaskDefinition): Promise<CalibrationOutput> {
  const expected = `runs/${record.runKey}`;
  if (record.sourceFile !== `${expected}/source.png` || record.resultFile !== `${expected}/result.png`
    || (task.followup ? record.followup?.originalFile !== `${expected}/original.png` : Boolean(record.followup))) {
    throw new Error(`Invalid image receipt for ${record.runKey}.`);
  }
  const [source, result, original] = await Promise.all([
    asset(join(directory, record.sourceFile), directory),
    asset(join(directory, record.resultFile), directory),
    record.followup ? asset(join(directory, record.followup.originalFile), directory) : undefined,
  ]);
  const pixels = digest(JSON.stringify([task.id, source.sha256, result.sha256, original?.sha256]));
  const judge = record.judge?.error === null ? record.judge : null;
  return {
    id: digest(JSON.stringify([archive, record.runKey, pixels])).slice(0, 24), archive, pixels, runKey: record.runKey, task,
    assets: { source, result, ...(original ? { original } : {}) },
    scoreEvidence: { measures: record.measures, outsideChange: record.outsideChange, modelRefusal: record.modelRefusal },
    ready: record.finalPhase === 'ready', savedPass: judge?.overallPass ?? null,
    savedTonePass: task.id === 'E10-brighten-dark-blue' ? judge?.checks.find(check => check.id === 'check-1')?.pass ?? null : null,
  };
}

export async function loadDevOutputs(roots: readonly string[], tasksFile: string) {
  assertDevPath(tasksFile);
  const selection = await loadEvalTaskSelection(tasksFile, EVAL_TASK_SETS, 'dev');
  const tasks = new Map(selection.tasks.map(task => [task.id, task]));
  const outputs: CalibrationOutput[] = [];
  const coverage: ArchiveCoverage[] = [];
  for (const [archive, root] of roots.entries()) {
    assertDevPath(root);
    const directory = await realpath(root);
    assertDevPath(directory);
    const runs = join(directory, 'runs');
    if ((await realpath(runs)) !== runs) throw new Error('Expected an ordinary runs directory inside the DEV report.');
    const files = (await readdir(runs, { withFileTypes: true })).filter(entry => entry.isFile())
      .sort((a, b) => a.name.localeCompare(b.name));
    let receipts = 0;
    const before = outputs.length;
    for (const file of files) {
      const task = findDevTask(file.name, tasks);
      if (!task) continue;
      const receipt = await regularFile(join(runs, file.name), directory);
      const raw: unknown = JSON.parse(await readFile(receipt, 'utf8'));
      if (!isRecord(raw) || raw.schemaVersion !== 1 || raw.taskId !== task.id || raw.runKey !== file.name.slice(0, -5)
        || raw.prompt !== task.prompt || raw.category !== task.category) throw new Error(`DEV receipt differs from task manifest: ${file.name}.`);
      const record = raw as unknown as EvalTaskRunRecord;
      receipts++;
      if (!record.dryRun && record.resultFile !== null) outputs.push(await loadOutput(record, directory, archive, task));
    }
    coverage.push({ receipts, outputs: outputs.length - before });
  }
  if (!outputs.length) throw new Error('No saved DEV outputs found.');
  return { outputs, coverage };
}

export async function loadJudgeInput(output: CalibrationOutput): Promise<JudgeInput> {
  const load = (input: Asset) => readImageRgba(input.path, input.sha256);
  const [source, result, original] = await Promise.all([
    load(output.assets.source), load(output.assets.result), output.assets.original ? load(output.assets.original) : undefined,
  ]);
  return { task: output.task, runKey: output.id, source, result, ...(original ? { original } : {}) };
}

export async function describeTone(output: CalibrationOutput) {
  if (output.task.id !== 'E10-brighten-dark-blue') return null;
  const { task, source, result } = await loadJudgeInput(output);
  const before = scoreEvalMeasures(task, source, source, null).find(measure => measure.kind === 'tone');
  const after = scoreEvalMeasures(task, source, result, null).find(measure => measure.kind === 'tone');
  const sourceCode = before?.details?.code;
  const resultCode = after?.details?.code;
  const target = after?.details?.target;
  if (!after || after.value === null || sourceCode === undefined || resultCode === undefined || target === undefined) return null;
  const label = after.value <= after.full ? 'pass' : after.value >= after.zero ? 'fail' : 'uncertain';
  return { label, sourceCode, resultCode, target, full: after.full, zero: after.zero, error: after.value } as const;
}
