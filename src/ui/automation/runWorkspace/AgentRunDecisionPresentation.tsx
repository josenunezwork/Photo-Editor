import {
  AGENT_OUTCOME_ASSERTION_COPY,
  type AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/agentRepairLoop';
import type { LibraryProject } from '@/lib/library/types';

import {
  agentShortfallSummary,
  humanizeAgentOutcomeMetric,
} from '../agentProposalHumanization';
import { expectationSummaryLine } from './OutcomeVerdictBadge';
import type { ProposalReviewDetails } from './types';

export interface ProposalReviewDetailsBodyProps {
  readonly details: ProposalReviewDetails;
}

/** Exact bounded values and the local recheck notice for a proposal. */
export function ProposalReviewDetailsBody({
  details,
}: ProposalReviewDetailsBodyProps) {
  return (
    <>
      <dl className="mt-2 grid gap-1 text-[11px] leading-4 text-secondary">
        <div>
          <dt className="inline font-medium text-primary">Target: </dt>
          <dd className="inline">{details.target}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-primary">Operation: </dt>
          <dd className="inline">{details.operation}</dd>
        </div>
        {details.values.length === 0 ? (
          <div>
            <dt className="inline font-medium text-primary">
              Bounded values:{' '}
            </dt>
            <dd className="inline">none</dd>
          </div>
        ) : null}
        {details.values.map((detail) => (
          <div key={detail.label}>
            <dt className="inline font-medium text-primary">
              {detail.label}:{' '}
            </dt>
            <dd className="break-words inline">{detail.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] leading-4 text-secondary">
        These exact bounded local values will be checked again before this
        reversible edit can run.
      </p>
    </>
  );
}

export interface ProposalExpectationNoticeProps {
  readonly expectation: AgentOutcomeExpectationParseV1;
}

/** Planner-authored prediction or the closed assertion refusal copy. */
export function ProposalExpectationNotice({
  expectation,
}: ProposalExpectationNoticeProps) {
  return (
    <p
      className="mt-2 rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
      data-testid="agent-run-expectation"
    >
      {expectation.ok
        ? // IMP35 (slate 3.4): "Agent predicts", never "Expects"
          // — the line is a planner-authored prediction rendered
          // inside the validated details, so the label must not
          // borrow the system's voice.
          'Agent predicts: ' +
          expectationSummaryLine(expectation.expectation)
        : AGENT_OUTCOME_ASSERTION_COPY[expectation.reasonCode]}
    </p>
  );
}

export interface AgentPlanningExampleOptInProps {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}

/** Optional local planning-example consent. */
export function AgentPlanningExampleOptIn({
  checked,
  onCheckedChange,
}: AgentPlanningExampleOptInProps) {
  return (
    <label className="mt-2 flex gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary">
      <input
        checked={checked}
        className="focus-ring mt-0.5"
        onChange={(event) => onCheckedChange(event.currentTarget.checked)}
        type="checkbox"
      />
      <span>
        <span className="font-medium text-primary">
          Save a local planning example
        </span>
        <br />
        Optional and off by default. Stores only closed local capability/action
        classifications and fixed result counts for future local planning; never
        your goal, provider text, document IDs, pixels, previews, or receipts.
      </span>
    </label>
  );
}

export interface RevertedAttemptShortfallProps {
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
}

/** Humanized and raw measurements for the most recently reverted attempt. */
export function RevertedAttemptShortfall({
  shortfall,
}: RevertedAttemptShortfallProps) {
  return (
    <>
      {/* J1 presentation split (matches AgentRepairOfferCard): the
          visible line speaks percent; the raw basis-point telemetry
          stays in the `data-*` attributes and behind the collapsed
          Measurement details disclosure, because bp is the audit
          dialect, not decision copy. */}
      <ul
        aria-label="Reverted attempt shortfall"
        className="mt-2 space-y-1"
        data-testid="agent-run-repair-shortfall"
      >
        {shortfall.map((entry) => (
          <li
            className="rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-muted"
            data-metric={entry.metric}
            data-observed-bp={entry.observedBp ?? undefined}
            data-shortfall-bp={entry.shortfallBp}
            key={entry.metric}
          >
            {humanizeAgentOutcomeMetric(entry.metric)} ·{' '}
            {agentShortfallSummary(entry.shortfallBp)}
          </li>
        ))}
      </ul>
      <details className="mt-1 rounded border border-border bg-panel px-2 py-1">
        <summary className="focus-ring cursor-pointer text-[10px] leading-4 text-secondary">
          Measurement details
        </summary>
        <ul
          aria-label="Raw basis-point measurements"
          className="mt-1 space-y-1"
        >
          {shortfall.map((entry) => (
            <li
              className="numeric text-[10px] leading-4 text-muted"
              key={entry.metric}
            >
              {entry.metric} · {entry.comparator} · {entry.observedBp ?? 0} bp
              against {entry.targetBp[0]}–{entry.targetBp[1]} bp ·{' '}
              {entry.shortfallBp >= 0
                ? `${entry.shortfallBp} bp short`
                : `${-entry.shortfallBp} bp over`}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

export interface LocalRegionReviewSuggestedRect {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface LocalRegionReviewIntroductionProps {
  readonly spatialGoal: boolean;
  readonly suggestedRect: LocalRegionReviewSuggestedRect | null;
}

/** Local-only handoff explanation and optional advisory outline. */
export function LocalRegionReviewIntroduction({
  spatialGoal,
  suggestedRect,
}: LocalRegionReviewIntroductionProps) {
  return (
    <>
      {spatialGoal ? (
        <p
          aria-live="polite"
          className="sr-only"
          id="agent-run-local-region-review-announcement"
          role="status"
        >
          This goal requires Local Region Review; nothing was sent to Gemini
        </p>
      ) : null}
      <h3
        className="font-medium text-primary"
        id="agent-run-local-review-title"
      >
        Continue in Local Region Review
      </h3>
      <p className="mt-1 text-secondary">
        Region processing stays local. This workflow starts with no mask,
        treatment, approval, or execution authority from Gemini.
      </p>
      {suggestedRect ? (
        <p
          className="mt-1 text-secondary"
          data-testid="agent-select-rect-suggestion"
        >
          Suggested review outline: x {suggestedRect.x}, y {suggestedRect.y},
          width {suggestedRect.width}, height {suggestedRect.height}. Redraw or
          explicitly accept it in Local Region Review before any selection or
          treatment.
        </p>
      ) : null}
    </>
  );
}

export interface LocalRegionReviewCaptureControlsProps {
  readonly busy: boolean;
  readonly cloudBackupEnabled: boolean;
  readonly onCaptureSelected: () => void;
  readonly onCreateAndCapture: () => void;
  readonly onProjectChange: (projectId: string) => void;
  readonly projects: readonly Pick<LibraryProject, 'id' | 'name'>[];
  readonly reason: string | null;
  readonly selectedProjectId: string;
}

/** Existing-project and create-project capture choices for Local Region Review. */
export function LocalRegionReviewCaptureControls({
  busy,
  cloudBackupEnabled,
  onCaptureSelected,
  onCreateAndCapture,
  onProjectChange,
  projects,
  reason,
  selectedProjectId,
}: LocalRegionReviewCaptureControlsProps) {
  return projects.length > 0 ? (
    <>
      <label
        className="mt-2 block text-secondary"
        htmlFor="agent-run-local-review-project"
      >
        Capture the current editor state in a local project
      </label>
      <select
        className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
        id="agent-run-local-review-project"
        onChange={(event) => onProjectChange(event.currentTarget.value)}
        value={selectedProjectId}
      >
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </select>
      <p className="mt-2 text-[10px] text-muted">
        {cloudBackupEnabled
          ? 'Region processing stays local. Cloud backup is on for this project; after capture, backup will be attempted asynchronously.'
          : 'Region processing stays local. Cloud backup is off for this project; this explicit snapshot stays on this device.'}
      </p>
      <button
        aria-describedby={reason ? 'agent-run-local-review-reason' : undefined}
        className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
        disabled={busy || Boolean(reason)}
        onClick={onCaptureSelected}
        type="button"
      >
        {busy ? 'Preparing Current Snapshot…' : 'Capture & Open Local Review'}
      </button>
      {reason ? (
        <p
          className="mt-1 text-[10px] leading-4 text-muted"
          id="agent-run-local-review-reason"
        >
          {reason}
        </p>
      ) : null}
    </>
  ) : (
    <>
      <button
        aria-describedby={reason ? 'agent-run-local-review-reason' : undefined}
        className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
        disabled={busy || Boolean(reason)}
        onClick={onCreateAndCapture}
        type="button"
      >
        {busy
          ? 'Creating Local Review Project…'
          : 'Create Project, Capture Current Snapshot & Open Local Review'}
      </button>
      {reason ? (
        <p
          className="mt-1 text-[10px] leading-4 text-muted"
          id="agent-run-local-review-reason"
        >
          {reason}
        </p>
      ) : null}
      <p className="mt-1 text-[10px] text-muted">
        Region processing stays local. This creates a new local-only project and
        durable snapshot, then opens the human-only region and treatment
        workflow.
      </p>
    </>
  );
}
