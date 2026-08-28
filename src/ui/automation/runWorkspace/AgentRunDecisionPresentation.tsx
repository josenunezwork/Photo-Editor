import {
  AGENT_OUTCOME_ASSERTION_COPY,
  type AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { agentPreauthorizedRepairOfferableV1 } from '@/lib/automation/agent/agentPreauthorizedRepair';
import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/agentRepairLoop';
import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/agentRunProcedureRecorder';
import type { LibraryProject } from '@/lib/library/types';

import {
  agentShortfallSummary,
  humanizeAgentOutcomeMetric,
} from '../agentProposalHumanization';
import { expectationSummaryLine } from './OutcomeVerdictBadge';
import {
  PROPOSAL_CONFIDENCE_BAND_COPY_V1,
  PROPOSAL_CONFIDENCE_REASON_COPY_V1,
  type ProposalConfidenceV1,
} from './proposalConfidence';
import { buildRunRefineSeedV1, type RunRefineSeedV1 } from './runRefineSeed';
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

export interface AgentRepairPreauthorizationOptInProps {
  readonly checked: boolean;
  readonly deferredToMilestone: boolean;
  readonly expectationPresent: boolean;
  /** Absent → nothing renders (the wiring is the workspace lane's). */
  readonly onPreauthorizeRepairChange?: (checked: boolean) => void;
  readonly retryEligible: boolean;
}

/**
 * AX25 / ADR 0062 — the per-proposal repair pre-authorization opt-in.
 *
 * The checkbox narrows the Keep/Undo decision instead of deleting it: the
 * operator answers "if this misses that prediction, undo it" in advance, for
 * this one proposal, while the planner's displayed prediction is on screen.
 * It renders only when a consumer is wired AND
 * `agentPreauthorizedRepairOfferableV1` allows it — default posture only,
 * displayed prediction only, retry-eligible step only — so a destructive or
 * external command can never be pre-authorized even by mistake. The grant it
 * feeds is one-use and never survives the proposal, and the retry's new
 * proposal still comes back for ordinary review; nothing here is a mode, a
 * preference, or a standing permission.
 */
export function AgentRepairPreauthorizationOptIn({
  checked,
  deferredToMilestone,
  expectationPresent,
  onPreauthorizeRepairChange,
  retryEligible,
}: AgentRepairPreauthorizationOptInProps) {
  if (
    !onPreauthorizeRepairChange ||
    !agentPreauthorizedRepairOfferableV1({
      deferredToMilestone,
      expectationPresent,
      retryEligible,
    })
  )
    return null;
  return (
    <label
      className="mt-2 flex gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
      data-testid="agent-run-repair-preauthorization"
    >
      <input
        checked={checked}
        className="focus-ring mt-0.5"
        onChange={(event) =>
          onPreauthorizeRepairChange(event.currentTarget.checked)
        }
        type="checkbox"
      />
      <span>
        <span className="font-medium text-primary">
          Undo automatically if this misses the prediction above
        </span>
        <br />
        Optional and off by default. If this misses the prediction above, the
        edit is undone and the planner tries once more — the new attempt still
        comes back to you for review. Applies to this one proposal only and
        never carries over.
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
        <summary className="focus-ring min-h-11 cursor-pointer content-center text-[10px] leading-4 text-secondary">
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

export interface ProposalConfidenceChipProps {
  readonly confidence: ProposalConfidenceV1;
}

/**
 * AX11 — the confidence chip: the derived band plus its fixed reason copy,
 * rendered as one quiet advisory line above the step explanation.
 *
 * Advisory structurally and visually. The record carries `advisoryOnly: true`,
 * the copy is a guess by construction (see `proposalConfidence.ts`), and the
 * chip renders in the expectation notice's quiet secondary treatment on the
 * owner-decided salience rule for advisory verdicts: promoting an advisory
 * badge through visual hierarchy would grant it de facto authority. A `thin`
 * band therefore changes nothing about the Approve/Revise buttons — no
 * emphasis, no order, no default. No figure ever appears here; the reason
 * copy is pinned digit-free by test.
 */
export function ProposalConfidenceChip({
  confidence,
}: ProposalConfidenceChipProps) {
  return (
    <p
      className="mt-2 rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
      data-band={confidence.band}
      data-testid="agent-run-proposal-confidence"
    >
      <span className="font-medium text-primary">
        {PROPOSAL_CONFIDENCE_BAND_COPY_V1[confidence.band]}
      </span>{' '}
      —{' '}
      {confidence.reasons
        .map((reason) => PROPOSAL_CONFIDENCE_REASON_COPY_V1[reason])
        .join('; ')}
      . A guess from local evidence only; it approves nothing and blocks
      nothing.
    </p>
  );
}

export interface RunRefineCardProps {
  /** The operator's prior goal, verbatim. Absent → the card does not render. */
  readonly goal?: string | null;
  readonly ledger: AgentAcceptedMutationLedgerV1;
  /** Absent → the card does not render (the wiring is the workspace lane's). */
  readonly onRefine?: (seed: RunRefineSeedV1) => void;
}

/**
 * AX11 — the post-run Refine card: one button that emits a `RunRefineSeedV1`
 * draft payload through `onRefine`, beside a structured list of the kept
 * edits' exact bounded values.
 *
 * The card gates itself on everything the seed's honesty needs: an `onRefine`
 * consumer, the verbatim prior goal, and a non-empty, non-overflowed
 * accepted-mutation ledger (`buildRunRefineSeedV1` returns `null` otherwise —
 * the ledger is destroyed by the first deferred undo, and an overflowed
 * ledger must not pose as the run's kept values). Pressing Refine starts
 * nothing: it seeds a new goal DRAFT, and a fresh exact preview and consent
 * still follow, exactly as the continuation seed already promises.
 */
export function RunRefineCard({ goal, ledger, onRefine }: RunRefineCardProps) {
  if (!onRefine || goal == null) return null;
  const seed = buildRunRefineSeedV1(goal, ledger);
  if (!seed) return null;
  return (
    <section
      aria-label="Refine this run"
      className="mt-3 rounded border border-border bg-panel p-3"
      data-testid="agent-run-refine"
    >
      <h3 className="text-[13px] font-medium text-primary">Refine This Run</h3>
      <p className="mt-1 text-[12px] leading-5 text-secondary">
        Draft a follow-up that carries your previous goal word for word, with
        the kept edits&rsquo; exact values listed beside it — say what should
        change instead of retyping what already worked. This only seeds a new
        goal draft: a follow-up is a new run with a fresh budget, and you will
        review a new exact preview and consent again before anything changes.
      </p>
      {seed.kept.length > 0 ? (
        <ul
          aria-label="Kept edits and their exact values"
          className="mt-2 space-y-1"
        >
          {seed.kept.map((kept, index) => (
            <li
              className="rounded border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-secondary"
              key={`${kept.tool}-${index}`}
            >
              <span className="font-medium text-primary">{kept.label}</span>
              {kept.values.length > 0
                ? ' · ' +
                  kept.values
                    .map((value) => `${value.label} ${value.value}`)
                    .join(' · ')
                : null}
            </li>
          ))}
        </ul>
      ) : null}
      <button
        className="focus-ring mt-3 min-h-11 w-full rounded border border-border bg-panel px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onRefine(seed)}
        type="button"
      >
        Refine This Run…
      </button>
    </section>
  );
}
