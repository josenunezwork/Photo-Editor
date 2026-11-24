import { expect, it, vi } from 'vitest';
import { CALIBRATION_MODELS, readAgyCalibrationAnswer } from './calibrationJudge';
import { createCandidateJudge, hasQualificationEvidence, hasSingleJudgeGeminiEvidence, judgeCandidateResult } from './candidateJudge';
import { CODEX_JUDGE_MODEL, type JudgeInput } from './judge';
import { judgeCacheIdentity } from './judgeCache';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type CandidateJudgeCall, type EvalTaskRunRecord } from './types';

async function badge(): Promise<JudgeInput> {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const task = tasks.find(task => task.id === 'E01-blue-corner-logo')!;
  const image = { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) };
  return { task, source: image, result: image, runKey: 'badge' };
}

const call = (model: string, labels: Readonly<Record<string, 'pass' | 'fail' | 'uncertain'>>) => vi.fn(async (input: JudgeInput): Promise<CandidateJudgeCall> => ({
  model, cacheHit: false, durationMs: 30, usage: { inputTokens: 120, outputTokens: 10, cachedInputTokens: 20 },
  checks: input.task.rubric.map(({ id }) => ({ id, label: labels[id] ?? 'pass', reason: 'fixture vote' })),
}));

it('sends one Gemini call for all visual checks and one Sol call for only the contested or uncertain checks', async () => {
  const input = await badge();
  const measured = [{ id: 'check-3', pass: true, reason: 'exact pixel preservation' }];
  const gemini = call(CALIBRATION_MODELS['agy-cli'], {});
  const sol = call(CODEX_JUDGE_MODEL, {});
  const result = await judgeCandidateResult(input, measured, 'development', { gemini, sol });
  expect(gemini).toHaveBeenCalledOnce();
  expect(gemini.mock.calls[0]![0].task.rubric.map(check => check.id)).toEqual(['check-1', 'check-2']);
  expect(sol).toHaveBeenCalledOnce();
  expect(sol.mock.calls[0]![0].task.rubric.map(check => check.id)).toEqual(['check-2']);
  expect(result).toMatchObject({ overallPass: true, inputTokens: 240, outputTokens: 20, cachedInputTokens: 40 });

  const borderline = call(CALIBRATION_MODELS['agy-cli'], { 'check-1': 'uncertain' });
  await judgeCandidateResult(input, measured, 'development', { gemini: borderline, sol });
  expect(sol.mock.calls[1]![0].task.rubric.map(check => check.id)).toEqual(['check-1', 'check-2']);

  await judgeCandidateResult(input, [...measured, { id: 'check-2', pass: true, reason: 'measured' }], 'development', { gemini, sol });
  expect(sol).toHaveBeenCalledTimes(2);
});

it('captures reported Gemini input, output and cache usage on successful judge transcripts', () => {
  const answer = JSON.stringify({ checks: [{ id: 'check-1', label: 'pass', reason: 'fixture vote' }] });
  const frames = [
    { id: 1, result: {} }, { id: 2, result: { sessionId: 'judge-fixture' } }, { id: 3, result: {} },
    { method: 'session/update', params: { sessionId: 'judge-fixture', update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer },
    } } },
    { id: 6, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 12, cachedReadTokens: 20, totalTokens: 132 } } },
  ].map(frame => JSON.stringify({ jsonrpc: '2.0', ...frame })).join('\n');
  const usage = vi.fn();
  expect(readAgyCalibrationAnswer(Buffer.from(frames), usage)).toBe(answer);
  expect(usage).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: 120, outputTokens: 12, cachedInputTokens: 20 }));
});

it('requires both independent votes for every visual pass in qualification', async () => {
  const input = await badge();
  const gemini = call(CALIBRATION_MODELS['agy-cli'], { 'check-1': 'fail', 'check-2': 'uncertain' });
  const sol = call(CODEX_JUDGE_MODEL, {});
  const judge = await judgeCandidateResult(input, [], 'qualification', { gemini, sol });
  expect(sol.mock.calls[0]![0].task.rubric).toEqual(input.task.rubric);
  expect(judge.checks.map(check => check.pass)).toEqual([false, false, true]);
  const item = { task: input.task, runKey: 'badge', photoIndex: 0, runTag: 'r1' };
  const record = { resultFile: 'result.png', judge } as EvalTaskRunRecord;
  expect(hasQualificationEvidence({ item, record })).toBe(true);
  expect(hasQualificationEvidence({ item, record: { ...record, judge: {
    ...judge, candidateEvidence: { ...judge.candidateEvidence!, sol: null },
  } } })).toBe(false);
  expect(hasQualificationEvidence({ item, record: { ...record, judge: {
    ...judge, candidateEvidence: { ...judge.candidateEvidence!, mode: 'development' },
  } } })).toBe(false);
});

