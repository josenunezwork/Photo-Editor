import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import { AgentFanLazySurface } from '@/ui/automation/agentRun/fan/AgentFanLazySurface';
import {
  AGENT_LOCAL_PLANNER_DEVICE_BADGE_COPY,
  AGENT_INTAKE_EXACT_SNAPSHOT_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_LABEL,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_STOP_LABEL,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_COPY,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_LABEL,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_STOP_LABEL,
  AGENT_SEGMENT_LOCAL_PREVIEW_CONSENT_STOP_LABEL,
  AGENT_SEGMENT_PROVIDER_PREVIEW_CONSENT_STOP_LABEL,
  agentRunSegmentConsentChipCopyV1,
  agentRunSegmentConsentChipLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';

export interface PlanPreviewConsentChipProps {
  readonly onStop: () => void;
  readonly runSource: AgentRunSourceV1;
}

/** The live plan-preview consent indicator and revocation control. */
export function PlanPreviewConsentChip({
  onStop,
  runSource,
}: PlanPreviewConsentChipProps) {
  return (
    <div
      aria-label={
        runSource === 'local-planner'
          ? AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_LABEL
          : AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_LABEL
      }
      className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-accent bg-accent-surface px-2 text-[11px] text-primary"
      data-testid="agent-run-plan-preview-consent-chip"
      role="group"
    >
      <span>
        {runSource === 'local-planner'
          ? AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_COPY
          : AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_CHIP_COPY}
      </span>
      <button
        aria-label={
          runSource === 'local-planner'
            ? AGENT_PLAN_LOCAL_PREVIEW_CONSENT_STOP_LABEL
            : AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_STOP_LABEL
        }
        className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover"
        onClick={onStop}
        type="button"
      >
        Stop
      </button>
    </div>
  );
}

export interface SegmentPreviewConsentChipProps {
  readonly onStop: () => void;
  readonly remaining: number;
  readonly runSource: AgentRunSourceV1;
}

/**
 * ADR 0061 — the live segment-preview consent indicator and its one-click
 * revocation control. Distinct testid and accessible names from
 * `PlanPreviewConsentChip` above: the two are mutually exclusive at any one
 * time (a live plan grant always wins the auto-consent fork), but they must
 * never be mistaken for one another when read by assistive technology.
 */
export function SegmentPreviewConsentChip({
  onStop,
  remaining,
  runSource,
}: SegmentPreviewConsentChipProps) {
  const localPlanner = runSource === 'local-planner';
  return (
    <div
      aria-label={agentRunSegmentConsentChipLabelV1(localPlanner, remaining)}
      className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-accent bg-accent-surface px-2 text-[11px] text-primary"
      data-testid="agent-run-segment-preview-consent-chip"
      role="group"
    >
      <span>
        {agentRunSegmentConsentChipCopyV1(localPlanner, remaining)}
      </span>
      <button
        aria-label={
          runSource === 'local-planner'
            ? AGENT_SEGMENT_LOCAL_PREVIEW_CONSENT_STOP_LABEL
            : AGENT_SEGMENT_PROVIDER_PREVIEW_CONSENT_STOP_LABEL
        }
        className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover"
        onClick={onStop}
        type="button"
      >
        Stop
      </button>
    </div>
  );
}

export interface AgentLocalPlannerPresentationProps {
  readonly active: boolean;
  readonly intent: string | null;
  readonly notice: string | null;
  readonly onShowCapabilities: () => void;
}

/** Local-planner refusal redirect and on-device intent provenance. */
export function AgentLocalPlannerPresentation({
  active,
  intent,
  notice,
  onShowCapabilities,
}: AgentLocalPlannerPresentationProps) {
  return (
    <>
      {notice && active ? (
        <>
          <p
            className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
            data-testid="agent-run-local-planner-notice"
            role="status"
          >
            {notice}
          </p>
          {/*
            IMP35 (ux lens #3): a refusal is a redirect, not a wall.
            The starters that answer "then what CAN it do?" already
            exist, one collapsed disclosure below — this secondary
            button expands it, scrolls there, and hands focus to its
            summary. Chrome around the closed refusal string above,
            which is policy-tested and never rewritten here.
          */}
          <button
            className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
            data-testid="agent-run-refusal-redirect"
            onClick={onShowCapabilities}
            type="button"
          >
            Show What It Can Do
          </button>
          {/*
            CR5a — the refusal fan, beneath the unchanged refusal and its
            redirect (ADR 0071).

            It renders nothing at all unless the workspace published an
            eligible keyless refusal, and it fetches nothing until it does. The
            two closed sentences above and the redirect beside them are
            untouched: the fan is an additive recovery under a refusal that
            stays exactly what it was, and "Show What It Can Do" remains the
            route when no shipped option matches the goal.
          */}
          <AgentFanLazySurface />
        </>
      ) : null}
      {intent && active ? (
        <section
          aria-label="Local planner status, generated on this device"
          className="mt-2 rounded border border-dashed border-border bg-panel p-2"
          data-testid="agent-run-local-planner-intent"
        >
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
            {AGENT_LOCAL_PLANNER_DEVICE_BADGE_COPY}
          </span>
          <p className="mt-1 text-[11px] leading-4 text-secondary">{intent}</p>
        </section>
      ) : null}
    </>
  );
}

export interface AgentRunPrepareGuidanceProps {
  /**
   * True when another mounted surface already states the refusal — today the
   * connection banner. The reason is printed here in every other case, so the
   * Prepare button's `aria-describedby` always resolves to something rendered.
   */
  readonly describedElsewhere: boolean;
  readonly reason: string | null;
  readonly rendererRecoveryRequired: boolean;
  readonly teachingVisible: boolean;
}

/** Disabled-reason and first-preview guidance below the Prepare action. */
export function AgentRunPrepareGuidance({
  describedElsewhere,
  reason,
  rendererRecoveryRequired,
  teachingVisible,
}: AgentRunPrepareGuidanceProps) {
  return (
    <>
      {reason && !describedElsewhere ? (
        <p
          className="mt-1 text-[11px] leading-4 text-muted"
          id="agent-run-prepare-reason"
        >
          {reason}
        </p>
      ) : null}
      {/*
        IMP35 (ux lens #7): one quiet teaching line, only until this
        session's first preview is prepared. It sits UNDER the
        primary action on purpose — the 390 × 720 canary asserts the
        goal and the current next action reach the first screen
        together, and nothing may push the action down to make room
        for a lesson about it.
      */}
      {!rendererRecoveryRequired && teachingVisible ? (
        <p
          className="mt-1 text-[11px] leading-4 text-muted"
          data-testid="agent-run-prepare-teaching"
        >
          {AGENT_INTAKE_EXACT_SNAPSHOT_COPY}
        </p>
      ) : null}
    </>
  );
}
