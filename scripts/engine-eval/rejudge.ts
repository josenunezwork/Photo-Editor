import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { assertDevPath, describeTone, digest, loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';
import {
  calibrationEvidence, JUDGE_FAMILIES, openCalibrationJudge, parseCalibrationChecks, preflightCalibrationJudge,
  type CalibrationCheck, type CalibrationJudge, type JudgeFamily,
} from './calibrationJudge';
import { renderCalibrationReport, selectLabelPack } from './labelPack';

export interface CalibrationVote {
  readonly outputId: string;
  readonly family: JudgeFamily;
  readonly phase: 'rejudge' | 'label';
  readonly repeat: number;
  readonly durationMs: number;
  readonly checks: readonly CalibrationCheck[] | null;
  readonly error: string | null;
}

const STAGE_REPEATS = 3;
const voteKey = ({ phase, family, outputId, repeat }: Pick<CalibrationVote, 'phase' | 'family' | 'outputId' | 'repeat'>) =>
  `${phase}/${family}/${outputId}/${repeat}`;
const detail = (error: unknown) => error instanceof SyntaxError ? 'Invalid judge JSON.' : error instanceof Error ? error.message : 'Judge failed.';

async function readVotes(path: string): Promise<CalibrationVote[]> {
  const raw = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  return raw.trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as CalibrationVote);
}

