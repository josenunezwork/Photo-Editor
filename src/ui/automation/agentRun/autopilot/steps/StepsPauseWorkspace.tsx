import type { AgentProcedureTerminalOutcomeProofV3 } from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';
import {
  ReviewedProcedureWorkspace,
  type ReviewedProcedureExecutionLease,
} from '@/ui/automation/reviewedProcedure/ReviewedProcedureWorkspace';

/**
 * OAS M3 (ADR 0088) — steps as input and output, not a tab.
 *
 * This is a HOST, not a runner. It renders `ReviewedProcedureWorkspace` — the
 * one import/admission shell, which dispatches by admitted version to the V1
 * runner, the in-file V2 workspace or `ReviewedProcedureWorkspaceV3` — with
 * the same props `ReviewedProcedureWorkspaceMount` passes it. There is no
 * second copy of the shell, no second copy of the V3 runner, and no second
 * minting site: the one-use activation is still minted by
 * `mintAgentProcedureReviewActivationV3` inside the runner's exact preview,
 * and the role candidate session and milestone permits are the unchanged
 * contracts of ADR 0006 and ADR 0007.
 *
 * What changes is only where a person reaches them. The tab mounts the shell
 * behind a `workspaceMode`/`authorityProfile` gate; this mounts the same shell
 * beside the Autopilot prompt (`phase: 'intake'`) and then in place inside the
 * paused run (`phase: 'paused'`), so pasting a step list, binding a role and
 * approving a span all happen in the one run rather than in a separate
 * destination. Both paths reach the same module —
 * `StepsPauseWorkspace.identity.test.ts` proves it by comparing the imported
 * component identities against the tab mount's, which is why "the runner was
 * forked" cannot become true silently.
 */
export interface StepsPauseWorkspaceProps {
  /** Synchronous cross-workspace exclusion; never defer this authority to React state. */
  readonly acquireExecutionLease: () => ReviewedProcedureExecutionLease | null;
  readonly executionAvailable: boolean;
  /** Observation only; the host declares the run's `proofRule` from it. */
  readonly onAdmissionChange?: (admitted: boolean) => void;
  /** Present only while a run is paused on its steps. */
  readonly onPauseCancelled?: () => void;
  /**
   * The runner's own terminal-outcome proof, observed. This host renders NO
   * control that could settle a run: a paused run ends as a success on this
   * signal alone, and on nothing a person can press here. Present only while a
   * run is paused on its steps, and forwarded to the shell only then.
   */
  readonly onTerminalOutcomeProof?: (
    proof: AgentProcedureTerminalOutcomeProofV3,
  ) => void;
  /** Beside the prompt before a run, in place inside a paused one. */
  readonly phase: 'intake' | 'paused';
}

const INTAKE_SENTENCE =
  'Paste or load a step list and this run reviews it locally instead of asking a model: every step, its arguments and its exact mutation count are shown before anything touches the document.';
const PAUSED_SENTENCE =
  'This run is paused on its steps. Bind each role to a layer, approve the schedule, and review each exact local preview. Nothing here contacts a model, and the run keeps its identity and its remaining budget.';

export function StepsPauseWorkspace({
  acquireExecutionLease,
  executionAvailable,
  onAdmissionChange,
  onPauseCancelled,
  onTerminalOutcomeProof,
  phase,
}: StepsPauseWorkspaceProps) {
  const paused = phase === 'paused';
  return (
    <section
      aria-labelledby="agent-run-steps-pause-heading"
      className="grid gap-3 rounded border border-border bg-panel p-3"
      data-testid="agent-run-steps-pause"
      id="agent-run-steps-pause"
    >
      <h3
        className="text-[13px] font-medium text-primary"
        id="agent-run-steps-pause-heading"
      >
        Steps
      </h3>
      <p className="text-[11px] leading-4 text-muted">
        {paused ? PAUSED_SENTENCE : INTAKE_SENTENCE}
      </p>
      <ReviewedProcedureWorkspace
        acquireExecutionLease={acquireExecutionLease}
        executionAvailable={executionAvailable}
        onAdmissionChange={onAdmissionChange}
        onTerminalOutcomeProof={paused ? onTerminalOutcomeProof : undefined}
      />
      {/*
        The ONLY control this host adds, and it cannot settle anything: it puts
        the run back where the intake found it. There is deliberately no finish
        button beside it — a run ends as a success only on the runner's own
        terminal proof, emitted after its final exact local review, because a
        person cannot truthfully report an outcome the runner did not observe
        (ADR 0087: seven terminal outcomes, none dressable as success). A V1 or
        V2 procedure emits no such proof, so those runs leave here by this
        control or by the person's own Stop.
      */}
      {paused && onPauseCancelled ? (
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
          onClick={onPauseCancelled}
          type="button"
        >
          Close Steps
        </button>
      ) : null}
    </section>
  );
}
