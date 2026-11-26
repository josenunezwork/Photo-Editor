import { performance } from 'node:perf_hooks';
import { isRecord } from '@/lib/guards';
import { CODEX_CLI_DEFAULT_EXECUTABLE } from '../generalImageWorker/codexCliProcess';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import {
  calibrateChecks, CALIBRATION_MODELS, openCalibrationJudge, parseCalibrationChecks, type CalibrationCheck,
} from './calibrationJudge';
import { judgeCacheIdentity, createJudgeCache } from './judgeCache';
import { CODEX_JUDGE_MODEL, runCodexCliJudge, type JudgeInput } from './judge';
import { checkType } from './labelPack';
import type { EvalReportTrial } from './report';
import type { CandidateJudgeCall, EvalTaskDefinition, EvalTaskSplit, JudgeCheckVerdict, JudgeResult } from './types';

// These are the known types below the ledger's provisional contested threshold.
// Checks absent from the calibration pack also require a second opinion.
const SINGLE_JUDGE_TYPES = new Set([
  'badge removal', 'dimensions', 'framing', 'outside preservation', 'sharpness',
]);
const JUDGE_CACHE_PROTOCOL = 'engine-eval-candidate-v1';
export const CANDIDATE_JUDGE_POLICY = `${JUDGE_CACHE_PROTOCOL}:${CALIBRATION_MODELS['agy-cli']}+${CODEX_JUDGE_MODEL}`;
export const AGY_JUDGE_ONLY_POLICY = `${JUDGE_CACHE_PROTOCOL}:${CALIBRATION_MODELS['agy-cli']}`;
type JudgeMode = NonNullable<JudgeResult['candidateEvidence']>['mode'];
type JudgeUsage = CandidateJudgeCall['usage'];
type Verdict = Pick<CandidateJudgeCall, 'checks' | 'usage' | 'durationMs'>;
export const GEMINI_JUDGE_WORKERS = 2;
export interface PreparedGeminiVerdict {
  readonly evidenceKey: string;
  readonly verdict: CandidateJudgeCall;
}

interface CandidateJudges {
  readonly gemini: (input: JudgeInput) => Promise<CandidateJudgeCall>;
  readonly sol: (input: JudgeInput) => Promise<CandidateJudgeCall>;
}

function subset(input: JudgeInput, ids: ReadonlySet<string>): JudgeInput {
  return { ...input, task: { ...input.task, rubric: input.task.rubric.filter(check => ids.has(check.id)) } };
}

function visualChecks(input: JudgeInput, measured: readonly JudgeCheckVerdict[]) {
  const measuredIds = new Set(measured.map(check => check.id));
  return new Set(input.task.rubric.filter(check => !measuredIds.has(check.id)).map(check => check.id));
}

function combinedUsage(calls: readonly CandidateJudgeCall[], field: keyof NonNullable<JudgeUsage>): number | null {
  const dispatched = calls.filter(call => !call.cacheHit);
  return dispatched.every(call => call.usage !== null)
    ? dispatched.reduce((sum, call) => sum + call.usage![field], 0) : null;
}

export function candidateCheckNeedsSol(task: EvalTaskDefinition, id: string, label: CalibrationCheck['label'], mode: JudgeMode): boolean {
  return mode === 'qualification' || label === 'uncertain' || !SINGLE_JUDGE_TYPES.has(checkType(task, id));
}

