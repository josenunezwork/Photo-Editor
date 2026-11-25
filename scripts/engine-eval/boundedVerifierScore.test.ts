import { expect, it } from 'vitest';
import { summarizeBoundedVerifierScore } from './boundedVerifierScore';
import { planEvalQueueItems } from './evalPlan';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';

const task: EvalTaskDefinition = {
  id: 'sample', category: 'old-badge', status: 'frontier', split: 'dev', photoPaths: ['sample.png'],
  prompt: 'Remove the badge.', cropBoxes: [], approvedArea: 'engine-finds-it', paidCallCap: 0,
  rubric: [{ id: 'badge-removed', check: 'The badge is gone.' }, { id: 'clean-background', check: 'The background is clean.' }],
};
const options = { only: null, runTag: null, runTags: [], repeats: null, repeatOnly: null, repeatTag: 'r2' } as const;

it('counts Ready against the uncontested checks and excludes glass-plausibility from verifier tables', () => {
  const item = planEvalQueueItems([task], options)[0]!;
  const judge = {
    error: null, overallPass: false,
    checks: [{ id: 'badge-removed', pass: true, reason: '' }, { id: 'clean-background', pass: false, reason: '' }],
  };
  const record = {
    finalPhase: 'ready', resultFile: 'result.png', judge,
    plannerTurns: [{ boundedVerification: true, proposalKind: 'verification', durationMs: 75,
      usage: { inputTokens: 50, outputTokens: 4 } }],
  } as unknown as EvalTaskRunRecord;
  const legacyGlassCheck = {
    item: { ...item, runKey: 'legacy-glass-check', task: { ...item.task, rubric: [{ id: 'glass-plausibility', check: 'The glass looks plausible.' }] } },
    record,
  };
  const result = summarizeBoundedVerifierScore([{ item, record }, legacyGlassCheck], [{ item, record }]);
  expect(result.ready).toEqual({ eligible: 1, judged: 1, passing: 1, precision: 1 });
  expect(result.verifier).toEqual({ attempted: 2, answered: 2, totalMs: 150, tokens: 108 });
  expect(result.families.find(row => row.family === 'old-badge')?.cohorts[0]?.allRequests?.difference).toBe(0);
});
