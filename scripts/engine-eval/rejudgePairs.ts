import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import { assertDevPath, digest } from './calibrationData';
import { calibrationEvidence, openCalibrationJudge, parseCalibrationChecks, type CalibrationJudge } from './calibrationJudge';
import { readImageRgba } from './imageIo';
import type { JudgeInput } from './judge';
import { judgePairwise, preparePairwise } from './pairwiseJudge';
import { loadRemovalRouteTasks } from './removalTasks';
import { evalTaskSplit } from './taskSets';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalBox, type EvalTaskDefinition, type EvalTaskRunRecord, type JudgeResult, type RecordedModelUsage } from './types';
import { isEntryModule } from '../lib/isEntryModule';

const RUN_KEY = /^[a-z0-9-]+(?:__r[1-9][0-9]*)?(?:__p[0-9]{2})?$/i;
const CASE_ID = /^[a-z0-9][a-z0-9_-]*$/i;

interface PairSpec {
  id: string;
  left: string;
  right: string;
  leftKey: string;
  rightKey: string;
  repeats: number;
  overviewControl: boolean;
  focus?: EvalBox;
}

export function parsePairSpecs(raw: unknown): PairSpec[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error('Expected a nonempty list of pairs.');
  const ids = new Set<string>();
  return raw.map(value => {
    if (!isRecord(value) || typeof value.id !== 'string' || !CASE_ID.test(value.id) || ids.has(value.id)
      || typeof value.left !== 'string' || !value.left || typeof value.right !== 'string' || !value.right
      || typeof value.leftKey !== 'string' || !RUN_KEY.test(value.leftKey)
      || typeof value.rightKey !== 'string' || !RUN_KEY.test(value.rightKey)
      || (value.repeats !== undefined && value.repeats !== 1 && value.repeats !== 2 && value.repeats !== 3)
      || (value.overviewControl !== undefined && typeof value.overviewControl !== 'boolean')) throw new Error('Invalid pair specification.');
    const { focus } = value;
    if (focus !== undefined && (!isRecord(focus) || !['x', 'y', 'width', 'height'].every(key => {
      const n = focus[key];
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= (key === 'x' || key === 'y' ? 0 : 1);
    }))) throw new Error('Invalid pair focus box.');
    ids.add(value.id);
    return {
      id: value.id, left: value.left, right: value.right, leftKey: value.leftKey, rightKey: value.rightKey,
      repeats: value.repeats ?? 3, overviewControl: value.overviewControl ?? false,
      ...(focus ? { focus: focus as unknown as EvalBox } : {}),
    };
  });
}

async function archiveFile(root: string, file: string) {
  const path = join(root, file);
  assertDevPath(path);
  if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw new Error('Expected a regular archive file without symlinks.');
  return path;
}

async function readDraft(archive: string, key: string, tasks: ReadonlyMap<string, EvalTaskDefinition>) {
  assertDevPath(archive);
  const root = await realpath(archive);
  assertDevPath(root);
  const raw: unknown = JSON.parse(await readFile(await archiveFile(root, `runs/${key}.json`), 'utf8'));
  if (!isRecord(raw) || typeof raw.taskId !== 'string') throw new Error(`Invalid receipt for ${key}.`);
  const task = tasks.get(raw.taskId);
  const prefix = `runs/${key}`;
  if (!task || evalTaskSplit(task) !== 'dev' || raw.schemaVersion !== 1 || raw.runKey !== key || raw.prompt !== task.prompt
    || raw.category !== task.category || raw.dryRun !== false || raw.sourceFile !== `${prefix}/source.png`
    || raw.resultFile !== `${prefix}/result.png` || (task.followup
      ? !isRecord(raw.followup) || raw.followup.originalFile !== `${prefix}/original.png`
      : raw.followup != null)) throw new Error(`Expected a delivered DEV receipt matching the task manifest for ${key}.`);
  const asset = async (name: string) => {
    const path = await archiveFile(root, `${prefix}/${name}.png`);
    const sha256 = digest(await readFile(path));
    return { path, sha256 };
  };
  const [source, result, original] = await Promise.all([
    asset('source'), asset('result'), task.followup ? asset('original') : undefined,
  ]);
  return { source, result, original, task, judge: (raw as unknown as EvalTaskRunRecord).judge };
}

export function archivedRubric(task: EvalTaskDefinition, judge: JudgeResult | null) {
  if (!judge || judge.error !== null) return null;
  const checks = task.rubric.map(({ id }) => judge.checks.find(check => check.id === id)?.pass);
  if (checks.some(check => typeof check !== 'boolean')) return null;
  return { model: judge.model, passed: checks.filter(Boolean).length, total: checks.length, checks };
}

