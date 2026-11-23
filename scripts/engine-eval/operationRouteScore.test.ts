import { expect, it } from 'vitest';
import { localSkillJudgeAgreement } from './operationRouteScore';
import type { CandidateJudgeCall, JudgeResult } from './types';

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
