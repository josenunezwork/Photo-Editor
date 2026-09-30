import { useEffect, useRef, useState, type RefObject } from 'react';

import {
  AGENT_RUN_RECEIPT_FILENAME,
  agentRunReceiptJsonV1,
  type AgentRunReceiptV1,
} from '@/lib/automation/agent/run/agentRunReceipt';
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from '@/lib/clipboard/clipboardText';
import { downloadBlob } from '@/lib/export/encode';
import { RECEIPT_FEEDBACK_COPY } from '@/ui/automation/agentRun/workspace/copy';

interface ReceiptAction {
  readonly receipt: AgentRunReceiptV1;
  readonly runId: string | null;
}

interface ReceiptFeedback {
  readonly action: ReceiptAction;
  readonly message: string;
}

/**
 * Local receipt gestures and their presentation. Feedback belongs to the latest
 * exact action, but clipboard admission stays locked until its native request
 * settles, even when a Download or receipt replacement retires its feedback.
 * Receipt projection remains in useAgentRunReceipt.
 */
export function useAgentRunReceiptActions(
  runReceipt: AgentRunReceiptV1 | null,
  runIdRef: RefObject<string | null>,
) {
  const [feedback, setReceiptFeedback] = useState<ReceiptFeedback | null>(null);
  const [receiptCopyBusy, setReceiptCopyBusy] = useState(false);
  const latestActionRef = useRef<ReceiptAction | null>(null);
  const latestReceiptRef = useRef(runReceipt);
  const pendingCopyRef = useRef<ReceiptAction | null>(null);
  const mountedRef = useRef(true);

  if (latestReceiptRef.current !== runReceipt) latestActionRef.current = null;
  latestReceiptRef.current = runReceipt;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      latestActionRef.current = null;
    };
  }, []);

  const isCurrentAction = (action: ReceiptAction) =>
    mountedRef.current &&
    latestActionRef.current === action &&
    latestReceiptRef.current === action.receipt &&
    runIdRef.current === action.runId;

  const copyRunReceipt = async () => {
    if (!mountedRef.current || !runReceipt || pendingCopyRef.current
      || latestReceiptRef.current !== runReceipt) return;
    const action = { receipt: runReceipt, runId: runIdRef.current };
    latestActionRef.current = action;
    pendingCopyRef.current = action;
    setReceiptCopyBusy(true);
    setReceiptFeedback(null);
    try {
      await copyTextToClipboard(agentRunReceiptJsonV1(action.receipt));
      if (isCurrentAction(action)) setReceiptFeedback({
        action,
        message: RECEIPT_FEEDBACK_COPY['receipt-copied'],
      });
    } catch (error) {
      if (isCurrentAction(action)) setReceiptFeedback({
        action,
        message: clipboardErrorMessage(
          error,
          RECEIPT_FEEDBACK_COPY['receipt-copy-failed'],
        ),
      });
    } finally {
      if (pendingCopyRef.current === action) {
        pendingCopyRef.current = null;
        if (mountedRef.current) setReceiptCopyBusy(false);
      }
    }
  };

  const downloadRunReceipt = () => {
    if (!mountedRef.current || !runReceipt
      || latestReceiptRef.current !== runReceipt) return;
    const action = { receipt: runReceipt, runId: runIdRef.current };
    latestActionRef.current = action;
    try {
      downloadBlob(
        new Blob([agentRunReceiptJsonV1(action.receipt)], {
          type: 'application/json',
        }),
        AGENT_RUN_RECEIPT_FILENAME,
      );
      if (isCurrentAction(action)) setReceiptFeedback({
        action,
        message: RECEIPT_FEEDBACK_COPY['receipt-download-requested'],
      });
    } catch {
      if (isCurrentAction(action)) setReceiptFeedback({
        action,
        message: RECEIPT_FEEDBACK_COPY['receipt-download-failed'],
      });
    }
  };

  return {
    copyRunReceipt,
    downloadRunReceipt,
    receiptCopyBusy,
    receiptFeedback: feedback && isCurrentAction(feedback.action)
      ? feedback.message : null,
  };
}
