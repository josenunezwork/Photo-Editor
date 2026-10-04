import { useCallback, useEffect, useRef, useState } from 'react';

import { MAX_AGENT_OPERATOR_FEEDBACK_CHARS } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunFocusTarget, ProposalFeedbackReviewIdentity } from '@/ui/automation/agentRun/workspace/types';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

import { PROPOSAL_FEEDBACK_DRAFT_COPY } from './proposalFeedbackDraftCopy';

interface ProposalFeedbackDraft extends ProposalFeedbackReviewIdentity {
  readonly fieldKey: number;
  readonly text: string;
  readonly unreconciled: boolean;
  readonly composing: boolean;
  readonly compositionStartText: string | null;
  readonly notice: string | null;
}

export interface ProposalFeedbackDraftBinding {
  readonly fieldKey: number;
  readonly text: string;
  readonly unreconciled: boolean;
  readonly composing: boolean;
  readonly notice: string | null;
  readonly onChange: (text: string) => void;
  readonly onReuse: () => boolean;
  readonly onClear: () => boolean;
  readonly onCompositionStart: () => void;
  readonly onCompositionEnd: (text: string) => void;
  readonly canInspect: () => boolean;
  readonly canSend: (text: string) => boolean;
}

function matches(draft: ProposalFeedbackDraft | null, identity: ProposalFeedbackReviewIdentity): draft is ProposalFeedbackDraft {
  return draft !== null && draft.reviewIdentity === identity.reviewIdentity &&
    draft.proposalVersion === identity.proposalVersion;
}

/** Inspection returns only its own focus; another connected control keeps it. */
export function scheduleProposalFeedbackInspectionReturn({
  focus, origin, isCurrent, target,
}: Readonly<{
  focus: Pick<FocusHandoffs<AgentRunFocusTarget>, 'afterFrame'>;
  origin: Element | null;
  isCurrent: () => boolean;
  target: AgentRunFocusTarget;
}>): void {
  focus.afterFrame(() => {
    if (!isCurrent()) return null;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected && active !== origin) return null;
    return { preventScroll: true, target };
  });
}

/**
 * One workspace-local unsent draft, fenced by review and exact proposal version.
 * State and the synchronous owner share a record containing only text and scalar
 * metadata. Inspection cannot retire it; settlement cannot lend it to another
 * review. The host's live guard admits callbacks before the existing feedback
 * classifier, without retaining a document or resolver here.
 */
export function useProposalFeedbackDraft() {
  const [draft, setDraft] = useState<ProposalFeedbackDraft | null>(null);
  const ownerRef = useRef<{ live: boolean; draft: ProposalFeedbackDraft | null; fieldSequence: number }>({ live: true, draft: null, fieldSequence: 0 });
  const publish = useCallback((next: ProposalFeedbackDraft | null) => {
    ownerRef.current.draft = next;
    if (ownerRef.current.live) setDraft(next);
  }, []);

  useEffect(() => {
    const owner = ownerRef.current;
    owner.live = true;
    return () => {
      owner.live = false;
      owner.draft = null;
    };
  }, []);

  const begin = useCallback((identity: ProposalFeedbackReviewIdentity) => {
    if (!ownerRef.current.live) return;
    publish(Object.freeze({ reviewIdentity: identity.reviewIdentity, proposalVersion: identity.proposalVersion,
      fieldKey: ++ownerRef.current.fieldSequence,
      text: '', unreconciled: false, composing: false, compositionStartText: null, notice: null }));
  }, [publish]);

  const substitute = useCallback((identity: ProposalFeedbackReviewIdentity, proposalVersion: symbol) => {
    const current = ownerRef.current.draft;
    if (!ownerRef.current.live || !matches(current, identity)) return;
    publish(Object.freeze({ ...current, proposalVersion, unreconciled: current.text.length > 0, notice: null }));
  }, [publish]);

  const retire = useCallback((reviewIdentity?: symbol) => {
    if (reviewIdentity !== undefined && ownerRef.current.draft?.reviewIdentity !== reviewIdentity) return;
    publish(null);
  }, [publish]);

  const bind = useCallback((identity: ProposalFeedbackReviewIdentity, isCurrent: () => boolean): ProposalFeedbackDraftBinding | null => {
    if (!matches(draft, identity)) return null;
    const read = () => {
      const current = ownerRef.current.draft;
      return ownerRef.current.live && matches(current, identity) && isCurrent() ? current : null;
    };
    return {
      fieldKey: draft.fieldKey,
      text: draft.text,
      unreconciled: draft.unreconciled,
      composing: draft.composing,
      notice: draft.notice,
      onChange: (text) => {
        const current = read();
        if (!current || text.length > MAX_AGENT_OPERATOR_FEEDBACK_CHARS || text === current.text) return;
        publish(Object.freeze({ ...current, text, unreconciled: current.composing && current.unreconciled,
          notice: null }));
      },
      onReuse: () => {
        const current = read();
        if (!current || current.composing || !current.unreconciled) return false;
        publish(Object.freeze({ ...current, unreconciled: false, notice: PROPOSAL_FEEDBACK_DRAFT_COPY.reused }));
        return true;
      },
      onClear: () => {
        const current = read();
        if (!current || current.composing) return false;
        publish(Object.freeze({ ...current, text: '', unreconciled: false, notice: PROPOSAL_FEEDBACK_DRAFT_COPY.cleared }));
        return true;
      },
      onCompositionStart: () => {
        const current = read();
        if (current && !current.composing) publish(Object.freeze({ ...current, composing: true, compositionStartText: current.text }));
      },
      onCompositionEnd: (text) => {
        const current = read();
        if (!current) return;
        const admitted = text.length <= MAX_AGENT_OPERATOR_FEEDBACK_CHARS;
        publish(Object.freeze({ ...current, composing: false, compositionStartText: null,
          text: admitted ? text : current.text,
          unreconciled: current.unreconciled && (!admitted || current.compositionStartText === null || text === current.compositionStartText), notice: null }));
      },
      canInspect: () => {
        const current = read();
        return current !== null && !current.composing;
      },
      canSend: (text) => {
        const current = read();
        return current !== null && !current.composing && !current.unreconciled &&
          current.text === text && text.length <= MAX_AGENT_OPERATOR_FEEDBACK_CHARS && text.trim().length > 0;
      },
    };
  }, [draft, publish]);

  return { begin, substitute, retire, bind };
}
