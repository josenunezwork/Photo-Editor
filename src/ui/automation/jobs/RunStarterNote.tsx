import { useEffect, useState } from 'react';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

/** Who started a look run, when it was not the person. */
export const RUN_STARTER_COPY = {
  'watch-folder': 'Started by the watched folder',
  schedule: 'Started by the schedule',
} as const;
type RunStarter = keyof typeof RUN_STARTER_COPY;

/**
 * Says that a look run was started by the watched folder or the schedule, read from the run's saved binding. Says
 * nothing for a run the person started, one with no binding, or one that cannot be read. The record loads on demand.
 */
export function RunStarterNote({ job, separated = false }: {
  readonly job: Pick<AutomationJobRecord, 'id' | 'status' | 'plan'>;
  /** Follows other words on the same line. */
  readonly separated?: boolean;
}) {
  const [starter, setStarter] = useState<RunStarter | null>(null);
  const isLook = job.plan.kind === 'project-method-v1';
  // The binding is written just after the job, so a row already on screen reads again when the run moves on.
  useEffect(() => {
    if (!isLook) return undefined;
    let live = true;
    void import('@/lib/automation/project/record/projectRecordHandle')
      .then(({ projectRecord }) => projectRecord().readRunBinding(job.id))
      .then(({ row }) => {
        const by = row?.limits.startedBy;
        if (live && (by === 'watch-folder' || by === 'schedule')) setStarter(by);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [isLook, job.id, job.status]);
  return starter ? <span data-run-starter={starter}>{separated ? ' · ' : ''}{RUN_STARTER_COPY[starter]}</span> : null;
}
