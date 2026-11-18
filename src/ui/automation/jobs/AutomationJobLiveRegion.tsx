import { useEffect, useRef, useState } from 'react';

import type { AutomationJobStatus } from '@/lib/automation/project/jobs/index';

import {
  AUTOMATION_JOB_NARRATION_IDLE_V1,
  nextAutomationJobNarrationV1,
  type AutomationJobNarrationStateV1,
} from './automationJobNarration';

/**
 * The polite narration channel for one durable job.
 *
 * Always mounted for the life of the card, with only its text changing — the
 * live-region shape assistive technology actually announces. What reaches that
 * text node is decided by `automationJobNarration`, which speaks milestones and
 * swallows ticks; this component holds no policy and no copy.
 *
 * Both the Jobs dialog's per-job card and the recipe runner’s current-run panel
 * render this, so the gate has one implementation rather than two that drift.
 * Neither surface loses information: the per-target count stays visible on the
 * card, and this region is `sr-only` precisely because it is a *summary* of
 * what is already on screen rather than a second copy of it.
 */
export function AutomationJobLiveRegion({
  completed,
  criticSummary,
  jobName,
  message,
  narrationState = AUTOMATION_JOB_NARRATION_IDLE_V1,
  onNarrationStateChange,
  status,
  total,
}: {
  readonly completed: number;
  /**
   * CR8 — one aggregate pixel-check sentence. Forwarded verbatim into the
   * snapshot; the narration gate, not this component and not the caller,
   * decides that it rides a terminal status transition and nothing else.
   */
  readonly criticSummary?: string | null;
  /** Whose job is speaking. Several cards narrate into their own regions. */
  readonly jobName: string;
  /** The visible status sentence, verbatim. */
  readonly message: string;
  /** Dialog-owned state survives a row moving between lifecycle sections. */
  readonly narrationState?: AutomationJobNarrationStateV1;
  readonly onNarrationStateChange?: (state: AutomationJobNarrationStateV1) => void;
  readonly status: AutomationJobStatus;
  readonly total: number;
}) {
  const stateRef = useRef<AutomationJobNarrationStateV1>(narrationState);
  const [announced, setAnnounced] = useState<{
    readonly message: string;
    readonly reason: string;
  } | null>(null);

  useEffect(() => {
    const next = nextAutomationJobNarrationV1(stateRef.current, {
      completed,
      criticSummary,
      jobName,
      message,
      nowMs: Date.now(),
      status,
      total,
    });
    stateRef.current = next.state;
    onNarrationStateChange?.(next.state);
    // A null message means "stay quiet": leaving the text node untouched is
    // what keeps the tick from being announced.
    if (next.message === null || next.reason === null) return;
    setAnnounced({ message: next.message, reason: next.reason });
  }, [completed, criticSummary, jobName, message, onNarrationStateChange, status, total]);

  return (
    <p
      aria-atomic="true"
      aria-live="polite"
      className="sr-only"
      data-automation-job-narration={announced?.reason ?? undefined}
      role="status"
    >
      {announced?.message ?? ''}
    </p>
  );
}
