/**
 * The Agent Run surface's screen-reader narration model.
 *
 * ## Why a dedicated channel exists
 *
 * The workspace already renders several `role="status"` elements (companion
 * state, the status/stage line, the conversation phase label, the advisory
 * verdict badge). Every one of them is *mounted together with its text*, which
 * is the classic live-region pitfall: assistive technology reliably announces a
 * change **inside** a region that was already present, not the insertion of a
 * region that arrives with its content. Those elements are therefore good
 * visible status for sighted users and unreliable narration for everyone else.
 *
 * This module drives one always-mounted polite region whose text then changes,
 * which is the shape that actually announces. Its vocabulary is deliberately
 * distinct from `statusMessage(statusCode)` copy so the two channels describe
 * different things rather than repeating one another.
 *
 * ## Boundaries
 *
 * Pure: no DOM, no React, no I/O, no clock. Every string is a local, closed,
 * enum-keyed constant — provider narration (`intent`) is never announced, and
 * this module has no way to receive it. It carries zero authority: narration
 * cannot approve, consent, stop, or move a budget.
 */

import type { AgentRunBurndownPressure } from './agentRunBurndown';
import type { AgentRunKeyStageV1 } from './agentRunKeymap';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

export const AGENT_RUN_NARRATION_VERSION = 'agent-run-narration-v1' as const;

/** Mirrors the outcome-assertion verdict union structurally. */
export type AgentRunNarrationVerdictV1 = 'pass' | 'fail' | 'unverifiable';

/**
 * Budget-pressure escalation, as a lane-independent closed union. The HUD that
 * produces it may not be present, so `budgetPressure` is optional everywhere
 * and its absence is the shipped behaviour rather than an error.
 */
export type AgentRunNarrationBudgetPressureV1 = 'nominal' | 'elevated' | 'critical';

/**
 * The burndown's four pressure levels folded onto narration's three.
 *
 * The HUD needs `critical` and `exhausted` apart because it draws them
 * differently; narration does not, because there is one sentence for "the
 * budget is nearly gone" and repeating it at the moment the budget runs out
 * would announce nothing new. `Record` rather than a switch, so adding a fifth
 * burndown level is a type error here rather than a silent `undefined`.
 */
const BURNDOWN_PRESSURE_EVENTS: Readonly<
  Record<AgentRunBurndownPressure, AgentRunNarrationBudgetPressureV1>
> = Object.freeze({
  ample: 'nominal',
  tightening: 'elevated',
  critical: 'critical',
  exhausted: 'critical',
});

/**
 * Narration's pressure for one burndown pressure, so the mount site that owns
 * the run does not have to invent the mapping — and so there is exactly one
 * mapping to correct if the thresholds ever move.
 *
 * Fails closed on an unrecognized level by reporting `nominal`, which narrates
 * nothing: a budget escalation this module cannot name is not an escalation it
 * should guess at.
 */
export function agentRunNarrationBudgetPressureFromBurndownV1(
  pressure: AgentRunBurndownPressure,
): AgentRunNarrationBudgetPressureV1 {
  return BURNDOWN_PRESSURE_EVENTS[pressure] ?? 'nominal';
}

/**
 * Why a terminal run ended, when the surface offers a continuation. Mirrors the
 * distinction `RunContinuationCard` draws: `budget-exhausted` is the run
 * reaching its own limit, anything else is the run needing the operator.
 */
export type AgentRunNarrationContinuationV1 = 'budget-exhausted' | 'input-needed';

/** Every transition this surface announces. */
export type AgentRunNarrationEventV1 =
  | 'plan-review-ready'
  | 'milestone-review-ready'
  | 'repair-offer-ready'
  | 'continuation-budget-reached'
  | 'continuation-input-needed'
  | 'proposal-ready'
  | 'stage-idle'
  | 'stage-preparing-preview'
  | 'stage-awaiting-consent'
  | 'stage-requesting'
  | 'stage-executing'
  | 'stage-paused'
  | 'stage-finished'
  | 'stage-stopped'
  | 'verdict-pass'
  | 'verdict-fail'
  | 'verdict-unverifiable'
  | 'budget-elevated'
  | 'budget-critical';

