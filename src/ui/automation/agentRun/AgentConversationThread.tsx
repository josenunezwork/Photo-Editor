import { useCallback, useEffect, useId, useRef } from 'react';

import { projectAgentConversationV1, type AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import { MAX_AGENT_OPERATOR_FEEDBACK_CHARS } from '@/lib/automation/agent/agentRunProtocol';

import { AgentDiffViewer, type AgentDiffViewerParameterDelta } from './AgentDiffViewer';
import { AgentSaysBlock } from '@/ui/automation/agentRun/workspace/AgentSaysBlock';
import type { ProposalFeedbackDraftBinding } from '@/ui/automation/agentRun/proposal/useProposalFeedbackDraft';
import { PROPOSAL_FEEDBACK_DRAFT_COPY } from '@/ui/automation/agentRun/proposal/proposalFeedbackDraftCopy';
import {
  AGENT_RESULT_EXAMPLE_SAVING_LABEL_COPY,
  agentRunProposalFeedbackDetailSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

/**
 * Optional local evidence for a before/after milestone: the revision-fenced
 * checkpoint heatmap raster plus validated scalar parameter deltas. Everything
 * here is locally derived data — never model-authored text.
 */
export interface AgentConversationMilestoneDiffV1 {
  readonly heatmapDataUrl: string | null;
  readonly parameterDeltas: readonly AgentDiffViewerParameterDelta[];
  readonly width: number | null;
  readonly height: number | null;
}

export interface AgentConversationThreadActions {
  readonly onApprove?: () => void;
  readonly onRevise?: () => void;
  readonly onStop?: () => void;
  readonly onKeepResult?: () => void;
  readonly onRevert?: () => void;
  readonly onUndo?: () => void;
  readonly onContinueFreshSegment?: () => void;
  /**
   * ADR 0009 steering without teardown. Present only on the proposal review
   * card; the host classifies the text through the closed operator-feedback
   * policy before anything can be serialized toward the provider.
   */
  readonly onSendFeedback?: (text: string) => void;
}
export interface AgentConversationThreadProps extends AgentConversationThreadActions {
  readonly conversation: AgentConversationInputV1;
  readonly feedbackDraft?: ProposalFeedbackDraftBinding | null;
  readonly resultSettlementBusy?: boolean;
  /** Local-only identity of the proposal whose Approve control is rendered. */
  readonly proposalActionId?: string;
  /**
   * Optional focus-registry binder for the reject-with-feedback field, so a
   * host can hand keyboard focus to it. Presentation only.
   */
  readonly feedbackFieldRef?: (node: HTMLTextAreaElement | null) => void;
  readonly focusInitialAction?: boolean;
  /** Enum-driven local rejection copy from the host's feedback policy check. */
  readonly feedbackNotice?: string | null;
  /** Recipient label from the host's retained run source; presentation only. */
  readonly feedbackRecipientLabel?: string;
  /**
   * Optional heatmap/caption evidence for a before-and-after milestone. Used
   * only when the milestone carries both images (the result-review two-up,
   * which then renders through the interactive AgentDiffViewer comparator).
   */
  readonly milestoneDiff?: AgentConversationMilestoneDiffV1 | null;
}

/** A responsive transcript of local, reviewable facts; no provider transcript enters this component. */
export function AgentConversationThread({ conversation, feedbackDraft = null, resultSettlementBusy = false, feedbackFieldRef, focusInitialAction = false, onApprove, onRevise, onStop, onKeepResult, onRevert, onUndo, onContinueFreshSegment, onSendFeedback, feedbackNotice = null, feedbackRecipientLabel, milestoneDiff = null, proposalActionId }: AgentConversationThreadProps) {
  const titleId = useId();
  const feedbackId = useId();
  const feedbackDetailId = `${feedbackId}-detail`;
  const feedbackChangedId = `${feedbackId}-changed`;
  const approveRef = useRef<HTMLButtonElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const bindFeedbackField = useCallback((node: HTMLTextAreaElement | null) => {
    fieldRef.current = node;
    feedbackFieldRef?.(node);
  }, [feedbackFieldRef]);
  const view = projectAgentConversationV1(conversation);
  useEffect(() => {
    if (focusInitialAction) approveRef.current?.focus({ preventScroll: true });
  }, [focusInitialAction]);
  return <section aria-labelledby={titleId} className="cq-inline min-w-0 overflow-hidden rounded border border-border bg-panel p-3">
    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
      <h3 className="text-[13px] font-medium text-primary" id={titleId}>Agent Run Conversation</h3>
      <p className="text-[11px] text-secondary" role="status">{view.phaseLabel}</p>
    </div>
    <article className="mt-3 min-w-0 rounded border border-border bg-input p-3"><p className="text-[10px] font-medium uppercase tracking-wide text-muted">Your goal</p><p className="mt-1 break-words text-[12px] leading-5 text-primary">{view.goal}</p></article>
    {view.agentSays ? <AgentSaysBlock className="mt-3" text={view.agentSays} /> : null}
    {view.needsFreshReview ? <p className="mt-3 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">This durable or interrupted state is informational only. It cannot resume edit authority. Start a fresh reviewed segment to continue.</p> : null}
    {view.steps.length ? <ol className="mt-3 space-y-2" aria-label="Proposed local steps">{view.steps.map((step, index) => <li className="min-w-0 rounded border border-border bg-panel-raised p-3" key={`${step.title}-${index}`}><p className="text-[12px] font-medium text-primary">{index + 1}. {step.title}</p><p className="mt-1 text-[11px] leading-4 text-secondary">Predicted effect: {step.predictedEffect}</p><p className="mt-1 text-[11px] leading-4 text-secondary" data-testid="agent-run-conversation-step-review-reason">{step.reviewReason}</p></li>)}</ol> : null}
    {view.milestone ? <section aria-label={view.milestone.title} className="mt-3 rounded border border-border p-3"><p className="text-[12px] font-medium text-primary">{view.milestone.title}</p>{view.milestone.before && view.milestone.after ? <div className="mt-2 min-w-0"><AgentDiffViewer afterDataUrl={view.milestone.after.dataUrl} beforeDataUrl={view.milestone.before.dataUrl} heatmapDataUrl={milestoneDiff?.heatmapDataUrl ?? null} parameterDeltas={milestoneDiff?.parameterDeltas} {...(typeof milestoneDiff?.width === 'number' && typeof milestoneDiff?.height === 'number' ? { height: milestoneDiff.height, width: milestoneDiff.width } : {})} /></div> : <div className="cq-grid-pair mt-2 grid min-w-0 gap-2">{view.milestone.before ? <img alt={view.milestone.before.alt} className="aspect-video w-full rounded border border-border object-contain" src={view.milestone.before.dataUrl} /> : null}{view.milestone.after ? <img alt={view.milestone.after.alt} className="aspect-video w-full rounded border border-border object-contain" src={view.milestone.after.dataUrl} /> : null}</div>}</section> : null}
    {view.receipt ? <p className="mt-3 rounded border border-border bg-input p-2 text-[11px] text-secondary" role="status">{view.receipt.summary}</p> : null}
    {view.capabilityGap ? <p className="mt-3 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">{view.capabilityGap}</p> : null}
    {view.lintHints.length ? <aside aria-label="Plan repair hints" className="mt-3 rounded border border-border bg-input p-2 text-[11px] leading-4 text-muted"><p className="font-medium text-secondary">Plan repair hints</p><ul className="mt-1 list-disc space-y-1 pl-4">{view.lintHints.map((hint) => <li key={hint}>{hint}</li>)}</ul><p className="mt-2">These hints are advisory. They never change the plan or start an edit.</p></aside> : null}
    <div className="mt-3 flex flex-wrap gap-2">{view.actions.approve && onApprove ? <button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover" data-agent-proposal-action-id={proposalActionId} onClick={onApprove} ref={approveRef} type="button">Approve</button> : null}{view.actions.revise && onRevise ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onRevise} type="button">Start Over</button> : null}{view.actions.stop && onStop ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onStop} type="button">Stop</button> : null}{view.actions.keepResult && onKeepResult ? <button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover" aria-busy={resultSettlementBusy} aria-disabled={resultSettlementBusy} onClick={resultSettlementBusy ? undefined : onKeepResult} type="button">{resultSettlementBusy ? AGENT_RESULT_EXAMPLE_SAVING_LABEL_COPY : 'Keep Result'}</button> : null}{view.actions.revert && onRevert ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onRevert} type="button">Revert</button> : null}{view.actions.undo && view.receipt?.undoAvailable && onUndo ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" aria-disabled={resultSettlementBusy} onClick={resultSettlementBusy ? undefined : onUndo} type="button">Undo</button> : null}{view.actions.continueFreshSegment && onContinueFreshSegment ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onContinueFreshSegment} type="button">Continue Fresh Segment</button> : null}</div>
    {view.actions.approve && onSendFeedback && feedbackDraft ? <div className="mt-3 rounded border border-border bg-input p-2">
      <label className="block text-[11px] font-medium text-primary" htmlFor={feedbackId}>Reject with feedback</label>
      <p className="mt-0.5 text-[10px] leading-4 text-muted" id={feedbackDetailId}>{agentRunProposalFeedbackDetailSentenceV1(feedbackRecipientLabel)}</p>
      {feedbackDraft.unreconciled ? <p className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary" id={feedbackChangedId} role="status">{PROPOSAL_FEEDBACK_DRAFT_COPY.changed}</p> : null}
      <textarea
        aria-describedby={feedbackDraft.unreconciled ? `${feedbackDetailId} ${feedbackChangedId}` : feedbackDetailId}
        className="focus-ring mt-1 h-16 w-full resize-none rounded border border-border bg-panel p-2 text-[12px] leading-4 text-primary outline-none placeholder:text-muted"
        id={feedbackId}
        key={feedbackDraft.fieldKey}
        maxLength={MAX_AGENT_OPERATOR_FEEDBACK_CHARS}
        onChange={(event) => feedbackDraft.onChange(event.currentTarget.value)}
        onCompositionStart={feedbackDraft.onCompositionStart}
        onCompositionEnd={(event) => feedbackDraft.onCompositionEnd(event.currentTarget.value)}
        placeholder="Describe what to change about this proposal"
        ref={bindFeedbackField}
        value={feedbackDraft.text}
      />
      <div className="mt-1 flex flex-wrap gap-2">
        {feedbackDraft.unreconciled ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45" disabled={feedbackDraft.composing} onClick={() => {
          if (feedbackDraft.onReuse()) fieldRef.current?.focus({ preventScroll: true });
        }} onKeyDown={(event) => { if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); }} type="button">{PROPOSAL_FEEDBACK_DRAFT_COPY.reuse}</button> : null}
        {feedbackDraft.text.length > 0 ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45" disabled={feedbackDraft.composing} onClick={() => {
          if (feedbackDraft.onClear()) fieldRef.current?.focus({ preventScroll: true });
        }} onKeyDown={(event) => { if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); }} type="button">{PROPOSAL_FEEDBACK_DRAFT_COPY.clear}</button> : null}
        <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45" disabled={!feedbackDraft.text.trim() || feedbackDraft.unreconciled || feedbackDraft.composing} onClick={() => {
          if (feedbackDraft.canSend(feedbackDraft.text)) onSendFeedback(feedbackDraft.text);
        }} onKeyDown={(event) => { if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); }} type="button">Send Feedback &amp; Continue</button>
      </div>
      {feedbackDraft.notice ? <p className="mt-1 text-[11px] leading-4 text-primary" role="status">{feedbackDraft.notice}</p> : null}
      {feedbackNotice ? <p className="mt-1 text-[11px] leading-4 text-primary" role="status">{feedbackNotice}</p> : null}
    </div> : null}
  </section>;
}
