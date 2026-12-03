import type { EvalTaskRunRecord, RecordedPlannerTurn } from './types';

export type CriticVerdictKind = 'accept' | 'revise' | 'none';

export type CriticJudgeAgreement =
  | 'both-pass'
  | 'both-fail'
  | 'critic-false-accept'
  | 'critic-false-revise'
  | 'n/a-unsupported'
  | 'n/a-no-critic';

export interface CriticVerdictRecord {
  readonly layerProgramVerdict?: EvalTaskRunRecord['layerProgramVerdict'];
  readonly plannerTurns?: readonly Pick<RecordedPlannerTurn, 'role' | 'verdict' | 'proposalKind' | 'layerProgramRank'>[];
}

function classifyTurnVerdict(verdict: string | null): Exclude<CriticVerdictKind, 'none'> | null {
  if (verdict === 'accept' || verdict === 'clean') return 'accept';
  if (verdict === 'revise' || verdict === 'look') return 'revise';
  return null;
}

/**
 * Reads whether the engine's own critic accepted the delivered result. LayerProgram runs record
 * "clean"/"look"/"partial" rather than "accept"/"revise", and end with rank turns whose verdict is a
 * candidate letter; reading only the classic words made every LayerProgram run look unreviewed.
 */
export function classifyCriticVerdict(record: CriticVerdictRecord): CriticVerdictKind {
  const state = record.layerProgramVerdict?.state;
  if (state === 'clean') return 'accept';
  if (state === 'look' || state === 'partial') return 'revise';

  const turns = record.plannerTurns ?? [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    if (turn.role !== 'critic' || turn.proposalKind === 'layer-program-rank' || turn.layerProgramRank != null) continue;
    const classified = classifyTurnVerdict(turn.verdict);
    if (classified !== null) return classified;
  }
  return 'none';
}

export function computeCriticJudgeAgreement(input: {
  readonly phase: string;
  readonly criticVerdict: CriticVerdictKind;
  readonly judge: EvalTaskRunRecord['judge'];
}): CriticJudgeAgreement {
  if (!input.judge) {
    return input.phase === 'unsupported' ? 'n/a-unsupported' : 'n/a-no-critic';
  }
  if (input.criticVerdict === 'none') return 'n/a-no-critic';
  if (input.criticVerdict === 'accept') {
    return input.judge.overallPass ? 'both-pass' : 'critic-false-accept';
  }
  return input.judge.overallPass ? 'critic-false-revise' : 'both-fail';
}
