/**
 * Runs a sequence of planner/critic configurations through `scripts/engine-eval/run.ts` into separate sub-folders
 * and writes one cross-config comparison table (`matrix-comparison.md` and `matrix-comparison.json`).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  GENERAL_IMAGE_PLANNER_PROVIDERS,
  type GeneralImageModelServiceTier,
  type GeneralImagePlannerProvider,
} from '../generalImageWorker/launcherBackend';
import type { CriticJudgeAgreement, CriticVerdictKind } from './compare';
import { DEFAULT_EVAL_CONCURRENCY, MAX_EVAL_CONCURRENCY } from './run';
import type { EvalTaskRunRecord } from './types';

function computeCriticJudgeAgreement(input: {
  readonly phase: string;
  readonly criticVerdict: CriticVerdictKind;
  readonly judge: EvalTaskRunRecord['judge'];
}): CriticJudgeAgreement {
  if (!input.judge) return input.phase === 'unsupported' ? 'n/a-unsupported' : 'n/a-no-critic';
  if (input.criticVerdict === 'none') return 'n/a-no-critic';
  if (input.criticVerdict === 'accept') return input.judge.overallPass ? 'both-pass' : 'critic-false-accept';
  return input.judge.overallPass ? 'critic-false-revise' : 'both-fail';
}

export interface MatrixPlannerConfig {
  readonly id: string;
  readonly label: string;
  readonly plannerProvider: GeneralImagePlannerProvider;
  readonly plannerModel?: string;
  readonly criticProvider?: GeneralImagePlannerProvider;
  readonly criticModel?: string;
  readonly criticExecutable?: string;
  readonly modelServiceTier?: GeneralImageModelServiceTier;
  readonly plannerExecutable?: string;
  readonly blockedReason?: string;
}

/** Standard owner comparison set across Codex CLI, Claude CLI, and Antigravity CLI. */
export const DEFAULT_MATRIX_CONFIGS: readonly MatrixPlannerConfig[] = Object.freeze([
  Object.freeze({ id: 'codex-default', label: 'codex-cli (default)', plannerProvider: 'codex-cli' }),
  Object.freeze({ id: 'claude-fable-5-2', label: 'claude-cli / claude-fable-5-2', plannerProvider: 'claude-cli', plannerModel: 'claude-fable-5-2' }),
  Object.freeze({ id: 'claude-opus-5-5', label: 'claude-cli / claude-opus-5-5', plannerProvider: 'claude-cli', plannerModel: 'claude-opus-5-5' }),
  Object.freeze({ id: 'agy-gemini-4-neon', label: 'agy-cli / gemini-4-neon', plannerProvider: 'agy-cli', plannerModel: 'gemini-4-neon' }),
  Object.freeze({ id: 'agy-gemini-4-carbon', label: 'agy-cli / gemini-4-carbon', plannerProvider: 'agy-cli', plannerModel: 'gemini-4-carbon' }),
  Object.freeze({ id: 'agy-claude-opus-5-5', label: 'agy-cli / claude-opus-5-5', plannerProvider: 'agy-cli', plannerModel: 'claude-opus-5-5' }),
]);

function sanitizeId(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleaned) throw new Error(`Invalid matrix config id: ${raw}`);
  return cleaned;
}

