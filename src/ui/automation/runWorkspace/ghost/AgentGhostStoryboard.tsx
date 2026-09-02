import { useEffect, useMemo, useRef, useState } from 'react';

import {
  previewAgentGhostPlanV1,
  type AgentGhostPlanV1,
} from '@/lib/automation/agent/ghost/agentGhostPlan';
import {
  inspectAgentGhostStageOfferV1,
  stageAgentGhostPlanV1,
  type AgentGhostStageOutcomeV1,
} from '@/lib/automation/agent/ghost/agentGhostStage';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import { agentRunDocumentGeneration } from '@/automationRuntime/agentRunDocumentWitness';
import {
  PROPOSAL_PREVIEW_MAX_BYTES,
  PROPOSAL_PREVIEW_MAX_EDGE,
  PROPOSAL_PREVIEW_MIN_EDGE,
  previewImageDataUrl,
} from '@/automationRuntime/proposalPreviewCoordinator';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  humanizeAgentCode,
  humanizeAgentOutcomeMetric,
} from '@/ui/automation/agentRun/agentProposalHumanization';
import { proposalPreviewableRequest } from '@/ui/automation/runWorkspace/proposal/proposalReview';

type PlannedGhostV1 = Exclude<AgentGhostPlanV1, { kind: 'refused' }>;
type EditorDocument = ReturnType<typeof useEditorStore.getState>['document'];

type StoryboardOfferV1 =
  | Readonly<{ code: 'available' }>
  | Readonly<{ code: 'unavailable'; copy: string }>;

export interface AgentGhostStoryboardControllerV1 {
  readonly inspect: (plan: PlannedGhostV1) => StoryboardOfferV1;
  readonly plan: (goal: string) => Promise<AgentGhostPlanV1>;
  readonly stage: (
    plan: PlannedGhostV1,
    signal: AbortSignal,
  ) => Promise<AgentGhostStageOutcomeV1>;
}

export interface AgentGhostStoryboardProps {
  readonly canContinue: boolean;
  readonly controller?: AgentGhostStoryboardControllerV1;
  readonly goal: string;
  readonly onContinue: () => void;
  readonly readOnly: boolean;
}

function unavailableCopy(code: string): string {
  switch (code) {
    case 'slow-device':
      return 'Ghost preview is off on this device — the last one took too long.';
    case 'source-too-large':
      return 'Ghost preview is unavailable for documents over 24 megapixels.';
    case 'plan-too-long':
      return 'Ghost preview is unavailable because this plan is too long.';
    case 'document-missing':
      return 'Open or create a document to render a ghost preview.';
    default:
      return 'Ghost preview is unavailable because every edit must be locally previewable.';
  }
}

function stageFailureCopy(code: AgentGhostStageOutcomeV1['code']): string {
  switch (code) {
    case 'cancelled':
      return 'Ghost preview was cancelled.';
    case 'restore-mismatch':
      return 'Ghost preview stopped because the editor could not prove exact restoration.';
    case 'document-changed':
      return 'Ghost preview stopped because the document changed.';
    case 'step-not-applicable':
      return 'Ghost preview stopped because a planned edit no longer applies.';
    default:
      return 'Ghost preview is unavailable for this plan.';
  }
}

function hasInertAncestor(element: HTMLElement): boolean {
  return element.closest('[inert]') !== null;
}

function captureDocumentWitness(
  document: EditorDocument,
  publication: number,
) {
  const documentId = document?.id ?? 'none';
  const revision = document?.revision ?? -1;
  return {
    document,
    documentId,
    publication,
    revision,
  };
}

function restoreFocusAfterIsolation(
  preferred: HTMLElement | null,
  fallback: HTMLElement | null,
): void {
  let frame = 0;
  const inspect = () => {
    window.requestAnimationFrame(() => {
      const target = preferred?.isConnected ? preferred : fallback;
      if (
        target &&
        !target.hasAttribute('disabled') &&
        !hasInertAncestor(target)
      ) {
        target.focus();
        if (document.activeElement === target) return;
      }
      frame += 1;
      if (frame < 60) inspect();
    });
  };
  inspect();
}

function planRows(plan: PlannedGhostV1) {
  if (plan.kind === 'storyboard')
    return plan.steps.map((step, index) => ({
      key: `${step.tool}:${step.targetKind}:${String(index)}`,
      label: humanizeAgentCode(step.operation ?? step.tool),
      predictions: plan.predictions[index] ?? [],
      target: humanizeAgentCode(step.targetKind),
      tool: humanizeAgentCode(step.tool),
    }));
  const proposal = plan.proposal;
  return [
    {
      key: proposal.kind,
      label:
        proposal.kind === 'tool-call'
          ? humanizeAgentCode(proposal.tool)
          : humanizeAgentCode(proposal.kind),
      predictions: [],
      target: 'current document',
      tool: proposal.kind === 'tool-call' ? humanizeAgentCode(proposal.tool) : '',
    },
  ];
}

