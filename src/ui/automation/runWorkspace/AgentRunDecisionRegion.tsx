import {
  lazy,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';

import type { AgentConversationInputV1 } from '@/lib/automation/agent/agentConversation';
import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/agentOperationAllowlist';
import type { AgentOutcomeEvaluationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';
import {
  MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
  type AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/agentRepairLoop';
import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/agentRunProcedureRecorder';
import {
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
  type AgentRunRollbackRefusalCodeV1,
} from '@/lib/automation/agent/agentRunRollback';
import type { AgentTrustModeV1 } from '@/lib/automation/agent/agentTrustPolicy';
import type { LibraryProject } from '@/lib/library/types';

import type {
  AgentRepairOfferV1,
  AgentRunFocusTarget,
  PendingPlanReview,
  ProposalOptionComparison,
} from '../AgentRunWorkspace';
import type { AgentSelectRectAdvisoryBindingV2 } from '../agentSelectRectAdvisoryBinding';
import { AgentRepairOfferCard } from './AgentRepairOfferCard';
import { AgentRunDeferredSurface } from './AgentRunDeferredSurface';
import {
  AgentPlanningExampleOptIn,
  LocalRegionReviewCaptureControls,
  LocalRegionReviewIntroduction,
  ProposalExpectationNotice,
  ProposalReviewDetailsBody,
  RevertedAttemptShortfall,
} from './AgentRunDecisionPresentation';
import { AgentRunRegion } from './AgentRunRegion';
import { OutcomeVerdictBadge } from './OutcomeVerdictBadge';
import { PlanReviewCard } from './PlanReviewCard';
import { ProposalOutcomeMemoryNote } from './ProposalOutcomeMemoryNote';
import type { ProposalOutcomeMemoryPresentationV1 } from './outcomeProjection';
import type { AvailableRunRollbackPlan } from './RunRollbackControl';
import type { RunCheckpointOfferV1 } from './RunCheckpointList';
import type { RunRollbackWorkspaceContext } from './runRollback';
import { StepExplanationCard } from './StepExplanationCard';
import { statusMessage } from './copy';
import type { FocusHandoffs } from './focusHandoff';
import type {
  AgentRunStage,
  DeferredMilestoneResult,
  PendingProposalReview,
  ProposalDecision,
  ResultDiffPresentation,
} from './types';
import type { ProposalStrengthVariantEntryV1 } from '@/app/proposalPreviewCoordinator';

const AgentConversationThread = lazy(async () => ({
  default: (await import('../AgentConversationThread')).AgentConversationThread,
}));
const DeferredMilestoneReview = lazy(async () => ({
  default: (await import('./DeferredMilestoneReview')).DeferredMilestoneReview,
}));
const ProposalPreviewControls = lazy(async () => ({
  default: (await import('./ProposalPreviewControls')).ProposalPreviewControls,
}));
const ProposalOptionsSheet = lazy(async () => ({
  default: (await import('./ProposalPreviewControls')).ProposalOptionsSheet,
}));
const RunRollbackControl = lazy(async () => ({
  default: (await import('./RunRollbackControl')).RunRollbackControl,
}));
const RunCheckpointList = lazy(async () => ({
  default: (await import('./RunCheckpointList')).RunCheckpointList,
}));
const SaveRunAsProcedure = lazy(async () => ({
  default: (await import('./SaveRunAsProcedure')).SaveRunAsProcedure,
}));
const ApplyRunToProject = lazy(async () => ({
  default: (await import('./ApplyRunToProject')).ApplyRunToProject,
}));

interface AgentRunDecisionRegionProps {
  readonly acceptRepairOffer: () => void;
  readonly acceptedMutationLedger: AgentAcceptedMutationLedgerV1;
  readonly activeRunSource: AgentRunSourceV1;
  readonly addCurrentToProjectAndOpen: (
    projectId: string | null,
  ) => Promise<void>;
  readonly allowlistStateRef: MutableRefObject<AgentOperationAllowlistStateV1 | null>;
  readonly compareProposalOptions: () => Promise<void>;
  readonly controllerRef: MutableRefObject<AbortController | null>;
  readonly declineRepairOffer: () => void;
  readonly deferredResults: readonly DeferredMilestoneResult[];
  readonly discardProposalOptions: () => void;
  readonly feedbackNotice: string | null;
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly handoffBusy: boolean;
  readonly handoffProjectId: string;
  readonly hasRunReceipt: boolean;
  readonly keepDeferredResult: (card: DeferredMilestoneResult) => void;
  readonly keepReviewedResult: () => Promise<void>;
  readonly libraryProjects: LibraryProject[];
  readonly localReviewReason: string | null;
  readonly mutations: number;
  readonly onRewind: (
    plan: AvailableRunRollbackPlan,
    targetCheckpointIndex: number,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly onRollback: (
    plan: AvailableRunRollbackPlan,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly openAutomateProjectForMintedRecipe: (
    projectId: string | null,
  ) => Promise<void>;
  readonly openProcedureSetup: () => void;
  readonly pendingPlanReview: PendingPlanReview | null;
  readonly pendingPlanSharePreviewsRef: MutableRefObject<boolean>;
  readonly pendingProposalReview: PendingProposalReview | null;
  readonly planUnservedClausesRef: MutableRefObject<
    readonly { text: string; reason: string }[] | null
  >;
  readonly previewPendingProposal: () => Promise<void>;
  readonly proposalOptionComparison: ProposalOptionComparison | null;
  readonly proposalOutcomeMemory: ProposalOutcomeMemoryPresentationV1 | null;
  readonly proposalPreviewBusy: boolean;
  readonly proposalPreviewImage: Readonly<{
    dataUrl: string;
    width: number;
    height: number;
  }> | null;
  readonly proposalPreviewNotice: string | null;
  readonly rememberKeptResult: boolean;
  readonly renderedResultConversation: AgentConversationInputV1 | null;
  readonly renderedSelectRectAdvisory: AgentSelectRectAdvisoryBindingV2 | null;
  readonly rendererRecoveryRequired: boolean;
  readonly repairOffer: AgentRepairOfferV1 | null;
  readonly repairShortfall: readonly AgentRepairFailureContextEntryV1[];
  readonly resolvePendingPlanReview: (
    decision: 'approve' | 'decline',
  ) => void;
  readonly resolvePendingProposalReview: (
    decision: ProposalDecision,
  ) => void;
  readonly resultDiff: ResultDiffPresentation | null;
  readonly resultVerdict: AgentOutcomeEvaluationV1 | null;
  readonly rewindOffers: readonly RunCheckpointOfferV1[];
  readonly rewindRehydrationRefusal: AgentRunRollbackRefusalCodeV1 | null;
  readonly rollbackContext: RunRollbackWorkspaceContext | null;
  readonly rollbackPlan: AgentRunRollbackPlanV1;
  readonly runIdRef: MutableRefObject<string | null>;
  readonly selectStrengthVariant: (
    variant: ProposalStrengthVariantEntryV1,
  ) => void;
  readonly selectedProjectUsesCloudBackup: boolean;
  readonly setHandoffProjectId: (projectId: string) => void;
  readonly setPendingPlanReview: Dispatch<
    SetStateAction<PendingPlanReview | null>
  >;
  readonly setRememberKeptResult: (remember: boolean) => void;
  readonly showLocalRegionReview: boolean;
  readonly spatialGoal: boolean;
  readonly stage: AgentRunStage;
  readonly statusCode: string;
  readonly stopOrClear: () => void;
  readonly stopRequestedRef: MutableRefObject<boolean>;
  readonly submitOperatorFeedback: (text: string) => void;
  readonly terminalStage: boolean;
  readonly trustDialModeRef: MutableRefObject<AgentTrustModeV1>;
  readonly undoDeferredResult: (card: DeferredMilestoneResult) => void;
  readonly undoReviewedResult: () => void;
}

export function AgentRunDecisionRegion({
  acceptRepairOffer,
  acceptedMutationLedger,
  activeRunSource,
  addCurrentToProjectAndOpen,
  allowlistStateRef,
  compareProposalOptions,
  controllerRef,
  declineRepairOffer,
  deferredResults,
  discardProposalOptions,
  feedbackNotice,
  focus,
  handoffBusy,
  handoffProjectId,
  hasRunReceipt,
  keepDeferredResult,
  keepReviewedResult,
  libraryProjects,
  localReviewReason,
  mutations,
  onRewind,
  onRollback,
  openAutomateProjectForMintedRecipe,
  openProcedureSetup,
  pendingPlanReview,
  pendingPlanSharePreviewsRef,
  pendingProposalReview,
  planUnservedClausesRef,
  previewPendingProposal,
  proposalOptionComparison,
  proposalOutcomeMemory,
  proposalPreviewBusy,
  proposalPreviewImage,
  proposalPreviewNotice,
  rememberKeptResult,
  renderedResultConversation,
  renderedSelectRectAdvisory,
  rendererRecoveryRequired,
  repairOffer,
  repairShortfall,
  resolvePendingPlanReview,
  resolvePendingProposalReview,
  resultDiff,
  resultVerdict,
  rewindOffers,
  rewindRehydrationRefusal,
  rollbackContext,
  rollbackPlan,
  runIdRef,
  selectStrengthVariant,
  selectedProjectUsesCloudBackup,
  setHandoffProjectId,
  setPendingPlanReview,
  setRememberKeptResult,
  showLocalRegionReview,
  spatialGoal,
  stage,
  statusCode,
  stopOrClear,
  stopRequestedRef,
  submitOperatorFeedback,
  terminalStage,
  trustDialModeRef,
  undoDeferredResult,
  undoReviewedResult,
}: AgentRunDecisionRegionProps) {
  return (
    <AgentRunRegion
      region="decision"
      headingRef={focus.bind('decisionHeading')}
      summary="Every edit is reviewable and reversible from here."
    >
      {pendingPlanReview ? (
        <PlanReviewCard
          headingRef={focus.bind('planReviewHeading')}
          onApprove={() => resolvePendingPlanReview('approve')}
          onDecline={() => resolvePendingPlanReview('decline')}
          onSharePreviewsChange={(checked) => {
            pendingPlanSharePreviewsRef.current = checked;
            setPendingPlanReview((pending) =>
              pending
                ? Object.freeze({ ...pending, sharePreviews: checked })
                : null,
            );
          }}
          runSource={activeRunSource}
          sharePreviews={pendingPlanReview.sharePreviews}
          unservedClauses={pendingPlanReview.unservedClauses ?? undefined}
          view={pendingPlanReview.view}
        />
      ) : null}
      {pendingProposalReview ? (
        <>
          {pendingProposalReview.details ? (
            <section
              aria-label="Exact proposal review details"
              className="mt-2 rounded border border-accent bg-accent-surface p-3"
            >
              <h3
                className="focus-ring rounded text-[12px] font-medium text-primary"
                data-agent-run-sheet-focus-target="true"
                ref={focus.bind('proposalDetailsHeading')}
                tabIndex={-1}
              >
                {pendingProposalReview.details.title}
              </h3>
              <ProposalReviewDetailsBody
                details={pendingProposalReview.details}
              />
            </section>
          ) : null}
          <ProposalOutcomeMemoryNote presentation={proposalOutcomeMemory} />
          {pendingProposalReview.expectation ? (
            <ProposalExpectationNotice
              expectation={pendingProposalReview.expectation}
            />
          ) : null}
          {proposalOptionComparison ? (
            <AgentRunDeferredSurface>
              <ProposalOptionsSheet
                initialOptionRef={focus.bind('proposalOptionInitial')}
                key={proposalOptionComparison.generation}
                onDiscard={discardProposalOptions}
                onSelectVariant={selectStrengthVariant}
                planRelation={pendingProposalReview.planRelation}
                target={pendingProposalReview.details?.target ?? null}
                variants={proposalOptionComparison.set.variants}
              />
            </AgentRunDeferredSurface>
          ) : (
            <>
              {pendingProposalReview.previewRequest ? (
                <AgentRunDeferredSurface>
                  <ProposalPreviewControls
                    busy={proposalPreviewBusy}
                    compareOptionsRef={focus.bind('compareOptionsButton')}
                    image={proposalPreviewImage}
                    notice={proposalPreviewNotice}
                    onCompareOptions={compareProposalOptions}
                    onPreview={previewPendingProposal}
                  />
                </AgentRunDeferredSurface>
              ) : null}
              <StepExplanationCard
                allowlist={allowlistStateRef.current}
                documentId={pendingProposalReview.document.id}
                expectation={pendingProposalReview.expectation}
                proposal={pendingProposalReview.proposal}
                runId={runIdRef.current ?? ''}
                trustMode={trustDialModeRef.current}
              />
              {!proposalPreviewBusy ? (
                <AgentRunDeferredSurface>
                  <AgentConversationThread
                    conversation={pendingProposalReview.conversation}
                    feedbackFieldRef={focus.bind('feedbackField')}
                    feedbackNotice={feedbackNotice}
                    proposalActionId={pendingProposalReview.actionId}
                    onApprove={() =>
                      resolvePendingProposalReview('approve')
                    }
                    onRevise={() => resolvePendingProposalReview('revise')}
                    onSendFeedback={
                      activeRunSource === 'local-planner'
                        ? undefined
                        : submitOperatorFeedback
                    }
                    onStop={() => {
                      stopRequestedRef.current = true;
                      resolvePendingProposalReview('stop');
                      controllerRef.current?.abort();
                    }}
                  />
                </AgentRunDeferredSurface>
              ) : null}
            </>
          )}
        </>
      ) : null}
      {renderedResultConversation && !pendingProposalReview ? (
        <>
          <AgentRunDeferredSurface>
            <AgentConversationThread
              conversation={renderedResultConversation}
              milestoneDiff={resultDiff}
              onKeepResult={() => {
                void keepReviewedResult();
              }}
              onStop={stopOrClear}
              onUndo={undoReviewedResult}
            />
          </AgentRunDeferredSurface>
          {resultVerdict ? (
            <OutcomeVerdictBadge evaluation={resultVerdict} />
          ) : null}
        </>
      ) : null}
      {renderedResultConversation && !pendingProposalReview ? (
        <AgentPlanningExampleOptIn
          checked={rememberKeptResult}
          onCheckedChange={setRememberKeptResult}
        />
      ) : null}
      {deferredResults.length > 0 && !controllerRef.current ? (
        <AgentRunDeferredSurface>
          <DeferredMilestoneReview
            onKeep={keepDeferredResult}
            onUndo={undoDeferredResult}
            results={deferredResults}
          />
        </AgentRunDeferredSurface>
      ) : null}
      {repairOffer && !controllerRef.current ? (
        <AgentRepairOfferCard
          attemptsUsed={repairOffer.attemptsUsed}
          maxAttempts={MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET}
          onKeepReviewing={declineRepairOffer}
          onUndoAndRetry={acceptRepairOffer}
          shortfall={repairOffer.shortfall}
        />
      ) : null}
      {!repairOffer && repairShortfall.length > 0 ? (
        <RevertedAttemptShortfall shortfall={repairShortfall} />
      ) : null}
      {showLocalRegionReview ? (
        <section
          className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4"
          aria-labelledby="agent-run-local-review-title"
        >
          <LocalRegionReviewIntroduction
            spatialGoal={spatialGoal}
            suggestedRect={
              renderedSelectRectAdvisory?.proposal.rect ?? null
            }
          />
          {statusCode === 'local-review-project-add-failed' ||
          statusCode === 'local-review-handoff-failed' ? (
            <div
              className="mt-2 rounded border border-danger bg-danger-surface p-2 text-primary"
              ref={focus.bind('localRegionRecovery')}
              role="alert"
              tabIndex={-1}
            >
              {statusMessage(statusCode)} Review the selected project and
              current document, then try capturing the snapshot again.
            </div>
          ) : null}
          <LocalRegionReviewCaptureControls
            busy={handoffBusy}
            cloudBackupEnabled={selectedProjectUsesCloudBackup}
            onCaptureSelected={() =>
              void addCurrentToProjectAndOpen(handoffProjectId)
            }
            onCreateAndCapture={() => void addCurrentToProjectAndOpen(null)}
            onProjectChange={setHandoffProjectId}
            projects={libraryProjects}
            reason={localReviewReason}
            selectedProjectId={handoffProjectId}
          />
        </section>
      ) : null}
      {hasRunReceipt || rollbackContext !== null ? (
        <>
          <AgentRunDeferredSurface>
            <RunRollbackControl
              key={rollbackContext?.firstMutationActionId ?? 'no-proven-run'}
              onRollback={onRollback}
              plan={rollbackPlan}
            />
          </AgentRunDeferredSurface>
          <AgentRunDeferredSurface>
            <RunCheckpointList
              key={
                (rollbackContext?.firstMutationActionId ?? 'no-proven-run') +
                '-checkpoints'
              }
              offers={rewindOffers}
              onRewind={onRewind}
            />
          </AgentRunDeferredSurface>
        </>
      ) : null}
      {!hasRunReceipt &&
      rollbackContext === null &&
      rewindRehydrationRefusal !== null ? (
        <p
          className="mt-2 text-[10px] leading-4 text-muted"
          data-testid="agent-run-rewind-rehydration-refusal"
        >
          {'Rewind unavailable: ' +
            AGENT_RUN_ROLLBACK_REFUSAL_COPY[rewindRehydrationRefusal]}
        </p>
      ) : null}
      {terminalStage && hasRunReceipt && deferredResults.length === 0 ? (
        <AgentRunDeferredSurface>
          <SaveRunAsProcedure
            allowLocalSkillSave={
              stage === 'finished' &&
              (statusCode === 'agent-completed' ||
                statusCode === 'local-agent-completed') &&
              !rendererRecoveryRequired &&
              planUnservedClausesRef.current === null
            }
            ledger={acceptedMutationLedger}
            mutationsUsed={mutations}
            onOpenProcedureWorkspace={openProcedureSetup}
            visible
          />
        </AgentRunDeferredSurface>
      ) : null}
      {terminalStage && hasRunReceipt && deferredResults.length === 0 ? (
        <AgentRunDeferredSurface>
          <ApplyRunToProject
            busy={handoffBusy}
            ledger={acceptedMutationLedger}
            mutationsUsed={mutations}
            onOpenAutomateProject={openAutomateProjectForMintedRecipe}
            projects={libraryProjects}
            visible
          />
        </AgentRunDeferredSurface>
      ) : null}
    </AgentRunRegion>
  );
}
