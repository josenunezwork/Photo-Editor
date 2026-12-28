import { useEffect, useRef } from 'react';
import { takeAskSetFix, useAskSetFixStore } from '@/lib/shell/askSetFixRequest';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { withMatchNote, type AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';

/** Starts a Check Consistency fix as an ordinary on-device set draft: nothing is kept until the person keeps. */
export function useAskSetFixIngress(input: {
  readonly active: boolean;
  readonly projectId: string | null;
  /** Writes the request into the conversation, leaving whatever is typed in Ask's box alone. */
  readonly onRecord: (text: string) => AskSetReplyHandler;
  readonly onStart: (plan: AskProjectRepeatPlan, onReply: AskSetReplyHandler) => unknown;
}): void {
  const pending = useAskSetFixStore(state => state.pending);
  const latest = useRef(input);
  latest.current = input;
  useEffect(() => {
    const { active, projectId, onRecord, onStart } = latest.current;
    if (!active || projectId === null || !pending) return;
    const fix = takeAskSetFix(projectId);
    if (!fix) return;
    const reply = onRecord(fix.intent.originalText);
    void onStart({
      kind: 'set', needsConsent: false, projectId: fix.projectId, jobId: '', reason: 'unknown', words: fix.intent.originalText,
      refIds: fix.refIds, count: fix.refIds.length, intent: fix.intent,
    }, fix.note ? withMatchNote(reply, fix.note) : reply);
  }, [input.active, input.projectId, pending]);
}