async function runFamily(options: {
  judge: CalibrationJudge;
  outputs: readonly CalibrationOutput[];
  phase: CalibrationVote['phase'];
  blindIds?: ReadonlyMap<string, string>;
  out: string;
  spacing: number;
  signal: AbortSignal;
}) {
  const { judge, outputs, phase, out, spacing, signal } = options;
  const path = join(out, `${judge.family}.jsonl`);
  const previous = new Set((await readVotes(path)).filter(vote => vote.error === null).map(voteKey));
  let consecutiveFailures = 0;
  let sent = 0;
  let failed = 0;
  let nextDispatch = 0;
  let halted = false;
  let index = 0;
  const repeatCount = phase === 'label' ? 1 : STAGE_REPEATS;
  const run = async () => {
    while (!halted && index < outputs.length) {
      signal.throwIfAborted();
      const output = outputs[index++]!;
      const blindId = options.blindIds?.get(output.id) ?? output.id;
      let evidence: ReturnType<typeof calibrationEvidence> | undefined;
      for (let repeat = 1; repeat <= repeatCount && !halted; repeat++) {
        const key = { family: judge.family, outputId: output.id, phase, repeat };
        if (previous.has(voteKey(key))) continue;
        evidence ??= calibrationEvidence(await loadJudgeInput(output), blindId);
        const scheduled = Math.max(nextDispatch, performance.now());
        nextDispatch = scheduled + spacing;
        await pause(Math.max(0, scheduled - performance.now()), undefined, { signal });
        if (halted) break;
        const start = performance.now();
        let checks: CalibrationCheck[] | null = null;
        let error: string | null = null;
        try {
          const answer = await judge.dispatch(evidence, signal);
          checks = parseCalibrationChecks(answer, output.task.rubric.map(check => check.id));
        } catch (cause) {
          signal.throwIfAborted();
          error = detail(cause);
        }
        const vote: CalibrationVote = { ...key, durationMs: Math.round(performance.now() - start), checks, error };
        await appendFile(path, JSON.stringify(vote) + '\n', { mode: 0o600 });
        sent++;
        if (error) {
          failed++;
          consecutiveFailures++;
          console.error(`${judge.family} ${phase} ${blindId}/${repeat}: ${error}`);
          halted ||= consecutiveFailures >= 3 || /rate.limit|subscription limit|cleanup-uncertain/i.test(error);
        } else {
          consecutiveFailures = 0;
        }
        if (sent % 20 === 0) console.log(`${judge.family} ${phase}: ${sent} dispatched, ${failed} errors.`);
      }
    }
  };
  // The Gemini transport takes longer per call. Two isolated ACP sessions share the same dispatch throttle.
  const workers = judge.family === 'agy-cli' ? 2 : 1;
  const results = await Promise.allSettled(Array.from({ length: workers }, async () => {
    try { await run(); } catch (error) { halted = true; throw error; }
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  console.log(`${judge.family} ${phase}: ${sent} dispatched, ${failed} errors.`);
}

async function writeOnce(path: string, value: unknown) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const old = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (old === null) await writeFile(path, text, { flag: 'wx', mode: 0o600 });
  else if (old !== text) throw new Error(`Run binding changed for ${path}. Choose a fresh output directory.`);
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, out: { type: 'string' },
    family: { type: 'string', multiple: true }, phase: { type: 'string', default: 'rejudge' },
    'spacing-ms': { type: 'string', default: '1000' }, 'send-dev-evidence': { type: 'boolean' },
  } });
  const phase = values.phase;
  const families = values.family ?? [...JUDGE_FAMILIES];
  const spacing = Number(values['spacing-ms']);
  if (!values.archive?.length || !values.out || !['rejudge', 'label', 'report'].includes(phase)
    || families.some(family => !JUDGE_FAMILIES.some(allowed => allowed === family)) || new Set(families).size !== families.length
    || !Number.isSafeInteger(spacing) || spacing < 1000 || (phase !== 'report' && !values['send-dev-evidence'])) {
    throw new Error('Usage: vite-node scripts/engine-eval/rejudge.ts -- --archive <DEV report> [--archive …] --out <private directory> [--phase rejudge|label|report] [--family codex-cli|agy-cli|claude-cli] [--spacing-ms ≥1000] [--send-dev-evidence]');
  }
  assertDevPath(values.out);
  await mkdir(resolve(values.out), { mode: 0o700, recursive: true });
  const out = await realpath(values.out);
  assertDevPath(out);
  const { outputs, coverage } = await loadDevOutputs(values.archive, 'scripts/engine-eval/tasks.json');
  const tone = new Map(await Promise.all(outputs.filter(output => output.task.id === 'E10-brighten-dark-blue')
    .map(async output => [output.id, await describeTone(output)] as const)));
  await writeOnce(join(out, 'corpus.json'), { coverage, outputs: outputs.map(({ id, runKey, task, pixels, archive, ready, savedPass }) => ({
    id, runKey, task: digest(JSON.stringify(task)), pixels, archive, ready, savedPass,
  })) });
  const readAll = async () => (await Promise.all(JUDGE_FAMILIES.map(family => readVotes(join(out, `${family}.jsonl`))))).flat();
  let votes = await readAll();
  const pack = selectLabelPack(outputs, votes, tone);
  const replayOrder = outputs.slice().sort((a, b) => Number(tone.has(b.id)) - Number(tone.has(a.id)) || a.id.localeCompare(b.id));
  if (phase === 'label') {
    if (pack.length === 0 || !outputs.every(output => JUDGE_FAMILIES.every(family =>
      votes.filter(vote => vote.outputId === output.id && vote.phase === 'rejudge' && vote.family === family && vote.checks !== null).length === STAGE_REPEATS))) {
      throw new Error('The blinded label pass requires complete three-family re-judging.');
    }
    await writeOnce(join(out, 'label-pack-private.json'), pack.map(({ output, blindId, stratum }) => ({ id: output.id, blindId, stratum })));
  }
  if (phase !== 'report') {
    const stop = new AbortController();
    const abort = () => stop.abort(new Error('Calibration interrupted.'));
    process.once('SIGINT', abort);
    process.once('SIGTERM', abort);
    try {
      await Promise.all((families as JudgeFamily[]).map(async family => {
        try {
          const judge = await openCalibrationJudge(family, stop.signal);
          await preflightCalibrationJudge(judge, stop.signal);
          await writeOnce(join(out, `${family}-profile.json`), { profile: judge.executableProfile, model: judge.model });
          console.log(`${family}: image preflight passed (${judge.model}).`);
          await runFamily({
            judge, outputs: phase === 'label' ? pack.map(item => item.output) : replayOrder,
            phase: phase === 'label' ? 'label' : 'rejudge', out, spacing, signal: stop.signal,
            ...(phase === 'label' ? { blindIds: new Map(pack.map(item => [item.output.id, item.blindId])) } : {}),
          });
        } catch (error) {
          console.error(`${family}: ${detail(error)}`);
          process.exitCode = 2;
        }
      }));
    } finally {
      process.off('SIGINT', abort);
      process.off('SIGTERM', abort);
    }
    votes = await readAll();
  }
  const currentPack = selectLabelPack(outputs, votes, tone);
  const report = renderCalibrationReport(outputs, coverage, votes, tone, currentPack);
  await writeFile(join(out, 'calibration.md'), report, { mode: 0o600 });
  const successful = votes.filter(vote => vote.checks !== null);
  const rejudgeComplete = successful.filter(vote => vote.phase === 'rejudge').length === outputs.length * JUDGE_FAMILIES.length * STAGE_REPEATS;
  const labelComplete = currentPack.length > 0
    && successful.filter(vote => vote.phase === 'label').length === currentPack.length * JUDGE_FAMILIES.length;
  if (!rejudgeComplete || (phase !== 'rejudge' && !labelComplete)) process.exitCode ??= 2;
  console.log(`${successful.length} successful judgments in ${join(out, 'calibration.md')}.`);
}

main().catch(error => {
  console.error(detail(error));
  process.exitCode = 1;
});