export function rubricPreference(left: { passed: number } | null, right: { passed: number } | null) {
  if (!left || !right) return null;
  return left.passed === right.passed ? 'tie' : left.passed > right.passed ? 'left' : 'right';
}

export async function freshRubric(judge: CalibrationJudge, evidence: ReturnType<typeof calibrationEvidence>,
  ids: readonly string[], signal: AbortSignal) {
  const start = performance.now();
  let usage: RecordedModelUsage | null = null;
  try {
    const checks = parseCalibrationChecks(await judge.dispatch(evidence, signal, value => { usage = value; }), ids);
    return { passed: checks.filter(check => check.label === 'pass').length, checks,
      durationMs: Math.round(performance.now() - start), usage, error: null };
  } catch (cause) {
    signal.throwIfAborted();
    return { passed: null, checks: null, durationMs: Math.round(performance.now() - start), usage,
      error: cause instanceof SyntaxError ? 'Invalid rubric JSON.' : cause instanceof Error ? cause.message : 'Rubric call failed.' };
  }
}

const load = (asset: { path: string; sha256: string }) => readImageRgba(asset.path, asset.sha256);

async function prepareTrial(spec: PairSpec, tasks: ReadonlyMap<string, EvalTaskDefinition>) {
  const left = await readDraft(spec.left, spec.leftKey, tasks);
  const right = await readDraft(spec.right, spec.rightKey, tasks);
  if (left.task.id !== right.task.id || left.source.sha256 !== right.source.sha256
    || left.original?.sha256 !== right.original?.sha256) throw new Error(`Different requests or source PNGs for ${spec.id}.`);
  return { spec, left, right, binding: {
    spec, task: digest(JSON.stringify(left.task)), source: left.source.sha256,
    original: left.original?.sha256 ?? null, left: left.result.sha256, right: right.result.sha256,
    archived: { left: archivedRubric(left.task, left.judge), right: archivedRubric(right.task, right.judge) },
  } };
}

