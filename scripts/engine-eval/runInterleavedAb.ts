/**
 * Before a live development check, run:
 *   npx vite-node --script scripts/engine-eval/runInterleavedAb.ts --arm A=main --arm B=<candidate> \
 *     --passes 1 --dry-run --verify-workers --only <id> --out .tmp/ab-check \
 *     --saved A1=/path/to/archive#r1 --saved B1=/path/to/archive#r1
 * Use --removal-dev <fixture directory> for R01–R12 and --arm C=<revision> for a third arm.
 * Live replaces --dry-run, --verify-workers and --saved with --live, one --image A=<local tag|id|build>
 * per arm, and --sam-python, --sam-checkpoint and --sam-code-root. Live sends DEV drafts, sources,
 * and masks to the configured model routes. Image edits require an explicit --budget-micros cap
 * and the shared benchmark scheduler. Use --require-ties for a same-revision smoke.
 * --judge-workers 1..4 (default 3) judges pairs in parallel; --judge-during-engine also starts judging each
 * finished pass while later passes run (at most two at once, refused with an agy-cli planner).
 * See interleavedAb.md for inputs, evidence and the pre-live procedure.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import { CALIBRATION_MODELS, openCalibrationJudge, type CalibrationJudge } from './calibrationJudge';
import { runDefaultRouteLayerProgramSmoke } from './defaultRouteSmoke';
import { computeOutsideChangeReport, readImageRgba, type RgbaImage } from './imageIo';
import { AB_IMAGE_HOLD, armRevision, dispatchAbPass, resolveAbPlanner, startAbArm, type ArmName } from './interleavedAbArms';
import { abIntervals, abTiming, computePairwiseContinuous, extractProviderRefusal, loadAbPass, scoreAbPair, type AbPairResult, type AbRun } from './interleavedAbScore';
import { sealAbInputs } from './interleavedAbWorkerEntry';
import { pairAttemptNumericScore, preferenceToNumeric } from './pairwiseJudge';
import { loadRemovalRouteTasks } from './removalTasks';
import { developmentPath } from './removalPhysicsBank';
import { CENSUS_DEV_TASK_FILE, evalTaskSplit, FRAMING_ROUTE_TASKS } from './taskSets';
import { loadEvalTaskSelection, nearMissPath, resolveEvalPhotoPath, verifyEvalTaskFixtures } from './tasks';
import { EVAL_TASK_SETS, type EvalBox, type EvalTaskDefinition } from './types';

const ARM_NAMES = ['A', 'B', 'C'] as const;
const PAIRWISE_SCORING = 'order-balanced-continuous-v1';
const DEFAULT_JUDGE_WORKERS = 3;
const MAX_JUDGE_WORKERS = 4;
// While engine passes still run, judging shares the machine and the judge account with them.
const MAX_OVERLAP_JUDGE_WORKERS = 2;
type RubricEvidence = 'preservation-only' | 'target-and-preservation-crops';

export function interleaveAbPasses(arms: readonly ArmName[], passes: number) {
  return Array.from({ length: passes }, (_, index) =>
    (index % 2 ? [...arms].reverse() : arms).map(arm => ({ arm, pass: index + 1, id: `${arm}${index + 1}` }))).flat();
}

function bindings(values: string[] | undefined, labels: readonly string[], flag: string) {
  const result = new Map<string, string>();
  for (const assignment of values ?? []) {
    const split = assignment.indexOf('=');
    const label = assignment.slice(0, split);
    const value = assignment.slice(split + 1);
    if (split < 1 || !labels.includes(label) || !value || value.startsWith('-') || result.has(label)) {
      throw new Error(`Invalid ${flag} binding. Use ${labels[0]}=<value> and bind each label once.`);
    }
    result.set(label, value);
  }
  return result;
}

export function parseAbOptions(args: readonly string[]) {
  const { values } = parseArgs({ args: args.filter(arg => arg !== '--'), options: {
    arm: { type: 'string', multiple: true }, passes: { type: 'string', default: '3' }, out: { type: 'string' },
    'dry-run': { type: 'boolean' }, saved: { type: 'string', multiple: true }, 'verify-workers': { type: 'boolean' },
    rerender: { type: 'string' },
    'rubric-target-crops': { type: 'boolean' },
    tasks: { type: 'string' }, 'census-dev': { type: 'boolean' }, only: { type: 'string' },
    'removal-dev': { type: 'string' }, 'near-miss-root': { type: 'string' },
    live: { type: 'boolean' }, image: { type: 'string', multiple: true }, 'docker-socket': { type: 'string' },
    'sam-python': { type: 'string' }, 'sam-checkpoint': { type: 'string' }, 'sam-code-root': { type: 'string' },
    'budget-micros': { type: 'string' }, 'require-ties': { type: 'boolean' },
    'stop-on-provider-refusal': { type: 'boolean' },
    'planner-provider': { type: 'string' }, 'planner-model': { type: 'string' },
    'judge-workers': { type: 'string' }, 'judge-during-engine': { type: 'boolean' },
  } });
  const rawJudgeWorkers = values['judge-workers'] ?? String(DEFAULT_JUDGE_WORKERS);
  const judgeWorkers = /^[0-9]+$/.test(rawJudgeWorkers) ? Number(rawJudgeWorkers) : Number.NaN;
  assertJudgeWorkers(judgeWorkers);
  if (values.rerender) {
    if (!values.out || values.live || values['dry-run'] || values.arm?.length || values.saved?.length || values['rubric-target-crops']
      || values['judge-during-engine']) {
      throw new Error('Specify --rerender <archived report dir> --out <new directory> [--tasks <file>] on its own.');
    }
    if (values['census-dev']) values.tasks = CENSUS_DEV_TASK_FILE;
    return {
      values, arms: new Map<string, string>(), names: [] as ArmName[], passes: 0,
      schedule: [] as ReturnType<typeof interleaveAbPasses>, saved: new Map<string, string>(),
      images: new Map<string, string>(), budget: 0, planner: resolveAbPlanner(), judgeWorkers, judgeDuringEngine: false,
    };
  }
  const arms = bindings(values.arm, ARM_NAMES, '--arm');
  if (values['census-dev']) {
    if (values.tasks || values['removal-dev']) throw new Error('Select the census development set on its own.');
    values.tasks = CENSUS_DEV_TASK_FILE;
  }
  const names = ARM_NAMES.filter(arm => arms.has(arm));
  const passes = Number(values.passes);
  if (!values.out || !arms.has('A') || !arms.has('B') || !Number.isSafeInteger(passes) || passes < 1 || passes > 10
    || !!values.live === !!values['dry-run']) {
    throw new Error('Specify --arm A=<revision> --arm B=<revision> [--arm C=<revision>] --passes 1..10 --out <new directory> and exactly one of --dry-run or --live.');
  }
  const schedule = interleaveAbPasses(names, passes);
  const saved = bindings(values.saved, schedule.map(step => step.id), '--saved');
  const images = bindings(values.image, names, '--image');
  const budget = Number(values['budget-micros'] ?? 0);
  const samArgs = [values['sam-python'], values['sam-checkpoint'], values['sam-code-root']];
  if (values.live) {
    if (saved.size || values['verify-workers'] || (!values.only && !values['census-dev']) || images.size !== names.length || samArgs.some(value => !value)
      || !Number.isSafeInteger(budget) || (values['budget-micros'] !== undefined && budget !== 0 && budget < AB_IMAGE_HOLD)) {
      throw new Error('Live requires DEV --only or --census-dev, an image per arm, all three SAM paths, and either 0 image spending or an explicit cap of at least 500000 micros.');
    }
  } else if (saved.size !== schedule.length || values['budget-micros'] !== undefined || samArgs.some(Boolean)
    || (images.size && (!values['verify-workers'] || images.size !== names.length || [...images.values()].includes('build')))) {
    throw new Error('Dry runs require one --saved per pass. Local images are optional with --verify-workers and cannot be built in dry runs.');
  }
  const planner = resolveAbPlanner(values['planner-provider'], values['planner-model']);
  const judgeDuringEngine = !!values['judge-during-engine'];
  // The planner and critic share one provider; an agy-cli engine would compete with the agy-cli judge for its quota.
  if (judgeDuringEngine && planner.provider === 'agy-cli') {
    throw new Error('--judge-during-engine cannot be used when the planner or critic uses agy-cli.');
  }
  return { values, arms, names, passes, schedule, saved, images, budget, planner, judgeWorkers, judgeDuringEngine };
}

function assertJudgeWorkers(workers: number) {
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > MAX_JUDGE_WORKERS) {
    throw new Error(`Invalid --judge-workers value. Specify an integer from 1 to ${MAX_JUDGE_WORKERS}.`);
  }
}

function chooseTasks(all: readonly EvalTaskDefinition[], only: string | undefined) {
  const dev = all.filter(task => evalTaskSplit(task) === 'dev' && task.status === 'frontier');
  if (!only) return dev;
  return [...new Set(only.split(',').map(value => {
    const pick = value.trim().toLowerCase();
    const matches = pick ? dev.filter(task => task.id.toLowerCase() === pick || task.id.toLowerCase().startsWith(`${pick}-`)) : [];
    if (matches.length !== 1) throw new Error(`Expected one DEV request for ${value}.`);
    return matches[0]!;
  }))];
}

function savedBinding(value: string) {
  const match = /^(.*?)(?:#(r[1-9][0-9]*))?$/.exec(value);
  if (!match?.[1]) throw new Error('Invalid saved archive. Use /path/to/archive or /path/to/archive#r1.');
  return { path: resolve(match[1]), tag: match[2] };
}

export function assertMatchingTrials(first: ReadonlyMap<string, unknown>, next: ReadonlyMap<string, unknown>, label: string) {
  const extra = [...next.keys()].filter(id => !first.has(id));
  const missing = [...first.keys()].filter(id => !next.has(id));
  if (extra.length || missing.length) {
    throw new Error(`Unmatched trials in ${label}. Missing ${missing.join(', ') || 'none'}; unexpected ${extra.join(', ') || 'none'}.`);
  }
}

export function buildAbPassArgs(options: {
  readonly runPath: string;
  readonly out: string;
  readonly stepId: string;
  readonly taskIds: readonly string[];
  readonly customTasks: boolean;
  readonly taskFile: string;
  readonly budget: number;
  readonly stopOnProviderRefusal: boolean;
  readonly removal: string | null;
  readonly nearMiss: string | null;
}): string[] {
  return [
    '--out', options.runPath, '--split', 'dev', '--set', options.customTasks ? 'hard' : 'all', '--only', options.taskIds.join(','),
    '--concurrency', '1', '--skip-judge',
    ...(options.stopOnProviderRefusal ? ['--stop-on-provider-refusal'] : []),
    '--record-removal-masks', '--record-round-drafts',
    '--budget-micros', String(options.budget), '--budget-ledger', join(options.out, 'budget-ledger.json'), '--budget-scope', options.stepId,
    ...(options.budget === 0 ? ['--image-provider', 'none'] : []),
    '--image-cost-micros', String(AB_IMAGE_HOLD),
    ...(options.customTasks ? ['--tasks', options.taskFile] : []),
    ...(options.removal ? ['--removal-dev', options.removal] : []),
    ...(options.nearMiss ? ['--near-miss-root', options.nearMiss] : []),
  ];
}

function byArm(passRuns: ReadonlyMap<string, Map<string, AbRun>>, arms: readonly ArmName[], passes: number) {
  return Object.fromEntries(arms.map(arm => {
    const runs = Array.from({ length: passes }, (_, index) => [...passRuns.get(`${arm}${index + 1}`)!.values()]).flat();
    return [arm, {
      delivered: runs.filter(run => !!run.files.result).length,
      count: runs.length,
      refusals: runs.filter(run => extractProviderRefusal(run.record) !== null).length,
      firstDraftMs: abTiming(runs.map(run => run.record.firstDraftMs)),
      terminalMs: abTiming(runs.map(run => run.record.finalMs)),
    }];
  }));
}

const premortem = [
  'An arm could load the other revision’s Python or a retagged image. Detached checkouts, separate dependency trees, Git blob checks, packed programs from each worker process, and immutable Docker IDs catch drift before dispatch.',
  'A cached arm could hide provider drift. Fresh trials alternate direction each pass. Saved receipts are explicitly marked offline. Missing or unequal request grids fail matching.',
  'Rubric and position noise could create gains on identical images. The equality check runs before either judge opens. Changed images use the same Medium binding and three order-balanced pairwise repeats.',
  'A blurred seam could look cleaner. Registered structure strips show the source gradient and both overlay round-trip residuals. Unregistered strips are counted and omitted while voting continues on the comparison sheet. Review crops retain native pixels.',
  'Missing drafts, refusals or repeats on the same photo could inflate confidence. The report gives denominators, delivery and timing separately, and clusters paired intervals by source bytes.',
];

export interface AbTargetBoxDiagnostic {
  readonly left: number | null;
  readonly right: number | null;
}

export type AbReportRow = AbPairResult & Readonly<{
  targetBoxChangedPx?: AbTargetBoxDiagnostic;
}>;

export type AbTaskCohort = 'core' | 'canary' | 'other';

export interface AbCheckSummary {
  readonly id: string;
  readonly leftPassed: number;
  readonly rightPassed: number;
  readonly deltaPassed: number;
  readonly observed: number;
  readonly total: number;
  readonly identical: number;
  readonly regression: boolean;
  readonly interval: ReturnType<typeof abIntervals>;
}

export interface AbCohortSummary {
  readonly cohort: 'all' | 'core' | 'canary';
  readonly label: string;
  readonly total: number;
  readonly identical: number;
  readonly aggregate: ReturnType<typeof abIntervals>;
  readonly aggregateDeltaSum: number;
  readonly checks: readonly AbCheckSummary[];
}

export interface AbComparisonSummary {
  readonly pair: string;
  readonly rubric: ReturnType<typeof abIntervals>;
  readonly deliveredRubric: ReturnType<typeof abIntervals>;
  readonly pairwise: ReturnType<typeof abIntervals>;
  readonly pairwiseLegacy: ReturnType<typeof abIntervals>;
  readonly pairwiseDeliveryCount: number;
  readonly pairwiseSlots: Readonly<{ A: number; B: number; TIE: number }>;
  readonly cohorts: Readonly<{
    all: AbCohortSummary;
    core: AbCohortSummary | null;
    canary: AbCohortSummary | null;
  }>;
  readonly headline: Readonly<{
    cohort: 'core' | 'all';
    checkId: string;
    summary: AbCheckSummary;
  }> | null;
}

const PREFERRED_CHECK_ORDER = ['target-gone', 'surface-continuous', 'preserved'] as const;

export function abTaskCohort(taskId: string): AbTaskCohort {
  const match = /^C(\d+)(?:-|$)/i.exec(taskId);
  if (!match) return 'other';
  const index = Number(match[1]);
  if (index >= 1 && index <= 10) return 'core';
  if (index >= 11 && index <= 24) return 'canary';
  return 'other';
}

export function countTargetBoxChangedPx(
  source: RgbaImage,
  result: RgbaImage | null,
  boxes: readonly EvalBox[] | undefined,
): number | null {
  if (!result || !boxes?.length) return null;
  const report = computeOutsideChangeReport(source, result, {
    approvedBoxes: null,
    evaluationTargetBoxes: boxes,
    engineMaskAlpha8: null,
  });
  return report.insideTarget?.changedGt0 ?? null;
}

function extractNamedChecks(side: AbPairResult['absolute']['left']): readonly { readonly id: string; readonly pass: boolean }[] {
  if (!side || !Array.isArray(side.checks)) return [];
  const out: { readonly id: string; readonly pass: boolean }[] = [];
  for (const item of side.checks) {
    if (typeof item === 'object' && item !== null && 'id' in item && 'label' in item) {
      out.push({ id: item.id, pass: item.label === 'pass' });
    }
  }
  return out;
}

function orderedCheckIds(rows: readonly AbPairResult[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    for (const side of [row.absolute.left, row.absolute.right]) {
      for (const check of extractNamedChecks(side)) seen.add(check.id);
    }
  }
  const preferred = PREFERRED_CHECK_ORDER.filter(id => seen.has(id));
  const rest = [...seen].filter(id => !PREFERRED_CHECK_ORDER.includes(id as typeof PREFERRED_CHECK_ORDER[number])).sort();
  return [...preferred, ...rest];
}

function checkScoreForSide(
  side: AbPairResult['absolute']['left'],
  delivered: boolean,
  checkId: string,
): number | null {
  if (!delivered) return 0;
  const verdict = extractNamedChecks(side).find(check => check.id === checkId);
  if (!verdict) return null;
  return verdict.pass ? 1 : 0;
}

function summarizeCohort(
  cohort: 'all' | 'core' | 'canary',
  label: string,
  rows: readonly AbPairResult[],
  checkIds: readonly string[],
): AbCohortSummary {
  const identical = rows.filter(row => row.same).length;
  const aggregate = abIntervals(rows, row => row.rubricDelta);
  let aggregateDeltaSum = 0;
  for (const row of rows) {
    if (row.rubricDelta !== null) aggregateDeltaSum += row.rubricDelta;
  }
  const checks: AbCheckSummary[] = checkIds.map(id => {
    let leftPassed = 0;
    let rightPassed = 0;
    let deltaPassed = 0;
    let observed = 0;
    const perRowDelta = (row: AbPairResult): number | null => {
      if (row.same) return 0;
      const left = checkScoreForSide(row.absolute.left, row.left.resultDigest !== null, id);
      const right = checkScoreForSide(row.absolute.right, row.right.resultDigest !== null, id);
      if (left === null || right === null) return null;
      return right - left;
    };
    for (const row of rows) {
      if (row.same) {
        observed++;
        continue;
      }
      const left = checkScoreForSide(row.absolute.left, row.left.resultDigest !== null, id);
      const right = checkScoreForSide(row.absolute.right, row.right.resultDigest !== null, id);
      if (left === null || right === null) continue;
      observed++;
      leftPassed += left;
      rightPassed += right;
      deltaPassed += right - left;
    }
    const interval = abIntervals(rows, perRowDelta);
    return {
      id,
      leftPassed,
      rightPassed,
      deltaPassed,
      observed,
      total: rows.length,
      identical,
      regression: deltaPassed < 0,
      interval,
    };
  });
  return { cohort, label, total: rows.length, identical, aggregate, aggregateDeltaSum, checks };
}

export function summarizeAbComparisons(rows: readonly AbPairResult[]): AbComparisonSummary[] {
  const checkIds = orderedCheckIds(rows);
  return [...new Set(rows.map(row => row.id.split('-')[0]!))].map(pair => {
    const pairRows = rows.filter(row => row.id.startsWith(`${pair}-`));
    const delivered = pairRows.filter(row => row.left.resultDigest !== null && row.right.resultDigest !== null);
    const coreRows = pairRows.filter(row => abTaskCohort(row.task) === 'core');
    const canaryRows = pairRows.filter(row => abTaskCohort(row.task) === 'canary');
    const all = summarizeCohort('all', 'All', pairRows, checkIds);
    const core = coreRows.length > 0 ? summarizeCohort('core', 'Core (C01–C10)', coreRows, checkIds) : null;
    const canary = canaryRows.length > 0 ? summarizeCohort('canary', 'Canary (C11–C24)', canaryRows, checkIds) : null;
    const coreTargetGone = core?.checks.find(check => check.id === 'target-gone') ?? null;
    const allTargetGone = all.checks.find(check => check.id === 'target-gone') ?? null;
    const headline = coreTargetGone
      ? { cohort: 'core' as const, checkId: 'target-gone', summary: coreTargetGone }
      : allTargetGone
        ? { cohort: 'all' as const, checkId: 'target-gone', summary: allTargetGone }
        : null;
    const pairwiseSlots = { A: 0, B: 0, TIE: 0 };
    for (const row of pairRows) {
      for (const attempt of row.attempts) {
        for (const { vote } of attempt.votes) {
          if (vote) pairwiseSlots[vote.winner]++;
        }
      }
    }
    return {
      pair,
      rubric: abIntervals(pairRows, row => row.rubricDelta),
      deliveredRubric: abIntervals(delivered, row => row.rubricDelta),
      pairwise: abIntervals(pairRows, row => row.pairwiseContinuous ?? null),
      pairwiseLegacy: abIntervals(pairRows, row => row.pairwise === null ? null : preferenceToNumeric(row.pairwise)),
      pairwiseDeliveryCount: pairRows.length - delivered.length,
      pairwiseSlots,
      cohorts: { all, core, canary },
      headline,
    };
  });
}

function intervalText(metric: ReturnType<typeof abIntervals>) {
  const estimate = metric.estimate;
  if (!estimate) return '—';
  const interval = estimate.interval?.map(value => value.toFixed(4)).join(', ') ?? 'unavailable';
  return `${estimate.difference.toFixed(4)} (${interval}, ${estimate.photos} photos)`;
}

export function liveComparisonLine(estimate: NonNullable<ReturnType<typeof abIntervals>['estimate']>, label = 'Rubric') {
  if (!estimate.interval || estimate.detectableDifference === null) return null;
  const [low, high] = estimate.interval;
  const mde = estimate.detectableDifference;
  const power = Math.abs(estimate.difference) < mde ? 'below MDE'
    : low <= 0 && high >= 0 ? 'inconclusive' : 'resolved';
  return `${label} ${estimate.difference.toFixed(4)} (90% CI [${low.toFixed(4)}, ${high.toFixed(4)}], MDE ${mde.toFixed(4)}, ${power})`;
}

function pairwiseSummaryLine(metric: ReturnType<typeof abIntervals>, label: string, delivery?: number) {
  const { estimate, observed, total } = metric;
  const score = (estimate && liveComparisonLine(estimate, label)) ?? `${label} ${estimate?.difference.toFixed(4) ?? '—'}`;
  const coverage = [`${observed}/${total}`, ...(estimate ? [`${estimate.photos} photos`] : []),
    ...(delivery === undefined ? [] : [`${delivery} delivery`])];
  return `${score} [${coverage.join(', ')}]`;
}

function signedCount(delta: number, denom: number) {
  return `${delta > 0 ? '+' : ''}${delta}/${denom}`;
}

function checkStatusTag(summary: AbCheckSummary) {
  if (summary.identical === summary.total) return 'identical';
  if (summary.deltaPassed < 0) return 'regression';
  if (summary.deltaPassed > 0) return 'gain';
  return 'tie';
}

function formatHeadlineLine(comparison: AbComparisonSummary): string | null {
  if (!comparison.headline) return null;
  const leftArm = comparison.pair[0] ?? 'A';
  const rightArm = comparison.pair[1] ?? 'B';
  const { cohort, checkId, summary } = comparison.headline;
  const scope = cohort === 'core' ? 'core C01–C10' : 'all';
  const ratio = summary.observed > 0 ? (summary.deltaPassed / summary.observed).toFixed(4) : '—';
  const canaryNote = comparison.cohorts.canary
    ? ` | Canary (C11–C24): ${comparison.cohorts.canary.identical}/${comparison.cohorts.canary.total} identical`
    : '';
  return `- ${comparison.pair} · Headline ${scope} ${checkId}: ${leftArm} ${summary.leftPassed}/${summary.total} vs ${rightArm} ${summary.rightPassed}/${summary.total} (delta ${signedCount(summary.deltaPassed, summary.total)}, ${ratio}, ${checkStatusTag(summary)})${canaryNote}`;
}

interface AbReport {
  verdict: string; offline: boolean; revisions: Record<string, string>; order: readonly string[]; judge: string | null;
  planner?: string | null; rubricEvidence?: RubricEvidence;
  arms: Record<string, { delivered: number; count: number; refusals?: number; firstDraftMs: ReturnType<typeof abTiming>; terminalMs: ReturnType<typeof abTiming> }>; rows: readonly AbReportRow[];
}

export function formatAbReport(report: AbReport) {
  const comparisons = summarizeAbComparisons(report.rows);
  const liveMetric = (metric: ReturnType<typeof abIntervals>, label: string) =>
    (metric.estimate && liveComparisonLine(metric.estimate, label)) ?? `${label} interval and MDE unavailable`;
  const summaryLines = comparisons.flatMap(comparison => {
    const headline = formatHeadlineLine(comparison);
    const aggLine = report.offline
      ? `- ${comparison.pair} · Aggregate rubric ${intervalText(comparison.rubric)} | Both delivered ${intervalText(comparison.deliveredRubric)} | Pairwise ${intervalText(comparison.pairwise)}`
      : `- ${comparison.pair} · ${[
          liveMetric(comparison.rubric, 'Aggregate rubric'),
          liveMetric(comparison.deliveredRubric, 'Both delivered'),
          liveMetric(comparison.pairwise, 'Pairwise'),
        ].join(' | ')}`;
    const { A, B, TIE } = comparison.pairwiseSlots;
    return [
      ...(headline ? [headline] : []), aggLine,
      `- ${comparison.pair} · ${pairwiseSummaryLine(comparison.pairwise, `Pairwise continuous (${PAIRWISE_SCORING})`, comparison.pairwiseDeliveryCount)}`,
      `- ${comparison.pair} · ${pairwiseSummaryLine(comparison.pairwiseLegacy, 'Pairwise legacy majority')}`,
      ...(A + B + TIE > 0 ? [`- ${comparison.pair} · Pairwise slot counts (diagnostic): A ${A} / B ${B} / TIE ${TIE}`] : []),
    ];
  });
  const perCheckTableRows = comparisons.flatMap(comparison => {
    const leftArm = comparison.pair[0] ?? 'A';
    const rightArm = comparison.pair[1] ?? 'B';
    const groups = [comparison.cohorts.core, comparison.cohorts.canary, comparison.cohorts.all]
      .filter((group): group is AbCohortSummary => group !== null);
    return groups.flatMap(group => {
      const checkLines = group.checks.map(check => {
        const leftCol = check.identical === check.total ? `— (${check.identical}/${check.total} identical)` : `${leftArm} ${check.leftPassed}/${check.total}`;
        const rightCol = check.identical === check.total ? `— (${check.identical}/${check.total} identical)` : `${rightArm} ${check.rightPassed}/${check.total}`;
        const deltaCol = `${signedCount(check.deltaPassed, check.total)} (${checkStatusTag(check)})`;
        const metricCol = report.offline ? intervalText(check.interval) : liveMetric(check.interval, check.id);
        return `| ${comparison.pair} | ${group.label} | ${check.id} | ${leftCol} | ${rightCol} | ${deltaCol} | ${metricCol} | ${check.identical}/${check.total} |`;
      });
      const aggMetric = report.offline ? intervalText(group.aggregate) : liveMetric(group.aggregate, 'Aggregate');
      const aggDeltaFrac = `${group.aggregateDeltaSum > 0 ? '+' : ''}${group.aggregateDeltaSum.toFixed(2)}/${group.total}`;
      return [
        ...checkLines,
        `| ${comparison.pair} | ${group.label} | aggregate | — | — | ${aggDeltaFrac} | ${aggMetric} | ${group.identical}/${group.total} |`,
      ];
    });
  });
  const formatTargetBox = (diag: AbTargetBoxDiagnostic | undefined) =>
    diag && (diag.left !== null || diag.right !== null)
      ? `${diag.left ?? '—'} / ${diag.right ?? '—'}`
      : '—';
  const lines = [
    `# ${report.verdict}`, '', '## Pre-mortem', '', ...premortem.map(point => `- ${point}`), '',
    report.offline
      ? 'Mode: saved DEV receipts. No live judge calls. Arm revisions identify the requested snapshots. Archive revisions are recorded per pair in report.json.'
      : `Mode: fresh DEV trials.${report.planner ? ` Planner/critic: ${report.planner}.` : ''} Judge: ${report.judge ?? 'no calls needed'}.`,
    `Pairwise scoring: ${PAIRWISE_SCORING}. Rubric evidence: ${report.rubricEvidence ?? 'preservation-only'}.`,
    `Pass order: ${report.order.join(' → ')}`, '', ...summaryLines, '',
    '## Arms', '', '| Arm | Revision | Delivered | First draft p50 / p90 (ms) | Terminal p50 / p90 (ms) |',
    '|---|---|---:|---:|---:|',
    ...Object.entries(report.arms).map(([name, totals]) => {
      const timings = ({ median, p90, n }: ReturnType<typeof abTiming>) => `${median ?? '—'} / ${p90 ?? '—'} (n=${n})`;
      return `| ${name} | ${report.revisions[name]} | ${totals.delivered}/${totals.count} | ${timings(totals.firstDraftMs)} | ${timings(totals.terminalMs)} |`;
    }), '', '## Per-check paired deltas', '',
    'Per-check paired deltas from saved `absolute.checks` (right minus left). Core (C01–C10) and Canary (C11–C24) are reported separately alongside totals; `preserved` is never zeroed or conditioned.',
    '', '| Pair | Cohort | Check | Left pass | Right pass | Delta | Mean delta and 90% interval | Identical |',
    '|---|---|---|---|---|---|---|---:|',
    ...perCheckTableRows,
    '', '## Paired effects (aggregate)', '',
    'Differences are right minus left. The 90% bootstrap interval resamples source photos, keeping their repeats together. An undelivered draft earns zero rubric credit. Byte-identical outputs fix the paired delta at zero without assigning absolute credit. Unresolved pairs stay out of the interval.',
    '', '| Arms | Aggregate rubric difference and 90% interval | Rubric coverage | Pairwise difference and 90% interval | Pairwise coverage |',
    '|---|---|---:|---|---:|',
    ...comparisons.map(row => `| ${row.pair} | ${report.offline ? intervalText(row.rubric) : liveMetric(row.rubric, 'Aggregate rubric')} | ${row.rubric.observed}/${row.rubric.total} | ${report.offline ? intervalText(row.pairwise) : liveMetric(row.pairwise, 'Pairwise')} | ${row.pairwise.observed}/${row.pairwise.total} |`),
    '', '## Requests', '', '| Pair | Request | Pass | Rubric | Pairwise continuous / legacy | Split (legacy) | Fit strips | Target box changed px (info) | Native crops | Cause |',
    '|---|---|---:|---|---|---|---:|---|---|---|',
    ...report.rows.map(row => {
      const pairwise = `${row.pairwiseContinuous?.toFixed(4) ?? '—'} / ${row.pairwise ?? 'unscored'} (${row.pairwiseBasis})`;
      const strips = [row.structure.length, ...(row.unsupportedFits ? [`${row.unsupportedFits} unavailable`] : []),
        ...(row.unregisteredStructureStrips ? [`${row.unregisteredStructureStrips} unregistered`] : [])].join(' / ');
      return `| ${row.id.split('-')[0]} | ${row.task} #${row.photoIndex + 1} | ${row.pass} | ${row.rubric ?? 'unscored'} | ${pairwise} | ${row.split ? 'Yes' : ''} | ${strips} | ${formatTargetBox(row.targetBoxChangedPx)} | ${row.crops.map((file, index) => `[${index + 1}](evidence/${file})`).join(', ')} | ${row.cause} |`;
    }),
    '',
  ];
  return { markdown: lines.join('\n'), comparisons };
}

async function writeReport(out: string, report: AbReport) {
  const { markdown, comparisons } = formatAbReport(report);
  await writeFile(join(out, 'report.md'), markdown, { mode: 0o600 });
  const metadata = { pairwiseScoring: PAIRWISE_SCORING, rubricEvidence: report.rubricEvidence ?? 'preservation-only' };
  await writeFile(join(out, 'report.json'), JSON.stringify({ ...report, ...metadata, comparisons }, null, 2) + '\n', { mode: 0o600 });
}

async function targetBoxChangedPxFromRun(run: AbRun): Promise<number | null> {
  const boxes = run.task.evaluationTargetBoxes;
  if (!boxes?.length || !run.files.result) return null;
  const recorded = run.record.outsideChange;
  if (recorded?.basis === 'evaluation-target-boxes' && recorded.insideTarget) {
    return recorded.insideTarget.changedGt0;
  }
  const [source, result] = await Promise.all([readImageRgba(run.files.source), readImageRgba(run.files.result)]);
  return countTargetBoxChangedPx(source, result, boxes);
}

async function targetBoxChangedPxFromArchive(
  sourceDir: string,
  side: AbPairResult['left'],
  boxes: readonly EvalBox[] | undefined,
): Promise<number | null> {
  if (!boxes?.length || !side.result) return null;
  const passDir = join(sourceDir, basename(side.archive));
  assertDevPath(passDir);
  const receiptPath = join(passDir, side.receipt);
  const receiptStat = await lstat(receiptPath).catch(() => null);
  if (receiptStat?.isFile()) {
    const parsed: unknown = JSON.parse(await readFile(receiptPath, 'utf8'));
    if (isRecord(parsed) && isRecord(parsed.outsideChange)
      && parsed.outsideChange.basis === 'evaluation-target-boxes'
      && isRecord(parsed.outsideChange.insideTarget)
      && typeof parsed.outsideChange.insideTarget.changedGt0 === 'number') {
      return parsed.outsideChange.insideTarget.changedGt0;
    }
  }
  const sourcePath = join(passDir, `runs/${side.runKey}/source.png`);
  const resultPath = join(passDir, side.result);
  const [srcStat, resStat] = await Promise.all([lstat(sourcePath).catch(() => null), lstat(resultPath).catch(() => null)]);
  if (!srcStat?.isFile() || !resStat?.isFile()) return null;
  const [source, result] = await Promise.all([readImageRgba(sourcePath), readImageRgba(resultPath)]);
  return countTargetBoxChangedPx(source, result, boxes);
}

export async function rerenderInterleavedAbReport(input: {
  readonly sourceDir: string;
  readonly outDir: string;
  readonly tasksFile?: string;
}) {
  const sourceDir = await developmentPath(input.sourceDir, false);
  const outDir = await developmentPath(input.outDir, true);
  assertDevPath(sourceDir);
  assertDevPath(outDir);
  const reportPath = join(sourceDir, 'report.json');
  assertDevPath(reportPath);
  const archived = JSON.parse(await readFile(reportPath, 'utf8')) as {
    verdict: string;
    offline: boolean;
    revisions: Record<string, string>;
    order: readonly string[];
    judge: string | null;
    planner?: string | null;
    rubricEvidence?: RubricEvidence;
    arms: ReturnType<typeof byArm>;
    rows: readonly AbPairResult[];
  };
  const hasCensusRows = archived.rows.some(row => abTaskCohort(row.task) !== 'other');
  const taskPath = input.tasksFile ? resolve(input.tasksFile) : hasCensusRows ? resolve(CENSUS_DEV_TASK_FILE) : null;
  const taskBoxes = new Map<string, readonly EvalBox[]>();
  if (taskPath) {
    assertDevPath(taskPath);
    const selection = await loadEvalTaskSelection(taskPath, ['hard']);
    for (const task of selection.tasks) {
      if (task.evaluationTargetBoxes?.length) taskBoxes.set(task.id, task.evaluationTargetBoxes);
    }
  }
  const rows: AbReportRow[] = await Promise.all(archived.rows.map(async row => {
    const boxes = taskBoxes.get(row.task);
    const [leftPx, rightPx] = await Promise.all([
      targetBoxChangedPxFromArchive(sourceDir, row.left, boxes),
      targetBoxChangedPxFromArchive(sourceDir, row.right, boxes),
    ]);
    const attempts = row.attempts.map(attempt => ({ ...attempt, numericScore: pairAttemptNumericScore(attempt) }));
    const pairwiseContinuous = computePairwiseContinuous({
      same: row.same, leftDelivered: row.left.resultDigest !== null, rightDelivered: row.right.resultDigest !== null, attempts,
    });
    return {
      ...row, attempts, pairwiseContinuous, targetBoxChangedPx: { left: leftPx, right: rightPx },
      unregisteredStructureStrips: row.unregisteredStructureStrips ?? row.unsupportedFits ?? 0,
    };
  }));
  await mkdir(dirname(outDir), { recursive: true, mode: 0o700 });
  if (await realpath(dirname(outDir)) !== dirname(outDir)) throw new Error('Expected a non-symlink output parent.');
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  const payload = {
    verdict: archived.verdict,
    offline: true,
    revisions: archived.revisions,
    order: archived.order,
    judge: archived.judge,
    planner: archived.planner ?? null,
    rubricEvidence: archived.rubricEvidence ?? 'preservation-only',
    arms: archived.arms,
    rows,
  };
  const { markdown, comparisons } = formatAbReport(payload);
  await writeReport(outDir, payload);
  return { outDir, markdown, comparisons, rows };
}

export interface AbJudgeJob {
  readonly id: string;
  readonly pass: number;
  readonly left: AbRun;
  readonly right: AbRun;
}

/** Lists pair jobs in report order: arm pair, then pass, then request. */
export function buildAbJudgeJobs(
  names: readonly ArmName[], passList: readonly number[], passRuns: ReadonlyMap<string, ReadonlyMap<string, AbRun>>,
): AbJudgeJob[] {
  const jobs: AbJudgeJob[] = [];
  for (const [index, left] of names.entries()) {
    for (const right of names.slice(index + 1)) {
      for (const pass of passList) {
        const leftRuns = passRuns.get(`${left}${pass}`)!;
        const rightRuns = passRuns.get(`${right}${pass}`)!;
        for (const [key, leftRun] of leftRuns) {
          jobs.push({ id: `${left}${right}-p${pass}-${key.replace('#', '-photo-')}`, pass, left: leftRun, right: rightRuns.get(key)! });
        }
      }
    }
  }
  return jobs;
}

