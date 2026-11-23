import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { CALIBRATION_MODELS } from './calibrationJudge';
import {
  CANARY_CONFIRM_TAG, canaryTrialVerdict, readHeldoutBaselineEvidence, readHeldoutTaskPassCounts,
  scoreHeldoutBaselineConsensus, summarizeCanaryAttempts,
} from './canaryScore';
import { planEvalQueueItems, type EvalQueueItem } from './evalPlan';
import { CODEX_JUDGE_MODEL } from './judge';
import type { EvalReportTrial } from './report';
import { parseCliArgs, runTaskQueue } from './run';
import { rubricReceiptDigest, scoreRubricReceipts } from './score';
import type { TaskPassCounts } from './taskTiers';
import type { CandidateJudgeCall, EvalTaskDefinition, EvalTaskRunRecord, JudgeResult } from './types';

const plan = { repeats: null, only: null, runTag: 'r1', runTags: null, repeatOnly: null, repeatTag: 'r2' } as const;
const task = (id: string, split: 'dev' | 'heldout' = 'dev'): EvalTaskDefinition => ({
  id, split, set: 'everyday', status: 'frontier', category: 'old-badge', photoPaths: ['example.jpg'],
  prompt: 'Remove the badge.', paidCallCap: 1, approvedArea: 'engine-finds-it', cropBoxes: [],
  rubric: [{ id: 'mark', check: 'Badge removed' }],
});

function judged(solPass: boolean, geminiPass: boolean): JudgeResult {
  const call = (model: string, pass: boolean): CandidateJudgeCall => ({
    model, usage: null, cacheHit: false, durationMs: 0,
    checks: [{ id: 'mark', label: pass ? 'pass' : 'fail', reason: 'Judge verdict.' }],
  });
  const overallPass = solPass && geminiPass;
  return {
    model: 'test', overallPass, checks: [{ id: 'mark', pass: overallPass, reason: 'Judge verdict.' }],
    summary: '', durationMs: 0, error: null, inputTokens: null, outputTokens: null, settledMicros: 0,
    candidateEvidence: {
      mode: 'qualification', measures: [], sol: call(CODEX_JUDGE_MODEL, solPass), gemini: call(CALIBRATION_MODELS['agy-cli'], geminiPass),
    },
  };
}

function receipt(item: EvalQueueItem, judge: JudgeResult | null): EvalReportTrial {
  const base = `runs/${item.runKey}`;
  const record = {
    runKey: item.runKey, runTag: item.runTag, taskId: item.task.id, prompt: item.task.prompt, dryRun: false,
    sourcePhoto: item.task.photoPaths[item.photoIndex], sourceFile: base + '/source.png',
    resultFile: judge ? base + '/result.png' : null, judge, heldImageMicros: 0, error: null,
  } as EvalTaskRunRecord;
  return { item, record };
}

it('requires the two archives, both judges, private replay, and a fixed weekly schedule', () => {
  const args = ['--out', '/tmp/canary-week', '--budget-micros', '6000000', '--docker-image', 'worker:local',
    '--baseline', '/tmp/a/score.json', '--baseline-noise', '/tmp/b/score.json', '--agy-judge',
    '--heldout-gemini-replay', '/tmp/prior/heldout'];
  expect(parseCliArgs(['--set', 'canary', ...args])).toMatchObject({ canary: true, score: false, split: 'all', repeats: 1 });
  expect(() => parseCliArgs(['--set', 'canary', '--score', ...args])).toThrow('standalone');
  expect(() => parseCliArgs(['--set', 'canary', '--set', 'hard', ...args])).toThrow('standalone');
  expect(() => parseCliArgs(['--set', 'canary', ...args.slice(0, -2)])).toThrow('--heldout-gemini-replay');
  expect(() => parseCliArgs(['--set', 'canary', ...args, '--repeats', '2'])).toThrow('repeat schedule');
  expect(() => parseCliArgs(['--set', 'canary', ...args, '--budget-ledger', '/tmp/shared'])).toThrow('--budget-scope');
});