async function runTrial(trial: Awaited<ReturnType<typeof prepareTrial>>, judge: CalibrationJudge | undefined,
  out: string, freshAbsolute: boolean, signal: AbortSignal) {
  const { spec, left, right, binding } = trial;
  const { task } = left;
  const [source, leftImage, rightImage, original] = await Promise.all([
    load(left.source), load(left.result), load(right.result), left.original && load(left.original),
  ]);
  const started = performance.now();
  const request = task.followup ? `First request: ${task.followup.originalGoal}\nCorrection: ${task.prompt}` : task.prompt;
  const input = { request, source, left: leftImage, right: rightImage, focus: spec.focus };
  const prepared = preparePairwise(input);
  const prepareMs = Math.round(performance.now() - started);
  const overview = spec.overviewControl ? preparePairwise({ ...input, overviewOnly: true }) : null;
  for (const [mode, sheets] of [['pairwise', prepared], ['overview', overview]] as const) {
    if (sheets?.kind === 'compare') {
      for (const order of ['AB', 'BA'] as const) {
        await writeFile(join(out, `${spec.id}-${mode}-${order}.png`), sheets[order].images[0]!.bytes, { mode: 0o600 });
      }
    }
  }

  const leftAbsolute = binding.archived.left;
  const rightAbsolute = binding.archived.right;
  const absolute = { left: leftAbsolute, right: rightAbsolute, preference: rubricPreference(leftAbsolute, rightAbsolute) };
  const evidence = (result: JudgeInput['result']) => calibrationEvidence({ task, source, result, original, runKey: spec.id }, spec.id);
  const leftEvidence = judge && freshAbsolute ? evidence(leftImage) : null;
  const rightEvidence = judge && freshAbsolute ? evidence(rightImage) : null;
  const ids = task.rubric.map(check => check.id);
  const dispatch = judge?.dispatch ?? (() => Promise.reject(new Error('Pairwise dispatch requires --send-dev-evidence.')));
  let incomplete = false;
  for (let repeat = 1; repeat <= spec.repeats; repeat++) {
    signal.throwIfAborted();
    const path = join(out, `${spec.id}-r${repeat}.json`);
    const pairwise = prepared.kind === 'compare' && !judge ? null : await judgePairwise(prepared, dispatch, signal);
    const control = overview?.kind === 'compare' && judge ? await judgePairwise(overview, dispatch, signal) : null;
    const freshLeft = judge && leftEvidence ? await freshRubric(judge, leftEvidence, ids, signal) : null;
    const freshRight = judge && rightEvidence ? await freshRubric(judge, rightEvidence, ids, signal) : null;
    if (pairwise?.basis === 'incomplete' || control?.basis === 'incomplete' || freshLeft?.error || freshRight?.error) incomplete = true;
    const freshPreference = rubricPreference(freshLeft?.passed != null ? { passed: freshLeft.passed } : null,
      freshRight?.passed != null ? { passed: freshRight.passed } : null);
    await writeFile(path, JSON.stringify({
      binding, model: judge?.model ?? null, repeat, prepareMs, peak: prepared.kind === 'compare' ? prepared.peak : null,
      absolute, pairwise, control, freshAbsolute: { left: freshLeft, right: freshRight, preference: freshPreference },
    }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  return incomplete;
}

export async function runPairwiseReplay(args: readonly string[]) {
  const { values } = parseArgs({ args: args.filter(arg => arg !== '--'), options: {
    pairs: { type: 'string' }, out: { type: 'string' }, tasks: { type: 'string', default: 'scripts/engine-eval/tasks.json' },
    'removal-dev': { type: 'string' }, 'send-dev-evidence': { type: 'boolean' }, 'repeat-absolute': { type: 'boolean' },
    workers: { type: 'string', default: '1' },
  } });
  const workers = Number(values.workers);
  if (!values.pairs || !values.out || !Number.isInteger(workers) || workers < 1 || workers > 3
    || (values['repeat-absolute'] && !values['send-dev-evidence'])) {
    throw new Error('Usage: vite-node --script scripts/engine-eval/rejudgePairs.ts --pairs <json> --out <new directory> [--tasks <dev task manifest>] [--removal-dev <fixtures>] [--send-dev-evidence] [--repeat-absolute] [--workers 1..3]');
  }
  for (const path of [values.pairs, values.tasks, values.out]) assertDevPath(path);
  const [pairFile, taskFile] = await Promise.all([realpath(values.pairs), realpath(values.tasks)]);
  assertDevPath(pairFile);
  assertDevPath(taskFile);
  const specs = parsePairSpecs(JSON.parse(await readFile(pairFile, 'utf8')));
  const selection = await loadEvalTaskSelection(taskFile, EVAL_TASK_SETS, 'dev');
  const removal = values['removal-dev'] ? await loadRemovalRouteTasks(values['removal-dev']) : [];
  const tasks = new Map([...selection.tasks, ...removal].map(task => [task.id, task]));
  const trials: Awaited<ReturnType<typeof prepareTrial>>[] = [];
  for (const spec of specs) trials.push(await prepareTrial(spec, tasks));

  const requestedOut = resolve(values.out);
  const parent = await realpath(resolve(requestedOut, '..'));
  assertDevPath(parent);
  if (parent !== resolve(requestedOut, '..')) throw new Error('Expected an ordinary output parent without symlinks.');
  await mkdir(requestedOut, { mode: 0o700 });
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    const judge = values['send-dev-evidence'] ? await openCalibrationJudge('agy-cli', stop.signal, 'low') : undefined;
    await writeFile(join(requestedOut, 'plan.json'), JSON.stringify({
      model: judge?.model ?? null, executable: judge?.executableProfile ?? null, freshAbsolute: !!values['repeat-absolute'],
      trials: trials.map(trial => trial.binding),
    }, null, 2) + '\n', { mode: 0o600 });
    let next = 0;
    let incomplete = false;
    const outcomes = await Promise.allSettled(Array.from({ length: workers }, async () => {
      try {
        while (next < trials.length) {
          const trial = trials[next++]!;
          const trialIncomplete = await runTrial(trial, judge, requestedOut, !!values['repeat-absolute'], stop.signal);
          incomplete ||= trialIncomplete;
          console.log(`Finished ${trial.spec.id}.`);
        }
      } catch (error) {
        stop.abort(error);
        throw error;
      }
    }));
    for (const result of outcomes) if (result.status === 'rejected') throw result.reason;
    return { incomplete };
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

if (isEntryModule(import.meta.url)) {
  try {
    if ((await runPairwiseReplay(process.argv.slice(2))).incomplete) {
      console.error('Judge evidence is incomplete. The archive rubric and all attempts are saved in the output directory.');
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Pairwise evaluator failed.');
    process.exitCode = 1;
  }
}
