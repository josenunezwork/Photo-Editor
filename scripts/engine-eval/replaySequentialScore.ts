import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadDevOutputs } from './calibrationData';
import { candidateCheckNeedsSol } from './candidateJudge';
import { canaryTaskIds } from './canaryScore';
import { groupEvalDispatch, planEvalQueueItems, type EvalDispatch, type EvalQueueItem } from './evalPlan';
import { applyArchiveMeasurements } from './measuredRubric';
import { wilson95 } from './labelPack';
import { applyRepeatSchedule, auditRepeatSchedule, REPEAT_REPLAY_DRAWS, REPEAT_REPLAY_SEED, scoreReplayDraws, stableRepeatTasks } from './repeatSchedule';
import { scoreRubricReceipts, type RubricObservation } from './score';
import { readDevScoreArchive, readScoreTrialImages, requireScoreBaselinePair } from './scoreArchive';
import { evaluateDevLook, planScoreStages, poolScoreBaselines, PRACTICAL_RUBRIC_GAIN, scoreRandom, type ScreenLook } from './sequentialScore';
import { classifyTaskTier, devTierRegistry, tieredCandidateItems, type AssumedCanaryScore } from './taskTiers';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

type Arm = Awaited<ReturnType<typeof readDevScoreArchive>>;
type Decision = ReturnType<typeof evaluateDevLook>['decision'];
const WORKERS = 4;
// Median of the offline DEV calibration receipts summarized in the ledger.
const GEMINI_SECONDS = 19.35;

interface Resources {
  readonly plannerTokens: number;
  readonly criticTokens: number;
  readonly cachedInputTokens: number;
  readonly solCalls: number;
  readonly geminiCalls: number;
}

interface DispatchResources extends Resources {
  readonly photoMs: number;
  readonly warmMs: number;
  readonly authorMs: number;
}

interface DecisionSample extends Resources {
  readonly decision: Decision;
  readonly trials: number;
  readonly minutes: number;
  readonly allJudgesCachedMinutes: number;
}

const fields = ['plannerTokens', 'criticTokens', 'cachedInputTokens', 'solCalls', 'geminiCalls'] as const;
const zeroResources = { plannerTokens: 0, criticTokens: 0, cachedInputTokens: 0, solCalls: 0, geminiCalls: 0 };

function archiveTokenSummary(arms: readonly Arm[]) {
  const trials = arms.flatMap(arm => arm.trials);
  const tasks = new Map<string, { trials: number; planner: number; critic: number }>();
  const counters = {
    planner: { calls: 0, withUsage: 0, input: 0, output: 0, cachedInput: 0 },
    critic: { calls: 0, withUsage: 0, input: 0, output: 0, cachedInput: 0 },
  };
  for (const { item, record } of trials) {
    const task = tasks.get(item.task.id) ?? { trials: 0, planner: 0, critic: 0 };
    task.trials++;
    tasks.set(item.task.id, task);
    for (const turn of record.plannerTurns ?? []) {
      const role = turn.role === 'critic' ? 'critic' : 'planner';
      const counter = counters[role];
      counter.calls++;
      if (!turn.usage) continue;
      const { inputTokens, outputTokens, cachedInputTokens } = turn.usage;
      counter.withUsage++;
      counter.input += inputTokens;
      counter.output += outputTokens;
      counter.cachedInput += cachedInputTokens;
      task[role] += inputTokens + outputTokens;
    }
  }
  const judges = trials.flatMap(({ record }) => record.judge ? [record.judge] : []);
  const byRole = Object.fromEntries(Object.entries(counters).map(([role, row]) => [role, {
    ...row, tokensPerTrial: (row.input + row.output) / trials.length,
    cachedFraction: row.input ? row.cachedInput / row.input : null,
  }]));
  return {
    trials: trials.length, byRole,
    sol: { calls: judges.length, withTokenUsage: judges.filter(judge => judge.inputTokens !== null && judge.outputTokens !== null).length },
    largestTasks: [...tasks.entries()].map(([id, row]) => ({ id, ...row, tokens: row.planner + row.critic }))
      .sort((left, right) => right.tokens - left.tokens).slice(0, 10),
  };
}

