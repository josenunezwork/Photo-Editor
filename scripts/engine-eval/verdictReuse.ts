import { CALIBRATION_MODELS } from './calibrationJudge';
import { candidateCheckNeedsSol, hasQualificationEvidence } from './candidateJudge';
import type { EvalQueueItem } from './evalPlan';
import type { RgbaImage } from './imageIo';
import { CODEX_JUDGE_MODEL } from './judge';
import { judgeCacheIdentity } from './judgeCache';
import type { EvalTaskDefinition, EvalTaskRunRecord, JudgeCheckVerdict, JudgeResult } from './types';

export type VerdictReusePolicy = 'candidate-dual' | 'candidate-gemini-only' | 'codex-cli' | 'gemini';
export type VerdictReuseMode = 'development' | 'qualification';

export interface BaselineVerdictEntry {
  readonly item: EvalQueueItem;
  readonly record: EvalTaskRunRecord;
  readonly loadImages: () => Promise<{ readonly source: RgbaImage; readonly result: RgbaImage; readonly original?: RgbaImage }>;
}

export interface VerdictReuseLookupInput {
  readonly task: EvalTaskDefinition;
  readonly runKey: string;
  readonly photoIndex: number;
  readonly source: RgbaImage;
  readonly result: RgbaImage;
  readonly original?: RgbaImage | null;
  readonly policy: VerdictReusePolicy;
  readonly mode: VerdictReuseMode;
  readonly measured?: readonly JudgeCheckVerdict[];
}

export interface VerdictReuseSummary {
  readonly reusedFromBaseline: number;
  readonly reusedFromRepeat: number;
  readonly liveJudged: number;
  readonly byFamily: Readonly<Record<string, { readonly baseline: number; readonly repeat: number; readonly live: number }>>;
}

function hasCompleteChecks(task: EvalTaskDefinition, judge: JudgeResult | null | undefined): judge is JudgeResult {
  if (!judge || judge.error !== null || judge.checks.length !== task.rubric.length) return false;
  const byId = new Map(judge.checks.map(check => [check.id, check]));
  return task.rubric.every(({ id }) => typeof byId.get(id)?.pass === 'boolean');
}

/**
 * Checks whether a saved verdict satisfies the target judge policy and split mode before reuse.
 * Qualification mode requires complete dual-judge evidence so held-out keep rules stay fail-closed.
 */
export function verdictMatchesPolicy(
  task: EvalTaskDefinition,
  record: EvalTaskRunRecord,
  policy: VerdictReusePolicy,
  mode: VerdictReuseMode,
): boolean {
  if (!record.resultFile || record.modelRefusal || !hasCompleteChecks(task, record.judge)) return false;
  const judge = record.judge;
  const evidence = judge.candidateEvidence;
  if (mode === 'qualification') {
    if (policy !== 'candidate-dual') return false;
    return hasQualificationEvidence({
      item: { task, photoIndex: (record.batchMember ?? 1) - 1, runKey: record.runKey, runTag: record.runTag },
      record,
    });
  }
  switch (policy) {
    case 'candidate-dual': {
      if (!evidence) return judge.model === CODEX_JUDGE_MODEL;
      if (evidence.mode !== 'development') return false;
      const measuredIds = new Set(evidence.measures.map(check => check.id));
      const visualIds = task.rubric.map(check => check.id).filter(id => !measuredIds.has(id));
      if (visualIds.length === 0) return true;
      if (evidence.gemini?.model !== CALIBRATION_MODELS['agy-cli']) return false;
      const geminiMap = new Map(evidence.gemini.checks.map(check => [check.id, check.label]));
      const needsSol = visualIds.some(id => {
        const label = geminiMap.get(id);
        return !label || candidateCheckNeedsSol(task, id, label, 'development');
      });
      return !needsSol || evidence.sol?.model === CODEX_JUDGE_MODEL;
    }
    case 'candidate-gemini-only': {
      if (!evidence || evidence.mode !== 'development' || evidence.sol !== null) return false;
      const measuredIds = new Set(evidence.measures.map(check => check.id));
      const hasVisual = task.rubric.some(check => !measuredIds.has(check.id));
      return !hasVisual || evidence.gemini?.model === CALIBRATION_MODELS['agy-cli'];
    }
    case 'codex-cli':
      return !evidence && judge.model === CODEX_JUDGE_MODEL;
    case 'gemini':
      return !evidence && (record.judgeProvider === 'gemini' || judge.model.toLowerCase().includes('gemini'));
  }
}

