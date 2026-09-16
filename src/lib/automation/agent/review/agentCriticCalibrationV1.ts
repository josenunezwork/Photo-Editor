/*
 * CR8 (`.codex/cr8-the-critics-speak.md` § 3.1 / § 3.11) — the one place that
 * decides how much of the critic bench
 * a person is allowed to see, and the two floors a Guard candidate must clear.
 *
 * WHY A BUILD-TIME CONSTANT AND NOT A SETTING. The eight critics' thresholds
 * were authored against synthetic boundary fixtures, not against real hand
 * slider moves, so the shipped numbers prove an implementation and not a
 * product calibration. Until a dated, blinded corpus says a code's
 * false-negative and false-positive rates meet the owner's targets (clipping
 * FNR ≤ 2% / FPR ≤ 5%, every other code ≤ 10% —
 * `.codex/north-star-canvas-reply.md` § 11.19 item 4),
 * that code may be measured but not spoken. Exposure therefore moves by
 * editing this module in a one-line commit with a corpus id attached, never by
 * a runtime read: no storage, no config file, no environment variable, no
 * query parameter, no dev-only global, and nothing a provider can reach.
 *
 * The two clipping codes are the exception that ships enabled. Their literal
 * condition — a pixel is clipped or it is not — is the one class whose
 * synthetic boundary tests match the physical event, so their corpus report is
 * a follow-on that may only tighten the thresholds, never widen them.
 *
 * NOTHING HERE GRANTS ANYTHING. Every value below can only *withhold* copy or
 * an offer. There is no shape in this module that can approve, keep, revert,
 * commit, arm, or spend anything, and a consumer that reads it can at most
 * decide to render less (ADR 0074).
 */

/**
 * How far each half of the critic bench has been calibrated.
 *
 * `clipping` is `'approved'` at the type level: v1 ships the two clipping
 * voices enabled, so a build that tried to disable them would not compile —
 * disabling them is a product decision with its own evidence, not a flag flip.
 */
export type AgentCriticCalibrationStateV1 = Readonly<{
  clipping: 'approved';
  nonClipping: 'bench-only' | 'approved';
  /** The dated corpus id that approved `nonClipping`, or null while bench-only. */
  corpusVersion: string | null;
}>;

/**
 * The shipped v1 calibration. Measurement without suggestion: the two clipping
 * voices speak, every other code stays in expanded measurement detail and the
 * Jobs receipt, and no Guard candidate is offered at all.
 */
export const AGENT_CRITIC_CALIBRATION_V1: AgentCriticCalibrationStateV1 = Object.freeze({
  clipping: 'approved',
  nonClipping: 'bench-only',
  corpusVersion: null,
});

/**
 * Guard candidate offers are enabled only by a dated, owner-approved corpus
 * that includes candidate-improvement measurements (CR8 § 3.11 rollout step 3).
 * Until then the editor Guard is a diagnosis line with no actionable control.
 */
export const AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1 = false;

/**
 * Minimum measured chromatic vector before the grey-world candidate may be
 * offered. It equals `WHITE_BALANCE_DRIFT_TRIGGER_BP` on purpose: below the
 * evaluator's own drift trigger there is no drift to correct, so a candidate
 * would be claiming a direction the bench would not call a finding.
 */
export const GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP = 250;

/**
 * Minimum proven decrease in the implicated magnitude before an offer becomes
 * actionable. It equals the clipping trigger — the smallest movement any critic
 * in this tree calls real — so "it improved" never means "it moved by noise".
 */
export const GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP = 100;

/**
 * True when a non-clipping code may occupy one of the two spoken voice rows.
 *
 * The clipping half needs no predicate: its state is `'approved'` at the type
 * level, and a caller asking about a clipping code is asking a question with
 * one answer.
 */
export function agentCriticNonClippingVoicesEnabledV1(
  calibration: AgentCriticCalibrationStateV1,
): boolean {
  return calibration.nonClipping === 'approved';
}