function countResources(rows: readonly Resources[], divisor = 1): Resources {
  const total = { ...zeroResources };
  for (const field of fields) total[field] = rows.reduce((sum, row) => sum + row[field], 0) / divisor;
  return total;
}

function dispatchResources(arm: Arm, measured?: Awaited<ReturnType<typeof applyArchiveMeasurements>>['measured']) {
  return new Map<string, DispatchResources>(arm.trials.map(({ item, record }) => {
    const measuredChecks = new Set(measured?.get(item.runKey)?.map(check => check.id));
    const judged = record.judge?.error === null;
    const visual = judged ? item.task.rubric.filter(check => !measuredChecks.has(check.id)) : [];
    const solCalls = Number(measured
      ? visual.some(check => candidateCheckNeedsSol(item.task, check.id, 'pass', 'development'))
      : judged);
    const geminiCalls = Number(Boolean(measured && visual.length));
    const judgeMs = record.judge?.durationMs ?? 0;
    const warmMs = Math.max(0, Math.max(record.totalMs, Date.parse(record.finishedAt) - Date.parse(record.startedAt))
      + (record.catalogue?.localMs ?? 0) - judgeMs);
    const tokens = { ...zeroResources, solCalls, geminiCalls };
    for (const turn of record.plannerTurns ?? []) {
      if (!turn.usage) continue;
      tokens[turn.role === 'critic' ? 'criticTokens' : 'plannerTokens'] += turn.usage.inputTokens + turn.usage.outputTokens;
      tokens.cachedInputTokens += turn.usage.cachedInputTokens;
    }
    return [item.runKey, {
      ...tokens, warmMs, photoMs: warmMs + (measured ? solCalls * judgeMs + geminiCalls * GEMINI_SECONDS * 1000 : judgeMs),
      authorMs: record.catalogue?.authoringMs ?? 0,
    }];
  }));
}

function stageMinutes(groups: readonly EvalDispatch[], durations: ReadonlyMap<EvalDispatch, DispatchResources>, timing: 'photoMs' | 'warmMs' = 'photoMs'): number {
  const workers = new Array<number>(WORKERS).fill(0);
  for (const group of groups) {
    const next = workers.indexOf(Math.min(...workers));
    workers[next] = workers[next]! + durations.get(group)![timing];
  }
  return Math.max(...workers) / 60_000;
}

function summarize(samples: readonly DecisionSample[], total: number) {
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
      return [outcome, {
        runs: rows.length, averageTrials: average(rows, row => row.trials), averageDevMinutes: average(rows, row => row.minutes),
        averageAllJudgesCachedMinutes: average(rows, row => row.allJudgesCachedMinutes), ...countResources(rows, rows.length),
      }];
    })),
  };
}