export async function judgeCandidateResult(
  input: JudgeInput, measured: readonly JudgeCheckVerdict[], mode: JudgeMode, judges: CandidateJudges, geminiOnly = false,
): Promise<JudgeResult> {
  const start = performance.now();
  const deterministic = new Map(measured.map(check => [check.id, check]));
  const visual = visualChecks(input, measured);
  const gemini = visual.size ? await judges.gemini(subset(input, visual)) : null;
  const geminiChecks = new Map(gemini?.checks.map(check => [check.id, check]));
  const needsSol = new Set([...visual].filter(id => {
    const label = geminiChecks.get(id)?.label;
    if (!label) throw new Error('Gemini omitted a requested candidate check.');
    return !geminiOnly && candidateCheckNeedsSol(input.task, id, label, mode);
  }));
  const sol = needsSol.size ? await judges.sol(subset(input, needsSol)) : null;
  const solChecks = new Map(sol?.checks.map(check => [check.id, check]));
  const checks = input.task.rubric.map(({ id }): JudgeCheckVerdict => {
    const measure = deterministic.get(id);
    if (measure) return measure;
    const first = geminiChecks.get(id)!;
    const second = solChecks.get(id);
    if (needsSol.has(id) && !second) throw new Error('Sol omitted a requested candidate check.');
    if (mode === 'qualification' && !geminiOnly) {
      return { id, pass: first.label === 'pass' && second?.label === 'pass', reason: `Gemini (${first.label}): ${first.reason} Sol (${second!.label}): ${second!.reason}` };
    }
    // Match the archived Sol score on checks where calibration calls for escalation.
    const vote = second ?? first;
    return { id, pass: vote.label === 'pass', reason: vote.reason };
  });
  const calls = [gemini, sol].filter(call => call !== null);
  return {
    model: calls.map(call => call.model).join('+') || 'measures', usageStatus: 'subscription',
    checks, overallPass: checks.every(check => check.pass), summary: `${checks.filter(check => check.pass).length}/${checks.length} checks passed.`,
    durationMs: Math.round(performance.now() - start), settledMicros: 0, error: null,
    inputTokens: combinedUsage(calls, 'inputTokens'), outputTokens: combinedUsage(calls, 'outputTokens'),
    cachedInputTokens: combinedUsage(calls, 'cachedInputTokens'), candidateEvidence: { mode, measures: measured, gemini, sol },
  };
}

function parseVerdict(value: unknown, ids: readonly string[]): Verdict {
  if (!isRecord(value) || typeof value.durationMs !== 'number' || !Number.isSafeInteger(value.durationMs) || value.durationMs < 0) {
    throw new Error('Invalid cached judge timing.');
  }
  const { usage } = value;
  const token = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  if (usage !== null && (!isRecord(usage) || !token(usage.inputTokens) || !token(usage.outputTokens)
    || !token(usage.cachedInputTokens) || usage.cachedInputTokens > usage.inputTokens)) {
    throw new Error('Invalid cached judge usage.');
  }
  return {
    durationMs: value.durationMs,
    checks: parseCalibrationChecks(JSON.stringify({ checks: value.checks }), ids),
    usage: usage as JudgeUsage,
  };
}

export function hasQualificationEvidence({ item, record }: EvalReportTrial): boolean {
  if (!record?.resultFile || record.modelRefusal) return true;
  const evidence = record.judge?.candidateEvidence;
  if (!evidence || evidence.mode !== 'qualification') return false;
  const measured = new Map(evidence.measures.map(check => [check.id, check.pass]));
  const checks = new Map(record.judge?.checks.map(check => [check.id, check.pass]));
  return item.task.rubric.every(({ id }) => {
    if (measured.has(id)) return checks.get(id) === measured.get(id);
    if (evidence.gemini?.model !== CALIBRATION_MODELS['agy-cli'] || evidence.sol?.model !== CODEX_JUDGE_MODEL) return false;
    const first = evidence.gemini.checks.find(check => check.id === id);
    const second = evidence.sol.checks.find(check => check.id === id);
    return first && second && checks.get(id) === (first.label === 'pass' && second.label === 'pass');
  });
}

/** Verifies single-judge Gemini evidence for protocol 5-neon runs without weakening dual-judge qualification. */
export function hasSingleJudgeGeminiEvidence({ item, record }: EvalReportTrial): boolean {
  if (!record?.resultFile || record.modelRefusal) return true;
  const evidence = record.judge?.candidateEvidence;
  if (!evidence || record.judge?.error !== null || evidence.sol !== null) return false;
  const measured = new Map(evidence.measures.map(check => [check.id, check.pass]));
  const checks = new Map(record.judge.checks.map(check => [check.id, check.pass]));
  return item.task.rubric.every(({ id }) => {
    if (measured.has(id)) return checks.get(id) === measured.get(id);
    if (evidence.gemini?.model !== CALIBRATION_MODELS['agy-cli']) return false;
    const first = evidence.gemini.checks.find(check => check.id === id);
    return Boolean(first) && checks.get(id) === (first!.label === 'pass');
  });
}