it('makes no judge call when every check has deterministic evidence', async () => {
  const input = await badge();
  const gemini = call(CALIBRATION_MODELS['agy-cli'], {});
  const sol = call(CODEX_JUDGE_MODEL, {});
  const measured = input.task.rubric.map(({ id }) => ({ id, pass: true, reason: 'measured' }));
  const result = await judgeCandidateResult(input, measured, 'qualification', { gemini, sol });
  expect(gemini).not.toHaveBeenCalled();
  expect(sol).not.toHaveBeenCalled();
  expect(result).toMatchObject({ overallPass: true, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
});

it('skips Sol escalation in Gemini-only mode and treats uncertain votes as non-passing without qualifying', async () => {
  const input = await badge();
  const measured = [{ id: 'check-3', pass: true, reason: 'exact pixel preservation' }];
  const gemini = call(CALIBRATION_MODELS['agy-cli'], { 'check-1': 'pass', 'check-2': 'uncertain' });
  const sol = vi.fn(async () => { throw new Error('must not invoke Sol'); });
  const result = await judgeCandidateResult(input, measured, 'development', { gemini, sol }, true);
  expect(gemini).toHaveBeenCalledOnce();
  expect(sol).not.toHaveBeenCalled();
  expect(result.model).toBe(CALIBRATION_MODELS['agy-cli']);
  expect(result.overallPass).toBe(false);
  expect(result.checks.map(check => check.pass)).toEqual([true, false, true]);
  expect(result.candidateEvidence?.sol).toBeNull();
  const item = { task: input.task, runKey: 'badge', photoIndex: 0, runTag: 'r1' };
  expect(hasQualificationEvidence({ item, record: { resultFile: 'result.png', judge: result } as EvalTaskRunRecord })).toBe(false);
});

it('uses the prepared Gemini vote only for identical visual score evidence', async () => {
  const input = await badge();
  const [visual, ...other] = input.task.rubric;
  const visualInput = { ...input, task: { ...input.task, rubric: [visual!] } };
  const measured = other.map(({ id }) => ({ id, pass: true, reason: 'measured' }));
  const judge = createCandidateJudge('/unused-cache', new AbortController().signal);
  const prepared = Promise.resolve({
    evidenceKey: judgeCacheIdentity(visualInput, '').key,
    verdict: await call(CALIBRATION_MODELS['agy-cli'], {})(visualInput),
  });
  const evaluation = await judge(input, measured, 'dev', vi.fn(), prepared);
  expect(evaluation).toMatchObject({ overallPass: true, inputTokens: 120, candidateEvidence: { sol: null } });
  const differentResult = { ...input, result: { ...input.result, data: new Uint8Array([0, 0, 0, 255]) } };
  await expect(judge(differentResult, measured, 'dev', vi.fn(), prepared)).rejects.toThrow('differs from the score evidence');
});

it('validates single-judge Gemini verdicts without weakening dual-judge qualification', async () => {
  const input = await badge();
  const measured = [{ id: input.task.rubric[0]!.id, pass: true, reason: 'measured' }];
  const single = await judgeCandidateResult(input, measured, 'development', {
    gemini: call(CALIBRATION_MODELS['agy-cli'], {}),
    sol: vi.fn(),
  }, true);
  const baseRecord = { resultFile: 'runs/T6__r1/result.png', judge: single } as unknown as EvalTaskRunRecord;
  const trial = {
    item: { task: input.task, photoIndex: 0, runTag: 'r1', runKey: 'T6__r1' },
    record: baseRecord,
  };
  expect(hasSingleJudgeGeminiEvidence(trial)).toBe(true);
  expect(hasQualificationEvidence(trial)).toBe(false);
  expect(hasSingleJudgeGeminiEvidence({
    ...trial,
    record: {
      ...baseRecord,
      judge: { ...single, candidateEvidence: { ...single.candidateEvidence!, sol: single.candidateEvidence!.gemini } },
    },
  })).toBe(false);
});