async function replay(aPath: string, bPath: string, draws: number, seed: number, tiersOnly: boolean) {
  const manifest = resolve('scripts/engine-eval/tasks.json');
  const { tasks } = await loadEvalTaskSelection(manifest, EVAL_TASK_SETS, 'dev');
  const items = planEvalQueueItems(tasks, { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' });
  const [a, b] = await Promise.all([readDevScoreArchive(resolve(aPath), items), readDevScoreArchive(resolve(bPath), items)]);
  requireScoreBaselinePair(a, b, a.protocol);
  const stableTasks = stableRepeatTasks(a.trials, b.trials);
  const adjustedItems = applyRepeatSchedule(items, stableTasks);
  if (tiersOnly) {
    const tiers = devTierRegistry(items);
    const tier = (item: EvalQueueItem) => classifyTaskTier(tiers.get(item.task.id)!);
    const nonCanary = items.filter(item => tier(item) !== 'canary');
    const previousScreen = nonCanary.filter(item => tier(item) === 'signal' && item.runTag === 'r1');
    const previousSequential = nonCanary.filter(item => tier(item) === 'signal' || item.runTag === 'r1');
    const schedule = tieredCandidateItems(items, tiers, stableTasks);
    const screen = { items: schedule.screen, look: 'screen' } as const;
    const zeroGainTaskIds = new Set(schedule.assumedCanaries.map(row => row.taskId));
    return {
      before: simulate(adjustedItems, items, a, b, draws, seed),
      earlierAdaptiveNonCanaryGain: simulate(adjustedItems, items, a, b, draws, seed, undefined, { zeroGainTaskIds }),
      after: simulate(previousSequential, items, a, b, draws, seed, undefined, { screen: { items: previousScreen, look: 'historical-screen' } }),
      varianceScheduled: simulate(schedule.sequential, items, a, b, draws, seed, undefined, { screen }),
      varianceScheduledWithAssumedCanaries: simulate(schedule.sequential, items, a, b, draws, seed, undefined, {
        screen, assumedCanaries: schedule.assumedCanaries,
      }),
      fullNonCanaryDetectableDifference: poolScoreBaselines(nonCanary, a.rubric, b.rubric).detectableDifference,
      devCanaries: replayDevCanaries(a, b, tiers),
    };
  }
  const { outputs } = await loadDevOutputs([dirname(a.scoreFile), dirname(b.scoreFile)], manifest);
  const cacheCoverage = (selection: readonly EvalQueueItem[]) => {
    const keys = new Set(selection.map(item => item.runKey));
    const arms = [0, 1].map(arm => outputs.filter(output => output.archive === arm && keys.has(output.runKey)));
    const digests = arms.map(rows => new Set(rows.map(output => output.pixels)));
    return {
      delivered: arms.map(rows => rows.length), distinct: digests.map(values => values.size),
      sharedDigests: [...digests[0]!].filter(value => digests[1]!.has(value)).length,
    };
  };
  const measured = await Promise.all([a, b].map(arm => applyArchiveMeasurements(arm.trials,
    row => readScoreTrialImages(dirname(arm.scoreFile), row, true))));
  const rescored = [a, b].map((arm, i) => ({ ...arm, rubric: scoreRubricReceipts(measured[i]!.rows) }));
  const changes = [a, b].map((arm, i) => {
    const resolved = measured[i]!;
    return {
      deterministicChecks: [...resolved.measured.values()].reduce((sum, checks) => sum + checks.length, 0),
      changedRubricScores: [...arm.rubric.keys()].filter(key => arm.rubric.get(key)!.rubric !== rescored[i]!.rubric.get(key)!.rubric).length,
    };
  });
  return {
    stableTasks,
    archiveUsage: archiveTokenSummary([a, b]),
    exactArchiveEvidence: {
      screen: cacheCoverage(items.filter(item => item.runTag === 'r1')),
      registered: cacheCoverage(items), adaptive: cacheCoverage(adjustedItems),
    },
    measuredReplay: changes,
    repeatAudit: auditRepeatSchedule(items, adjustedItems, a.rubric, b.rubric),
    registered: simulate(items, items, a, b, draws, seed),
    adaptive: simulate(adjustedItems, items, a, b, draws, seed),
    measuredSolProxy: simulate(adjustedItems, items, rescored[0]!, rescored[1]!, draws, seed, measured.map(result => result.measured)),
  };
}

function replayDevCanaries(a: Arm, b: Arm, tiers: ReturnType<typeof devTierRegistry>) {
  const ids = canaryTaskIds(tiers);
  const records = [a, b].flatMap(arm => arm.trials.filter(row => ids.has(row.item.task.id)));
  const groups = groupEvalDispatch(a.trials.filter(row => row.item.runTag === 'r1' && ids.has(row.item.task.id)).map(row => row.item));
  const durations = new Map(groups.map(group => {
    const rows = records.filter(row => row.item.task.id === group.photos[0]!.task.id);
    const photoMs = rows.reduce((sum, { record }) => sum + Math.max(record.totalMs, Date.parse(record.finishedAt) - Date.parse(record.startedAt))
      + (record.catalogue?.localMs ?? 0) + (record.judge ? GEMINI_SECONDS * 1000 : 0), 0) / 6;
    return [group, { ...zeroResources, photoMs, warmMs: 0, authorMs: 0 }];
  }));
  const estimatedConfirmations = [...ids].reduce<[number, number]>(([min, max], id) => {
    const [sol, gemini] = tiers.get(id)!;
    return [min + Math.max(6 - sol, 6 - gemini) / 6, max + (12 - sol - gemini) / 6];
  }, [0, 0]);
  return {
    tasks: ids.size, firstPassTrials: groups.reduce((sum, group) => sum + group.photos.length, 0),
    firstPassMinutes: stageMinutes(groups, durations), estimatedConfirmations,
    meanWorkerMinutesPerPhoto: [...durations.values()].reduce((sum, row) => sum + row.photoMs, 0) / groups.length / 60_000,
    firstPassImageUsd: records.reduce((sum, { record }) => sum + record.settledImageMicros, 0) / 6_000_000,
    longestTaskMinutes: Math.max(...[...durations.values()].map(row => row.photoMs)) / 60_000,
  };
}

function simulate(
  items: readonly EvalQueueItem[], archiveItems: readonly EvalQueueItem[], a: Arm, b: Arm, draws: number, seed: number,
  measured?: readonly Awaited<ReturnType<typeof applyArchiveMeasurements>>['measured'][],
  options: {
    readonly screen?: { readonly items: readonly EvalQueueItem[]; readonly look: ScreenLook };
    readonly assumedCanaries?: readonly AssumedCanaryScore[];
    readonly zeroGainTaskIds?: ReadonlySet<string>;
  } = {},
) {
  const { screen: screenOptions, assumedCanaries, zeroGainTaskIds } = options;
  const groups = groupEvalDispatch(items);
  const screenKeys = screenOptions && new Set(screenOptions.items.map(item => item.runKey));
  const screenGroups = screenKeys ? groups.filter(group => group.photos.every(photo => screenKeys.has(photo.runKey))) : groups;
  const pooled = poolScoreBaselines(archiveItems, a.rubric, b.rubric);
  const scheduled = poolScoreBaselines(items, a.rubric, b.rubric, assumedCanaries);
  // The two archives supply noise and one independent A/B contrast. Comparing B to its own pooled mean would halve that contrast.
  const reference = { ...(screenOptions ? scheduled : pooled), observations: a.rubric };
  const screenReference = screenOptions?.look === 'screen'
    ? { ...poolScoreBaselines(screenOptions.items, a.rubric, b.rubric, assumedCanaries), observations: a.rubric } : reference;
  const archives = [dispatchResources(a, measured?.[0]), dispatchResources(b, measured?.[1])];
  const durations = new Map(groups.map(group => {
    const byArm = archives.map(byKey => group.photos.map(({ runKey }) => byKey.get(runKey)!));
    const milliseconds = (field: 'photoMs' | 'warmMs') => byArm.reduce((total, rows) =>
      total + rows.reduce((sum, row) => sum + row[field], 0) + Math.max(...rows.map(row => row.authorMs)), 0) / byArm.length;
    return [group, {
      ...countResources(byArm.flat(), byArm.length), photoMs: milliseconds('photoMs'), warmMs: milliseconds('warmMs'), authorMs: 0,
    }];
  }));
  const random = scoreReplayDraws(archiveItems, seed);
  const cases = ['rawAB', 'nullAB', 'plantedGain', 'nullScreen', 'plantedScreen'] as const;
  const samples = cases.map(() => [] as DecisionSample[]);
  const sample = (selected: readonly EvalQueueItem[], sign: (key: string) => number, gain: number) =>
    new Map<string, RubricObservation>(selected.map(item => {
      const before = a.rubric.get(item.runKey)!;
      const after = b.rubric.get(item.runKey)!;
      const planted = zeroGainTaskIds?.has(item.task.id) ? 0 : gain;
      return [item.runKey, { ...after, rubric: before.rubric + sign(item.runKey) * (after.rubric - before.rubric) + planted }];
    }));
  for (let draw = 0; draw < draws; draw++) {
    const { sign, orderSeed } = random.next();
    const order = planScoreStages(groups, 'sequential', scoreRandom(orderSeed));
    const selected: EvalQueueItem[] = [];
    let minutes = 0;
    let allJudgesCachedMinutes = 0;
    let resources: Resources = zeroResources;
    const stopped = [false, false, false];
    for (const stage of order) {
      selected.push(...stage.groups.flatMap(group => group.photos));
      minutes += stageMinutes(stage.groups, durations);
      allJudgesCachedMinutes += stageMinutes(stage.groups, durations, 'warmMs');
      resources = countResources([resources, ...stage.groups.map(group => durations.get(group)!)]);
      if (!stage.look) continue;
      for (let scenario = 0; scenario < stopped.length; scenario++) {
        if (stopped[scenario]) continue;
        const candidate = sample(selected, scenario === 0 ? () => 1 : sign, scenario === 2 ? PRACTICAL_RUBRIC_GAIN : 0);
        const { decision } = evaluateDevLook(selected, reference, candidate, stage.look);
        if (decision === 'continue') continue;
        samples[scenario]!.push({ decision, trials: selected.length, minutes, allJudgesCachedMinutes, ...resources });
        stopped[scenario] = true;
      }
      if (stopped.every(Boolean)) break;
    }
    const screen = planScoreStages(screenGroups, 'screen', scoreRandom(orderSeed))[0]!;
    const firstRepeat = screen.groups.flatMap(group => group.photos);
    for (const gain of [0, PRACTICAL_RUBRIC_GAIN]) {
      const { decision } = evaluateDevLook(firstRepeat, screenReference, sample(firstRepeat, sign, gain),
        screenOptions?.look ?? 'historical-screen');
      samples[gain === 0 ? 3 : 4]!.push({
        decision, trials: firstRepeat.length, minutes: stageMinutes(screen.groups, durations),
        allJudgesCachedMinutes: stageMinutes(screen.groups, durations, 'warmMs'),
        ...countResources(screen.groups.map(group => durations.get(group)!)),
      });
    }
  }
  return {
    draws, seed, workers: WORKERS, pairedTrials: items.length,
    photos: new Set(items.map(item => item.task.photoPaths[item.photoIndex])).size,
    revision: a.revision, archiveReceiptDigests: [a.receiptDigest, b.receiptDigest],
    detectableDifference: scheduled.detectableDifference * scheduled.weightScale,
    ...(assumedCanaries?.length ? { assumedCanaries, weightScale: scheduled.weightScale } : {}),
    nullEfficacyWilson95: wilson95(samples[1]!.filter(row => row.decision === 'efficacy').length, draws),
    unbatchedDevMinutes: stageMinutes(groups, durations),
    ...Object.fromEntries(cases.map((name, index) => [name, summarize(samples[index]!, items.length)])),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void (async () => {
    const { values: { a, b, draws = String(REPEAT_REPLAY_DRAWS), seed = String(REPEAT_REPLAY_SEED), 'tiers-only': tiersOnly = false } } = parseArgs({ options: {
      a: { type: 'string' }, b: { type: 'string' }, draws: { type: 'string' }, seed: { type: 'string' },
      'tiers-only': { type: 'boolean' },
    } });
    if (!a || !b || !Number.isSafeInteger(Number(draws)) || Number(draws) < 1
      || !Number.isSafeInteger(Number(seed)) || Number(seed) < 0 || Number(seed) >= 2 ** 32) {
      throw new Error('Usage: vite-node --script scripts/engine-eval/replaySequentialScore.ts --a <score.json> --b <score.json> [--tiers-only] [--draws 10000] [--seed 60984]');
    }
    process.stdout.write(JSON.stringify(await replay(a, b, Number(draws), Number(seed), tiersOnly), null, 2) + '\n');
  })().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
