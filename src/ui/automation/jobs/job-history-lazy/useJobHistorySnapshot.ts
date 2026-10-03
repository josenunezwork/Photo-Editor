import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobHistoryOwner } from '@/ui/automation/jobs/useAutomationJobHistoryReview';

import { JOB_HISTORY_COPY } from './jobHistoryCopy';
import { projectJobHistory, projectJobHistoryEvents, type JobHistoryJobCapture, type JobHistoryEventCapture } from './jobHistoryModel';

interface HistorySnapshot {
  readonly job: JobHistoryJobCapture | null;
  readonly events: JobHistoryEventCapture | null;
  readonly eventsRequested: boolean;
  readonly busy: boolean;
  readonly jobError: string | null;
  readonly eventsError: string | null;
}

async function readJobCapture(jobId: string) {
  try {
    const loaded = await automationJobsDatabase.load(jobId);
    if (loaded.corrupt) return { capture: null, error: JOB_HISTORY_COPY.unreadable };
    if (!loaded.job) return { capture: null, error: JOB_HISTORY_COPY.missing };
    if (loaded.job.id !== jobId || loaded.job.plan.kind !== 'project-batch-v1') {
      return { capture: null, error: JOB_HISTORY_COPY.unsupported };
    }
    return { capture: projectJobHistory(loaded.job, Date.now()), error: null };
  } catch { return { capture: null, error: JOB_HISTORY_COPY.jobFailed }; }
}

async function readEventsCapture(jobId: string) {
  try {
    const loaded = await automationJobsDatabase.listEvents(jobId);
    return { capture: projectJobHistoryEvents(loaded.events, jobId, loaded.corruptCount, Date.now()), error: null };
  } catch { return { capture: null, error: JOB_HISTORY_COPY.eventsFailed }; }
}

/** Explicit sequential reads publish compact sections independently; failed portions retain their prior capture. */
export function useJobHistorySnapshot(owner: AutomationJobHistoryOwner) {
  const lifetimeRef = useRef<object | null>(null);
  const requestRef = useRef({ pending: false, eventsRequested: false });
  const [snapshot, setSnapshot] = useState<HistorySnapshot>({ job: null, events: null, eventsRequested: false,
    busy: false, jobError: null, eventsError: null });

  const read = useCallback(async (kind: 'initial' | 'refresh' | 'events') => {
    const lifetime = lifetimeRef.current;
    if (!lifetime || !owner.isCurrent() || requestRef.current.pending) return;
    const isCurrent = () => lifetimeRef.current === lifetime && owner.isCurrent();
    requestRef.current.pending = true;
    if (kind === 'events') requestRef.current.eventsRequested = true;
    const includeEvents = requestRef.current.eventsRequested;
    setSnapshot((previous) => isCurrent() ? { ...previous, busy: true, eventsRequested: includeEvents } : previous);
    try {
      if (kind !== 'events') {
        const result = await owner.read(() => isCurrent() ? readJobCapture(owner.jobId) : Promise.resolve(undefined));
        if (!isCurrent()) return;
        if (result) setSnapshot((previous) => isCurrent()
          ? { ...previous, job: result.capture ?? previous.job, jobError: result.error } : previous);
      }
      if (includeEvents) {
        const result = await owner.read(() => isCurrent() ? readEventsCapture(owner.jobId) : Promise.resolve(undefined));
        if (!isCurrent()) return;
        if (result) setSnapshot((previous) => isCurrent()
          ? { ...previous, events: result.capture ?? previous.events, eventsError: result.error } : previous);
      }
    } finally {
      requestRef.current.pending = false;
      if (isCurrent()) setSnapshot((previous) => isCurrent() ? { ...previous, busy: false } : previous);
    }
  }, [owner]);

  useLayoutEffect(() => {
    const lifetime = {};
    lifetimeRef.current = lifetime;
    // Defer admission one microtask so a retired StrictMode setup never issues a native read.
    void Promise.resolve().then(() => {
      if (lifetimeRef.current === lifetime) void read('initial');
    });
    return () => { if (lifetimeRef.current === lifetime) lifetimeRef.current = null; };
  }, [read]);

  return { snapshot, refresh: () => { void read('refresh'); }, loadEvents: () => { void read('events'); } };
}
