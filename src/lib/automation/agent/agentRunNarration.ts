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

import type { AgentRunKeyStageV1 } from './agentRunKeymap';

export const AGENT_RUN_NARRATION_VERSION = 'agent-run-narration-v1' as const;

/** Mirrors the outcome-assertion verdict union structurally. */
export type AgentRunNarrationVerdictV1 = 'pass' | 'fail' | 'unverifiable';

/**
 * Budget-pressure escalation, as a lane-independent closed union. The HUD that
 * produces it may not be present, so `budgetPressure` is optional everywhere
 * and its absence is the shipped behaviour rather than an error.
 */
export type AgentRunNarrationBudgetPressureV1 = 'nominal' | 'elevated' | 'critical';

/** Every transition this surface announces. */
export type AgentRunNarrationEventV1 =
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
  readonly proposalPending: boolean;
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
 * time: terminal stage → pending proposal → verdict → budget escalation →
 * current stage. A terminal stage outranks everything because "the run ended"
 * is the fact a listener must not miss; `nominal` budget pressure is not an
 * escalation and never narrates.
 *
 * Fails closed: an unrecognized stage or verdict yields `null` rather than a
 * guessed or repaired message.
 */
export function agentRunNarrationEventV1(
  input: AgentRunNarrationInputV1,
): AgentRunNarrationEventV1 | null {
  const stageEvent = STAGE_EVENTS[input.stage] as AgentRunNarrationEventV1 | undefined;
  if (stageEvent === undefined) return null;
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
  return Object.freeze({ event, message: AGENT_RUN_NARRATION_COPY_V1[event] });
}
