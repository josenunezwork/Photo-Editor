/**
 * The record's answer to "which of this run's results may Keep N take", kept up to date while the page is open. The
 * record code loads with `import()`, as `useProjectRecord` does, so it stays out of the page's first paint. Until the
 * first answer for the run the answer is 'loading', which lets nothing join. A failed load or read never reaches the
 * person: the answer then becomes 'no-record', which keeps as before.
 */
import { useEffect, useState } from 'react';
import { KEEP_JOIN_LOADING, NO_KEEP_JOIN_RECORD, type KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { subscribeSetAsideRecorded } from '@/ui/projects/first-row/setAside';

/**
 * The record catches up a run at most every `PROJECT_RECORD_MIN_GAP_MS` after the jobs list changes, so the read that
 * follows a change is made again once after this long, when that catch-up has written its rows.
 */
export const KEEP_JOIN_REREAD_MS = 2_500;

async function loadPieces() {
  const [keepJoin, handle, jobs] = await Promise.all([
    import('@/lib/automation/project/keepJoin/keepJoin'),
    import('@/lib/automation/project/record/projectRecordHandle'),
    import('@/lib/automation/project/jobs/database'),
  ]);
  return { keepJoin, handle, jobs };
}

/**
 * 'loading' until the record has answered for `jobId` ('no-record' with no run); read again whenever the run's row in
 * the jobs list changes, and, while a result is only kept by opening it, whenever `looksVersion` does (a look was written).
 */
export function useKeepJoin(project: LibraryProject, jobId: string | null, looksVersion = 0): KeepJoinRead {
  const [answer, setAnswer] = useState<{ readonly jobId: string; readonly read: KeepJoinRead } | null>(null);
  // A new job object arrives on every jobs refresh: after a Keep, an Undo, a run step or the run's end.
  const job = useAutomationJobsStore(state => (jobId ? state.jobs.find(row => row.id === jobId) ?? null : null));
  // Not This One and Put Back change the jobs list in nothing, so their record rows are a reason to read again of their own.
  const [asideRevision, setAsideRevision] = useState(0);
  useEffect(() => subscribeSetAsideRecorded(() => setAsideRevision(value => value + 1)), []);
  // Held at one value when nothing waits: a look then changes no answer, and each read takes the run's whole evidence.
  const looks = answer?.jobId === jobId && answer.read.status === 'ready' && answer.read.openEach.size > 0 ? looksVersion : 0;

  useEffect(() => {
    if (!jobId) return undefined;
    let live = true;
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    const read = () => {
      void loadPieces()
        .then(({ keepJoin, handle, jobs }) => keepJoin.readKeepJoin(handle.projectRecord(), key, jobId,
          async () => (await jobs.automationJobsDatabase.listItems(jobId)).items,
          async () => (await jobs.automationJobsDatabase.load(jobId)).job?.plan.projectMethod?.versionJson ?? null))
        .then(result => { if (live) setAnswer({ jobId, read: result }); },
          () => { if (live) setAnswer(held => (held?.jobId === jobId ? held : { jobId, read: NO_KEEP_JOIN_RECORD })); });
    };
    read();
    const again = setTimeout(read, KEEP_JOIN_REREAD_MS);
    return () => { live = false; clearTimeout(again); };
  }, [job, jobId, project.id, project.createdAt, asideRevision, looks]);

  if (!jobId) return NO_KEEP_JOIN_RECORD;
  return answer?.jobId === jobId ? answer.read : KEEP_JOIN_LOADING;
}
