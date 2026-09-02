/**
 * AX26 — the tighten-only plan edit algebra.
 *
 * THE THEOREM THIS MODULE EXISTS TO KEEP: the edited plan is a prefix of the
 * proposed plan and its postures are pointwise no weaker; therefore its
 * authority envelope is a subset of the one the operator was already being
 * asked to approve.
 *
 * Both halves are structural, not conventional:
 *
 * 1. **Prefix, always.** {@link applyAgentPlanEditV1} returns
 *    `steps.slice(0, keptStepCount)` and nothing else — it cannot reorder,
 *    splice, insert, or substitute a step, so every retained step keeps its
 *    original index and the drift cursor in `agentRunPlan.ts` stays aligned
 *    with what the provider was told to follow. Fewer steps means strictly
 *    fewer `(tool, operation, targetKind)` triples the execution policy's
 *    plan proof can ever answer for, and a strictly smaller derived budget
 *    (`deriveAgentRunPlanBudgetV1` is monotone in the step array).
 * 2. **Postures only tighten.** {@link AgentPlanStepPostureV1} has exactly two
 *    members: `plan-timing` (today's behaviour — the plan's own review timing
 *    stands) and `review-now` (this step pauses for exact review even though
 *    the plan deferred it). There is no member meaning "defer harder", so no
 *    posture an operator can hold weakens anything.
 *
 * An edit is a *description of a gesture*, never a plan: this module imports
 * no state constructor and constructs no plan state object. The edited
 * step array goes back through `admitAgentRunPlanV1` exactly like the
 * proposed one — an edited plan is admitted, never assembled — so every
 * closed admission refusal applies to it unchanged.
 *
 * Pure and synchronous: no React, no store, no clock, no I/O. Everything
 * returned is frozen, and every builder is `Object.is`-stable for an
 * unchanged edit so a no-op gesture cannot cause a re-admission.
 */
