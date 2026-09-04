import { Zap } from 'lucide-react';

import type { AgentInstantAdmissionRefusalV1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentInstantPostureV1 } from '@/lib/automation/agent/trust/agentInstantSession';

import {
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_INSTANT_POSTURE_ASK_COPY,
  AGENT_INSTANT_POSTURE_DETAIL_COPY,
  AGENT_INSTANT_POSTURE_INSTANT_COPY,
  AGENT_INSTANT_POSTURE_LEGEND_COPY,
  AGENT_INSTANT_RUN_ACTION_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

/**
 * CR4 Half A § 3.2 — the pre-run posture control.
 *
 * ADR 0070. Two things this component deliberately does NOT do:
 *
 * 1. **Selecting the radio grants nothing.** The posture is a stated
 *    preference until `Run Instantly` is pressed, and pressing it only *begins*
 *    admission — a capacity-safe Library restore point and an exact fence
 *    re-read still have to succeed before a single edit can land. Until then
 *    the UI has not started a run.
 * 2. **It never guesses at version capacity.** Whether the project has a free
 *    version slot is decided inside the atomic write, not at render time,
 *    because a render-time check can pass and then evict when another writer
 *    fills the last slot in between.
 *
 * The control is ABSENT — not disabled — for every source other than exact
 * local-planner, so provider seats keep a byte-identical intake (north star
 * § 4.1). It is *disabled with a reason* for the two cases the operator can
 * act on: a persisted policy that removes Instant from this plan, and a
 * document that has nowhere to save a restore point.
 *
 * Both radio rows and the primary button clear the 44 px touch minimum (§ 4.1).
 */

export type AgentInstantPostureAvailabilityV1 =
  | { readonly kind: 'available' }
  /** Visible but unchoosable, with the sentence saying why. */
  | { readonly kind: 'unavailable'; readonly reason: AgentInstantAdmissionRefusalV1 };

export interface AgentInstantPostureControlProps {
  readonly availability: AgentInstantPostureAvailabilityV1;
  /** True from the press of Run Instantly until admission settles. */
  readonly admitting: boolean;
  /** Non-null after a refused admission; the fallback sentence is fixed. */
  readonly refusal: AgentInstantAdmissionRefusalV1 | null;
  /** Locked while a run is live: a posture never changes mid-window. */
  readonly disabled: boolean;
  readonly onChoosePosture: (next: AgentInstantPostureV1) => void;
  readonly onRunInstantly: () => void;
  readonly posture: AgentInstantPostureV1;
  /** False until the goal is non-empty and the seat is otherwise ready. */
  readonly runInstantlyEnabled: boolean;
}

export function AgentInstantPostureControl({
  availability,
  admitting,
  refusal,
  disabled,
  onChoosePosture,
  onRunInstantly,
  posture,
  runInstantlyEnabled,
}: AgentInstantPostureControlProps) {
  const unavailable = availability.kind === 'unavailable';
  const instantSelected = posture === 'instant' && !unavailable;
  // Every input is locked while the restore point is being written: the
  // operator has committed to this window, and Stop/Cancel is the way out.
  const inputsDisabled = disabled || admitting || unavailable;
  return (
    <fieldset
      className="mt-2 grid gap-2 rounded border border-border bg-panel p-2"
      data-testid="agent-instant-posture"
    >
      <legend className="px-1 text-[12px] font-medium text-primary">
        {AGENT_INSTANT_POSTURE_LEGEND_COPY}
      </legend>
      <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-accent-muted has-[:checked]:bg-active has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55 motion-reduce:transition-none">
        <input
          checked={!instantSelected}
          className="focus-ring mt-1 shrink-0"
          data-testid="agent-instant-posture-ask"
          disabled={disabled || admitting}
          name="agent-instant-posture"
          onChange={() => onChoosePosture('ask')}
          type="radio"
          value="ask"
        />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">
            {AGENT_INSTANT_POSTURE_ASK_COPY}
          </span>
        </span>
      </label>
      <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-accent-muted has-[:checked]:bg-active has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55 motion-reduce:transition-none">
        <input
          aria-describedby="agent-instant-posture-detail"
          checked={instantSelected}
          className="focus-ring mt-1 shrink-0"
          data-testid="agent-instant-posture-instant"
          disabled={inputsDisabled}
          name="agent-instant-posture"
          onChange={() => onChoosePosture('instant')}
          type="radio"
          value="instant"
        />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">
            {AGENT_INSTANT_POSTURE_INSTANT_COPY}
          </span>
          <span
            className="mt-1 block text-[12px] leading-4 text-secondary"
            id="agent-instant-posture-detail"
          >
            {AGENT_INSTANT_POSTURE_DETAIL_COPY}
          </span>
        </span>
      </label>
      {unavailable ? (
        <p
          className="rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
          data-testid="agent-instant-posture-unavailable"
          role="status"
        >
          {AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY[availability.reason]}
        </p>
      ) : null}
      {instantSelected ? (
        <button
          className="focus-ring inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
          data-testid="agent-instant-run"
          disabled={disabled || admitting || !runInstantlyEnabled}
          onClick={onRunInstantly}
          type="button"
        >
          <Zap aria-hidden="true" className="h-3.5 w-3.5" />
          {admitting
            ? AGENT_INSTANT_ADMISSION_PENDING_COPY
            : AGENT_INSTANT_RUN_ACTION_COPY}
        </button>
      ) : null}
      {refusal ? (
        /*
          The complete fallback sentence is identical for every cause, and the
          known detail is added beside it rather than replacing it: an operator
          who has learned what the first sentence means should not have to
          re-read a different one to find out that nothing was applied.
        */
        <p
          className="rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary"
          data-testid="agent-instant-admission-refused"
          role="status"
        >
          {AGENT_INSTANT_ADMISSION_REFUSED_COPY}{' '}
          {AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY[refusal]}
        </p>
      ) : null}
    </fieldset>
  );
}