function cloneReusedVerdict(
  sourceVerdict: JudgeResult,
  sourceKind: 'baseline' | 'repeat',
  matchedRunKey: string,
  imageHash: string,
  mode: VerdictReuseMode,
  measured: readonly JudgeCheckVerdict[],
): JudgeResult {
  const applyMeasured = mode === 'development' && measured.length > 0;
  const measuredById = applyMeasured ? new Map(measured.map(check => [check.id, check])) : null;
  const checks = measuredById
    ? sourceVerdict.checks.map(check => measuredById.get(check.id) ?? check)
    : sourceVerdict.checks.map(check => ({ ...check }));
  const evidence = sourceVerdict.candidateEvidence;
  return {
    ...sourceVerdict,
    checks,
    overallPass: checks.every(check => check.pass),
    summary: `${checks.filter(check => check.pass).length}/${checks.length} checks passed.`,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    settledMicros: 0,
    durationMs: 0,
    error: null,
    ...(evidence ? {
      candidateEvidence: {
        mode: evidence.mode,
        measures: applyMeasured ? measured : evidence.measures,
        gemini: evidence.gemini ? { ...evidence.gemini, cacheHit: true, durationMs: 0 } : null,
        sol: evidence.sol ? { ...evidence.sol, cacheHit: true, durationMs: 0 } : null,
      },
    } : {}),
    reusedFrom: { source: sourceKind, runKey: matchedRunKey, imageHash },
  };
}

interface IndexedBaselineEntry extends BaselineVerdictEntry {
  cachedIdentity?: Promise<{ readonly imageHash: string; readonly rubricHash: string } | null>;
}

/**
 * Reuses error-free verdicts when a candidate output is byte-identical (exact source, result,
 * optional original RGBA pixels and rubric binding) to a registered baseline trial or an already
 * judged repeat in the same run.
 */
export function createVerdictReuseStore(options: { readonly baselineEntries?: readonly BaselineVerdictEntry[] } = {}) {
  const byTaskPhoto = new Map<string, IndexedBaselineEntry[]>();
  const addBaselineEntries = (entries: readonly BaselineVerdictEntry[]) => {
    for (const entry of entries) {
      if (!entry.record.resultFile || entry.record.modelRefusal || !entry.record.judge || entry.record.judge.error !== null) continue;
      const key = `${entry.item.task.id}::${entry.item.photoIndex}`;
      const list = byTaskPhoto.get(key) ?? [];
      list.push({ ...entry });
      byTaskPhoto.set(key, list);
    }
  };
  addBaselineEntries(options.baselineEntries ?? []);

  const completedRepeats = new Map<string, { readonly runKey: string; readonly verdict: JudgeResult }>();
  const inFlightRepeats = new Map<string, { readonly runKey: string; readonly promise: Promise<{ readonly runKey: string; readonly verdict: JudgeResult | null }> }>();
  let reusedFromBaseline = 0;
  let reusedFromRepeat = 0;
  let liveJudged = 0;
  const byFamily = new Map<string, { baseline: number; repeat: number; live: number }>();

  const bump = (family: string, field: 'baseline' | 'repeat' | 'live') => {
    const row = byFamily.get(family) ?? { baseline: 0, repeat: 0, live: 0 };
    row[field] += 1;
    byFamily.set(family, row);
    if (field === 'baseline') reusedFromBaseline += 1;
    else if (field === 'repeat') reusedFromRepeat += 1;
    else liveJudged += 1;
  };

  const identityOf = (input: VerdictReuseLookupInput) => judgeCacheIdentity(
    {
      task: input.task,
      runKey: input.runKey,
      source: input.source,
      result: input.result,
      ...(input.original ? { original: input.original } : {}),
    },
    JSON.stringify(['verdict-reuse-v1', input.policy, input.mode]),
  );

  const baselineIdentity = (entry: IndexedBaselineEntry) => {
    entry.cachedIdentity ??= entry.loadImages().then(images => {
      const id = judgeCacheIdentity(
        {
          task: entry.item.task,
          runKey: entry.item.runKey,
          source: images.source,
          result: images.result,
          ...(images.original ? { original: images.original } : {}),
        },
        'verdict-reuse-baseline',
      );
      return { imageHash: id.imageHash, rubricHash: id.rubricHash };
    }).catch(() => null);
    return entry.cachedIdentity;
  };

  async function matchBaselineEntry(
    entries: readonly IndexedBaselineEntry[],
    input: VerdictReuseLookupInput,
    target: { readonly imageHash: string; readonly rubricHash: string },
  ): Promise<JudgeResult | null> {
    for (const entry of entries) {
      if (!verdictMatchesPolicy(input.task, entry.record, input.policy, input.mode)) continue;
      const loaded = await baselineIdentity(entry);
      if (!loaded || loaded.imageHash !== target.imageHash || loaded.rubricHash !== target.rubricHash) continue;
      return cloneReusedVerdict(
        entry.record.judge!,
        'baseline',
        entry.item.runKey,
        target.imageHash,
        input.mode,
        input.measured ?? [],
      );
    }
    return null;
  }

  async function findReusable(input: VerdictReuseLookupInput): Promise<{ readonly source: 'baseline' | 'repeat'; readonly verdict: JudgeResult } | null> {
    const identity = identityOf(input);
    const candidates = byTaskPhoto.get(`${input.task.id}::${input.photoIndex}`) ?? [];
    const exactKeyEntries = candidates.filter(entry => entry.item.runKey === input.runKey);
    const exactMatch = await matchBaselineEntry(exactKeyEntries, input, identity);
    if (exactMatch) return { source: 'baseline', verdict: exactMatch };

    const priorRepeat = completedRepeats.get(identity.key);
    if (priorRepeat) {
      return {
        source: 'repeat',
        verdict: cloneReusedVerdict(priorRepeat.verdict, 'repeat', priorRepeat.runKey, identity.imageHash, input.mode, input.measured ?? []),
      };
    }

    const otherBaselineEntries = candidates.filter(entry => entry.item.runKey !== input.runKey);
    const otherMatch = await matchBaselineEntry(otherBaselineEntries, input, identity);
    if (otherMatch) return { source: 'baseline', verdict: otherMatch };

    return null;
  }

  return {
    addBaselineEntries,
    seedCompletedRepeat(input: VerdictReuseLookupInput, verdict: JudgeResult) {
      if (!hasCompleteChecks(input.task, verdict)) return;
      const identity = identityOf(input);
      if (!completedRepeats.has(identity.key)) {
        completedRepeats.set(identity.key, {
          runKey: verdict.reusedFrom?.runKey ?? input.runKey,
          verdict,
        });
      }
    },
    async hasReusable(input: VerdictReuseLookupInput): Promise<boolean> {
      const identity = identityOf(input);
      const inFlight = inFlightRepeats.get(identity.key);
      if (completedRepeats.has(identity.key) || (inFlight !== undefined && inFlight.runKey !== input.runKey)) return true;
      return (await findReusable(input)) !== null;
    },

    async resolveOrJudge(
      input: VerdictReuseLookupInput,
      dispatch: () => Promise<JudgeResult | null>,
    ): Promise<JudgeResult | null> {
      const identity = identityOf(input);
      const found = await findReusable(input);
      if (found) {
        if (found.source === 'baseline' && !completedRepeats.has(identity.key)) {
          completedRepeats.set(identity.key, { runKey: found.verdict.reusedFrom!.runKey, verdict: found.verdict });
        }
        bump(input.task.category, found.source);
        return found.verdict;
      }

      const pending = inFlightRepeats.get(identity.key);
      if (pending) {
        const settled = await pending.promise;
        if (settled.verdict && hasCompleteChecks(input.task, settled.verdict)) {
          bump(input.task.category, 'repeat');
          return cloneReusedVerdict(settled.verdict, 'repeat', settled.runKey, identity.imageHash, input.mode, input.measured ?? []);
        }
      }

      const work = (async () => {
        const verdict = await dispatch();
        return { runKey: input.runKey, verdict };
      })();
      const entry = { runKey: input.runKey, promise: work };
      inFlightRepeats.set(identity.key, entry);
      try {
        const settled = await work;
        if (settled.verdict && hasCompleteChecks(input.task, settled.verdict)) {
          completedRepeats.set(identity.key, { runKey: settled.runKey, verdict: settled.verdict });
        }
        if (settled.verdict !== null) bump(input.task.category, 'live');
        return settled.verdict;
      } finally {
        if (inFlightRepeats.get(identity.key) === entry) inFlightRepeats.delete(identity.key);
      }
    },

    stats(): VerdictReuseSummary {
      return {
        reusedFromBaseline,
        reusedFromRepeat,
        liveJudged,
        byFamily: Object.fromEntries(
          [...byFamily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([family, counts]) => [family, { ...counts }]),
        ),
      };
    },
  };
}

