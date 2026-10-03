import { useCallback, useRef, useState, type MutableRefObject } from 'react';

import { isInteractiveAgentRunRecoveryRequestCurrent } from '@/automationRuntime/interactiveAgentRunRecoveryBridge';

export type InteractiveRecoveryOutcomeCode =
  | 'blocked-by-live-work'
  | 'blocked-by-preparation'
  | 'checkpoint-unconfirmed';

type InteractiveRecoveryAttempt = Readonly<{
  jobId: string;
  identity: object;
  code: null;
}>;

export type InteractiveRecoveryOutcome = Readonly<{
  jobId: string;
  identity: object;
  code: InteractiveRecoveryOutcomeCode;
}>;

// Match the native Jobs ID parser's bound without truncating an exact destination.
const MAX_RECOVERY_JOB_ID_CODE_UNITS = 1_024;

/**
 * One historical recovery refusal, separate from checkpoint-save feedback.
 * Publication consumes the exact pending record; navigation also requires its
 * bridge identity, so a newer gesture cannot route through an old callback.
 * The Workspace owns mount/currentness checks and the one-use bridge delivery.
 */
export function useInteractiveRecoveryOutcome(
  mountedRef: MutableRefObject<boolean>,
) {
  const currentRef = useRef<InteractiveRecoveryAttempt | InteractiveRecoveryOutcome | null>(null);
  const [outcome, setOutcome] = useState<InteractiveRecoveryOutcome | null>(null);

  const begin = useCallback((jobId: string, identity: object | null) => {
    currentRef.current = null;
    setOutcome(null);
    if (
      identity === null || jobId.length === 0 ||
      jobId.length > MAX_RECOVERY_JOB_ID_CODE_UNITS
    ) return null;
    const attempt: InteractiveRecoveryAttempt = Object.freeze({ jobId, identity, code: null });
    currentRef.current = attempt;
    return attempt;
  }, []);

  const publish = useCallback((attempt: InteractiveRecoveryAttempt | null, code: InteractiveRecoveryOutcomeCode | null) => {
    if (attempt === null || !mountedRef.current || currentRef.current !== attempt) return;
    if (code === null) {
      currentRef.current = null;
      return;
    }
    const next: InteractiveRecoveryOutcome = Object.freeze({
      jobId: attempt.jobId,
      identity: attempt.identity,
      code,
    });
    currentRef.current = next;
    setOutcome(next);
  }, [mountedRef]);

  const dismiss = useCallback((expected: InteractiveRecoveryOutcome) => {
    if (!mountedRef.current || currentRef.current !== expected) return false;
    currentRef.current = null;
    setOutcome((current) => current === expected ? null : current);
    return true;
  }, [mountedRef]);

  // Return true only when this activation retires its notice and needs focus return.
  const showSavedJob = useCallback((expected: InteractiveRecoveryOutcome) => {
    if (!mountedRef.current || currentRef.current !== expected) return false;
    if (!isInteractiveAgentRunRecoveryRequestCurrent(expected.identity)) {
      return dismiss(expected);
    }
    window.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs', {
      detail: { opener: 'job-attention', jobId: expected.jobId },
    }));
    return false;
  }, [dismiss, mountedRef]);

  return { outcome, begin, publish, showSavedJob, dismiss };
}
