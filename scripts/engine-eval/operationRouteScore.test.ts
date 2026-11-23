import { expect, it } from 'vitest';
import { summarizeOperationRouteScore } from './operationRouteScore';
import type { EvalReportTrial } from './report';
import type { EvalTaskRunRecord, RecordedPlannerTurn } from './types';

function trial(runKey: string, route: 'typed' | 'device-framing', accepted: boolean, judgePass: boolean, fellThrough = false): EvalReportTrial {
  const measured = { id: 'draft', measuredRoute: route, review: accepted ? 'accepted' : 'revise' };
  const usage = { inputTokens: 8_000, outputTokens: 300 };
  const review = { role: 'critic', reviewedCandidateIds: [measured.id], usage, durationMs: 1_900 } as RecordedPlannerTurn;
  const selected = fellThrough ? { id: 'legacy', review: 'accepted' } : measured;
  const record = {
    firstDraftMs: 400, finalMs: accepted || fellThrough ? 2_400 : null, totalMs: 2_500,
    operationRoute: { route: fellThrough ? 'fall-through' : route === 'typed' ? 'measured' : 'device', operations: ['frame'] },
    candidates: selected === measured ? [measured] : [measured, selected],
    selectedCandidateId: selected.id, finalPhase: accepted || fellThrough ? 'ready' : 'partial',
    plannerTurns: [review], resultFile: 'result.png',
    judge: { error: null, overallPass: judgePass, checks: [{ id: 'framing', pass: judgePass }] },
  } as EvalTaskRunRecord;
  return {
    item: { runKey, photoIndex: 0, runTag: null, task: {
      id: runKey, category: 'framing', rubric: [{ id: 'framing', check: 'The product is fully visible.' }],
    } as EvalReportTrial['item']['task'] },
    record,
  };
}

it('counts review cost on fall-through and judges Ready only when the selected measured draft was accepted', () => {
  const score = summarizeOperationRouteScore([
    trial('accepted-pass', 'typed', true, true),
    trial('accepted-fail', 'typed', true, false),
    trial('fallback', 'typed', false, true, true),
    trial('device-partial', 'device-framing', false, true),
  ], [], undefined);
  expect(score.measuredReview.typed).toMatchObject({
    routed: 3, reviewed: 3, ready: 2, judgedReady: 2, judgePass: 1, readyPrecision: 0.5,
    medianCriticMs: 1_900, medianCriticTokens: 8_300,
    resources: { medianFirstDraftMs: 400, medianTimeToReadyMs: 2_400, medianTotalMs: 2_500 },
  });
  expect(score.measuredReview.deviceFraming).toMatchObject({ routed: 1, reviewed: 1, ready: 0, readyPrecision: null });
});