it('requires a standalone fresh cohort with the registered baseline pair and both judges', () => {
  const args = ['--qualify-heldout', '--out', '/tmp/trial/heldout', '--budget-micros', '5000000',
    '--settled-stop-micros', '4000000', '--docker-image', 'worker:local', '--baseline', '/tmp/a/score.json',
    '--baseline-noise', '/tmp/b/score.json', '--agy-judge', '--heldout-gemini-replay', '/tmp/prior/heldout'];
  expect(parseCliArgs(args)).toMatchObject({
    qualifyHeldout: true, split: 'heldout', repeats: 3, budgetMicros: 5_000_000, settledStopMicros: 4_000_000,
  });
  expect(() => parseCliArgs([...args, '--score'])).toThrow('standalone');
  expect(() => parseCliArgs([...args, '--split', 'all'])).toThrow('registered cohorts');
  expect(() => parseCliArgs([...args, '--only', 'sample'])).toThrow('no task ID filters');
  expect(() => parseCliArgs(args.slice(0, -3))).toThrow('requires --agy-judge');
  expect(() => parseCliArgs([...args, '--judge-cache', '/tmp/trial/heldout/cache'])).toThrow('--judge-cache must be outside heldout');
});

it('uses embedded dual-judge receipts for an expanded main registration and its standalone qualification', () => {
  const common = ['--extended-cohorts', '--removal-dev', '/tmp/marked-fixtures', '--budget-micros', '22000000',
    '--settled-stop-micros', '20000000', '--docker-image', 'worker:local', '--agy-judge'];
  expect(parseCliArgs(['--score', '--out', '/tmp/a2', ...common])).toMatchObject({
    extendedCohorts: true, split: 'all', repeats: 3, removalDev: '/tmp/marked-fixtures', heldoutGeminiReplay: null,
  });
  const qualification = ['--qualify-heldout', '--out', '/tmp/fresh/heldout', ...common,
    '--baseline', '/tmp/a2/score.json', '--baseline-noise', '/tmp/b2/score.json'];
  expect(parseCliArgs(qualification)).toMatchObject({ qualifyHeldout: true, split: 'heldout', extendedCohorts: true });
  expect(() => parseCliArgs([...qualification, '--heldout-gemini-replay', '/tmp/replay'])).toThrow('binds framing and removal');
  expect(() => parseCliArgs(qualification.filter(arg => arg !== '--agy-judge'))).toThrow('requires --agy-judge');
});

it('reruns only initial misses and reports a repeated nondelivery as a regression', async () => {
  const tasks = ['pass', 'transient', 'regression'].map(id => task(id));
  const baseline = new Map<string, TaskPassCounts>(tasks.map(({ id }) => [id, [6, 5]]));
  const initial = planEvalQueueItems(tasks, plan);
  const confirmation = planEvalQueueItems(tasks, { ...plan, runTag: CANARY_CONFIRM_TAG });
  const rows: EvalReportTrial[] = [];
  let missed = new Set<string>();
  const queue = await runTaskQueue({
    items: [...initial, ...confirmation],
    concurrency: 2,
    startWorker: async slot => slot,
    closeWorker: async () => {},
    stages: {
      ends: [initial.length, initial.length + confirmation.length],
      complete: async index => {
        if (index === 0) {
          missed = new Set(summarizeCanaryAttempts(baseline, rows, []).filter(row => row.trial !== 'pass').map(row => row.taskId));
        }
        return 'continue';
      },
    },
    beforeItem: async item => item.runTag !== CANARY_CONFIRM_TAG || missed.has(item.task.id) ? 'continue' : 'skip',
    runItem: async (_worker, item) => {
      const judge = item.task.id === 'regression' ? null : judged(true, item.task.id === 'pass' || item.runTag === CANARY_CONFIRM_TAG);
      const row = receipt(item, judge);
      rows.push(row);
      return row;
    },
  });
  expect(queue.completedCount).toBe(5);
  expect(queue.stoppedEarly).toBe(false);
  const result = summarizeCanaryAttempts(baseline,
    rows.filter(row => row.item.runTag !== CANARY_CONFIRM_TAG), rows.filter(row => row.item.runTag === CANARY_CONFIRM_TAG));
  expect(Object.fromEntries(result.map(row => [row.taskId, row.outcome]))).toEqual({
    pass: 'pass', transient: 'cleared-on-confirmation', regression: 'regression',
  });
  expect(result.find(row => row.taskId === 'regression')).toMatchObject({ baseline: { sol: 6, gemini: 5, repeats: 6 }, trial: 'fail', confirmation: 'fail' });
});

