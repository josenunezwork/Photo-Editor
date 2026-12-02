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
 * See interleavedAb.md for inputs, evidence and the pre-live procedure.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { assertDevPath } from './calibrationData';
import { CALIBRATION_MODELS, openCalibrationJudge, type CalibrationJudge } from './calibrationJudge';
import { runDefaultRouteLayerProgramSmoke } from './defaultRouteSmoke';
import { AB_IMAGE_HOLD, armRevision, dispatchAbPass, startAbArm, type ArmName } from './interleavedAbArms';
import { abIntervals, abTiming, loadAbPass, scoreAbPair, type AbPairResult, type AbRun } from './interleavedAbScore';
import { sealAbInputs } from './interleavedAbWorkerEntry';
import { loadRemovalRouteTasks } from './removalTasks';
import { developmentPath } from './removalPhysicsBank';
import { CENSUS_DEV_TASK_FILE, evalTaskSplit, FRAMING_ROUTE_TASKS } from './taskSets';
import { loadEvalTaskSelection, nearMissPath, resolveEvalPhotoPath, verifyEvalTaskFixtures } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskDefinition } from './types';

const ARM_NAMES = ['A', 'B', 'C'] as const;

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
    tasks: { type: 'string' }, 'census-dev': { type: 'boolean' }, only: { type: 'string' },
    'removal-dev': { type: 'string' }, 'near-miss-root': { type: 'string' },
    live: { type: 'boolean' }, image: { type: 'string', multiple: true }, 'docker-socket': { type: 'string' },
    'sam-python': { type: 'string' }, 'sam-checkpoint': { type: 'string' }, 'sam-code-root': { type: 'string' },
    'budget-micros': { type: 'string' }, 'require-ties': { type: 'boolean' },
  } });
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
      || !Number.isSafeInteger(budget) || (values['budget-micros'] !== undefined && budget < AB_IMAGE_HOLD)) {
      throw new Error('Live requires DEV --only or --census-dev, an image per arm, all three SAM paths, and either no image spending or an explicit cap of at least 500000 micros.');
    }
  } else if (saved.size !== schedule.length || values['budget-micros'] !== undefined || samArgs.some(Boolean)
    || (images.size && (!values['verify-workers'] || images.size !== names.length || [...images.values()].includes('build')))) {
    throw new Error('Dry runs require one --saved per pass. Local images are optional with --verify-workers and cannot be built in dry runs.');
  }
  return { values, arms, names, passes, schedule, saved, images, budget };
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

function byArm(passRuns: ReadonlyMap<string, Map<string, AbRun>>, arms: readonly ArmName[], passes: number) {
  return Object.fromEntries(arms.map(arm => {
    const runs = Array.from({ length: passes }, (_, index) => [...passRuns.get(`${arm}${index + 1}`)!.values()]).flat();
    return [arm, {
      delivered: runs.filter(run => !!run.files.result).length,
      count: runs.length,
      firstDraftMs: abTiming(runs.map(run => run.record.firstDraftMs)),
      terminalMs: abTiming(runs.map(run => run.record.finalMs)),
    }];
  }));
}

const premortem = [
  'An arm could load the other revision’s Python or a retagged image. Detached checkouts, separate dependency trees, Git blob checks, packed programs from each worker process, and immutable Docker IDs catch drift before dispatch.',
  'A cached arm could hide provider drift. Fresh trials alternate direction each pass. Saved receipts are explicitly marked offline. Missing or unequal request grids fail matching.',
  'Rubric and position noise could create gains on identical images. The equality check runs before either judge opens. Changed images use the same Medium binding and three order-balanced pairwise repeats.',
  'A blurred seam could look cleaner. Retained fit masks must register exactly, and pairwise sheets show the source gradient and both overlay round-trip residuals. Review crops are rendered with one output pixel per image pixel.',
  'Missing drafts, refusals or repeats on the same photo could inflate confidence. The report gives denominators, delivery and timing separately, and clusters paired intervals by source bytes.',
];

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