import { AGENT_PLAN_MIN_STEPS_V1, type AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';

export const AGENT_PLAN_EDIT_VERSION = 'agent-plan-edit-v1' as const;

/** Per-step review posture. `plan-timing` is today's behaviour; `review-now` tightens. */
export type AgentPlanStepPostureV1 = 'plan-timing' | 'review-now';

export const AGENT_PLAN_STEP_POSTURES_V1 = Object.freeze([
  'plan-timing',
  'review-now',
] as const satisfies readonly AgentPlanStepPostureV1[]);

export interface AgentPlanEditV1 {
  readonly version: typeof AGENT_PLAN_EDIT_VERSION;
  /** Index-aligned with the ADMITTED steps; length always equals the proposed step count. */
  readonly postures: readonly AgentPlanStepPostureV1[];
  /** Retained prefix length. `AGENT_PLAN_MIN_STEPS_V1 <= keptStepCount <= postures.length`. */
  readonly keptStepCount: number;
}

/** Closed refusal set. No repair, no clamping, no coercion, no guess. */
export type AgentPlanEditRefusalCodeV1 =
  | 'edit-length-mismatch'
  | 'edit-below-minimum'
  | 'edit-exceeds-plan'
  | 'edit-malformed';

/**
 * The widened plan review decision: the closed object an edited plan review
 * resolves with. `decline` carries nothing; `approve` carries the operator's
 * edit, which the workspace applies and RE-ADMITS — approval of an edited
 * plan never patches a state object into existence.
 */
export type AgentPlanReviewDecisionV1 =
  | Readonly<{ kind: 'decline' }>
  | Readonly<{ kind: 'approve'; edit: AgentPlanEditV1 }>;

function isPosture(value: unknown): value is AgentPlanStepPostureV1 {
  return value === 'plan-timing' || value === 'review-now';
}

function freezeEdit(
  postures: readonly AgentPlanStepPostureV1[],
  keptStepCount: number,
): AgentPlanEditV1 {
  return Object.freeze({
    version: AGENT_PLAN_EDIT_VERSION,
    postures: Object.freeze([...postures]),
    keptStepCount,
  });
}

/**
 * The gesture-free edit: every posture `plan-timing`, every step kept. A
 * non-integer or negative `stepCount` yields a zero-length identity, which
 * {@link applyAgentPlanEditV1} later refuses as `edit-length-mismatch`
 * against any real plan — fail closed, never a guessed width.
 */
export function identityAgentPlanEditV1(stepCount: number): AgentPlanEditV1 {
  const count =
    typeof stepCount === 'number' && Number.isSafeInteger(stepCount) && stepCount >= 0
      ? stepCount
      : 0;
  return freezeEdit(new Array<AgentPlanStepPostureV1>(count).fill('plan-timing'), count);
}

/**
 * One posture gesture. A gesture on a step that does not exist, or with a
 * value outside the closed posture set, returns the edit `Object.is`-unchanged
 * — it repairs nothing and invents nothing. So does a gesture that would not
 * change the stored posture.
 */
export function withAgentPlanStepPostureV1(
  edit: AgentPlanEditV1,
  index: number,
  posture: AgentPlanStepPostureV1,
): AgentPlanEditV1 {
  if (!isPosture(posture)) return edit;
  if (typeof index !== 'number' || !Number.isSafeInteger(index)) return edit;
  if (index < 0 || index >= edit.postures.length) return edit;
  if (edit.postures[index] === posture) return edit;
  const postures = [...edit.postures];
  postures[index] = posture;
  return freezeEdit(postures, edit.keptStepCount);
}

/**
 * One prefix-boundary gesture. The value is stored verbatim when it is a safe
 * integer — {@link applyAgentPlanEditV1} is the single place range refusals
 * happen, so a control cannot silently clamp what the operator chose. A
 * non-integer returns the edit unchanged; so does an equal value.
 */
export function withAgentPlanKeptStepCountV1(
  edit: AgentPlanEditV1,
  keptStepCount: number,
): AgentPlanEditV1 {
  if (typeof keptStepCount !== 'number' || !Number.isSafeInteger(keptStepCount)) return edit;
  if (edit.keptStepCount === keptStepCount) return edit;
  return freezeEdit(edit.postures, keptStepCount);
}

/** True exactly when applying this edit would change nothing about the plan. */
export function agentPlanEditIsIdentityV1(edit: AgentPlanEditV1): boolean {
  return (
    edit.keptStepCount === edit.postures.length &&
    edit.postures.every((posture) => posture === 'plan-timing')
  );
}

export type AgentPlanEditApplicationV1 =
  | Readonly<{ ok: true; steps: readonly AgentPlanStepV1[] }>
  | Readonly<{ ok: false; code: AgentPlanEditRefusalCodeV1 }>;

function refuse(code: AgentPlanEditRefusalCodeV1): AgentPlanEditApplicationV1 {
  return Object.freeze({ ok: false as const, code });
}

/**
 * Applies an edit to the proposed step array. The accepted result is
 * `steps.slice(0, edit.keptStepCount)` — **a prefix, always**, with every
 * retained element `Object.is`-identical to the proposed one. It refuses:
 *
 * - `edit-malformed` — wrong version, a non-member posture, or a non-integer
 *   `keptStepCount`;
 * - `edit-length-mismatch` — the postures are not aligned with these steps;
 * - `edit-below-minimum` — a prefix under `AGENT_PLAN_MIN_STEPS_V1`, which is
 *   not a shorter plan but no plan (decline is the honest gesture for that);
 * - `edit-exceeds-plan` — a boundary past the plan's end.
 *
 * It repairs nothing: an out-of-range boundary is refused, never clamped.
 */
export function applyAgentPlanEditV1(
  steps: readonly AgentPlanStepV1[],
  edit: AgentPlanEditV1,
): AgentPlanEditApplicationV1 {
  if (edit.version !== AGENT_PLAN_EDIT_VERSION) return refuse('edit-malformed');
  if (!Array.isArray(edit.postures) || !edit.postures.every(isPosture)) {
    return refuse('edit-malformed');
  }
  if (typeof edit.keptStepCount !== 'number' || !Number.isSafeInteger(edit.keptStepCount)) {
    return refuse('edit-malformed');
  }
  if (edit.postures.length !== steps.length) return refuse('edit-length-mismatch');
  if (edit.keptStepCount < AGENT_PLAN_MIN_STEPS_V1) return refuse('edit-below-minimum');
  if (edit.keptStepCount > steps.length) return refuse('edit-exceeds-plan');
  return Object.freeze({
    ok: true as const,
    steps: Object.freeze(steps.slice(0, edit.keptStepCount)),
  });
}

/**
 * What the edit does, in the two numbers the card's summary sentence needs.
 * `reviewNowCount` counts `review-now` postures **inside the kept prefix** —
 * a posture on a dropped step gates nothing and is not counted as if it did.
 */
export function agentPlanEditSummaryV1(
  edit: AgentPlanEditV1,
): Readonly<{ reviewNowCount: number; droppedCount: number }> {
  const boundary = Math.min(Math.max(edit.keptStepCount, 0), edit.postures.length);
  let reviewNowCount = 0;
  for (let index = 0; index < boundary; index += 1) {
    if (edit.postures[index] === 'review-now') reviewNowCount += 1;
  }
  return Object.freeze({
    reviewNowCount,
    droppedCount: edit.postures.length - boundary,
  });
}