it('keeps missing dual-judge evidence and unfinished confirmations unresolved', () => {
  const [first] = planEvalQueueItems([task('sample')], plan);
  const { candidateEvidence: _candidateEvidence, ...solOnly } = judged(true, true);
  expect(canaryTrialVerdict(receipt(first!, solOnly))).toBe('incomplete');
  expect(summarizeCanaryAttempts(new Map([['sample', [5, 5]]]), [receipt(first!, judged(false, true))], []))
    .toMatchObject([{ outcome: 'incomplete', confirmation: 'incomplete' }]);
});

it('derives private held-out tiers from complete six-repeat receipts and matching saved Gemini evidence', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'canary-evidence-')));
  try {
    const directory = join(root, 'heldout');
    await mkdir(directory, { mode: 0o700 });
    await writeFile(join(directory, 'gemini-transport.json'), JSON.stringify({ model: CALIBRATION_MODELS['agy-cli'], votesPerOutput: 1 }), { mode: 0o600 });
    const multi = { ...task('synthetic', 'heldout'), photoPaths: ['example.jpg', 'other.jpg'] };
    const items = planEvalQueueItems([multi], { ...plan, runTag: null, repeats: 3 });
    const arms = await Promise.all(['main-a', 'main-b'].map(async (name, arm) => {
      const report = join(root, name);
      const hold = join(report, 'heldout');
      await mkdir(hold, { mode: 0o700, recursive: true });
      await mkdir(join(hold, 'runs'));
      const votes: string[] = [];
      const rows = await Promise.all(items.map(async (item, index) => {
        const row = receipt(item, judged(arm !== 0 || index > 1, true));
        const assets: string[] = [];
        const record = row.record!;
        await mkdir(join(hold, 'runs', item.runKey));
        for (const file of [record.sourceFile, record.resultFile!]) {
          await writeFile(join(hold, file), file);
          assets.push(createHash('sha256').update(file).digest('hex'));
        }
        await writeFile(join(hold, 'runs', item.runKey + '.json'), JSON.stringify(record));
        const geminiPass = arm !== 0 || index !== 2;
        votes.push(JSON.stringify({ key: item.runKey, assets, checks: judged(true, geminiPass).candidateEvidence!.gemini!.checks, error: null }));
        return row;
      }));
      await writeFile(join(directory, `gemini-${name}.jsonl`), votes.join('\n'), { mode: 0o600 });
      return { scoreFile: join(report, 'score.json'), revision: 'base', protocol: 'test', cohortDigest: 'cohort',
        receiptDigest: rubricReceiptDigest(scoreRubricReceipts(rows)), devCohortDigest: undefined, rubric: new Map(), trials: [] };
    }));
    const evidence = await readHeldoutBaselineEvidence(directory, items, arms[0]!, arms[1]!);
    expect(evidence.counts).toEqual(new Map([[multi.id, [5, 5]]]));
    const consensus = await scoreHeldoutBaselineConsensus(evidence.main, items.slice(0, 4));
    expect([...consensus.values()].map(observation => observation.rubric)).toEqual([0, 0, 0, 1]);
    const embedded = await readHeldoutBaselineEvidence(null, items, arms[0]!, arms[1]!);
    expect(embedded.counts).toEqual(new Map([[multi.id, [5, 6]]]));
    const embeddedConsensus = await scoreHeldoutBaselineConsensus(embedded.main, items.slice(0, 4));
    expect([...embeddedConsensus.values()].map(observation => observation.rubric)).toEqual([0, 0, 1, 1]);
    const incomplete = receipt(items[0]!, judged(false, true)).record!;
    const { candidateEvidence: _candidateEvidence, ...solOnly } = incomplete.judge!;
    await writeFile(join(root, 'main-a', 'heldout', 'runs', items[0]!.runKey + '.json'), JSON.stringify({ ...incomplete, judge: solOnly }));
    await expect(readHeldoutBaselineEvidence(null, items, arms[0]!, arms[1]!)).rejects.toThrow('need both qualification judges');
    await writeFile(join(root, 'main-a', 'heldout', 'runs', items[0]!.runKey, 'result.png'), 'changed bytes');
    await expect(readHeldoutTaskPassCounts(directory, items, arms[0]!, arms[1]!)).rejects.toThrow('does not match its saved images');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