async function writeReport(out: string, report: {
  verdict: string; offline: boolean; revisions: Record<string, string>; order: readonly string[]; judge: string | null;
  arms: ReturnType<typeof byArm>; rows: readonly AbPairResult[];
}) {
  const comparisons = [...new Set(report.rows.map(row => row.id.split('-')[0]!))].map(pair => {
    const rows = report.rows.filter(row => row.id.startsWith(`${pair}-`));
    const delivered = rows.filter(row => row.left.resultDigest !== null && row.right.resultDigest !== null);
    return {
      pair, rubric: abIntervals(rows, row => row.rubricDelta),
      deliveredRubric: abIntervals(delivered, row => row.rubricDelta),
      pairwise: abIntervals(rows, row => row.pairwise === null ? null : row.pairwise === 'tie' ? 0 : row.pairwise === 'right' ? 1 : -1),
    };
  });
  const liveMetric = (metric: ReturnType<typeof abIntervals>, label: string) =>
    (metric.estimate && liveComparisonLine(metric.estimate, label)) ?? `${label} interval and MDE unavailable`;
  const liveLines = report.offline ? [] : comparisons.map(comparison => {
    const effects = [liveMetric(comparison.rubric, 'Rubric'), liveMetric(comparison.deliveredRubric, 'Both delivered'),
      liveMetric(comparison.pairwise, 'Pairwise')];
    return `- ${comparison.pair} · ${effects.join(' | ')}`;
  });
  const lines = [
    `# ${report.verdict}`, '', '## Pre-mortem', '', ...premortem.map(point => `- ${point}`), '',
    report.offline ? 'Mode: saved DEV receipts. No live judge calls. Arm revisions identify the requested snapshots. Archive revisions are recorded per pair in report.json.' : `Mode: fresh DEV trials. Judge: ${report.judge ?? 'no calls needed'}.`,
    `Pass order: ${report.order.join(' → ')}`, '', ...liveLines, '',
    '## Arms', '', '| Arm | Revision | Delivered | First draft p50 / p90 (ms) | Terminal p50 / p90 (ms) |',
    '|---|---|---:|---:|---:|',
    ...Object.entries(report.arms).map(([name, totals]) => {
      const timings = ({ median, p90, n }: ReturnType<typeof abTiming>) => `${median ?? '—'} / ${p90 ?? '—'} (n=${n})`;
      return `| ${name} | ${report.revisions[name]} | ${totals.delivered}/${totals.count} | ${timings(totals.firstDraftMs)} | ${timings(totals.terminalMs)} |`;
    }), '', '## Paired effects', '',
    'Differences are right minus left. The 90% bootstrap interval resamples source photos, keeping their repeats together. An undelivered draft earns zero rubric credit. Byte-identical outputs fix the paired delta at zero without assigning absolute credit. Unresolved pairs stay out of the interval.',
    '', '| Arms | Rubric difference and 90% interval | Rubric coverage | Pairwise difference and 90% interval | Pairwise coverage |',
    '|---|---|---:|---|---:|',
    ...comparisons.map(row => `| ${row.pair} | ${report.offline ? intervalText(row.rubric) : liveMetric(row.rubric, 'Rubric')} | ${row.rubric.observed}/${row.rubric.total} | ${report.offline ? intervalText(row.pairwise) : liveMetric(row.pairwise, 'Pairwise')} | ${row.pairwise.observed}/${row.pairwise.total} |`),
    '', '## Requests', '', '| Pair | Request | Pass | Rubric | Pairwise | Split | Fit strips | Native crops | Cause |',
    '|---|---|---:|---|---|---|---:|---|---|',
    ...report.rows.map(row => `| ${row.id.split('-')[0]} | ${row.task} #${row.photoIndex + 1} | ${row.pass} | ${row.rubric ?? 'unscored'} | ${row.pairwise ?? 'unscored'} (${row.pairwiseBasis}) | ${row.split ? 'Yes' : ''} | ${row.structure.length}${row.unsupportedFits ? ` (${row.unsupportedFits} unavailable)` : ''} | ${row.crops.map((file, index) => `[${index + 1}](evidence/${file})`).join(', ')} | |`),
    '',
  ];
  await writeFile(join(out, 'report.md'), lines.join('\n'), { mode: 0o600 });
  await writeFile(join(out, 'report.json'), JSON.stringify({ ...report, comparisons }, null, 2) + '\n', { mode: 0o600 });
}

