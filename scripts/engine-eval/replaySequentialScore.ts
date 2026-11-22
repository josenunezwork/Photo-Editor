import { normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { groupEvalDispatch, planEvalQueueItems, type EvalDispatch, type EvalQueueItem } from './evalPlan';
import { applyRepeatSchedule, stableRepeatTasks } from './repeatSchedule';
import type { RubricObservation } from './score';
import { readDevScoreArchive, requireScoreBaselinePair } from './scoreArchive';
import { evaluateDevLook, planScoreStages, poolScoreBaselines, scoreRandom } from './sequentialScore';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

type Arm = Awaited<ReturnType<typeof readDevScoreArchive>>;
type Decision = ReturnType<typeof evaluateDevLook>['decision'];
const WORKERS = 4;

function dispatchDurations(arm: Arm) {
  return new Map(arm.trials.map(({ item, record }) => [item.runKey, {
    photoMs: Math.max(record.totalMs, Date.parse(record.finishedAt) - Date.parse(record.startedAt)) + (record.catalogue?.localMs ?? 0),
    authorMs: record.catalogue?.authoringMs ?? 0,
  }]));
}

function stageMinutes(groups: readonly EvalDispatch[], durations: ReadonlyMap<EvalDispatch, number>): number {
  const workers = new Array<number>(WORKERS).fill(0);
  for (const group of groups) {
    const next = workers.indexOf(Math.min(...workers));
    workers[next] = workers[next]! + durations.get(group)!;
  }
  return Math.max(...workers) / 60_000;
}

function summarize(samples: readonly { decision: Decision; trials: number; minutes: number }[], total: number) {
  const average = (rows: typeof samples, value: (row: (typeof rows)[number]) => number) =>
    rows.reduce((sum, row) => sum + value(row), 0) / rows.length;
  return {
    efficacyRate: samples.filter(row => row.decision === 'efficacy').length / samples.length,
    promoteRate: samples.filter(row => row.decision === 'promote').length / samples.length,
    averageTrials: average(samples, row => row.trials),
    averageFraction: average(samples, row => row.trials / total),
    averageDevMinutes: average(samples, row => row.minutes),
    fractionUnder40DevMinutes: samples.filter(row => row.minutes < 40).length / samples.length,
    outcomes: Object.fromEntries([...new Set(samples.map(row => row.decision))].sort().map(outcome => {
      const rows = samples.filter(row => row.decision === outcome);
      return [outcome, { runs: rows.length, averageTrials: average(rows, row => row.trials), averageDevMinutes: average(rows, row => row.minutes) }];
    })),
  };
}

async function replay(aPath: string, bPath: string, draws: number, seed: number) {
  const { tasks } = await loadEvalTaskSelection(resolve('scripts/engine-eval/tasks.json'), EVAL_TASK_SETS, 'dev');
  const items = planEvalQueueItems(tasks, { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' });
  const [a, b] = await Promise.all([readDevScoreArchive(resolve(aPath), items), readDevScoreArchive(resolve(bPath), items)]);
  requireScoreBaselinePair(a, b, a.protocol);
  const stableTasks = stableRepeatTasks(a.trials, b.trials);
  return {
    stableTasks,
    registered: simulate(items, items, a, b, draws, seed),
    adaptive: simulate(applyRepeatSchedule(items, stableTasks), items, a, b, draws, seed),
  };
}

function simulate(items: readonly EvalQueueItem[], archiveItems: readonly EvalQueueItem[], a: Arm, b: Arm, draws: number, seed: number) {
  const groups = groupEvalDispatch(items);
  const pooled = poolScoreBaselines(archiveItems, a.rubric, b.rubric);
  const scheduled = poolScoreBaselines(items, a.rubric, b.rubric);
  // The two archives supply noise and one independent A/B contrast. Comparing B to its own pooled mean would halve that contrast.
  const reference = { ...pooled, observations: a.rubric };
  const archives = [dispatchDurations(a), dispatchDurations(b)];
  const durations = new Map(groups.map(group => [group, archives.reduce((total, byKey) => {
    const rows = group.photos.map(({ runKey }) => byKey.get(runKey)!);
    return total + rows.reduce((sum, row) => sum + row.photoMs, 0) + Math.max(...rows.map(row => row.authorMs));
  }, 0) / archives.length]));
  const random = scoreRandom(seed);
  const source = (item: EvalQueueItem) => normalize(item.task.photoPaths[item.photoIndex]!);
  const photos = [...new Set(items.map(source))];
  const cases = ['rawAB', 'nullAB', 'plantedGain', 'nullScreen', 'plantedScreen'] as const;
  const samples = cases.map(() => [] as { decision: Decision; trials: number; minutes: number }[]);
  const sample = (selected: readonly EvalQueueItem[], signs: ReadonlyMap<string, number> | null, gain: number) =>
    new Map<string, RubricObservation>(selected.map(item => {
      const before = a.rubric.get(item.runKey)!;
      const after = b.rubric.get(item.runKey)!;
      const sign = signs?.get(source(item)) ?? 1;
      return [item.runKey, { ...after, rubric: before.rubric + sign * (after.rubric - before.rubric) + gain }];
    }));
  for (let draw = 0; draw < draws; draw++) {
    const signs = new Map(photos.map(photo => [photo, random() < 0.5 ? -1 : 1]));
    const orderSeed = Math.floor(random() * 2 ** 32);
    const order = planScoreStages(groups, 'sequential', scoreRandom(orderSeed));
    const selected: EvalQueueItem[] = [];
    let minutes = 0;
    const stopped = [false, false, false];
    for (const stage of order) {
      selected.push(...stage.groups.flatMap(group => group.photos));
      minutes += stageMinutes(stage.groups, durations);
      if (!stage.look) continue;
      for (let scenario = 0; scenario < stopped.length; scenario++) {
        if (stopped[scenario]) continue;
        const candidate = sample(selected, scenario === 0 ? null : signs, scenario === 2 ? 0.05 : 0);
        const { decision } = evaluateDevLook(selected, reference, candidate, stage.look);
        if (decision === 'continue') continue;
        samples[scenario]!.push({ decision, trials: selected.length, minutes });
        stopped[scenario] = true;
      }
      if (stopped.every(Boolean)) break;
    }
    const screen = planScoreStages(groups, 'screen', scoreRandom(orderSeed))[0]!;
    const firstRepeat = screen.groups.flatMap(group => group.photos);
    for (const gain of [0, 0.05]) {
      const { decision } = evaluateDevLook(firstRepeat, reference, sample(firstRepeat, signs, gain), 'screen');
      samples[gain === 0 ? 3 : 4]!.push({ decision, trials: firstRepeat.length, minutes: stageMinutes(screen.groups, durations) });
    }
  }
  return {
    draws, seed, workers: WORKERS, pairedTrials: items.length, photos: photos.length,
    revision: a.revision, archiveReceiptDigests: [a.receiptDigest, b.receiptDigest],
    detectableDifference: scheduled.detectableDifference,
    unbatchedDevMinutes: stageMinutes(groups, durations),
    ...Object.fromEntries(cases.map((name, index) => [name, summarize(samples[index]!, items.length)])),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void (async () => {
    const { values: { a, b, draws = '10000', seed = '60984' } } = parseArgs({ options: {
      a: { type: 'string' }, b: { type: 'string' }, draws: { type: 'string' }, seed: { type: 'string' },
    } });
    if (!a || !b || !Number.isSafeInteger(Number(draws)) || Number(draws) < 1
      || !Number.isSafeInteger(Number(seed)) || Number(seed) < 0 || Number(seed) >= 2 ** 32) {
      throw new Error('Usage: vite-node --script scripts/engine-eval/replaySequentialScore.ts --a <score.json> --b <score.json> [--draws 10000] [--seed 60984]');
    }
    process.stdout.write(JSON.stringify(await replay(a, b, Number(draws), Number(seed)), null, 2) + '\n');
  })().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