function parseRoleSpec(
  raw: string,
  roleName: 'planner' | 'critic',
  fullSpec: string,
): Readonly<{
  readonly provider: GeneralImagePlannerProvider;
  readonly model?: string;
  readonly tier?: GeneralImageModelServiceTier;
}> {
  const parts = raw.split(':').map(part => part.trim());
  if (parts.length > 3) {
    throw new Error(`Invalid ${roleName} spec "${raw}" in --config "${fullSpec}".`);
  }
  const provider = parts[0] as GeneralImagePlannerProvider;
  if (!(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(`Invalid ${roleName} provider in --config "${fullSpec}"; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
  }
  const model = parts[1] ? parts[1] : undefined;
  const tierRaw = parts[2] ? parts[2] : undefined;
  if (tierRaw !== undefined && tierRaw !== 'default' && tierRaw !== 'fast') {
    throw new Error(`Invalid model service tier "${tierRaw}" in --config "${fullSpec}"; select default or fast.`);
  }
  return {
    provider,
    ...(model ? { model } : {}),
    ...(tierRaw ? { tier: tierRaw } : {}),
  };
}

/**
 * Parses either `[id=]<provider>[:<model>[:<default|fast>]]` or
 * `[id=]planner=<provider>[:<model>[:<tier>]][,critic=<provider>[:<model>[:<tier>]]]` into a matrix config.
 * Examples:
 * - `agy-cli:gemini-4-neon-high`
 * - `codex-std=codex-cli:gpt-6.2-sol:default`
 * - `planner=codex-cli:gpt-6.2-sol:fast,critic=agy-cli:gemini-4-carbon`
 * - `hybrid-fast-carbon=planner=codex-cli:gpt-6.2-sol:fast,critic=agy-cli:gemini-4-carbon`
 */
export function parseMatrixConfigSpec(spec: string): MatrixPlannerConfig {
  const trimmed = spec.trim();
  const isKeyedSpec = trimmed.includes(',')
    || /^(?:id|planner|critic)=/.test(trimmed)
    || /^[^=,]+=(?:id|planner|critic)=/.test(trimmed);
  if (isKeyedSpec) {
    let explicitId: string | null = null;
    let body = trimmed;
    const prefixMatch = /^([^=,]+)=((?:id|planner|critic)=.+)$/.exec(trimmed);
    if (prefixMatch && !['id', 'planner', 'critic'].includes(prefixMatch[1]!.trim())) {
      explicitId = prefixMatch[1]!.trim();
      body = prefixMatch[2]!.trim();
    }
    const entries = new Map<string, string>();
    for (const segment of body.split(',')) {
      const part = segment.trim();
      const eq = part.indexOf('=');
      if (eq <= 0) throw new Error(`Invalid key=value segment "${part}" in --config "${spec}".`);
      const key = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (!['id', 'planner', 'critic'].includes(key) || !value || entries.has(key)) {
        throw new Error(`Invalid or duplicate key "${key}" in --config "${spec}".`);
      }
      entries.set(key, value);
    }
    if (entries.has('id')) {
      if (explicitId !== null) throw new Error(`Duplicate id in --config "${spec}".`);
      explicitId = entries.get('id')!;
    }
    const plannerRaw = entries.get('planner');
    if (!plannerRaw) {
      throw new Error(`Missing planner=... in --config "${spec}".`);
    }
    const planner = parseRoleSpec(plannerRaw, 'planner', spec);
    const criticRaw = entries.get('critic');
    const critic = criticRaw ? parseRoleSpec(criticRaw, 'critic', spec) : null;
    if (planner.tier && critic?.tier && planner.tier !== critic.tier) {
      throw new Error(`Conflicting model service tiers (${planner.tier} vs ${critic.tier}) in --config "${spec}".`);
    }
    const tier = planner.tier ?? critic?.tier;
    const id = sanitizeId(explicitId ?? [
      planner.provider,
      planner.model ?? 'default',
      ...(tier ? [tier] : []),
      ...(critic ? ['critic', critic.provider, critic.model ?? 'default'] : []),
    ].join('-'));
    const plannerLabel = `${planner.provider}${planner.model ? ` / ${planner.model}` : ' (default)'}${tier ? ` (${tier})` : ''}`;
    const label = critic
      ? `${plannerLabel} | critic: ${critic.provider}${critic.model ? ` / ${critic.model}` : ' (default)'}`
      : plannerLabel;
    return Object.freeze({
      id,
      label,
      plannerProvider: planner.provider,
      ...(planner.model ? { plannerModel: planner.model } : {}),
      ...(critic ? { criticProvider: critic.provider } : {}),
      ...(critic?.model ? { criticModel: critic.model } : {}),
      ...(tier ? { modelServiceTier: tier } : {}),
    });
  }
  const eq = trimmed.indexOf('=');
  const explicitId = eq > 0 ? trimmed.slice(0, eq).trim() : null;
  const rest = eq > 0 ? trimmed.slice(eq + 1).trim() : trimmed;
  const planner = parseRoleSpec(rest, 'planner', spec);
  const id = sanitizeId(explicitId ?? [planner.provider, planner.model ?? 'default', ...(planner.tier ? [planner.tier] : [])].join('-'));
  const label = `${planner.provider}${planner.model ? ` / ${planner.model}` : ' (default)'}${planner.tier ? ` (${planner.tier})` : ''}`;
  return Object.freeze({
    id,
    label,
    plannerProvider: planner.provider,
    ...(planner.model ? { plannerModel: planner.model } : {}),
    ...(planner.tier ? { modelServiceTier: planner.tier } : {}),
  });
}

export interface MatrixConfigSummary {
  readonly id: string;
  readonly label: string;
  readonly plannerProvider: GeneralImagePlannerProvider;
  readonly observedPlannerModel: string | null;
  readonly criticProvider: GeneralImagePlannerProvider | null;
  readonly observedCriticModel: string | null;
  readonly modelServiceTier: string | null;
  readonly subDir: string;
  readonly blockedReason: string | null;
  readonly tasksRun: number;
  readonly intendedOutcomes: number;
  readonly baselineTasksRun: number;
  readonly baselineIntendedOutcomes: number;
  readonly baselineJudgeTasks: number;
  readonly baselineJudgePassedTasks: number;
  readonly phaseCounts: Readonly<Record<string, number>>;
  readonly judgeTasks: number;
  readonly judgePassedTasks: number;
  readonly rubricChecksPassed: number;
  readonly rubricChecksTotal: number;
  readonly criticJudgeCounts: Readonly<Record<CriticJudgeAgreement, number>>;
  readonly criticJudgeAgreementPct: number | null;
  readonly falseAccepts: number;
  readonly paidImageCalls: number;
  readonly imageSpendUsd: number;
  readonly judgeSpendUsd: number;
  readonly totalSpendUsd: number;
  readonly totalWallSec: number;
  readonly meanWallSec: number | null;
  readonly plannerTurns: number;
  readonly meanPlannerSecPerTurn: number | null;
  readonly criticTurns: number;
  readonly meanCriticSecPerTurn: number | null;
  readonly longestTurnSec: number | null;
  readonly longestTurnRole: 'planner' | 'critic' | null;
  readonly longestTurnRunKey: string | null;
  readonly failuresByCause: Readonly<Record<string, number>>;
  readonly runnerExitCode: number | null;
}

export interface MatrixComparisonReport {
  readonly generatedAt: string;
  readonly configs: readonly MatrixConfigSummary[];
  readonly tasks: readonly Readonly<{
    readonly taskId: string;
    readonly cells: Readonly<Record<string, Readonly<{
      readonly phase: string;
      readonly terminalReason: string | null;
      readonly totalSec: number;
      readonly plannerTurns: number;
      readonly criticTurns: number;
      readonly judge: string;
      readonly paidCalls: number;
    }>>>;
  }>[];
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function round6(micros: number): number {
  return Number((micros / 1_000_000).toFixed(6));
}

function normalizeFailureCause(raw: string): string {
  const text = raw.trim();
  if (!text) return 'unknown';
  if (/provider-auth|not signed in|authentication required/i.test(text)) return 'provider-auth';
  if (/quota-blocked/i.test(text)) return 'quota-blocked';
  if (/rate-limit|usage limit|quota/i.test(text)) return 'provider-rate-limited';
  if (/invalid-json|binding-refused/i.test(text)) return 'invalid-json';
  if (/invalid-proposal|proposal-refused/i.test(text)) return 'invalid-proposal';
  if (/tool-refused/i.test(text)) return 'tool-refused';
  if (/output-incomplete/i.test(text)) return 'output-incomplete';
  if (/timeout|deadline|expired/i.test(text)) return 'timeout';
  if (/provider-unavailable|unavailable/i.test(text)) return 'provider-unavailable';
  return text.slice(0, 48);
}

function isIntendedOutcome(record: EvalTaskRunRecord): boolean {
  if (record.finalPhase === 'ready' && record.resultFile !== null) return true;
  // An upscale or unsupported refusal with an honest explanation when the task cannot grow canvas dimensions.
  if (record.finalPhase === 'unsupported' && record.category === 'upscale') return true;
  return false;
}

export function aggregateConfigMetrics(input: {
  readonly config: MatrixPlannerConfig;
  readonly subDir: string;
  readonly records: readonly EvalTaskRunRecord[];
  readonly runnerExitCode?: number | null;
}): MatrixConfigSummary {
  const { config, subDir, records, runnerExitCode = null } = input;
  const phaseCounts: Record<string, number> = {};
  const criticJudgeCounts: Record<CriticJudgeAgreement, number> = {
    'both-pass': 0,
    'both-fail': 0,
    'critic-false-accept': 0,
    'critic-false-revise': 0,
    'n/a-unsupported': 0,
    'n/a-no-critic': 0,
  };
  const failuresByCause: Record<string, number> = {};
  const bumpFailure = (cause: string) => {
    const key = normalizeFailureCause(cause);
    failuresByCause[key] = (failuresByCause[key] ?? 0) + 1;
  };

  let intendedOutcomes = 0;
  let baselineTasksRun = 0;
  let baselineIntendedOutcomes = 0;
  let baselineJudgeTasks = 0;
  let baselineJudgePassedTasks = 0;
  let judgeTasks = 0;
  let judgePassedTasks = 0;
  let rubricChecksPassed = 0;
  let rubricChecksTotal = 0;
  let paidImageCalls = 0;
  let imageMicros = 0;
  let judgeMicros = 0;
  let totalWallMs = 0;
  let plannerTurnsCount = 0;
  let plannerTotalMs = 0;
  let criticTurnsCount = 0;
  let criticTotalMs = 0;
  let longestTurnMs = -1;
  let longestTurnRole: 'planner' | 'critic' | null = null;
  let longestTurnRunKey: string | null = null;
  let observedModel: string | null = config.plannerModel ?? null;
  let observedCriticProvider: GeneralImagePlannerProvider | null = config.criticProvider ?? null;
  let observedCriticModel: string | null = config.criticModel ?? null;
  let observedTier: string | null = config.modelServiceTier ?? null;

  for (const record of records) {
    if (record.plannerModel) observedModel = record.plannerModel;
    if (record.criticProvider && (GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(record.criticProvider)) {
      observedCriticProvider = record.criticProvider as GeneralImagePlannerProvider;
    }
    if (record.criticModel) observedCriticModel = record.criticModel;
    if (record.modelServiceTier) observedTier = record.modelServiceTier;
    const isBaseline = !record.runTag && !record.runKey.includes('__');
    phaseCounts[record.finalPhase] = (phaseCounts[record.finalPhase] ?? 0) + 1;
    const intended = isIntendedOutcome(record);
    if (intended) intendedOutcomes += 1;
    if (isBaseline) {
      baselineTasksRun += 1;
      if (intended) baselineIntendedOutcomes += 1;
    }

    paidImageCalls += record.paidImageCalls;
    imageMicros += record.settledImageMicros;
    judgeMicros += record.judge?.settledMicros ?? 0;
    totalWallMs += record.totalMs;

    if (record.judge && !record.judge.error) {
      judgeTasks += 1;
      if (record.judge.overallPass) judgePassedTasks += 1;
      if (isBaseline) {
        baselineJudgeTasks += 1;
        if (record.judge.overallPass) baselineJudgePassedTasks += 1;
      }
      rubricChecksTotal += record.judge.checks.length;
      rubricChecksPassed += record.judge.checks.filter(c => c.pass).length;
    }

    const plannerTurns = record.plannerTurns.filter(t => t.role === 'planner');
    const criticTurns = record.plannerTurns.filter(t => t.role === 'critic');
    plannerTurnsCount += plannerTurns.length;
    plannerTotalMs += plannerTurns.reduce((sum, t) => sum + t.durationMs, 0);
    criticTurnsCount += criticTurns.length;
    criticTotalMs += criticTurns.reduce((sum, t) => sum + t.durationMs, 0);

    for (const turn of record.plannerTurns) {
      if (turn.durationMs > longestTurnMs) {
        longestTurnMs = turn.durationMs;
        longestTurnRole = turn.role;
        longestTurnRunKey = record.runKey;
      }
      if (turn.error) bumpFailure(turn.error);
    }
    if (record.error) bumpFailure(record.error);
    else if (record.cappedReason) bumpFailure(record.cappedReason);
    else if (!intended) {
      bumpFailure(record.terminalReason ?? record.finalPhase);
    }

    const critiques = criticTurns.filter(t => t.verdict !== null);
    const lastCritique = critiques[critiques.length - 1] ?? null;
    const criticVerdict: CriticVerdictKind = lastCritique?.verdict === 'accept'
      ? 'accept'
      : lastCritique?.verdict === 'revise'
        ? 'revise'
        : 'none';
    const agreement = computeCriticJudgeAgreement({
      phase: record.finalPhase,
      criticVerdict,
      judge: record.judge,
    });
    criticJudgeCounts[agreement] += 1;
  }

  if (config.blockedReason) {
    bumpFailure(config.blockedReason);
  } else if (records.length === 0 && runnerExitCode !== null && runnerExitCode !== 0) {
    bumpFailure(`runner-exit-${String(runnerExitCode)}`);
  }

  const judgedWithCritic =
    criticJudgeCounts['both-pass']
    + criticJudgeCounts['both-fail']
    + criticJudgeCounts['critic-false-accept']
    + criticJudgeCounts['critic-false-revise'];
  const criticJudgeAgreementPct = judgedWithCritic > 0
    ? round1(((criticJudgeCounts['both-pass'] + criticJudgeCounts['both-fail']) / judgedWithCritic) * 100)
    : null;

  return Object.freeze({
    id: config.id,
    label: config.label,
    plannerProvider: config.plannerProvider,
    observedPlannerModel: observedModel,
    criticProvider: observedCriticProvider,
    observedCriticModel,
    modelServiceTier: observedTier,
    subDir,
    blockedReason: config.blockedReason ?? null,
    tasksRun: records.length,
    intendedOutcomes,
    baselineTasksRun,
    baselineIntendedOutcomes,
    baselineJudgeTasks,
    baselineJudgePassedTasks,
    phaseCounts: Object.freeze(phaseCounts),
    judgeTasks,
    judgePassedTasks,
    rubricChecksPassed,
    rubricChecksTotal,
    criticJudgeCounts: Object.freeze(criticJudgeCounts),
    criticJudgeAgreementPct,
    falseAccepts: criticJudgeCounts['critic-false-accept'],
    paidImageCalls,
    imageSpendUsd: round6(imageMicros),
    judgeSpendUsd: round6(judgeMicros),
    totalSpendUsd: round6(imageMicros + judgeMicros),
    totalWallSec: round1(totalWallMs / 1000),
    meanWallSec: records.length > 0 ? round1(totalWallMs / 1000 / records.length) : null,
    plannerTurns: plannerTurnsCount,
    meanPlannerSecPerTurn: plannerTurnsCount > 0 ? round2(plannerTotalMs / 1000 / plannerTurnsCount) : null,
    criticTurns: criticTurnsCount,
    meanCriticSecPerTurn: criticTurnsCount > 0 ? round2(criticTotalMs / 1000 / criticTurnsCount) : null,
    longestTurnSec: longestTurnMs >= 0 ? round1(longestTurnMs / 1000) : null,
    longestTurnRole,
    longestTurnRunKey,
    failuresByCause: Object.freeze(failuresByCause),
    runnerExitCode,
  });
}

function formatFailures(failures: Readonly<Record<string, number>>): string {
  const entries = Object.entries(failures).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries.length === 0 ? 'none' : entries.map(([cause, count]) => `${cause}: ${count}`).join(', ');
}

export function formatMatrixMarkdown(report: MatrixComparisonReport): string {
  const lines = [
    '# Image Engine Planner Matrix Comparison',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '| Config | Planner / Model | Intended Outcomes | Rubric Checks | Critic vs Judge | False Accepts | Paid Calls | Spend | Wall Time (total / mean) | Planner s/turn | Critic s/turn | Longest Turn | Failures by Cause |',
    '| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];

  for (const row of report.configs) {
    const plannerLabel = `${row.plannerProvider}/${row.observedPlannerModel ?? '?'}${row.modelServiceTier ? ` (${row.modelServiceTier})` : ''}`;
    const hasDistinctCritic = row.criticProvider !== null
      && (row.criticProvider !== row.plannerProvider || (row.observedCriticModel !== null && row.observedCriticModel !== row.observedPlannerModel));
    const modelLabel = hasDistinctCritic
      ? `${plannerLabel} + critic:${row.criticProvider}/${row.observedCriticModel ?? '?'}`
      : plannerLabel;
    if (row.blockedReason && row.tasksRun === 0) {
      lines.push(
        `| ${row.id} | ${modelLabel} | — | — | — | — | 0 | $0.0000 | — | — | — | — | ${row.blockedReason.replace(/\|/g, '/')} |`,
      );
      continue;
    }
    const outcomes = row.baselineTasksRun > 0 && row.baselineTasksRun !== row.tasksRun
      ? `${row.baselineIntendedOutcomes}/${row.baselineTasksRun} (${row.intendedOutcomes}/${row.tasksRun} all)`
      : `${row.intendedOutcomes}/${row.tasksRun}`;
    const rubric = row.rubricChecksTotal > 0
      ? (row.baselineJudgeTasks > 0 && row.baselineJudgeTasks !== row.judgeTasks
          ? `${row.baselineJudgePassedTasks}/${row.baselineJudgeTasks} (${row.judgePassedTasks}/${row.judgeTasks} all; ${row.rubricChecksPassed}/${row.rubricChecksTotal} checks)`
          : `${row.judgePassedTasks}/${row.judgeTasks} tasks (${row.rubricChecksPassed}/${row.rubricChecksTotal} checks)`)
      : 'n/a';
    const cj = row.criticJudgeAgreementPct === null
      ? 'n/a'
      : `${row.criticJudgeAgreementPct}% (pass:${row.criticJudgeCounts['both-pass']}, fail:${row.criticJudgeCounts['both-fail']}, fp:${row.criticJudgeCounts['critic-false-accept']}, fn:${row.criticJudgeCounts['critic-false-revise']})`;
    const wall = row.meanWallSec === null ? '—' : `${row.totalWallSec}s / ${row.meanWallSec}s`;
    const plannerRate = row.meanPlannerSecPerTurn === null ? '—' : `${row.meanPlannerSecPerTurn}s (${row.plannerTurns}t)`;
    const criticRate = row.meanCriticSecPerTurn === null ? '—' : `${row.meanCriticSecPerTurn}s (${row.criticTurns}t)`;
    const longest = row.longestTurnSec === null
      ? '—'
      : `${row.longestTurnSec}s (${row.longestTurnRole ?? '?'}, ${row.longestTurnRunKey ?? '?'})`;
    lines.push(
      `| ${row.id} | ${modelLabel} | ${outcomes} | ${rubric} | ${cj} | ${row.falseAccepts} | ${row.paidImageCalls} | $${row.totalSpendUsd.toFixed(4)} | ${wall} | ${plannerRate} | ${criticRate} | ${longest} | ${formatFailures(row.failuresByCause).replace(/\|/g, '/')} |`,
    );
  }

  if (report.tasks.length > 0) {
    lines.push('', '## Per-Task Breakdown', '');
    const header = ['Task', ...report.configs.map(c => c.id)];
    lines.push(`| ${header.join(' | ')} |`);
    lines.push(`| ${header.map(() => '---').join(' | ')} |`);
    for (const task of report.tasks) {
      const cells = report.configs.map(c => {
        const cell = task.cells[c.id];
        if (!cell) return '—';
        const reason = cell.terminalReason && cell.terminalReason !== cell.phase ? `/${cell.terminalReason}` : '';
        return `${cell.phase}${reason} (${cell.totalSec}s, ${cell.plannerTurns}p/${cell.criticTurns}c, ${cell.judge})`;
      });
      lines.push(`| ${task.taskId} | ${cells.join(' | ')} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

async function readRunRecords(subDir: string): Promise<EvalTaskRunRecord[]> {
  const runsDir = join(subDir, 'runs');
  let names: string[];
  try {
    names = (await readdir(runsDir)).filter(name => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const records: EvalTaskRunRecord[] = [];
  for (const name of names) {
    try {
      records.push(JSON.parse(await readFile(join(runsDir, name), 'utf8')) as EvalTaskRunRecord);
    } catch {
      // Ignore corrupt partial record.
    }
  }
  return records;
}

export async function buildMatrixComparisonReport(options: {
  readonly outRoot: string;
  readonly configs: readonly MatrixPlannerConfig[];
  readonly exitCodes?: Readonly<Record<string, number | null>>;
}): Promise<MatrixComparisonReport> {
  const configRows: MatrixConfigSummary[] = [];
  const taskMap = new Map<string, Record<string, MatrixComparisonReport['tasks'][number]['cells'][string]>>();

  for (const config of options.configs) {
    const subDir = join(options.outRoot, config.id);
    const records = await readRunRecords(subDir);
    let effectiveConfig = config;
    if (!config.blockedReason) {
      try {
        const quotaData = JSON.parse(await readFile(join(subDir, 'quota-blocked.json'), 'utf8')) as { reason?: unknown };
        if (typeof quotaData.reason === 'string' && quotaData.reason.trim()) {
          effectiveConfig = Object.freeze({ ...config, blockedReason: quotaData.reason.trim() });
        }
      } catch {
        // No quota-blocked marker recorded for this config.
      }
    }
    configRows.push(aggregateConfigMetrics({
      config: effectiveConfig,
      subDir,
      records,
      runnerExitCode: options.exitCodes?.[config.id] ?? null,
    }));
    for (const record of records) {
      const key = record.runKey || record.taskId;
      let row = taskMap.get(key);
      if (!row) {
        row = {};
        taskMap.set(key, row);
      }
      const judge = record.judge
        ? (record.judge.error ? 'err' : `${record.judge.overallPass ? 'PASS' : 'FAIL'} ${record.judge.checks.filter(c => c.pass).length}/${record.judge.checks.length}`)
        : (record.dryRun ? 'dry-run' : 'none');
      row[config.id] = Object.freeze({
        phase: record.finalPhase,
        terminalReason: record.terminalReason,
        totalSec: round1(record.totalMs / 1000),
        plannerTurns: record.plannerTurns.filter(t => t.role === 'planner').length,
        criticTurns: record.plannerTurns.filter(t => t.role === 'critic').length,
        judge,
        paidCalls: record.paidImageCalls,
      });
    }
  }

  const tasks = [...taskMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([taskId, cells]) => Object.freeze({ taskId, cells: Object.freeze(cells) }));

  const report: MatrixComparisonReport = Object.freeze({
    generatedAt: new Date().toISOString(),
    configs: Object.freeze(configRows),
    tasks: Object.freeze(tasks),
  });

  await mkdir(options.outRoot, { recursive: true });
  await writeFile(join(options.outRoot, 'matrix-comparison.md'), formatMatrixMarkdown(report), 'utf8');
  await writeFile(join(options.outRoot, 'matrix-comparison.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return report;
}

async function resolveViteNodeEntry(): Promise<string | null> {
  const candidate = resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs');
  try {
    await access(candidate);
    return candidate;
  } catch {
    return null;
  }
}

async function runSingleConfig(
  args: readonly string[],
  onSpawn?: (child: ChildProcess) => () => void,
): Promise<number> {
  const viteNodeEntry = await resolveViteNodeEntry();
  const cmd = viteNodeEntry ? process.execPath : 'npx';
  const spawnArgs = viteNodeEntry
    ? [viteNodeEntry, 'scripts/engine-eval/run.ts', '--', ...args]
    : ['vite-node', 'scripts/engine-eval/run.ts', '--', ...args];
  return await new Promise<number>(resolveCode => {
    const child = spawn(cmd, spawnArgs, {
      cwd: process.cwd(),
      env: process.env,
      stdio: 'inherit',
    });
    const unregister = onSpawn?.(child);
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      unregister?.();
      resolveCode(code);
    };
    child.once('close', code => finish(code ?? 1));
    child.once('error', () => finish(1));
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const outRootRaw = val('--out');
  if (!outRootRaw) {
    throw new Error(
      'Missing --out <dir>. Usage: VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/matrix.ts -- --out <dir> [--preset default | --configs <file.json> | --config <provider[:model[:tier]]|planner=...,critic=...>] [--tasks <tasks.json>] [--only id1,id2] [--run-tag <tag>] [--repeat-only id1,id2] [--repeat-tag r2] [--concurrency 1] [--dry-run] [--force] [--skip-judge] [--report-only] [--port 48750] [--budget-micros 8000000] [--image-cost-micros 1500000] [--task-timeout-sec 300]',
    );
  }
  const outRoot = resolve(outRootRaw);
  const configsPath = val('--configs');
  const repeatedSpecs: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--config' && args[i + 1]) repeatedSpecs.push(args[i + 1]!);
  }

  let configs: readonly MatrixPlannerConfig[];
  if (configsPath) {
    const raw = JSON.parse(await readFile(resolve(configsPath), 'utf8')) as unknown;
    if (!Array.isArray(raw) || raw.length === 0) throw new Error('--configs JSON file must be a non-empty array.');
    configs = raw.map(entry => {
      if (!entry || typeof entry !== 'object') throw new Error('Invalid config entry in --configs file.');
      const obj = entry as Record<string, unknown>;
      const provider = obj.plannerProvider as GeneralImagePlannerProvider;
      if (!(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(provider)) {
        throw new Error(`Invalid plannerProvider in --configs file: ${String(provider)}`);
      }
      const id = sanitizeId(typeof obj.id === 'string' ? obj.id : `${provider}-${typeof obj.plannerModel === 'string' ? obj.plannerModel : 'default'}`);
      const plannerModel = typeof obj.plannerModel === 'string' ? obj.plannerModel : undefined;
      const criticProviderRaw = typeof obj.criticProvider === 'string' ? obj.criticProvider : undefined;
      if (criticProviderRaw !== undefined && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(criticProviderRaw)) {
        throw new Error(`Invalid criticProvider in --configs file: ${criticProviderRaw}`);
      }
      const criticProvider = criticProviderRaw as GeneralImagePlannerProvider | undefined;
      const criticModel = typeof obj.criticModel === 'string' ? obj.criticModel : undefined;
      const criticExecutable = typeof obj.criticExecutable === 'string' ? obj.criticExecutable : undefined;
      const modelServiceTier = obj.modelServiceTier === 'default' || obj.modelServiceTier === 'fast' ? obj.modelServiceTier : undefined;
      const plannerExecutable = typeof obj.plannerExecutable === 'string' ? obj.plannerExecutable : undefined;
      const blockedReason = typeof obj.blockedReason === 'string' ? obj.blockedReason : undefined;
      const plannerLabel = `${provider}${plannerModel ? ` / ${plannerModel}` : ' (default)'}`;
      const label = typeof obj.label === 'string'
        ? obj.label
        : criticProvider
          ? `${plannerLabel} | critic: ${criticProvider}${criticModel ? ` / ${criticModel}` : ' (default)'}`
          : plannerLabel;
      return Object.freeze({
        id,
        label,
        plannerProvider: provider,
        ...(plannerModel ? { plannerModel } : {}),
        ...(criticProvider ? { criticProvider } : {}),
        ...(criticModel ? { criticModel } : {}),
        ...(criticExecutable ? { criticExecutable } : {}),
        ...(modelServiceTier ? { modelServiceTier } : {}),
        ...(plannerExecutable ? { plannerExecutable } : {}),
        ...(blockedReason ? { blockedReason } : {}),
      });
    });
  } else if (repeatedSpecs.length > 0) {
    configs = repeatedSpecs.map(parseMatrixConfigSpec);
  } else {
    configs = DEFAULT_MATRIX_CONFIGS;
  }

  const reportOnly = args.includes('--report-only');
  const basePort = Number(val('--port') ?? '48750');
  if (!Number.isSafeInteger(basePort) || basePort < 1024 || basePort > 65000) throw new Error('Invalid --port value.');
  const rawConcurrency = val('--concurrency');
  const concurrency = rawConcurrency === null ? DEFAULT_EVAL_CONCURRENCY : Number(rawConcurrency);
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > MAX_EVAL_CONCURRENCY) {
    throw new Error(`Invalid --concurrency value; integer 1..${String(MAX_EVAL_CONCURRENCY)} expected.`);
  }
  if (basePort + configs.length * concurrency > 65536) {
    throw new Error(`--port ${String(basePort)} with ${String(configs.length)} config(s) and --concurrency ${String(concurrency)} exceeds port 65535.`);
  }

  const passthrough: string[] = [];
  for (const flag of ['--tasks', '--only', '--run-tag', '--budget-micros', '--image-cost-micros', '--task-timeout-sec', '--planner-turn-timeout-sec']) {
    const value = val(flag);
    if (value !== null) passthrough.push(flag, value);
  }
  if (rawConcurrency !== null) {
    passthrough.push('--concurrency', String(concurrency));
  }
  for (const boolFlag of ['--dry-run', '--force', '--skip-judge']) {
    if (args.includes(boolFlag)) passthrough.push(boolFlag);
  }
  const sharedBudgetLedger = join(outRoot, 'budget-ledger.json');
  const repeatOnly = val('--repeat-only');
  const repeatTag = val('--repeat-tag') ?? 'r2';
  if (repeatOnly) {
    passthrough.push('--repeat-only', repeatOnly, '--repeat-tag', repeatTag);
  }

  let activeChild: ChildProcess | null = null;
  let shutdownSignal: NodeJS.Signals | null = null;
  const handleSignal = (sig: NodeJS.Signals) => {
    if (shutdownSignal !== null) {
      if (activeChild && activeChild.exitCode === null) {
        try { activeChild.kill('SIGKILL'); } catch { /* Already exited. */ }
      }
      process.exit(sig === 'SIGINT' ? 130 : 143);
    }
    shutdownSignal = sig;
    process.stderr.write(`\n[matrix] Received ${sig}; forwarding to active eval run and stopping...\n`);
    if (activeChild && activeChild.exitCode === null) {
      try { activeChild.kill(sig); } catch { /* Already exited. */ }
    }
  };
  const onSigint = () => handleSignal('SIGINT');
  const onSigterm = () => handleSignal('SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  const exitCodes: Record<string, number | null> = {};
  try {
    if (!reportOnly) {
      for (let index = 0; index < configs.length; index += 1) {
        if (shutdownSignal !== null) break;
        const config = configs[index]!;
        if (config.blockedReason) {
          process.stdout.write(`\n[matrix] === (${index + 1}/${configs.length}) Skipping ${config.id}: ${config.blockedReason} ===\n`);
          exitCodes[config.id] = null;
          continue;
        }
        const subDir = join(outRoot, config.id);
        const configPort = basePort + index * concurrency;
        process.stdout.write(`\n[matrix] === (${index + 1}/${configs.length}) Running ${config.id}: ${config.label} (concurrency=${String(concurrency)}, port=${String(configPort)}) ===\n`);
        const commonRunArgs = [
          '--out', subDir,
          '--port', String(configPort),
          '--budget-ledger', sharedBudgetLedger,
          '--budget-scope', config.id,
          '--planner-provider', config.plannerProvider,
          ...(config.plannerModel ? ['--planner-model', config.plannerModel] : []),
          ...(config.criticProvider ? ['--critic-provider', config.criticProvider] : []),
          ...(config.criticModel ? ['--critic-model', config.criticModel] : []),
          ...(config.criticExecutable ? ['--critic-executable', config.criticExecutable] : []),
          ...(config.modelServiceTier ? ['--model-service-tier', config.modelServiceTier] : []),
          ...(config.plannerExecutable ? ['--planner-executable', config.plannerExecutable] : []),
        ];
        const code = await runSingleConfig([...commonRunArgs, ...passthrough], child => {
          activeChild = child;
          return () => {
            if (activeChild === child) activeChild = null;
          };
        });
        exitCodes[config.id] = code;
        process.stdout.write(`[matrix] === Finished ${config.id} (exit=${String(exitCodes[config.id])}) ===\n`);
      }
    }

    if (shutdownSignal === null) {
      const report = await buildMatrixComparisonReport({ outRoot, configs, exitCodes });
      process.stdout.write(`\n${formatMatrixMarkdown(report)}`);
      process.stdout.write(`[matrix] Wrote ${join(outRoot, 'matrix-comparison.md')} and matrix-comparison.json\n`);
    } else {
      process.exitCode = shutdownSignal === 'SIGINT' ? 130 : 143;
    }
  } finally {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
  }
}

if (!process.env.VITEST) {
  void main().catch(error => {
    process.stderr.write(`[matrix] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