export interface AbJudgeContext {
  readonly getJudge?: () => Promise<CalibrationJudge>;
  readonly evidence: string;
  readonly signal: AbortSignal;
  readonly rubricTargetCrops?: boolean;
}

/**
 * Scores queued pair jobs with at most `limit` running at once. Each pair writes only files prefixed by its own id
 * and results are keyed by id, so completion order cannot change the report. The first failure stops every sibling
 * and no queued job starts after it.
 */
export function createAbJudgePool(input: AbJudgeContext & { readonly limit: number }) {
  assertJudgeWorkers(input.limit);
  let limit = input.limit;
  const pending: AbJudgeJob[] = [];
  const seen = new Set<string>();
  const results = new Map<string, AbReportRow>();
  const active = new Set<Promise<void>>();
  const stop = new AbortController();
  const jobSignal = AbortSignal.any([input.signal, stop.signal]);
  let failed = false;
  let failure: unknown = null;
  const score = async (job: AbJudgeJob): Promise<AbReportRow> => {
    const scored = await scoreAbPair({ id: job.id, pass: job.pass, left: job.left, right: job.right, getJudge: input.getJudge,
      out: input.evidence, signal: jobSignal, rubricTargetCrops: input.rubricTargetCrops });
    const [leftTargetPx, rightTargetPx] = await Promise.all([targetBoxChangedPxFromRun(job.left), targetBoxChangedPxFromRun(job.right)]);
    return { ...scored, targetBoxChangedPx: { left: leftTargetPx, right: rightTargetPx } };
  };
  const pump = () => {
    while (!jobSignal.aborted && active.size < limit && pending.length) {
      const job = pending.shift()!;
      const task: Promise<void> = score(job).then(row => { results.set(job.id, row); }, (error: unknown) => {
        if (!failed) {
          failed = true;
          failure = error;
          stop.abort(error);
        }
      }).finally(() => {
        active.delete(task);
        pump();
      });
      active.add(task);
    }
  };
  const settle = async () => {
    while (active.size) await Promise.allSettled([...active]);
  };
  return {
    /** Queues jobs not queued before. */
    enqueue(jobs: readonly AbJudgeJob[]) {
      for (const job of jobs) {
        if (seen.has(job.id)) continue;
        seen.add(job.id);
        pending.push(job);
      }
      pump();
    },
    throwIfFailed() {
      if (failed) throw failure;
    },
    /** Raises the bound to `finalLimit`, waits for every queued job and returns rows keyed by job id. */
    async finish(finalLimit = limit) {
      assertJudgeWorkers(finalLimit);
      limit = finalLimit;
      pump();
      await settle();
      if (failed) throw failure;
      input.signal.throwIfAborted();
      return results as ReadonlyMap<string, AbReportRow>;
    },
    /** Cancels queued and running jobs and resolves once every running job has settled. */
    async abortAndSettle(reason: unknown) {
      pending.length = 0;
      stop.abort(reason);
      await settle();
    },
  };
}

