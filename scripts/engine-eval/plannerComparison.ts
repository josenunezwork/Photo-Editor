import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { classifyCriticVerdict } from './criticVerdict';
import type { EvalCliProcessObservation } from './processObservation';
import { evalTaskSet } from './taskSets';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type BudgetLedgerSnapshot, type EvalTaskDefinition, type EvalTaskRunRecord } from './types';

type Role = 'planner' | 'critic';
type Trial = Readonly<{ runKey: string; task: EvalTaskDefinition; receipt: EvalTaskRunRecord | null }>;
type ProcessSamples = Readonly<{ samples: number; sampleErrors: number; processes: readonly EvalCliProcessObservation[] }>;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => values.length ? sum(values) / values.length : null;
const fixed = (value: number | null, digits = 2) => value === null ? '—' : value.toFixed(digits);
const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(6)}`;
const seconds = (ms: number | null) => ms === null ? '—' : `${fixed(ms / 1000)} s`;
const judge = (receipt: EvalTaskRunRecord | null) => receipt?.judge && !receipt.judge.error ? receipt.judge : null;
const ready = (receipt: EvalTaskRunRecord | null) => receipt?.finalPhase === 'ready' && Boolean(receipt.resultFile);

function latency(values: readonly number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return {
    count: ordered.length,
    median: ordered.length ? (ordered[mid]! + ordered[Math.floor((ordered.length - 1) / 2)]!) / 2 : null,
    p90: ordered[Math.ceil(0.9 * ordered.length) - 1] ?? null,
  };
}

export function summarizeComparisonQuality(trials: readonly Pick<Trial, 'receipt'>[]) {
  const judges = trials.flatMap(({ receipt }) => judge(receipt) ?? []);
  const measures = trials.flatMap(({ receipt }) => receipt?.measures ?? []);
  return {
    planned: trials.length,
    recorded: trials.filter(({ receipt }) => receipt !== null).length,
    ready: trials.filter(({ receipt }) => ready(receipt)).length,
    judged: judges.length,
    passes: judges.filter(verdict => verdict.overallPass).length,
    meanRubric: mean(judges.flatMap(verdict => mean(verdict.checks.map(check => Number(check.pass))) ?? [])),
    meanMeasured: mean(measures.map(check => check.score)),
    fullChecks: measures.filter(check => check.score === 1).length,
    measuredChecks: measures.length,
    followupsImproved: trials.filter(({ receipt }) => receipt?.followup?.scores?.improved).length,
    outsideTargetPctGt5: mean(trials.flatMap(({ receipt }) => receipt?.outsideChange?.outsideTarget?.pctGt5 ?? [])),
  };
}

function summarizeRole(receipts: readonly EvalTaskRunRecord[], role: Role) {
  const byTrial = receipts.map(receipt => receipt.plannerTurns.filter(turn => turn.role === role));
  const turns = byTrial.flat();
  const usage = turns.flatMap(turn => turn.usage ?? []);
  const input = sum(usage.map(turn => turn.inputTokens));
  const cached = sum(usage.map(turn => turn.cachedInputTokens));
  return {
    latency: latency(turns.map(turn => turn.durationMs)),
    turnsPerTrial: mean(byTrial.map(trial => trial.length)),
    usageTurns: usage.length,
    input,
    cached,
    cacheWrite: sum(usage.map(turn => turn.cacheWriteTokens)),
    cacheShare: input > 0 ? cached / input : null,
  };
}

export function summarizeObservedProcesses(samples: ProcessSamples | null) {
  if (!samples) return null;
  const warm = samples.processes.filter(process => process.kind !== 'codex-exec');
  const warmWorkers = new Set(warm.map(process => `${process.workerPort}/${process.kind}`));
  return {
    samples: samples.samples,
    sampleErrors: samples.sampleErrors,
    warmStarts: warm.length,
    warmRestarts: warm.length - warmWorkers.size,
    fallbackExecs: samples.processes.length - warm.length,
  };
}

export function summarizeFailures(receipts: readonly EvalTaskRunRecord[], log: string) {
  const errors = receipts.flatMap(receipt => receipt.plannerTurns.flatMap(turn => turn.error ?? []));
  const matches = (pattern: RegExp) => errors.filter(error => pattern.test(error)).length;
  const workerDetails: Record<string, number> = {};
  for (const [, detail] of log.matchAll(/\bmodel-turn-refused [^\r\n]+?: ((?:agy|codex)-cli:[a-z-]+(?::[a-z-]+)?)/g)) {
    if (detail) workerDetails[detail] = (workerDetails[detail] ?? 0) + 1;
  }
  return {
    modelErrors: errors.length,
    protocol: matches(/invalid-json|invalid-proposal|invalid-model-receipt|wrong-role|output-incomplete|binding-refused|protocol-error/),
    transport: matches(/transport|ECONN|socket|provider-unavailable/),
    deadline: matches(/deadline|timeout/),
    judgeErrors: receipts.filter(receipt => receipt.judge?.error).length,
    codexAppServerFailures: [...log.matchAll(/Codex app-server attempt failed /g)].length,
    workerFailures: [...log.matchAll(/\[eval\] Worker slot \d+ failed/g)].length,
    workerDetails,
  };
}

export function summarizeAgreement(trials: readonly Pick<Trial, 'receipt'>[]) {
  const judgedReady = trials.filter(({ receipt }) => ready(receipt) && judge(receipt));
  const reviewed = judgedReady.flatMap(({ receipt }) => {
    const verdict = classifyCriticVerdict(receipt!);
    return verdict === 'none' ? [] : [{ accepted: verdict === 'accept', passed: judge(receipt)!.overallPass }];
  });
  return {
    readyAndPassed: judgedReady.filter(({ receipt }) => judge(receipt)?.overallPass).length,
    readyAndFailed: judgedReady.filter(({ receipt }) => !judge(receipt)?.overallPass).length,
    readyUnjudged: trials.filter(({ receipt }) => ready(receipt)).length - judgedReady.length,
    criticAcceptJudgeFail: reviewed.filter(value => value.accepted && !value.passed).length,
    criticOtherJudgePass: reviewed.filter(value => !value.accepted && value.passed).length,
    judgedWithCriticVerdict: reviewed.length,
  };
}

async function optionalFile(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

async function optionalJson<T>(path: string): Promise<T | null> {
  const raw = await optionalFile(path);
  return raw === null ? null : JSON.parse(raw) as T;
}

async function summarizeArm(root: string, arm: string, tasks: readonly EvalTaskDefinition[], ledger: BudgetLedgerSnapshot | null) {
  const dir = join(root, arm);
  const trials = await Promise.all(tasks.flatMap(task => ['r1', 'r2'].map(async repeat => {
    const runKey = `${task.id}__${repeat}`;
    const receipt = await optionalJson<EvalTaskRunRecord>(join(dir, 'runs', `${runKey}.json`));
    if (receipt && (receipt.runKey !== runKey || receipt.taskId !== task.id || receipt.dryRun)) throw new Error(`Unexpected receipt for ${arm}/${runKey}.`);
    return { runKey, task, receipt };
  })));
  const receipts = trials.flatMap(trial => trial.receipt ?? []);
  const log = await optionalFile(join(root, `${arm}.log`)) ?? '';
  const evalReport = await optionalJson<{ stopReason: string | null }>(join(dir, 'evaluation.json'));
  const stopMarker = await optionalJson<{ reason: string }>(join(dir, 'provider-refused.json'))
    ?? await optionalJson<{ reason: string }>(join(dir, 'quota-blocked.json'));
  const spendEntries = ledger?.entries.filter(entry => entry.taskRunId.startsWith(`${arm}/`)) ?? [];
  const perTrialSpend = Object.fromEntries(trials.map(({ runKey, receipt }) => [runKey, {
    calls: receipt?.paidImageCalls ?? null,
    dollars: sum(spendEntries.filter(entry => entry.taskRunId === `${arm}/${runKey}`).map(entry => entry.settledMicros ?? 0)) / 1_000_000,
  }]));
  return {
    arm,
    stopReason: stopMarker?.reason ?? evalReport?.stopReason ?? /^\[eval\] (?:Fatal error|Failed): (.*)$/m.exec(log)?.[1] ?? null,
    quality: summarizeComparisonQuality(trials),
    bySet: Object.fromEntries(EVAL_TASK_SETS.map(set => [set, summarizeComparisonQuality(trials.filter(trial => evalTaskSet(trial.task) === set))])),
    byFamily: Object.fromEntries([...new Set(tasks.map(task => task.category))]
      .sort().map(category => [category, summarizeComparisonQuality(trials.filter(trial => trial.task.category === category))])),
    agreement: summarizeAgreement(trials),
    planner: summarizeRole(receipts, 'planner'),
    critic: summarizeRole(receipts, 'critic'),
    draft: latency(receipts.flatMap(receipt => receipt.firstDraftMs ?? [])),
    final: latency(receipts.flatMap(receipt => ready(receipt) ? receipt.finalMs ?? [] : [])),
    terminal: latency(receipts.map(receipt => receipt.totalMs)),
    timeouts: receipts.filter(receipt => receipt.cappedReason?.startsWith('task-timeout-')).length,
    failures: summarizeFailures(receipts, log),
    processes: summarizeObservedProcesses(await optionalJson<ProcessSamples>(join(dir, 'cli-processes.json'))),
    imageCalls: sum(receipts.map(receipt => receipt.paidImageCalls)),
    settledMicros: sum(spendEntries.map(entry => entry.settledMicros ?? 0)),
    heldMicros: sum(spendEntries.filter(entry => entry.status === 'held').map(entry => entry.holdMicros)),
    unconfirmedMicros: sum(spendEntries.filter(entry => entry.status === 'fail-closed').map(entry => entry.holdMicros)),
    perTrialSpend,
    receipts: receipts.map(receipt => receipt.runKey),
    judgedRunKeys: trials.flatMap(({ runKey, receipt }) => judge(receipt) ? [runKey] : []),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const out = args[args.indexOf('--out') + 1];
  const only = args[args.indexOf('--only') + 1]?.split(',');
  if (!out || !only || !args.includes('--out') || !args.includes('--only')) {
    throw new Error('Specify --out <comparison directory> and --only <task IDs>.');
  }
  const root = resolve(out);
  const selection = await loadEvalTaskSelection(resolve('scripts/engine-eval/tasks.json'), EVAL_TASK_SETS);
  const tasks = selection.tasks.filter(task => only.includes(task.id));
  if (tasks.length !== only.length || tasks.some(task => task.photoPaths.length !== 1)) throw new Error('Use known, unique single-image task IDs.');
  const ledger = await optionalJson<BudgetLedgerSnapshot>(join(root, 'budget-ledger.json'));
  const arms = await Promise.all(['neon', 'carbon', 'sol'].map(arm => summarizeArm(root, arm, tasks, ledger)));
  const commonReceipts = arms[0]!.receipts.filter(key => arms.every(arm => arm.receipts.includes(key)));
  const commonJudged = arms[0]!.judgedRunKeys.filter(key => arms.every(arm => arm.judgedRunKeys.includes(key)));
  const rubric = (q: ReturnType<typeof summarizeComparisonQuality>) =>
    `${q.passes}/${q.judged} passes · ${fixed(q.meanRubric)} mean · ${q.ready}/${q.planned} ready · ${q.fullChecks}/${q.measuredChecks} full checks · ${fixed(q.meanMeasured)} measured mean${q.outsideTargetPctGt5 === null ? '' : ` · ${fixed(q.outsideTargetPctGt5)}% outside the target changed by >5`}`;
  const roleText = (role: ReturnType<typeof summarizeRole>) =>
    `${seconds(role.latency.median)} / ${seconds(role.latency.p90)} · n=${role.latency.count} · ${fixed(role.turnsPerTrial)} turns/trial`;
  const usage = (role: ReturnType<typeof summarizeRole>) =>
    `${role.usageTurns ? role.input.toLocaleString('en-US') : '—'} input · ${role.cacheShare === null ? '—' : fixed(role.cacheShare * 100, 1) + '%'} cached · ${role.usageTurns}/${role.latency.count} receipts`;
  const rows = [
    ['Trials recorded / planned', arm => `${arm.quality.recorded}/${arm.quality.planned}`],
    ['Engine ready / judge passed', arm => `${arm.quality.ready} / ${arm.quality.passes} · of ready, ${arm.agreement.readyAndPassed} passed, ${arm.agreement.readyAndFailed} failed, ${arm.agreement.readyUnjudged} unjudged`],
    ['Set results', arm => rubric(arm.quality)],
    ...EVAL_TASK_SETS.map(set => [`Set · ${set}`, (arm: typeof arms[number]) => rubric(arm.bySet[set]!)] as const),
    ...Object.keys(arms[0]!.byFamily).map(family => [`Family · ${family}`, (arm: typeof arms[number]) => rubric(arm.byFamily[family]!)] as const),
    ['Follow-ups with measured improvement', arm => String(arm.quality.followupsImproved)],
    ['Planner turn median / p90', arm => roleText(arm.planner)],
    ['Critic turn median / p90', arm => roleText(arm.critic)],
    ['Median to first draft / final', arm => `${seconds(arm.draft.median)} (n=${arm.draft.count}) / ${seconds(arm.final.median)} (n=${arm.final.count})`],
    ['Median elapsed to any terminal state', arm => `${seconds(arm.terminal.median)} · ${arm.timeouts} task timeouts`],
    ['Planner input and cache', arm => usage(arm.planner)],
    ['Critic input and cache', arm => usage(arm.critic)],
    ['Last critic verdict vs judge', arm => `${arm.agreement.criticAcceptJudgeFail} accept / judge fail · ${arm.agreement.criticOtherJudgePass} other verdict / judge pass · n=${arm.agreement.judgedWithCriticVerdict}`],
    ['Failures', arm => `${arm.failures.modelErrors} model errors (${arm.failures.protocol} protocol, ${arm.failures.transport} transport, ${arm.failures.deadline} deadlines separately visible) · ${arm.failures.codexAppServerFailures} Codex app-server attempts failed · ${arm.failures.workerFailures} worker failures · ${arm.failures.judgeErrors} judge errors`],
    ['Worker model refusal diagnostics', arm => Object.entries(arm.failures.workerDetails).map(([detail, count]) => `${detail} ×${count}`).join(' · ') || '—'],
    ['Sampled process starts / restarts', arm => arm.processes ? `${arm.processes.warmStarts} warm starts · ≥${arm.processes.warmRestarts} warm restarts · ≥${arm.processes.fallbackExecs} worker execs · ${arm.processes.samples} samples, ${arm.processes.sampleErrors} sample errors` : '—'],
    ['Image calls and spending', arm => `${arm.imageCalls} calls · ${usd(arm.settledMicros)} accounted · ${arm.quality.recorded ? `${fixed(arm.imageCalls / arm.quality.recorded)} calls and ${usd(arm.settledMicros / arm.quality.recorded)}` : '—'} / recorded trial`],
    ['Early stop', arm => arm.stopReason?.replaceAll('|', '\\|') ?? '—'],
  ] satisfies ReadonlyArray<readonly [string, (arm: typeof arms[number]) => string]>;
  const lines = [
    '# Image engine planner and critic comparison', '',
    'The plan assigns 15 tasks and two repeats to each arm, using four workers per arm in sequence. OpenAI Images supplies paid edits and Codex Sol ultrafast judges every arm. The Sol arm shares its model with the judge, so judge agreement can favor it.',
    '',
    ledger ? `Shared ledger cap ${usd(ledger.budgetMicros)}. Accounted ${usd(ledger.settledMicros)}, including ${usd(sum(arms.map(arm => arm.unconfirmedMicros)))} unconfirmed. Held ${usd(ledger.heldMicros)}.` : 'No shared budget ledger was written.',
    '', `Common recorded trials across all arms: ${commonReceipts.length}/30. Common trials with usable judges: ${commonJudged.length}/30.`, '',
    '| Metric | AGY Neon High | AGY Carbon High | Codex Sol ultrafast |',
    '| --- | --- | --- | --- |',
    ...rows.map(([label, value]) => `| ${label} | ${arms.map(value).join(' | ')} |`),
    '',
    'Rubric means average the fraction of checks passed per successfully judged result. Measured means pool defined checks with a result. Hard tasks retain their pixel-diff measurements in the raw receipts. The normalized check rubric applies to everyday, ladder and follow-up tasks. A full check earns 1. Turn latency includes failed turns that reached the worker. Draft and final timings start at submission, and final timing counts only ready trials with a retained result. P90 uses nearest rank.',
    '',
    'AGY ACP exposes cache-read and cache-write counters. The worker normalizes omitted counters to zero, so individual zero values do not establish whether the provider sent the field. Cache share is reported cache-read tokens divided by all input tokens on turns with usage. Warm process counts are lower bounds from one-second samples. Internal session resets and short-lived processes can escape observation. Critic-versus-judge rows use the last available verdict and are descriptive, since a later delivery can use a different candidate.',
    '',
    '## Fixed tasks', '',
    ...EVAL_TASK_SETS.map(set => `- **${set}** · ${tasks.filter(task => evalTaskSet(task) === set).map(task => `${task.id} (${task.category})`).join(', ')}`),
    '',
    '## Receipts', '',
    ...arms.map(arm => `- ${arm.arm} · ${arm.quality.recorded ? `[per-trial quality, timing and files](${arm.arm}/report.md) · ` : ''}[runner log](${arm.arm}.log)`),
    '- [Launch order and exit codes](orchestration.log)',
    '- [Per-trial image calls and ledger charges, role usage, and common-trial keys](comparison.json)',
  ];
  await writeFile(join(root, 'comparison.json'), JSON.stringify({ tasks: tasks.map(task => ({ id: task.id, set: evalTaskSet(task), category: task.category })), arms, commonReceipts, commonJudged, ledger }, null, 2) + '\n');
  await writeFile(join(root, 'report.md'), lines.join('\n') + '\n');
}

if (!process.env.VITEST) {
  void main().catch(error => {
    process.stderr.write(`[comparison] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