function createDefaultController(
  readActions: () => ReturnType<typeof useCanvasActions>,
): AgentGhostStoryboardControllerV1 {
  const mapProposal = (
    step: PlannedGhostV1['stagingProposals'][number],
    document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
  ) => proposalPreviewableRequest(step.proposal, document);

  return {
    inspect: (plan) => {
      const document = useEditorStore.getState().document;
      const offer = inspectAgentGhostStageOfferV1(
        document,
        plan.stagingProposals,
      );
      if (offer.code !== 'available')
        return { code: 'unavailable', copy: unavailableCopy(offer.code) };
      if (
        !document ||
        plan.stagingProposals.some(
          (step) => mapProposal(step, document) === null,
        )
      )
        return {
          code: 'unavailable',
          copy: unavailableCopy('plan-not-fully-previewable'),
        };
      return { code: 'available' };
    },
    plan: async (goal) => {
      const status = window.gimpshopAutomation?.getStatus();
      if (!status) throw new Error('automation status unavailable');
      return previewAgentGhostPlanV1({
        budget: AGENT_RUN_OPERATIONAL_BUDGET,
        goal,
        status,
      });
    },
    stage: async (plan, signal) => {
      const actions = readActions();
      if (!actions) return { code: 'branch-unavailable' };
      return stageAgentGhostPlanV1(
        {
          actions,
          readGeneration: () => {
            const document = useEditorStore.getState().document;
            return document ? agentRunDocumentGeneration(document) : -1;
          },
        },
        plan.stagingProposals,
        {
          captureLimits: {
            maxBytes: PROPOSAL_PREVIEW_MAX_BYTES,
            maxEdge: PROPOSAL_PREVIEW_MAX_EDGE,
            minEdge: PROPOSAL_PREVIEW_MIN_EDGE,
          },
          handoff: plan,
          mapProposal,
          signal,
        },
      );
    },
  };
}

/**
 * Quiet, local-only preview of the shipped deterministic planner's first turn.
 * It never grants plan authority; continuing routes through GoalComposer's
 * existing primary action and approval remains on the ordinary plan card.
 */