export async function judgeAbPairs(
  input: AbJudgeContext & {
    readonly names: readonly ArmName[];
    readonly passes: number;
    readonly passRuns: ReadonlyMap<string, ReadonlyMap<string, AbRun>>;
    readonly workers: number;
  },
  pool = createAbJudgePool({ ...input, limit: input.workers }),
): Promise<AbReportRow[]> {
  assertJudgeWorkers(input.workers);
  input.signal.throwIfAborted();
  const jobs = buildAbJudgeJobs(input.names, Array.from({ length: input.passes }, (_, index) => index + 1), input.passRuns);
  pool.enqueue(jobs);
  const results = await pool.finish(input.workers);
  return jobs.map(job => results.get(job.id)!);
}

export function abReportOutcome(rows: readonly Pick<AbPairResult, 'same' | 'incomplete'>[], live: boolean, expectTies: boolean) {
  const ties = rows.filter(row => row.same).length;
  const incomplete = rows.some(row => row.incomplete);
  const smokeFailed = expectTies && ties !== rows.length;
  const verdict = smokeFailed ? `Tie smoke failed (${ties}/${rows.length} byte-identical delivered pairs)`
    : incomplete ? 'Judge evidence is incomplete'
      : ties === rows.length ? `All ${ties} delivered pairs tied with zero judge calls`
        : live ? `Scored ${rows.length} fresh pairs (${ties} byte-identical)` : `Rendered ${rows.length} saved pairs (${ties} byte-identical)`;
  return { complete: !incomplete && !smokeFailed, verdict };
}