export async function runInterleavedAb(args: readonly string[], signal: AbortSignal) {
  const { values, arms, names, passes, schedule, saved, images, budget } = parseAbOptions(args);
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
  const options = { live, revisions, passes, order: schedule.map(step => step.id), budget, tasks: [...tasks.keys()], judge: CALIBRATION_MODELS['agy-cli'] };
  await writeFile(join(out, 'plan.json'), JSON.stringify(options, null, 2) + '\n', { mode: 0o600 });
  const fixturePlan = { ids: [...tasks.keys()], tasks: values.tasks ? taskFile : null, removal, nearMiss };
  const expectedInputs = live || values['verify-workers'] && values.only ? await sealAbInputs(fixturePlan) : undefined;
  const inputPlan = expectedInputs ? join(out, 'fixture-plan.json') : undefined;
  if (inputPlan) await writeFile(inputPlan, JSON.stringify(fixturePlan) + '\n', { mode: 0o600 });
  let closeError: unknown = null;
  let hasCloseError = false;
  try {
    if (live || values['verify-workers']) {
      for (const name of names) {
        signal.throwIfAborted();
        const sam = live ? { python: resolve(values['sam-python']!), checkpoint: resolve(values['sam-checkpoint']!), code: resolve(values['sam-code-root']!) } : undefined;
        const worker = await startAbArm({ root: out, name, revision: revisions[name]!, image: images.get(name),
          socket: values['docker-socket'] && resolve(values['docker-socket']), live, paid: budget > 0, sam, signal, inputPlan, expectedInputs });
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
        await dispatchAbPass(workers.get(step.arm)!, [
          '--out', run.path, '--split', 'dev', '--set', values.tasks ? 'hard' : 'all', '--only', [...tasks.keys()].join(','),
          '--concurrency', '1', '--skip-judge', '--stop-on-provider-refusal', '--record-removal-masks', '--record-round-drafts',
          '--budget-micros', String(budget), '--budget-ledger', join(out, 'budget-ledger.json'), '--budget-scope', step.id,
          ...(budget === 0 ? ['--image-provider', 'none'] : []),
          '--image-cost-micros', String(AB_IMAGE_HOLD),
          ...(values.tasks ? ['--tasks', taskFile] : []), ...(removal ? ['--removal-dev', removal] : []),
          ...(nearMiss ? ['--near-miss-root', nearMiss] : []),
        ], signal);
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
    }
  } finally {
    const outcomes = await Promise.allSettled([...workers.values()].map(worker => worker.close()));
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected' && !hasCloseError) {
        hasCloseError = true;
        closeError = outcome.reason;
      }
    }
  }
  if (hasCloseError) throw closeError;
  let judge: Promise<CalibrationJudge> | undefined;
  const getJudge = live && !expectTies ? () => judge ??= openCalibrationJudge('agy-cli', signal, 'medium') : undefined;
  const rows: AbPairResult[] = [];
  for (const [index, left] of names.entries()) {
    for (const right of names.slice(index + 1)) {
      for (let pass = 1; pass <= passes; pass++) {
        const leftRuns = passRuns.get(`${left}${pass}`)!;
        const rightRuns = passRuns.get(`${right}${pass}`)!;
        for (const [key, leftRun] of leftRuns) {
          const id = `${left}${right}-p${pass}-${key.replace('#', '-photo-')}`;
          rows.push(await scoreAbPair({ id, pass, left: leftRun, right: rightRuns.get(key)!, getJudge, out: evidence, signal }));
        }
      }
    }
  }

  const ties = rows.filter(row => row.same).length;
  const incomplete = rows.some(row => row.incomplete);
  const smokeFailed = expectTies && ties !== rows.length;
  const verdict = smokeFailed ? `Tie smoke failed (${ties}/${rows.length} byte-identical delivered pairs)`
    : incomplete ? 'Judge evidence is incomplete'
      : ties === rows.length ? `All ${ties} delivered pairs tied with zero judge calls`
        : live ? `Scored ${rows.length} fresh pairs (${ties} byte-identical)` : `Rendered ${rows.length} saved pairs (${ties} byte-identical)`;
  await writeReport(out, { verdict, offline: !live, revisions, order, judge: judge ? CALIBRATION_MODELS['agy-cli'] : null,
    arms: byArm(passRuns, names, passes), rows });
  console.log(`[ab] ${verdict}. Report: ${join(out, 'report.md')}`);
  return { complete: !incomplete && !smokeFailed, rows };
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