export function AgentGhostStoryboard({
  canContinue,
  controller,
  goal,
  onContinue,
  readOnly,
}: AgentGhostStoryboardProps) {
  const actions = useCanvasActions();
  const liveDocument = useEditorStore((state) => state.document);
  const isolationActive = useEditorStore(
    (state) => state.automationDocumentIsolationActive,
  );
  const stableDocumentWitness = useRef({
    document: null as EditorDocument,
    documentId: 'none',
    publication: 0,
    revision: -1,
  });
  if (
    !isolationActive &&
    (stableDocumentWitness.current.document !== liveDocument ||
      stableDocumentWitness.current.documentId !== (liveDocument?.id ?? 'none') ||
      stableDocumentWitness.current.revision !== (liveDocument?.revision ?? -1))
  )
    stableDocumentWitness.current = captureDocumentWitness(
      liveDocument,
      stableDocumentWitness.current.publication + 1,
    );
  const sourceWitness = stableDocumentWitness.current;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const defaultController = useMemo(
    () => createDefaultController(() => actionsRef.current),
    [],
  );
  const activeController = controller ?? defaultController;
  const generation = useRef(0);
  const stageAbort = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stageButtonRef = useRef<HTMLButtonElement>(null);
  const [plan, setPlan] = useState<AgentGhostPlanV1 | null>(null);
  const [planUnavailable, setPlanUnavailable] = useState(false);
  const [staging, setStaging] = useState(false);
  const [stageOutcome, setStageOutcome] =
    useState<AgentGhostStageOutcomeV1 | null>(null);

  useEffect(() => {
    const expectedGeneration = ++generation.current;
    stageAbort.current?.abort();
    setPlan(null);
    setPlanUnavailable(false);
    setStageOutcome(null);
    setStaging(false);
    if (goal.trim().length === 0) return undefined;
    void activeController
      .plan(goal)
      .then((next) => {
        if (generation.current === expectedGeneration) setPlan(next);
      })
      .catch(() => {
        if (generation.current === expectedGeneration) setPlanUnavailable(true);
      });
    return () => {
      if (generation.current === expectedGeneration) generation.current += 1;
    };
  }, [activeController, goal, sourceWitness]);

  useEffect(
    () => () => {
      stageAbort.current?.abort();
    },
    [],
  );

  if (!plan && !planUnavailable) return null;

  const planned = plan?.kind === 'refused' ? null : plan;
  const offer = planned ? activeController.inspect(planned) : null;
  const rows = planned ? planRows(planned) : [];
  const preview =
    stageOutcome?.code === 'previewed'
      ? previewImageDataUrl(stageOutcome.preview)
      : null;

  const renderGhost = async () => {
    if (!planned || offer?.code !== 'available' || staging) return;
    const expectedGeneration = generation.current;
    const controller = new AbortController();
    stageAbort.current?.abort();
    stageAbort.current = controller;
    const focusTarget = stageButtonRef.current;
    setStaging(true);
    setStageOutcome(null);
    let outcome: AgentGhostStageOutcomeV1;
    try {
      outcome = await activeController.stage(planned, controller.signal);
    } catch {
      outcome = { code: 'capture-unavailable' };
    }
    if (generation.current === expectedGeneration) {
      setStageOutcome(outcome);
      setStaging(false);
      restoreFocusAfterIsolation(focusTarget, headingRef.current);
    }
  };

  return (
    <section
      aria-labelledby="agent-ghost-storyboard-heading"
      className="rounded border border-border bg-panel px-2 py-2 text-[12px] leading-4"
      data-testid="agent-ghost-storyboard"
    >
      <h3
        className="focus-ring rounded text-[13px] font-medium text-primary"
        id="agent-ghost-storyboard-heading"
        ref={headingRef}
        tabIndex={-1}
      >
        On-device preview
      </h3>
      <p className="mt-1 text-secondary">
        This ran on your device and sent nothing.
      </p>
      {planUnavailable ? (
        <p className="mt-2 text-secondary">
          The on-device preview is unavailable until the editor status is ready.
        </p>
      ) : null}
      {plan?.kind === 'refused' ? (
        <div className="mt-2">
          <p className="text-primary">{plan.copy}</p>
          <p className="mt-1 text-secondary">
            The on-device planner has no fixed recipe for this. A provider run
            may still handle it.
          </p>
        </div>
      ) : null}
      {planned ? (
        <>
          <ol className="mt-2 grid gap-1" data-testid="agent-ghost-steps">
            {rows.map((row, index) => (
              <li
                className="rounded border border-border bg-input px-2 py-2 text-secondary"
                key={row.key}
              >
                <span className="block font-medium text-primary">
                  {String(index + 1)}. {row.label}
                </span>
                <span className="mt-1 block text-[11px] text-muted">
                  {row.target}
                  {row.tool && row.tool !== row.label ? ` · ${row.tool}` : ''}
                </span>
                {row.predictions.length > 0 ? (
                  <ul className="mt-1 text-[11px] text-secondary">
                    {row.predictions.map((prediction) => (
                      <li key={prediction.metric}>
                        Expected: {humanizeAgentOutcomeMetric(prediction.metric)}{' '}
                        {prediction.sign === 1 ? 'increases' : 'decreases'}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
          {planned.kind === 'storyboard' &&
          planned.unservedClauses.length > 0 ? (
            <div className="mt-2 text-secondary">
              <p className="font-medium text-primary">Not covered</p>
              <ul className="mt-1 grid gap-1">
                {planned.unservedClauses.map((clause) => (
                  <li key={`${clause.reason}:${clause.text}`}>
                    “{clause.text}” · {humanizeAgentCode(clause.reason)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {preview && stageOutcome?.code === 'previewed' ? (
            <figure className="mt-2 rounded border border-border bg-input p-2">
              <img
                alt="Uncommitted ghost preview of the complete local plan"
                className="max-h-48 w-full rounded object-contain"
                height={stageOutcome.preview.height}
                src={preview}
                width={stageOutcome.preview.width}
              />
              <figcaption
                className="mt-1 text-[11px] text-secondary"
                role="status"
              >
                Uncommitted preview · document and undo history unchanged ·
                source revision{' '}
                {stageOutcome.sourceRevision}
              </figcaption>
            </figure>
          ) : null}
          {stageOutcome && stageOutcome.code !== 'previewed' ? (
            <p className="mt-2 text-secondary" role="status">
              {stageFailureCopy(stageOutcome.code)}
            </p>
          ) : null}
          {offer?.code === 'available' ? (
            <button
              className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
              disabled={readOnly || staging}
              onClick={() => void renderGhost()}
              ref={stageButtonRef}
              type="button"
            >
              {staging ? 'Rendering ghost preview…' : 'Ghost preview'}
            </button>
          ) : offer ? (
            <p className="mt-2 text-secondary" role="status">
              {offer.copy}
            </p>
          ) : null}
          <button
            className="focus-ring mt-2 min-h-11 w-full rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
            disabled={!canContinue || readOnly}
            onClick={onContinue}
            type="button"
          >
            Continue with Exact Preview
          </button>
          <p className="mt-2 text-[11px] text-secondary">
            Approving still happens on the plan card after you continue.
          </p>
        </>
      ) : null}
    </section>
  );
}
