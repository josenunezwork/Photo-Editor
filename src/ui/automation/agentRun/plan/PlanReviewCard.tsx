import type { RefObject } from 'react';

import { ListChecks } from 'lucide-react';

import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentRunPlanViewV1 } from '@/lib/automation/agent/run/agentRunPlan';
import { agentPlanEditSummaryV1, type AgentPlanEditV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import { humanizeAgentOutcomeMetric } from '@/ui/automation/agentRun/agentProposalHumanization';
import {
  AGENT_PLAN_MODE_COMPACT_DESCRIPTION_COPY,
  AGENT_PLAN_MODE_FULL_EXPLANATION_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_DETAIL_COPY,
  AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
  AGENT_PLAN_PREDICTION_NOTE_COPY,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_COPY,
  AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_DETAIL_COPY,
  AGENT_PLAN_STEP_PRESET_REFERENCE_COPY,
  AGENT_PLAN_STEP_RELEASED_VALUES_COPY,
  AGENT_PLAN_UNSERVED_SCOPE_COPY,
  agentPlanAllowanceSentenceV1,
  agentPlanApprovalAuthoritySentenceV1,
  agentPlanBudgetSentenceV1,
  agentPlanEditedScopeSentenceV1,
  agentPlanReviewTimingSentenceV1,
  agentPlanStepReleasedAtV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { PlanStepBoard } from './PlanStepBoard';

function predictionClause(
  prediction: AgentRunPlanViewV1['steps'][number]['predictions'][number],
): string {
  return `${humanizeAgentOutcomeMetric(prediction.metric)} ${
    prediction.direction === 'increase' ? 'increases' : 'decreases'
  }`;
}

/**
 * The ADR 0013 plan review card.
 *
 * A thin renderer over `agentRunPlanViewModelV1`'s frozen view-model. Every
 * string it shows is local enum copy or a capability-catalog label; the model's
 * `intent` narration never reaches it, because ADR 0009 gives narration exactly
 * one home — the labelled "Agent says" block — and this card is deliberately
 * not a second one. A plan carries no free text at all, so there is nothing
 * provider-authored here to render even by accident.
 *
 * **Approve** and **Decline** are the only gestures, and they are the only way
 * a plan is ever approved: nothing else in the harness may approve one.
 * Approving creates the exact plan-scoped allowance named on the card. It
 * grants no new tools or targets, but it can authorize more edits than the
 * ordinary four-edit segment because the operator reviewed every listed step
 * first. Every mutation still takes its checkpoint, its witness, and an exact
 * human review, either now or at the milestone.
 *
 * Accessibility: the card is a labelled `<section>` with an ordered list, the
 * heading takes focus when the card appears (bound by the workspace's focus
 * handoffs), and both controls meet the 44px target height used across the run
 * surface. Nothing here animates or auto-advances.
 */
export function PlanReviewCard({
  edit,
  headingRef,
  onApprove,
  onDecline,
  onEditChange = () => undefined,
  onSharePreviewsChange = () => undefined,
  releasedStrength = null,
  runSource = 'gemini',
  sharePreviews = false,
  unservedClauses,
  view,
}: {
  /**
   * AX26 — the operator's tighten-only plan edit, or undefined for today's
   * unedited behaviour. Undefined renders byte-identically to before this
   * lane: no per-step control mounts, and the summary sentence names the
   * proposed plan exactly as it always has. Supplying one is the workspace's
   * choice (`agentPlanEdit.ts` owns the algebra); this card only renders it
   * and reports gestures back through {@link onEditChange}.
   */
  readonly edit?: AgentPlanEditV1;
  readonly headingRef?: RefObject<HTMLHeadingElement> | ((node: HTMLHeadingElement | null) => void);
  readonly onApprove: () => void;
  readonly onDecline: () => void;
  /** AX26 — fires the next edit object; a no-op gesture may fire with an `Object.is`-identical edit. */
  readonly onEditChange?: (edit: AgentPlanEditV1) => void;
  readonly onSharePreviewsChange?: (checked: boolean) => void;
  /**
   * CR3c — one step's released strength, or null for today's unchanged card.
   *
   * Under the ADR 0034 second amendment the released values **supersede** the
   * shipped preset values as the statement of what will run, and the preset
   * values stay on the card as the labelled 100% reference. Display only: the
   * numbers that execute come from the one-use release token, and `Approve
   * Plan` is still the only control that approves anything here.
   */
  readonly releasedStrength?: Readonly<{
    stepIndex: number;
    values: readonly { name: string; value: string }[];
    percentText: string;
  }> | null;
  readonly runSource?: AgentRunSourceV1;
  /** Always starts false; this value is component-local and never persisted. */
  readonly sharePreviews?: boolean;
  /**
   * ADR 0024 partition remainder: the operator's own clauses this plan does NOT serve, with a
   * per-clause reason. Display-only — approving the plan approves only the listed steps, and the
   * card saying so is what keeps "partially done" from masquerading as "done".
   */
  readonly unservedClauses?: readonly { text: string; reason: string }[];
  readonly view: AgentRunPlanViewV1;
}) {
  // Identity when `edit` is omitted: every figure below reduces to the
  // unedited `view` numbers, so an unedited card is byte-identical to before
  // this lane existed.
  const editSummary = edit ? agentPlanEditSummaryV1(edit) : null;
  const editedStepCount = edit ? edit.keptStepCount : view.stepCount;
  const editedMutationStepCount = edit
    ? view.steps.filter((step) => step.index < edit.keptStepCount && step.mutates).length
    : view.mutationStepCount;
  return (
    /*
      IMP30 state mapping: this card is the canonical "waiting on the operator"
      surface, which is the one state that owns the accent border. The heading
      and the icon carry the same message, so the state is readable without
      distinguishing accent from any other token.

      The fill is `bg-panel-raised`, not the tinted `bg-accent` that used to be
      here: Tailwind 3 emits no rule at all for an opacity modifier on a bare
      `var(--token)` colour, so that class was silently doing nothing and the
      card simply inherited whatever sat behind it.
    */
    <section
      aria-label="Agent Run plan review"
      className="mt-2 rounded border border-accent bg-panel-raised p-3"
      data-testid="agent-run-plan-review"
    >
      <div className="flex items-start gap-2">
        <ListChecks
          aria-hidden="true"
          className="mt-1 h-4 w-4 shrink-0 text-accent-hover"
        />
        <div className="min-w-0 flex-1">
          <h3
            className="focus-ring scroll-mt-2 rounded text-[13px] font-medium text-primary"
            data-agent-run-sheet-focus-target="true"
            ref={headingRef}
            tabIndex={-1}
          >
            Review This Plan
          </h3>
          <p className="mt-1 text-[12px] leading-4 text-secondary">
            {agentPlanApprovalAuthoritySentenceV1(view.stepCount)}
          </p>
        </div>
      </div>
      {view.budget ? (
        <div
          className="mt-3 rounded border border-accent-muted bg-accent-surface px-2 py-2 text-[12px] leading-4 text-primary"
          data-agent-plan-authorized-edits={String(view.budget.mutationsRemaining)}
          data-testid="agent-run-plan-allowance"
        >
          <p className="font-medium">
            {agentPlanAllowanceSentenceV1(view.budget)}
          </p>
          <p className="mt-1 text-[11px] text-secondary">
            {agentPlanBudgetSentenceV1(view.budget)}
          </p>
        </div>
      ) : null}
      <h4
        className="mt-3 text-[12px] font-medium leading-4 text-primary"
        id="agent-run-plan-storyboard-heading"
      >
        What will change
      </h4>
      <ol
        aria-labelledby="agent-run-plan-storyboard-heading"
        className="mt-2 grid gap-1"
        data-agent-plan-step-count={String(editedStepCount)}
      >
        {view.steps.map((step) => (
          <li
            className="rounded border border-border bg-panel px-2 py-2 text-[12px] leading-4 text-secondary"
            data-agent-plan-step-class={step.operationClass ?? 'none'}
            data-agent-plan-step-mutates={step.mutates ? 'true' : 'false'}
            data-agent-plan-step-prediction={
              step.mutates
                ? runSource === 'local-planner' && step.predictions.length > 0
                  ? 'directional'
                  : 'checked-later'
                : 'read-only'
            }
            data-agent-plan-step-tool={step.tool}
            key={step.tool + ':' + step.targetKind + ':' + String(step.index)}
          >
            <span className="block font-medium text-primary">
              {String(step.index + 1)}. {step.toolLabel}{step.operationLabel ? ` · ${step.operationLabel}` : ''}
            </span>
            <span className="mt-1 block text-[11px] leading-4 text-muted">
              {step.targetLabel} · {step.effectLabel}
              {/*
                The operator approving the plan must see which steps change
                document state, not just the tests:
                `data-agent-plan-step-mutates` is invisible in the rendered
                card. Words, not colour alone — this surface's convention —
                so the marker is styled text.
              */}
              {step.mutates ? (
                <span className="font-medium text-secondary"> · changes the document</span>
              ) : (
                <span className="font-medium text-secondary">
                  {' '}· read only · no document change
                </span>
              )}
            </span>
            {/*
              ADR 0034: a preset-born step shows the shipped values the
              operator is approving — the label and every concrete value from
              the closed preset table. Local copy resolved harness-side; the
              model authored only the id, never a number. Rows wrap, so the
              block stays readable at any pane width.
            */}
            {step.preset ? (
              <span
                className="mt-1 block rounded border border-border bg-panel-raised px-2 py-1"
                data-agent-plan-step-released={
                  releasedStrength && releasedStrength.stepIndex === step.index ? 'true' : 'false'
                }
                data-testid="agent-run-plan-step-preset"
              >
                <span className="block text-[11px] font-medium leading-4 text-primary">
                  {step.preset.label}
                  <span className="font-normal text-secondary">
                    {releasedStrength && releasedStrength.stepIndex === step.index
                      ? AGENT_PLAN_STEP_RELEASED_VALUES_COPY
                      : ' — shipped preset values'}
                  </span>
                </span>
                <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  {(releasedStrength && releasedStrength.stepIndex === step.index
                    ? releasedStrength.values
                    : step.preset.values
                  ).map((row) => (
                    <span className="text-[11px] leading-4 text-secondary" key={row.name}>
                      {row.name}{' '}
                      <span className="font-medium text-primary">{row.value}</span>
                    </span>
                  ))}
                  {releasedStrength && releasedStrength.stepIndex === step.index ? (
                    <span className="text-[11px] leading-4 text-secondary">
                      <span className="font-medium text-primary">
                        {agentPlanStepReleasedAtV1(releasedStrength.percentText)}
                      </span>
                    </span>
                  ) : null}
                </span>
                {/*
                  The amendment keeps the shipped values visible as the labelled
                  100% reference, so the operator can see what they moved away
                  from. They no longer describe the act.
                */}
                {releasedStrength && releasedStrength.stepIndex === step.index ? (
                  <span
                    className="mt-0.5 block text-[11px] leading-4 text-secondary"
                    data-testid="agent-run-plan-step-preset-reference"
                  >
                    {AGENT_PLAN_STEP_PRESET_REFERENCE_COPY}
                    {step.preset.values.map((row) => ` · ${row.name} ${row.value}`).join('')}
                  </span>
                ) : null}
              </span>
            ) : null}
            {step.mutates ? (
              <span
                className="mt-1.5 block rounded border border-border bg-panel-raised px-2 py-1.5 text-[11px] leading-4 text-secondary"
                data-testid="agent-run-plan-step-prediction"
              >
                {runSource === 'local-planner' && step.predictions.length > 0 ? (
                  <>
                    <span className="font-medium text-primary">Agent predicts:</span>{' '}
                    {step.predictions.map(predictionClause).join(' · ')}
                  </>
                ) : (
                  AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY
                )}
              </span>
            ) : null}
            {edit ? (
              <PlanStepBoard
                edit={edit}
                index={step.index}
                mutates={step.mutates}
                onEditChange={onEditChange}
                stepCount={view.stepCount}
              />
            ) : null}
          </li>
        ))}
      </ol>
      <p
        className="mt-2 text-[11px] leading-4 text-secondary"
        data-testid="agent-run-plan-prediction-note"
      >
        {AGENT_PLAN_PREDICTION_NOTE_COPY}
      </p>
      <p className="mt-3 text-[12px] leading-4 text-secondary">
        {agentPlanReviewTimingSentenceV1(editedMutationStepCount)}
        {editSummary && editSummary.droppedCount > 0 ? (
          <>
            {' '}
            {agentPlanEditedScopeSentenceV1({
              droppedCount: editSummary.droppedCount,
              editedStepCount,
              proposedStepCount: view.stepCount,
            })}
          </>
        ) : null}
      </p>
      {unservedClauses !== undefined && unservedClauses.length > 0 ? (
        <div
          className="mt-3 rounded border border-border bg-panel p-2"
          data-testid="agent-run-plan-unserved"
        >
          <p className="text-[12px] font-medium leading-4 text-primary">
            Not included in this plan — these stay yours:
          </p>
          <ul className="mt-1 space-y-1">
            {unservedClauses.map((clause) => (
              <li className="text-[12px] leading-4 text-secondary" key={clause.text}>
                “{clause.text}”{' '}
                <span className="text-muted">
                  {clause.reason.startsWith('unsafe-term:')
                    ? '— needs you (' + clause.reason.slice('unsafe-term:'.length) + ' is a human step here)'
                    : clause.reason === 'ambiguous'
                      ? '— could mean more than one thing'
                      : '— not something the on-device planner knows yet'}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] leading-4 text-muted">
            {AGENT_PLAN_UNSERVED_SCOPE_COPY}
          </p>
        </div>
      ) : null}
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-panel p-2 text-[12px] leading-4 text-primary hover:bg-hover">
        <input
          checked={sharePreviews}
          className="focus-ring h-4 w-4 shrink-0 accent-accent"
          data-testid="agent-run-plan-preview-consent"
          onChange={(event) => onSharePreviewsChange(event.currentTarget.checked)}
          type="checkbox"
        />
        <span>
          {runSource === 'local-planner'
            ? AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY
            : AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_COPY}
          {/* ADR 0033: the standing grant names the same enumerated parts a
              per-generation consent names — one review, one shared preview. */}
          <span className="block text-[11px] leading-4 text-muted">
            {runSource === 'local-planner'
              ? AGENT_PLAN_LOCAL_PREVIEW_CONSENT_DETAIL_COPY
              : AGENT_PLAN_PROVIDER_PREVIEW_CONSENT_DETAIL_COPY}
          </span>
        </span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover motion-reduce:transition-none"
          onClick={onApprove}
          type="button"
        >
          Approve Plan
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover motion-reduce:transition-none"
          onClick={onDecline}
          type="button"
        >
          Decline Plan
        </button>
      </div>
    </section>
  );
}

/**
 * The Plan Mode arming control. It is an ordinary checkbox and it is chrome
 * only: arming grants nothing, starts nothing, and changes no policy. It asks
 * the planner to describe an ordinary first turn as a plan; shipped composite
 * goals can still offer their intrinsically multi-step plan while it is off,
 * and every plan remains inert until the separate approval card.
 *
 * The change handler re-checks `disabled` before reporting anything. The
 * attribute alone is a rendering hint: a change event can still reach a
 * disabled control through synthetic dispatch, and arming is a safety-relevant
 * gesture that must be impossible while the control is locked (mid-run), so the
 * guard is in the handler rather than only in the markup.
 */
export function PlanModeToggle({
  armed,
  disabled,
  disabledReason,
  onChange,
}: {
  readonly armed: boolean;
  readonly disabled: boolean;
  /** Sentence-case local reason, shown only while the control is inert. */
  readonly disabledReason?: string;
  readonly onChange: (next: boolean) => void;
}) {
  const compactDescriptionId = 'agent-run-plan-mode-description';
  const fullDescriptionId = 'agent-run-plan-mode-full-description';

  return (
    <div className="mt-2 rounded border border-border bg-panel">
      {/*
        Keep the unarmed choice compact: Plan Mode is an optional review-timing
        preference, not the next pipeline action. Its complete safety envelope
        remains one disclosure away and opens automatically once armed.
      */}
      <div className="flex min-h-11 items-center gap-2 rounded px-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:bg-active has-[:disabled]:opacity-55 motion-reduce:transition-none">
        <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 has-[:disabled]:cursor-not-allowed">
          <input
            aria-describedby={
              armed ? fullDescriptionId : compactDescriptionId
            }
            checked={armed}
            className="focus-ring h-4 w-4 shrink-0 accent-accent"
            data-testid="agent-run-plan-mode-toggle"
            disabled={disabled}
            onChange={(event) => {
              if (disabled) return;
              onChange(event.currentTarget.checked);
            }}
            type="checkbox"
          />
          <span className="text-[13px] font-medium">Plan Mode</span>
        </label>
        <span
          className="min-w-0 flex-1 text-[11px] leading-4 text-secondary"
          id={compactDescriptionId}
        >
          {disabledReason ??
            AGENT_PLAN_MODE_COMPACT_DESCRIPTION_COPY}
        </span>
      </div>
      {armed ? (
        <p
          className="border-t border-border px-2 py-2 text-[11px] leading-4 text-secondary"
          id={fullDescriptionId}
        >
          {AGENT_PLAN_MODE_FULL_EXPLANATION_COPY}
        </p>
      ) : disabledReason ? null : (
        <details className="border-t border-border px-2 py-1.5">
          <summary className="focus-ring min-h-11 cursor-pointer content-center text-[11px] leading-4 text-secondary hover:text-primary">
            How plan review works
          </summary>
          <p className="pb-1 text-[11px] leading-4 text-secondary">
            {AGENT_PLAN_MODE_FULL_EXPLANATION_COPY}
          </p>
        </details>
      )}
    </div>
  );
}
