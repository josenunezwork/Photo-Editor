import { lazy, type MutableRefObject } from 'react';
import { Keyboard } from 'lucide-react';

import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { agentRunNarrationBudgetPressureFromBurndownV1 } from '@/lib/automation/agent/run/agentRunNarration';
import type { AgentOutcomeEvaluationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';
import { projectAgentRunBurndown } from '@/lib/automation/agent/run/agentRunBurndown';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

import type {
  AgentRepairOfferV1,
  PendingPlanReview,
} from '@/ui/automation/agentRun/AgentRunWorkspace';
import { AgentRunDeferredSurface } from './AgentRunDeferredSurface';
import { RunNarrationLiveRegion } from './RunNarrationLiveRegion';
import type {
  AgentRunStage,
  DeferredMilestoneResult,
  PendingProposalReview,
} from '@/ui/automation/agentRun/workspace/types';
import type { AgentRunKeyboardV1 } from '@/ui/automation/agentRun/hooks/useAgentRunKeyboard';
import {
  AGENT_RUN_SHORTCUTS_BUTTON_COPY,
  AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

const AgentRunShortcutsDialog = lazy(async () => ({
  default: (await import('./AgentRunShortcutsDialog')).AgentRunShortcutsDialog,
}));

interface AgentRunAuxiliaryRegionsProps {
  readonly activeRunBudget: Readonly<AgentRunBudgetV1>;
  readonly activeRunSource: AgentRunSourceV1;
  readonly availableContinuationSeed: AgentRunContinuationSeedV1 | null;
  readonly budgetMeterVisible: boolean;
  readonly controllerRef: MutableRefObject<AbortController | null>;
  readonly deferredResults: readonly DeferredMilestoneResult[];
  readonly keyboard: AgentRunKeyboardV1;
  readonly pendingPlanReview: PendingPlanReview | null;
  readonly pendingProposalReview: PendingProposalReview | null;
  readonly repairOffer: AgentRepairOfferV1 | null;
  readonly resultVerdict: AgentOutcomeEvaluationV1 | null;
  readonly stage: AgentRunStage;
  readonly telemetryLive: AgentRunTelemetryLiveViewV1 | null;
}

export function AgentRunAuxiliaryRegions({
  activeRunBudget,
  activeRunSource,
  availableContinuationSeed,
  budgetMeterVisible,
  controllerRef,
  deferredResults,
  keyboard,
  pendingPlanReview,
  pendingProposalReview,
  repairOffer,
  resultVerdict,
  stage,
  telemetryLive,
}: AgentRunAuxiliaryRegionsProps) {
  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-expanded={keyboard.shortcutsOpen}
        aria-label={AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY}
        className="focus-ring mt-2 inline-flex min-h-11 items-center gap-2 rounded border border-border bg-panel px-3 text-[12px] leading-5 text-secondary hover:bg-hover hover:text-primary"
        onClick={() => keyboard.setShortcutsOpen(true)}
        type="button"
      >
        <Keyboard aria-hidden="true" className="h-4 w-4" />
        {AGENT_RUN_SHORTCUTS_BUTTON_COPY}
      </button>
      {/* IMP15 lane H */}
      {keyboard.shortcutsOpen ? (
        <AgentRunDeferredSurface>
          <AgentRunShortcutsDialog
            // The sheet's rows come from the same gate predicate the resolver
            // enforces, so the cheat sheet cannot claim a chord the keystroke
            // would refuse.
            groups={keyboard.shortcutGroups}
            onOpenChange={keyboard.setShortcutsOpen}
            open={keyboard.shortcutsOpen}
            platform={keyboard.platform}
          />
        </AgentRunDeferredSurface>
      ) : null}
      {/*
        Every predicate here is copied verbatim from the corresponding card's
        own mount condition, so the narration channel and the visible card can
        never disagree about whether the run is waiting on the operator. Three
        of these gates only ever arrive at a terminal stage, which is exactly
        why they used to be announced by nothing at all.
      */}
      <RunNarrationLiveRegion
        budgetPressure={
          budgetMeterVisible && telemetryLive
            ? agentRunNarrationBudgetPressureFromBurndownV1(
                projectAgentRunBurndown(telemetryLive, activeRunBudget).pressure,
              )
            : null
        }
        continuation={
          availableContinuationSeed
            ? availableContinuationSeed.outcomeCode === 'budget-exhausted'
              ? 'budget-exhausted'
              : 'input-needed'
            : null
        }
        milestoneReviewPending={
          deferredResults.length > 0 && !controllerRef.current
        }
        planReviewPending={pendingPlanReview !== null}
        proposalPending={pendingProposalReview !== null}
        repairOfferPending={Boolean(repairOffer) && !controllerRef.current}
        runSource={activeRunSource}
        stage={stage}
        verdict={resultVerdict?.verdict ?? null}
      />
    </>
  );
}
