import { describe, expect, it, vi } from 'vitest';
import { CALIBRATION_MODELS } from './calibrationJudge';
import { hasQualificationEvidence } from './candidateJudge';
import type { EvalQueueItem } from './evalPlan';
import type { RgbaImage } from './imageIo';
import { CODEX_JUDGE_MODEL } from './judge';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type CandidateJudgeCall, type EvalTaskDefinition, type EvalTaskRunRecord, type JudgeResult } from './types';
import { createVerdictReuseStore, summarizeVerdictReuse, verdictMatchesPolicy, type BaselineVerdictEntry } from './verdictReuse';

function solidImage(r: number, g: number, b: number, width = 2, height = 2): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function makeCandidateCall(model: string, task: EvalTaskDefinition, labels: Readonly<Record<string, 'pass' | 'fail' | 'uncertain'>> = {}): CandidateJudgeCall {
  return {
    model,
    cacheHit: false,
    durationMs: 420,
    usage: { inputTokens: 12_000, outputTokens: 320, cachedInputTokens: 4_000 },
    checks: task.rubric.map(({ id }) => ({ id, label: labels[id] ?? 'pass', reason: `${model} ok` })),
  };
}

function makeJudgeResult(
  task: EvalTaskDefinition,
  mode: 'development' | 'qualification',
  options: {
    readonly geminiLabels?: Readonly<Record<string, 'pass' | 'fail' | 'uncertain'>>;
    readonly solLabels?: Readonly<Record<string, 'pass' | 'fail' | 'uncertain'>>;
    readonly includeSol?: boolean;
    readonly solOnlyLegacy?: boolean;
  } = {},
): JudgeResult {
  if (options.solOnlyLegacy) {
    const checks = task.rubric.map(({ id }) => ({ id, pass: (options.solLabels?.[id] ?? 'pass') === 'pass', reason: 'sol legacy' }));
    return {
      model: CODEX_JUDGE_MODEL,
      overallPass: checks.every(check => check.pass),
      checks,
      summary: `${checks.filter(check => check.pass).length}/${checks.length} checks passed.`,
      inputTokens: 20_000,
      outputTokens: 400,
      cachedInputTokens: 5_000,
      settledMicros: 0,
      durationMs: 500,
      error: null,
    };
  }
  const gemini = makeCandidateCall(CALIBRATION_MODELS['agy-cli'], task, options.geminiLabels);
  const sol = options.includeSol === false ? null : makeCandidateCall(CODEX_JUDGE_MODEL, task, options.solLabels);
  const checks = task.rubric.map(({ id }) => {
    const g = gemini.checks.find(c => c.id === id)!.label;
    const s = sol?.checks.find(c => c.id === id)?.label;
    const pass = mode === 'qualification' ? g === 'pass' && s === 'pass' : (s ?? g) === 'pass';
    return { id, pass, reason: 'combined' };
  });
  return {
    model: [gemini, sol].filter(Boolean).map(call => call!.model).join('+'),
    usageStatus: 'subscription',
    overallPass: checks.every(check => check.pass),
    checks,
    summary: `${checks.filter(check => check.pass).length}/${checks.length} checks passed.`,
    inputTokens: 24_000,
    outputTokens: 640,
    cachedInputTokens: 8_000,
    settledMicros: 0,
    durationMs: 840,
    error: null,
    candidateEvidence: { mode, measures: [], gemini, sol },
  };
}

function makeRecord(item: EvalQueueItem, judge: JudgeResult | null, overrides: Partial<EvalTaskRunRecord> = {}): EvalTaskRunRecord {
  return {
    schemaVersion: 1,
    runKey: item.runKey,
    taskId: item.task.id,
    runTag: item.runTag,
    category: item.task.category,
    batchMember: item.photoIndex + 1,
    batchSize: item.task.photoPaths.length,
    dryRun: false,
    startedAt: '2026-11-24T00:00:00.000Z',
    finishedAt: '2026-11-24T00:00:01.000Z',
    sourcePhoto: item.task.photoPaths[item.photoIndex]!,
    sourceFile: `runs/${item.runKey}/source.png`,
    sourceWidth: 2,
    sourceHeight: 2,
    workingWidth: 2,
    workingHeight: 2,
    prompt: item.task.prompt,
    approvedArea: item.task.approvedArea,
    paidCallCap: item.task.paidCallCap,
    imageHoldMicrosPerCall: 500_000,
    plannerProvider: 'codex-cli',
    plannerModel: CODEX_JUDGE_MODEL,
    imageProvider: 'openai',
    imageModel: 'gpt-image-2.6-sunburst',
    finalPhase: 'ready',
    terminalReason: null,
    finalSummary: null,
    deliveryBasis: 'local-method',
    selectedCandidateId: null,
    resultFile: `runs/${item.runKey}/result.png`,
    resultWidth: 2,
    resultHeight: 2,
    effectiveMaskFile: null,
    firstResultMs: 100,
    totalMs: 100,
    paidImageCalls: 0,
    settledImageMicros: 0,
    heldImageMicros: 0,
    modelCalls: 0,
    experimentsCount: 0,
    regionCallsCount: 0,
    wholePhotoPauses: [],
    autonomousAnswers: [],
    cappedReason: null,
    plannerTurns: [],
    regions: [],
    experiments: [],
    imageEdits: [],
    deliveryGateResults: [],
    candidates: [],
    outsideChange: null,
    judge,
    error: null,
    ...overrides,
  };
}