/** Local, closed narration copy. Never model text. */
export const AGENT_RUN_NARRATION_COPY_V1: Readonly<Record<AgentRunNarrationEventV1, string>> =
  Object.freeze({
    'plan-review-ready':
      'A plan is ready for your review. Nothing is sent and nothing runs until you approve it.',
    'milestone-review-ready':
      'Deferred edits are waiting for your review. Keep or undo each one.',
    'repair-offer-ready':
      'A step did not reach what it promised. A bounded repair is offered for your review.',
    'continuation-budget-reached':
      'Agent Run ended because it reached its budget. Edits it proved are in History. A new run starts with a fresh budget.',
    'continuation-input-needed':
      'Agent Run ended because it needs more from you. Edits it proved are in History. You can start a new run.',
    'proposal-ready':
      'A proposal is ready for your review. Approve it, start over, or stop.',
    'stage-idle': 'Agent Run is idle.',
    'stage-preparing-preview': 'Preparing the exact preview on this device.',
    'stage-awaiting-consent':
      'Exact preview ready. It needs your consent before anything is sent.',
    'stage-requesting': 'Waiting for one proposed next action.',
    'stage-executing': 'Applying the change you approved.',
    'stage-paused': 'Paused for your review.',
    'stage-finished': 'Agent Run finished. Review the result.',
    'stage-stopped': 'Agent Run stopped.',
    'verdict-pass':
      'Advisory check passed: the result matched what the step said it would do.',
    'verdict-fail':
      'Advisory check failed: the result did not match what the step said it would do.',
    'verdict-unverifiable':
      'Advisory check: the result could not be verified either way.',
    'budget-elevated': 'Run budget is getting low.',
    'budget-critical': 'Run budget is nearly gone.',
  });

const LOCAL_PLANNER_NARRATION_COPY_V1: Readonly<
  Partial<Record<AgentRunNarrationEventV1, string>>
> = Object.freeze({
  'plan-review-ready':
    'A local plan is ready for your review. Nothing runs until you approve it.',
  'stage-awaiting-consent':
    'Exact preview ready. Review what the on-device planner will use; nothing leaves this browser.',
});

const STAGE_EVENTS: Readonly<Record<AgentRunKeyStageV1, AgentRunNarrationEventV1>> =
  Object.freeze({
    idle: 'stage-idle',
    'preparing-preview': 'stage-preparing-preview',
    'awaiting-consent': 'stage-awaiting-consent',
    requesting: 'stage-requesting',
    executing: 'stage-executing',
    paused: 'stage-paused',
    finished: 'stage-finished',
    stopped: 'stage-stopped',
  });

const VERDICT_EVENTS: Readonly<Record<AgentRunNarrationVerdictV1, AgentRunNarrationEventV1>> =
  Object.freeze({
    pass: 'verdict-pass',
    fail: 'verdict-fail',
    unverifiable: 'verdict-unverifiable',
  });

const TERMINAL_STAGES: ReadonlySet<AgentRunKeyStageV1> = new Set<AgentRunKeyStageV1>([
  'finished',
  'stopped',
]);

/** The closed snapshot the narration is derived from. */
export interface AgentRunNarrationInputV1 {
  /** Optional; omit or pass null when no budget HUD is mounted. */
  readonly budgetPressure?: AgentRunNarrationBudgetPressureV1 | null;
  /**
   * The plan consent gate is on screen. A run cannot proceed past it without an
   * answer, which makes it the single most important arrival to announce.
   */
  readonly planReviewPending?: boolean;
  /** Deferred milestone results are on screen, awaiting keep or undo. */
  readonly milestoneReviewPending?: boolean;
  /** The post-failure repair offer is on screen. */
  readonly repairOfferPending?: boolean;
  /**
   * A terminal run is offering a continuation. Carries *why* it ended: the
   * stage transition alone says the run stopped, never what stopped it.
   */
  readonly continuation?: AgentRunNarrationContinuationV1 | null;
  readonly proposalPending: boolean;
  /** Selects source-truthful local copy; defaults to provider copy when absent. */
  readonly runSource?: AgentRunSourceV1;
  readonly stage: AgentRunKeyStageV1;
  /** Present only once a result carries an evaluated expectation. */
  readonly verdict?: AgentRunNarrationVerdictV1 | null;
}

export interface AgentRunNarrationV1 {
  readonly event: AgentRunNarrationEventV1;
  readonly message: string;
}

/**
 * The event one snapshot narrates, or `null` when the snapshot names nothing
 * announceable.
 *
 * Precedence, highest first, so a single region never has to choose at render
 * time: **the run is waiting on you** (plan consent → milestone review → repair
 * offer) → terminal reason → terminal stage → pending proposal → verdict →
 * budget escalation → current stage.
 *
 * The three waiting-on-you gates outrank even a terminal stage, and that
 * ordering is deliberate rather than incidental. "The run ended" is a fact; "a
 * surface is holding for your answer" is a fact *plus* an action that only the
 * operator can take, and two of the three (the repair offer, the milestone
 * review) arrive precisely when the run has stopped. Ranking the stage above
 * them is what made them silent. A terminal *reason* likewise outranks the bare
 * terminal stage: `stage-stopped` says the run stopped and never says what
 * stopped it.
 *
 * `nominal` budget pressure is not an escalation and never narrates.
 *
 * Fails closed: an unrecognized stage or verdict yields `null` rather than a
 * guessed or repaired message.
 */
