import { useCallback, useEffect, useState } from 'react';

import type {
  FocusHandoffInput,
  FocusHandoffOutcome,
  FocusHandoffs,
} from './focusHandoff';
import {
  AGENT_RUN_GO_TO_REVIEW_COPY,
  AGENT_RUN_REVIEW_WAITING_COPY,
  AGENT_RUN_REVIEW_WAITING_DESCRIPTION_COPY,
} from './focusNoticeCopy';

export interface PendingDecisionFocus<Name extends string> {
  readonly key: unknown;
  readonly request: FocusHandoffInput<Name>;
}

type WaitingDecision<Name extends string> = PendingDecisionFocus<Name>;

/**
 * Keeps a visible route to a review that deliberately did not take focus from
 * someone typing. It never resolves a review; its one gesture only focuses the
 * still-current decision target.
 */
export function usePendingDecisionNotice<Name extends string>(
  focus: FocusHandoffs<Name>,
  current: PendingDecisionFocus<Name> | null,
) {
  const [waiting, setWaiting] = useState<WaitingDecision<Name> | null>(null);

  useEffect(() => {
    if (waiting !== null && waiting.key !== current?.key) setWaiting(null);
  }, [current?.key, waiting]);

  const observe = useCallback(
    (decision: PendingDecisionFocus<Name>, outcome: FocusHandoffOutcome) => {
      if (outcome === 'kept-typing' || outcome === 'kept-focus-layer') setWaiting(decision);
      else if (outcome === 'moved' || outcome === 'no-target') setWaiting(null);
    },
    [],
  );
  const goToReview = useCallback(() => {
    if (waiting === null || waiting.key !== current?.key) {
      setWaiting(null);
      return;
    }
    // This is the operator's gesture. It may leave a text field, but an open
    // nested Dialog or Select remains the stronger owner inside focusHandoff.
    const outcome = focus.resolve(
      waiting.request === null
        ? null
        : typeof waiting.request === 'string'
          ? { target: waiting.request, scrollIntoView: { block: 'nearest' }, whileTyping: 'steal' }
          : { ...waiting.request, scrollIntoView: waiting.request.scrollWithin ? waiting.request.scrollIntoView : { block: 'nearest' }, whileTyping: 'steal' },
    );
    if (outcome === 'moved' || outcome === 'no-target') setWaiting(null);
  }, [current?.key, focus, waiting]);

  return { goToReview, observe, waiting: waiting !== null };
}

export function PendingDecisionNotice({
  onGoToReview,
  waiting,
}: {
  readonly onGoToReview: () => void;
  readonly waiting: boolean;
}) {
  if (!waiting) return null;
  return (
    <section
      aria-label={AGENT_RUN_REVIEW_WAITING_COPY}
      className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-accent bg-accent-surface px-3 py-2"
      data-agent-run-review-waiting="true"
    >
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-primary" role="status">
          {AGENT_RUN_REVIEW_WAITING_COPY}
        </p>
        <p className="mt-0.5 text-[12px] leading-4 text-secondary">
          {AGENT_RUN_REVIEW_WAITING_DESCRIPTION_COPY}
        </p>
      </div>
      <button
        className="focus-ring min-h-11 shrink-0 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover"
        onClick={onGoToReview}
        type="button"
      >
        {AGENT_RUN_GO_TO_REVIEW_COPY}
      </button>
    </section>
  );
}