function createCachedJudgeCalls(root: string) {
  const caches = { dev: createJudgeCache(root, 'dev'), heldout: createJudgeCache(root, 'heldout') };

  return async function cached(
    split: EvalTaskSplit, input: JudgeInput, binding: string, model: string,
    dispatch: (id: string) => Promise<Verdict>,
  ): Promise<CandidateJudgeCall> {
    input.signal?.throwIfAborted();
    const identity = judgeCacheIdentity(input, JSON.stringify([JUDGE_CACHE_PROTOCOL, model, binding]));
    const ids = input.task.rubric.map(check => check.id);
    const entry = await caches[split].get(identity, value => parseVerdict(value, ids), () => {
      input.signal?.throwIfAborted();
      return dispatch(identity.key);
    });
    input.signal?.throwIfAborted();
    return { ...entry.value, model, cacheHit: entry.hit };
  };
}

export function createGeminiJudge(root: string, signal: AbortSignal) {
  const cached = createCachedJudgeCalls(root);
  let agy: ReturnType<typeof openCalibrationJudge> | undefined;
  async function judgeVisual(visual: JudgeInput, split: EvalTaskSplit, onGeminiQuota: () => void) {
    const judge = await (agy ??= openCalibrationJudge('agy-cli', signal));
    return cached(split, visual, `agy-cli/medium:${judge.executableProfile}`, judge.model, async blindId => {
      const started = performance.now();
      let usage: JudgeUsage = null;
      const checks = await calibrateChecks(judge, visual, blindId, visual.signal ?? signal, value => { usage = value; }).catch(error => {
        if (error instanceof Error && error.message.includes('subscription limit')) onGeminiQuota();
        throw error;
      });
      return { checks, usage, durationMs: Math.round(performance.now() - started) };
    });
  }
  return {
    judgeVisual,
    async prime(input: JudgeInput, measured: readonly JudgeCheckVerdict[], split: EvalTaskSplit, onGeminiQuota: () => void): Promise<PreparedGeminiVerdict | null> {
      const ids = visualChecks(input, measured);
      if (!ids.size) return null;
      const visual = subset(input, ids);
      return { evidenceKey: judgeCacheIdentity(visual, '').key, verdict: await judgeVisual(visual, split, onGeminiQuota) };
    },
  };
}

export function createCandidateJudge(root: string, signal: AbortSignal, canary = false, geminiOnly = false) {
  const gemini = createGeminiJudge(root, signal);
  const cached = createCachedJudgeCalls(root);
  let solProfile: Promise<string> | undefined;
  return Object.assign((
    input: JudgeInput, measured: readonly JudgeCheckVerdict[], split: EvalTaskSplit, onGeminiQuota: () => void,
    preparedGemini?: Promise<PreparedGeminiVerdict | null>,
  ) => judgeCandidateResult(input, canary ? [] : measured, !geminiOnly && (canary || split === 'heldout') ? 'qualification' : 'development', {
      async gemini(visual) {
        if (!preparedGemini) return gemini.judgeVisual(visual, split, onGeminiQuota);
        const answer = await preparedGemini;
        if (answer === null) return gemini.judgeVisual(visual, split, onGeminiQuota);
        if (answer.evidenceKey !== judgeCacheIdentity(visual, '').key) throw new Error('Prepared Gemini verdict differs from the score evidence.');
        return answer.verdict;
      },
      async sol(visual) {
        if (geminiOnly) throw new Error('Gemini-only candidate judge never invokes Codex CLI.');
        const profile = await (solProfile ??= installedPlannerProfile('codex-cli', CODEX_CLI_DEFAULT_EXECUTABLE, { PATH: process.env.PATH }));
        return cached(split, visual, `codex-cli/high/fast:${profile}`, CODEX_JUDGE_MODEL, async () => {
          const result = await runCodexCliJudge({ ...visual, strictChecks: true });
          if (result.error !== null) throw new Error(result.error);
          const checks = result.checks.map((check): CalibrationCheck => ({ id: check.id, label: check.pass ? 'pass' : 'fail', reason: check.reason }));
          const { inputTokens, outputTokens, cachedInputTokens } = result;
          const usage = inputTokens === null || outputTokens === null || cachedInputTokens == null ? null : { inputTokens, outputTokens, cachedInputTokens };
          return { checks, usage, durationMs: result.durationMs };
        });
      },
    }, geminiOnly), {
    primeGemini: (input: JudgeInput, measured: readonly JudgeCheckVerdict[], split: EvalTaskSplit, onGeminiQuota: () => void) =>
      gemini.prime(input, canary ? [] : measured, split, onGeminiQuota),
  });
}