export async function runInterleavedAb(args: readonly string[], signal: AbortSignal) {
  const { values, arms, names, passes, schedule, saved, images, budget, planner, judgeWorkers, judgeDuringEngine } = parseAbOptions(args);
  if (values.rerender) {
    const rerendered = await rerenderInterleavedAbReport({
      sourceDir: values.rerender,
      outDir: values.out!,
      tasksFile: values.tasks,
    });
    console.log(`[ab] Re-rendered ${rerendered.rows.length} archived pairs offline. Report: ${join(rerendered.outDir, 'report.md')}`);
    return { complete: true, rows: rerendered.rows };
  }
  const live = !!values.live;
  for (const path of [values.out!, values.tasks, values['removal-dev'], values['near-miss-root']]) {
    if (path) await developmentPath(path, path === values.out);
  }
  const out = resolve(values.out!);
  const taskFile = resolve(values.tasks ?? 'scripts/engine-eval/tasks.json');
  const removal = values['removal-dev'] ? resolve(values['removal-dev']) : null;
  const nearMiss = values['near-miss-root'] ? resolve(values['near-miss-root']) : null;
  for (const path of [out, taskFile, removal, nearMiss]) if (path) {
    assertDevPath(path);
    if (path !== out) assertDevPath(await realpath(path));
  }
  const revisions = Object.fromEntries(await Promise.all(names.map(async name => [name, await armRevision(arms.get(name)!, signal)])));
  const selection = await loadEvalTaskSelection(taskFile, values.tasks ? ['hard'] : EVAL_TASK_SETS);
  const available = values['census-dev'] ? selection.tasks : [
    ...selection.tasks, ...(removal ? await loadRemovalRouteTasks(removal) : []),
    ...FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'dev'),
  ];
  const selected = chooseTasks(available, values.only);
  const tasks = new Map(selected.map(task => [task.id, task]));
  if (!tasks.size) throw new Error('No DEV requests selected.');
  if (live || (values['verify-workers'] && values.only)) {
    for (const task of selected) {
      for (const path of [...task.photoPaths, ...(task.referencePhotoPaths ?? [])]) {
        if (/holdout|heldout|held[-_]out/i.test(path)) throw new Error('The development evaluator accepts development photos only.');
        const file = await developmentPath(resolveEvalPhotoPath(path, selection.defaultPhotoRoot));
        if (values['census-dev'] && path !== createHash('sha256').update(await readFile(file)).digest('hex') + '.jpg') {
          throw new Error('Census development original does not match its pinned digest.');
        }
      }
      const prior = nearMissPath(task, nearMiss);
      if (prior) await developmentPath(prior);
    }
    if (live) await verifyEvalTaskFixtures(selected, selection.defaultPhotoRoot, nearMiss);
  }
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  if (await realpath(dirname(out)) !== dirname(out)) throw new Error('Expected a non-symlink output parent.');
  await mkdir(out, { mode: 0o700 });
  const evidence = join(out, 'evidence');
  await mkdir(evidence, { mode: 0o700 });
  const workers = new Map<ArmName, Awaited<ReturnType<typeof startAbArm>>>();
  const passRuns = new Map<string, Map<string, AbRun>>();
  const order: string[] = [];
  const expectTies = values['require-ties'] || (live && passes === 1 && names.length === 2 && revisions.A === revisions.B
    && selected.length === 1 && /^R01-/.test(selected[0]!.id));
  const rubricTargetCrops = !!values['rubric-target-crops'];
  const rubricEvidence: RubricEvidence = live && !expectTies && rubricTargetCrops ? 'target-and-preservation-crops' : 'preservation-only';
  const options = {
    live, revisions, passes, order: schedule.map(step => step.id), budget,
    plannerProvider: planner.provider, plannerModel: planner.model,
    tasks: [...tasks.keys()], judge: CALIBRATION_MODELS['agy-cli'],
    pairwiseScoring: PAIRWISE_SCORING, rubricEvidence,
  };
  await writeFile(join(out, 'plan.json'), JSON.stringify(options, null, 2) + '\n', { mode: 0o600 });
  const fixturePlan = { ids: [...tasks.keys()], tasks: values.tasks ? taskFile : null, removal, nearMiss };
  const expectedInputs = live || values['verify-workers'] && values.only ? await sealAbInputs(fixturePlan) : undefined;
  const inputPlan = expectedInputs ? join(out, 'fixture-plan.json') : undefined;
  if (inputPlan) await writeFile(inputPlan, JSON.stringify(fixturePlan) + '\n', { mode: 0o600 });
  let closeError: unknown = null;
  let hasCloseError = false;
  let judge: Promise<CalibrationJudge> | undefined;
  const getJudge = live && !expectTies ? () => judge ??= openCalibrationJudge('agy-cli', signal, 'medium') : undefined;
  const judgePool = createAbJudgePool({
    getJudge, evidence, signal, rubricTargetCrops,
    limit: judgeDuringEngine ? Math.min(MAX_OVERLAP_JUDGE_WORKERS, judgeWorkers) : judgeWorkers,
  });
  let enginePassesDone = false;
  try {
    if (live || values['verify-workers']) {
      for (const name of names) {
        signal.throwIfAborted();
        const sam = live ? { python: resolve(values['sam-python']!), checkpoint: resolve(values['sam-checkpoint']!), code: resolve(values['sam-code-root']!) } : undefined;
        const worker = await startAbArm({ root: out, name, revision: revisions[name]!, image: images.get(name),
          socket: values['docker-socket'] && resolve(values['docker-socket']), live, paid: budget > 0,
          plannerProvider: planner.provider, plannerModel: planner.model, sam, signal, inputPlan, expectedInputs });
        workers.set(name, worker);
        const baseline = workers.get('A')!;
        if (name !== 'A' && ([...workers.entries()].some(([label, active]) => label !== name && active.receipt.port === worker.receipt.port)
          || !isDeepStrictEqual(worker.receipt.worker.routing, baseline.receipt.worker.routing)
          || !isDeepStrictEqual(worker.receipt.worker.imageService, baseline.receipt.worker.imageService))) {
          throw new Error(`Arm ${name} shares a port or advertises different model routes.`);
        }
        if (name !== 'A' && revisions.A === revisions[name]
          && (!isDeepStrictEqual(worker.receipt.hostPythonSha256, baseline.receipt.hostPythonSha256)
            || !isDeepStrictEqual(worker.receipt.probe, baseline.receipt.probe))) {
          throw new Error(`Same-revision arm ${name} packed different Python.`);
        }
        if (name !== 'A' && expectTies && worker.receipt.image?.id !== baseline.receipt.image?.id) {
          throw new Error('The tie smoke needs the same sandbox image ID on both arms.');
        }
      }
    }

    if (live) {
      console.log('[ab] Running default-route strict-schema smoke turn (codex-cli)...');
      const smoke = await runDefaultRouteLayerProgramSmoke({ signal });
      console.log(`[ab] Default-route smoke passed (${smoke.provider}/${smoke.model}, ${smoke.proposalKind}, ${smoke.elapsedMs} ms).`);
    }

    for (const step of schedule) {
      signal.throwIfAborted();
      console.log(`[ab] ${live ? 'Running' : 'Reading'} ${step.id}`);
      const archived = saved.get(step.id);
      if (archived) await developmentPath(archived.replace(/#r[1-9][0-9]*$/, ''));
      const run = archived ? savedBinding(archived) : { path: join(out, `pass-${step.id}`), tag: undefined };
      if (!archived) {
        await dispatchAbPass(workers.get(step.arm)!, buildAbPassArgs({
          runPath: run.path, out, stepId: step.id, taskIds: [...tasks.keys()],
          customTasks: !!values.tasks, taskFile, budget,
          stopOnProviderRefusal: !!values['stop-on-provider-refusal'],
          removal, nearMiss,
        }), signal);
      }
      const trial = await loadAbPass(run.path, tasks, run.tag);
      if (!trial.size) throw new Error(`No matching requests in ${step.id}.`);
      if (live && [...trial.values()].some(receipt => receipt.archiveRevision !== revisions[step.arm])) {
        throw new Error(`Trial ${step.id} did not checkpoint its pinned engine revision.`);
      }
      const expected = (values.only || values['census-dev'])
        ? new Map(selected.flatMap(task => task.photoPaths.map((_path, index) => [`${task.id}#${index + 1}`, true]))) : null;
      assertMatchingTrials(expected ?? passRuns.values().next().value ?? trial, trial, step.id);
      passRuns.set(step.id, trial);
      order.push(step.id);
      if (judgeDuringEngine) {
        judgePool.throwIfFailed();
        if (names.every(arm => passRuns.has(`${arm}${step.pass}`))) judgePool.enqueue(buildAbJudgeJobs(names, [step.pass], passRuns));
      }
    }
    enginePassesDone = true;
  } finally {
    if (!enginePassesDone) await judgePool.abortAndSettle(new Error('Engine passes stopped before judging finished.'));
    const outcomes = await Promise.allSettled([...workers.values()].map(worker => worker.close()));
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected' && !hasCloseError) {
        hasCloseError = true;
        closeError = outcome.reason;
      }
    }
  }
  if (hasCloseError) {
    await judgePool.abortAndSettle(closeError);
    throw closeError;
  }
  const rows = await judgeAbPairs({ names, passes, passRuns, getJudge, evidence, signal, rubricTargetCrops, workers: judgeWorkers }, judgePool);

  const { complete, verdict } = abReportOutcome(rows, live, expectTies);
  await writeReport(out, {
    verdict, offline: !live, revisions, order, rubricEvidence,
    planner: live ? `${planner.provider}/${planner.model}` : null,
    judge: judge ? CALIBRATION_MODELS['agy-cli'] : null,
    arms: byArm(passRuns, names, passes), rows,
  });
  console.log(`[ab] ${verdict}. Report: ${join(out, 'report.md')}`);
  return { complete, rows };
}

if (process.argv[1]?.endsWith('/runInterleavedAb.ts')) {
  const stop = new AbortController();
  const abort = () => stop.abort(new Error('Interrupted.'));
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    if (!(await runInterleavedAb(process.argv.slice(2), stop.signal)).complete) process.exitCode = 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Interleaved A/B failed.');
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}
