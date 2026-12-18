/**
 * The board's one line about an earlier group sent to the image engine (ADR draft-ps-m6-record): how many photos went
 * under the run's newest approval, when, and what it spent. Null until the record is read, on any failure, and while
 * this build's decoder does not know the two rows (they are then counted unreadable and never returned).
 *
 * The page imports this hook statically, so the record code comes in with `import()` only.
 */
import { useEffect, useState } from 'react';
import type { LastGroupSend } from '@/lib/automation/project/groupEngine/groupSendRecord';
import type { LibraryProject } from '@/lib/library/types';

/** `readEventsOfType` named for the two types this reads, which join `RecordEventType` only at the mount. */
type ReadOfType = (project: { projectId: string; projectCreatedAt: number }, type: 'sent' | 'spent') => Promise<{ readonly rows: readonly unknown[] }>;

async function readLastGroupSend(projectId: string, projectCreatedAt: number, jobId: string): Promise<LastGroupSend | null> {
  const [{ projectRecord }, { lastGroupSend }] = await Promise.all([
    import('@/lib/automation/project/record/projectRecordHandle'),
    import('@/lib/automation/project/groupEngine/groupSendRecord'),
  ]);
  const record = projectRecord();
  const read = record.readEventsOfType.bind(record) as unknown as ReadOfType;
  const key = { projectId, projectCreatedAt };
  const [sent, spent] = await Promise.all([read(key, 'sent'), read(key, 'spent')]);
  return lastGroupSend(sent.rows, spent.rows, jobId);
}

export function useLastGroupSend(project: LibraryProject, jobId: string | null): LastGroupSend | null {
  const [found, setFound] = useState<{ readonly key: string; readonly value: LastGroupSend | null } | null>(null);
  const key = jobId === null ? null : `${project.id}\u0000${project.createdAt}\u0000${jobId}`;
  useEffect(() => {
    if (jobId === null || key === null) return;
    let live = true;
    readLastGroupSend(project.id, project.createdAt, jobId)
      .then(value => { if (live) setFound({ key, value }); }, () => { if (live) setFound({ key, value: null }); });
    return () => { live = false; };
  }, [key, project.id, project.createdAt, jobId]);
  // A value read for another project or run is never shown for this one.
  return found !== null && found.key === key ? found.value : null;
}