export type VerdictReuseStore = ReturnType<typeof createVerdictReuseStore>;

/**
 * Summarizes verdict reuse deterministically from completed trial receipts so stopped and resumed
 * runs report the same totals as an uninterrupted run.
 */
export function summarizeVerdictReuse(
  trials: readonly { readonly item: EvalQueueItem; readonly record: EvalTaskRunRecord | null }[],
): VerdictReuseSummary {
  let reusedFromBaseline = 0;
  let reusedFromRepeat = 0;
  let liveJudged = 0;
  const byFamily = new Map<string, { baseline: number; repeat: number; live: number }>();
  for (const { item, record } of trials) {
    if (!record?.resultFile || record.modelRefusal || !record.judge || record.judge.error !== null) continue;
    const row = byFamily.get(item.task.category) ?? { baseline: 0, repeat: 0, live: 0 };
    const source = record.judge.reusedFrom?.source;
    if (source === 'baseline') {
      row.baseline += 1;
      reusedFromBaseline += 1;
    } else if (source === 'repeat') {
      row.repeat += 1;
      reusedFromRepeat += 1;
    } else {
      row.live += 1;
      liveJudged += 1;
    }
    byFamily.set(item.task.category, row);
  }
  return {
    reusedFromBaseline,
    reusedFromRepeat,
    liveJudged,
    byFamily: Object.fromEntries(
      [...byFamily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([family, counts]) => [family, { ...counts }]),
    ),
  };
}
