import { expect, it } from 'vitest';
import { localSkillJudgeAgreement, summarizeOperationRouteScore } from './operationRouteScore';
import type { EvalReportTrial } from './report';
import type { CandidateJudgeCall, EvalTaskRunRecord, JudgeResult, RecordedCandidate, RecordedPlannerTurn } from './types';

function trial(runKey: string, route: NonNullable<RecordedCandidate['measuredRoute']>, accepted: boolean, judgePass: boolean, fellThrough = false): EvalReportTrial {
  const measured = { id: 'draft', measuredRoute: route, review: accepted ? 'accepted' : 'revise' };
  const usage = { inputTokens: 8_000, outputTokens: 300 };
  const review = { role: 'critic', reviewedCandidateIds: [measured.id], usage, durationMs: 1_900 } as unknown as RecordedPlannerTurn;
  const selected = fellThrough ? { id: 'legacy', review: 'accepted' } : measured;
  const record = {
    firstDraftMs: 400, finalMs: accepted || fellThrough ? 2_400 : null, totalMs: 2_500,
    operationRoute: { route: fellThrough ? 'fall-through' : route === 'typed' ? 'measured' : 'device', operations: ['frame'] },
    candidates: selected === measured ? [measured] : [measured, selected],
    selectedCandidateId: selected.id, finalPhase: accepted || fellThrough ? 'ready' : 'partial',
    plannerTurns: [review], resultFile: 'result.png',
    judge: { error: null, overallPass: judgePass, checks: [{ id: 'framing', pass: judgePass }] },
  } as unknown as EvalTaskRunRecord;
  return {
    item: { runKey, photoIndex: 0, runTag: null, task: {
      id: runKey, category: 'framing', rubric: [{ id: 'framing', check: 'The product is fully visible.' }],
    } as unknown as EvalReportTrial['item']['task'] },
    record,
  };
}

it('counts review cost on fall-through and judges Ready only when the selected measured draft was accepted', () => {
  const score = summarizeOperationRouteScore([
    trial('accepted-pass', 'typed', true, true),
    trial('accepted-fail', 'typed', true, false),
    trial('fallback', 'typed', false, true, true),
    trial('device-partial', 'device-framing', false, true),
    trial('device-background', 'device-background', true, true),
  ], [], undefined);
  expect(score.measuredReview.typed).toMatchObject({
    routed: 3, reviewed: 3, ready: 2, judgedReady: 2, judgePass: 1, readyPrecision: 0.5,
    medianCriticMs: 1_900, medianCriticTokens: 8_300,
    resources: { medianFirstDraftMs: 400, medianTimeToReadyMs: 2_400, medianTotalMs: 2_500 },
  });
  expect(score.measuredReview.deviceFraming).toMatchObject({ routed: 1, reviewed: 1, ready: 0, readyPrecision: null });
  expect(score.measuredReview.deviceBackground).toMatchObject({ routed: 1, delivered: 1, ready: 1, readyPrecision: 1 });
});

it('counts agreement on shared visual checks and exposes uncertain labels', () => {
  const call = (checks: Record<string, 'pass' | 'fail' | 'uncertain'>): CandidateJudgeCall => ({
    model: 'fixture', cacheHit: false, durationMs: 0, usage: null,
    checks: Object.entries(checks).map(([id, label]) => ({ id, label, reason: 'fixture' })),
  });
  const evidence: JudgeResult['candidateEvidence'] = {
    mode: 'development', measures: [{ id: 'measured', pass: true, reason: 'fixture' }],
    gemini: call({ agreed: 'pass', different: 'fail', uncertain: 'uncertain', geminiOnly: 'pass' }),
    sol: call({ agreed: 'pass', different: 'pass', uncertain: 'uncertain', solOnly: 'fail' }),
  };
  expect(localSkillJudgeAgreement([evidence])).toEqual({ shared: 3, agree: 2, uncertain: 1, rate: 2 / 3 });
  expect(localSkillJudgeAgreement([])).toEqual({ shared: 0, agree: 0, uncertain: 0, rate: null });
});
