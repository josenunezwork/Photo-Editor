import { useEffect, useId, useRef } from "react";

import { projectAgentConversationV1, type AgentConversationInputV1 } from "@/lib/automation/agent/agentConversation";

export interface AgentConversationThreadActions {
  readonly onApprove?: () => void;
  readonly onRevise?: () => void;
  readonly onStop?: () => void;
  readonly onKeepResult?: () => void;
  readonly onRevert?: () => void;
  readonly onUndo?: () => void;
  readonly onContinueFreshSegment?: () => void;
}
export interface AgentConversationThreadProps extends AgentConversationThreadActions { readonly conversation: AgentConversationInputV1; readonly focusInitialAction?: boolean; }

/** A responsive transcript of local, reviewable facts; no provider transcript enters this component. */
export function AgentConversationThread({ conversation, focusInitialAction = false, onApprove, onRevise, onStop, onKeepResult, onRevert, onUndo, onContinueFreshSegment }: AgentConversationThreadProps) {
  const titleId = useId();
  const approveRef = useRef<HTMLButtonElement | null>(null);
  const view = projectAgentConversationV1(conversation);
  useEffect(() => {
    if (focusInitialAction) approveRef.current?.focus({ preventScroll: true });
  }, [focusInitialAction]);
  return <section aria-labelledby={titleId} className="min-w-0 overflow-hidden rounded border border-border bg-panel p-3">
    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
      <h3 className="text-[13px] font-medium text-primary" id={titleId}>Agent Run Conversation</h3>
      <p className="text-[11px] text-secondary" role="status">{view.phaseLabel}</p>
    </div>
    <article className="mt-3 min-w-0 rounded border border-border bg-input p-3"><p className="text-[10px] font-medium uppercase tracking-wide text-muted">Your goal</p><p className="mt-1 break-words text-[12px] leading-5 text-primary">{view.goal}</p></article>
    {view.needsFreshReview ? <p className="mt-3 rounded border border-yellow-400/35 bg-yellow-400/10 p-2 text-[11px] leading-4 text-yellow-100">This durable or interrupted state is informational only. It cannot resume edit authority. Start a fresh reviewed segment to continue.</p> : null}
    {view.steps.length ? <ol className="mt-3 space-y-2" aria-label="Proposed local steps">{view.steps.map((step, index) => <li className="min-w-0 rounded border border-border bg-panel-raised p-3" key={`${step.title}-${index}`}><p className="text-[12px] font-medium text-primary">{index + 1}. {step.title}</p><p className="mt-1 text-[11px] leading-4 text-secondary">Predicted effect: {step.predictedEffect}</p><p className="mt-1 text-[11px] leading-4 text-muted">{step.reviewReason}</p></li>)}</ol> : null}
    {view.milestone ? <section aria-label={view.milestone.title} className="mt-3 rounded border border-border p-3"><p className="text-[12px] font-medium text-primary">{view.milestone.title}</p><div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">{view.milestone.before ? <img alt={view.milestone.before.alt} className="aspect-video w-full rounded border border-border object-contain" src={view.milestone.before.dataUrl} /> : null}{view.milestone.after ? <img alt={view.milestone.after.alt} className="aspect-video w-full rounded border border-border object-contain" src={view.milestone.after.dataUrl} /> : null}</div></section> : null}
    {view.receipt ? <p className="mt-3 rounded border border-border bg-input p-2 text-[11px] text-secondary" role="status">{view.receipt.summary}</p> : null}
    {view.capabilityGap ? <p className="mt-3 rounded border border-yellow-400/35 bg-yellow-400/10 p-2 text-[11px] leading-4 text-yellow-100">{view.capabilityGap}</p> : null}
    {view.lintHints.length ? <aside aria-label="Plan repair hints" className="mt-3 rounded border border-border bg-input p-2 text-[11px] leading-4 text-muted"><p className="font-medium text-secondary">Plan repair hints</p><ul className="mt-1 list-disc space-y-1 pl-4">{view.lintHints.map((hint) => <li key={hint}>{hint}</li>)}</ul><p className="mt-2">These hints are advisory. They never change the plan or start an edit.</p></aside> : null}
    <div className="mt-3 flex flex-wrap gap-2">{view.actions.approve && onApprove ? <button className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover" onClick={onApprove} ref={approveRef} type="button">Approve</button> : null}{view.actions.revise && onRevise ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onRevise} type="button">Revise</button> : null}{view.actions.stop && onStop ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onStop} type="button">Stop</button> : null}{view.actions.keepResult && onKeepResult ? <button className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover" onClick={onKeepResult} type="button">Keep Result</button> : null}{view.actions.revert && onRevert ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onRevert} type="button">Revert</button> : null}{view.actions.undo && view.receipt?.undoAvailable && onUndo ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onUndo} type="button">Undo</button> : null}{view.actions.continueFreshSegment && onContinueFreshSegment ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover" onClick={onContinueFreshSegment} type="button">Continue Fresh Segment</button> : null}</div>
  </section>;
}