export function agentRunNarrationEventV1(
  input: AgentRunNarrationInputV1,
): AgentRunNarrationEventV1 | null {
  const stageEvent = STAGE_EVENTS[input.stage] as AgentRunNarrationEventV1 | undefined;
  if (stageEvent === undefined) return null;
  if (input.planReviewPending === true) return 'plan-review-ready';
  if (input.milestoneReviewPending === true) return 'milestone-review-ready';
  if (input.repairOfferPending === true) return 'repair-offer-ready';
  if (input.continuation === 'budget-exhausted') return 'continuation-budget-reached';
  if (input.continuation === 'input-needed') return 'continuation-input-needed';
  if (TERMINAL_STAGES.has(input.stage)) return stageEvent;
  if (input.proposalPending) return 'proposal-ready';
  if (input.verdict !== undefined && input.verdict !== null) {
    const verdictEvent = VERDICT_EVENTS[input.verdict] as AgentRunNarrationEventV1 | undefined;
    if (verdictEvent === undefined) return null;
    return verdictEvent;
  }
  const pressure = input.budgetPressure ?? null;
  if (pressure === 'critical') return 'budget-critical';
  if (pressure === 'elevated') return 'budget-elevated';
  return stageEvent;
}

/**
 * AX12 — why this run is waiting on the operator, as a closed union.
 *
 * This is the seam an out-of-panel waiting signal imports (a dock badge, or
 * AX18's review inbox); AX12 itself ships no consumer beyond a DOM stamp.
 * Like everything else in this module it carries zero authority: a reason
 * cannot approve, consent, stop, or move a budget, and it is never persisted
 * or sent anywhere.
 */
export type AgentRunAttentionReasonV1 =
  | 'plan-review'
  | 'proposal-review'
  | 'milestone-review'
  | 'repair-offer'
  | 'preview-consent'
  | 'continuation';

/**
 * The narration events that mean "the run cannot move until you act", each
 * paired with its reason. An indexed lookup rather than an exhaustive record
 * on purpose: most events — every working stage, every verdict, the budget
 * escalations, and the bare terminal stages — are *not* attention, and the
 * absence of a pairing is the fail-closed `null`.
 */
const ATTENTION_REASON_BY_EVENT: Readonly<
  Partial<Record<AgentRunNarrationEventV1, AgentRunAttentionReasonV1>>
> = Object.freeze({
  'plan-review-ready': 'plan-review',
  'milestone-review-ready': 'milestone-review',
  'repair-offer-ready': 'repair-offer',
  'continuation-budget-reached': 'continuation',
  'continuation-input-needed': 'continuation',
  'proposal-ready': 'proposal-review',
  'stage-awaiting-consent': 'preview-consent',
});

/**
 * The attention reason for one snapshot, or `null` when the run is not
 * waiting on the operator.
 *
 * Derived **through** `agentRunNarrationEventV1` over the same closed input,
 * which is the anti-drift device: the badge a future consumer draws and the
 * announcement the live region makes are two projections of one derivation
 * and can never disagree about whether the run is waiting. Precedence is
 * therefore exactly the narration's — plan → milestone → repair →
 * continuation → proposal — with `stage === 'awaiting-consent'` surfacing as
 * `'preview-consent'`. `'paused'`, `'finished'`, and `'stopped'` alone are
 * not attention, and an unrecognized stage fails closed to `null`.
 */
export function agentRunAttentionReasonV1(
  input: AgentRunNarrationInputV1,
): AgentRunAttentionReasonV1 | null {
  const event = agentRunNarrationEventV1(input);
  if (event === null) return null;
  return ATTENTION_REASON_BY_EVENT[event] ?? null;
}

/**
 * The frozen view-model for one snapshot, deduplicated against what was last
 * announced. Returns `null` when nothing is announceable **or** when the
 * snapshot would repeat `previous` — identical consecutive messages are never
 * re-announced, so a re-render with unchanged state leaves the live region's
 * text node untouched.
 */
export function nextAgentRunNarrationV1(
  previous: AgentRunNarrationEventV1 | null,
  input: AgentRunNarrationInputV1,
): AgentRunNarrationV1 | null {
  const event = agentRunNarrationEventV1(input);
  if (event === null || event === previous) return null;
  const message =
    input.runSource === 'local-planner'
      ? LOCAL_PLANNER_NARRATION_COPY_V1[event] ?? AGENT_RUN_NARRATION_COPY_V1[event]
      : AGENT_RUN_NARRATION_COPY_V1[event];
  return Object.freeze({ event, message });
}