describe('verdictReuse', () => {
  it('reuses a baseline verdict when output pixels and rubric match identically, without calling the judge', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.category === 'catalogue')!;
    const source = solidImage(10, 20, 30);
    const result = solidImage(250, 250, 250);
    const item: EvalQueueItem = { task, photoIndex: 0, runKey: `${task.id}__r1__p01`, runTag: 'r1' };
    const baselineJudge = makeJudgeResult(task, 'development', { solLabels: { 'check-2': 'fail' } });
    const loadImages = vi.fn(async () => ({ source, result }));
    const entry: BaselineVerdictEntry = { item, record: makeRecord(item, baselineJudge), loadImages };

    const store = createVerdictReuseStore({ baselineEntries: [entry] });
    const dispatch = vi.fn(async () => makeJudgeResult(task, 'development'));

    const reused = await store.resolveOrJudge({
      task, runKey: item.runKey, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, dispatch);

    expect(dispatch).not.toHaveBeenCalled();
    expect(loadImages).toHaveBeenCalledOnce();
    expect(reused).not.toBeNull();
    expect(reused!.overallPass).toBe(false);
    expect(reused!.checks.find(c => c.id === 'check-2')?.pass).toBe(false);
    expect(reused!.inputTokens).toBe(0);
    expect(reused!.outputTokens).toBe(0);
    expect(reused!.durationMs).toBe(0);
    expect(reused!.candidateEvidence?.gemini?.cacheHit).toBe(true);
    expect(reused!.candidateEvidence?.sol?.cacheHit).toBe(true);
    expect(reused!.reusedFrom?.source).toBe('baseline');
    expect(reused!.reusedFrom?.runKey).toBe(item.runKey);
    expect(store.stats()).toMatchObject({ reusedFromBaseline: 1, reusedFromRepeat: 0, liveJudged: 0 });
  });

  it('dispatches a live judge when even one pixel differs from the baseline output', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.id === 'E02-gray-corner-logo')!;
    const source = solidImage(10, 20, 30);
    const baseResult = solidImage(200, 200, 200);
    const changedResult = solidImage(200, 200, 200);
    changedResult.data[0] = 201;

    const item: EvalQueueItem = { task, photoIndex: 0, runKey: `${task.id}__r1`, runTag: 'r1' };
    const entry: BaselineVerdictEntry = {
      item,
      record: makeRecord(item, makeJudgeResult(task, 'development')),
      loadImages: async () => ({ source, result: baseResult }),
    };

    const store = createVerdictReuseStore({ baselineEntries: [entry] });
    const liveVerdict = makeJudgeResult(task, 'development', { solLabels: { 'check-1': 'fail' } });
    const dispatch = vi.fn(async () => liveVerdict);

    const judged = await store.resolveOrJudge({
      task, runKey: item.runKey, photoIndex: 0, source, result: changedResult, policy: 'candidate-dual', mode: 'development',
    }, dispatch);

    expect(dispatch).toHaveBeenCalledOnce();
    expect(judged).toBe(liveVerdict);
    expect(store.stats()).toMatchObject({ reusedFromBaseline: 0, reusedFromRepeat: 0, liveJudged: 1 });
  });

  it('reuses verdicts across identical repeats within a run, including concurrent repeats', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.id === 'E10-brighten-dark-blue')!;
    const source = solidImage(40, 50, 60);
    const result = solidImage(90, 100, 110);

    const store = createVerdictReuseStore();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const live = makeJudgeResult(task, 'development');
    const dispatch = vi.fn(async () => {
      await gate;
      return live;
    });

    const p1 = store.resolveOrJudge({
      task, runKey: `${task.id}__r1`, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, dispatch);
    const p2 = store.resolveOrJudge({
      task, runKey: `${task.id}__r2`, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, dispatch);
    release();
    const [v1, v2] = await Promise.all([p1, p2]);
    const v3 = await store.resolveOrJudge({
      task, runKey: `${task.id}__r3`, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, dispatch);

    expect(dispatch).toHaveBeenCalledOnce();
    expect(v1).toBe(live);
    expect(v2!.reusedFrom).toMatchObject({ source: 'repeat', runKey: `${task.id}__r1` });
    expect(v3!.reusedFrom).toMatchObject({ source: 'repeat', runKey: `${task.id}__r1` });
    expect(v2!.inputTokens).toBe(0);
    expect(v3!.inputTokens).toBe(0);
    expect(store.stats()).toMatchObject({ reusedFromBaseline: 0, reusedFromRepeat: 2, liveJudged: 1 });
  });

  it('does not treat a trial as reusable from its own in-flight judge call while warming up', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.id === 'H07')!;
    const source = solidImage(15, 25, 35);
    const result = solidImage(65, 85, 105);
    const store = createVerdictReuseStore();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const live = makeJudgeResult(task, 'development', { includeSol: false });
    const pending = store.resolveOrJudge({
      task, runKey: `${task.id}__r1`, photoIndex: 0, source, result, policy: 'candidate-gemini-only', mode: 'development',
    }, async () => {
      await gate;
      return live;
    });

    await Promise.resolve();
    expect(await store.hasReusable({
      task, runKey: `${task.id}__r1`, photoIndex: 0, source, result, policy: 'candidate-gemini-only', mode: 'development',
    })).toBe(false);
    expect(await store.hasReusable({
      task, runKey: `${task.id}__r2`, photoIndex: 0, source, result, policy: 'candidate-gemini-only', mode: 'development',
    })).toBe(true);
    release();
    await expect(pending).resolves.toBe(live);
  });

  it('enforces fail-closed policy and qualification evidence checks before reusing verdicts', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.id === 'E02-gray-corner-logo')!;
    const item: EvalQueueItem = { task, photoIndex: 0, runKey: `${task.id}__r1`, runTag: 'r1' };

    const devDual = makeRecord(item, makeJudgeResult(task, 'development'));
    const qualDual = makeRecord(item, makeJudgeResult(task, 'qualification'));
    const geminiOnly = makeRecord(item, makeJudgeResult(task, 'development', { includeSol: false }));
    const solLegacy = makeRecord(item, makeJudgeResult(task, 'development', { solOnlyLegacy: true }));
    const refused = makeRecord(item, makeJudgeResult(task, 'qualification'), { modelRefusal: { role: 'judge', kind: 'refused' } });

    expect(verdictMatchesPolicy(task, qualDual, 'candidate-dual', 'qualification')).toBe(true);
    expect(verdictMatchesPolicy(task, devDual, 'candidate-dual', 'qualification')).toBe(false);
    expect(verdictMatchesPolicy(task, geminiOnly, 'candidate-dual', 'qualification')).toBe(false);
    expect(verdictMatchesPolicy(task, geminiOnly, 'candidate-dual', 'development')).toBe(false);
    expect(verdictMatchesPolicy(task, geminiOnly, 'candidate-gemini-only', 'development')).toBe(true);
    expect(verdictMatchesPolicy(task, devDual, 'candidate-gemini-only', 'development')).toBe(false);
    expect(verdictMatchesPolicy(task, solLegacy, 'candidate-dual', 'development')).toBe(true);
    expect(verdictMatchesPolicy(task, solLegacy, 'codex-cli', 'development')).toBe(true);
    expect(verdictMatchesPolicy(task, refused, 'candidate-dual', 'qualification')).toBe(false);

    // Reusing a qualification verdict preserves hasQualificationEvidence(row) === true.
    const source = solidImage(1, 2, 3);
    const result = solidImage(4, 5, 6);
    const store = createVerdictReuseStore({
      baselineEntries: [{ item, record: qualDual, loadImages: async () => ({ source, result }) }],
    });
    const dispatch = vi.fn(async () => makeJudgeResult(task, 'qualification'));
    const reused = await store.resolveOrJudge({
      task, runKey: item.runKey, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'qualification',
    }, dispatch);
    expect(dispatch).not.toHaveBeenCalled();
    expect(hasQualificationEvidence({ item, record: makeRecord(item, reused) })).toBe(true);
  });

  it('seeds completed repeats across resume and summarizes verdict reuse deterministically from receipts', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const task = tasks.find(candidate => candidate.id === 'E10-brighten-dark-blue')!;
    const source = solidImage(10, 20, 30);
    const result = solidImage(80, 90, 100);
    const r1: EvalQueueItem = { task, photoIndex: 0, runKey: `${task.id}__r1`, runTag: 'r1' };
    const r2: EvalQueueItem = { task, photoIndex: 0, runKey: `${task.id}__r2`, runTag: 'r2' };

    const store = createVerdictReuseStore();
    const liveR1 = makeJudgeResult(task, 'development');
    store.seedCompletedRepeat({
      task, runKey: r1.runKey, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, liveR1);

    const dispatch = vi.fn(async () => makeJudgeResult(task, 'development'));
    const reusedR2 = await store.resolveOrJudge({
      task, runKey: r2.runKey, photoIndex: 0, source, result, policy: 'candidate-dual', mode: 'development',
    }, dispatch);

    expect(dispatch).not.toHaveBeenCalled();
    expect(reusedR2?.reusedFrom).toMatchObject({ source: 'repeat', runKey: r1.runKey });
    expect(summarizeVerdictReuse([
      { item: r1, record: makeRecord(r1, liveR1) },
      { item: r2, record: makeRecord(r2, reusedR2) },
    ])).toEqual({
      reusedFromBaseline: 0,
      reusedFromRepeat: 1,
      liveJudged: 1,
      byFamily: { exposure: { baseline: 0, repeat: 1, live: 1 } },
    });
  });
});
