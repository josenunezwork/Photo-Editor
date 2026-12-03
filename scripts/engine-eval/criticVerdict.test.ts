import { describe, expect, it } from 'vitest';
import { classifyCriticVerdict, computeCriticJudgeAgreement, type CriticVerdictRecord } from './criticVerdict';
import type { EvalTaskRunRecord } from './types';

type Turn = NonNullable<CriticVerdictRecord['plannerTurns']>[number];

const review = (verdict: string | null): Turn =>
  ({ role: 'critic', verdict, proposalKind: 'layer-program-review' });
const rank = (verdict: string): Turn => ({
  role: 'critic', verdict, proposalKind: 'layer-program-rank',
  layerProgramRank: { winner: verdict, ranking: ['A', 'B'], reason: 'closer', candidateLabels: ['A', 'B'], instructions: null },
});
const critique = (verdict: string | null): Turn => ({ role: 'critic', verdict, proposalKind: 'critique' });
const planner: Turn = { role: 'planner', verdict: null, proposalKind: 'layer-program-plan' };
const judge = (overallPass: boolean): NonNullable<EvalTaskRunRecord['judge']> => ({
  model: 'judge', overallPass, checks: [], summary: '', inputTokens: 1, outputTokens: 1, settledMicros: 1, durationMs: 1, error: null,
});

describe('classifyCriticVerdict', () => {
  it('reads the LayerProgram verdict state first', () => {
    expect(classifyCriticVerdict({ layerProgramVerdict: { state: 'clean', doubts: [] } })).toBe('accept');
    expect(classifyCriticVerdict({ layerProgramVerdict: { state: 'look', doubts: [] } })).toBe('revise');
    expect(classifyCriticVerdict({ layerProgramVerdict: { state: 'partial', doubts: [] } })).toBe('revise');
    expect(classifyCriticVerdict({ layerProgramVerdict: { state: 'clean', doubts: [] }, plannerTurns: [review('look')] })).toBe('accept');
    expect(classifyCriticVerdict({ layerProgramVerdict: { state: 'look', doubts: [] }, plannerTurns: [critique('accept')] })).toBe('revise');
  });

  it('falls back to the last review turn and ignores rank turns', () => {
    expect(classifyCriticVerdict({ plannerTurns: [planner, review('look'), review('clean')] })).toBe('accept');
    expect(classifyCriticVerdict({ plannerTurns: [review('clean'), review('look')] })).toBe('revise');
    expect(classifyCriticVerdict({ plannerTurns: [review('clean'), rank('A')] })).toBe('accept');
    expect(classifyCriticVerdict({ plannerTurns: [review('look'), rank('B')] })).toBe('revise');
    expect(classifyCriticVerdict({ plannerTurns: [rank('A'), rank('B')] })).toBe('none');
  });

  it('keeps classic critic verdicts unchanged', () => {
    expect(classifyCriticVerdict({ plannerTurns: [planner, critique('accept')] })).toBe('accept');
    expect(classifyCriticVerdict({ plannerTurns: [planner, critique('revise')] })).toBe('revise');
    expect(classifyCriticVerdict({ plannerTurns: [critique('revise'), critique(null)] })).toBe('revise');
  });

  it('returns none without a critic verdict', () => {
    expect(classifyCriticVerdict({ plannerTurns: [planner] })).toBe('none');
    expect(classifyCriticVerdict({ plannerTurns: [] })).toBe('none');
    expect(classifyCriticVerdict({})).toBe('none');
  });

  it('counts a clean LayerProgram result that the judge fails as a false accept', () => {
    const record: CriticVerdictRecord = { layerProgramVerdict: { state: 'clean', doubts: [] }, plannerTurns: [review('clean'), rank('A')] };
    expect(computeCriticJudgeAgreement({ phase: 'ready', criticVerdict: classifyCriticVerdict(record), judge: judge(false) }))
      .toBe('critic-false-accept');
    expect(computeCriticJudgeAgreement({ phase: 'ready', criticVerdict: classifyCriticVerdict(record), judge: judge(true) }))
      .toBe('both-pass');
  });
});
