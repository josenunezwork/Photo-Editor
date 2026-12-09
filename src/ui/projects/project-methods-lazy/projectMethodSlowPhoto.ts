import { useEffect, useState } from 'react';
import { projectMethodPoolProgress, type ProjectMethodPoolProgress } from '@/lib/automation/project/jobs/projectMethodBatchPool';

/** How long one photo may be in a worker before the run status names it. */
export const SLOW_PHOTO_MS = 15_000;
/** The status reads the workers once a second; nothing finer is worth a render of Review. */
export const SLOW_PHOTO_POLL_MS = 1_000;

export interface ProjectMethodRunWorkerStatus {
  /** The photo that has been in a worker longest, once that is more than SLOW_PHOTO_MS. */
  readonly slowOrdinal: number | null;
  /** Photos that needed a second worker in this tab; 0 when this tab is not running the job. */
  readonly retried: number;
}

const IDLE: ProjectMethodRunWorkerStatus = { slowOrdinal: null, retried: 0 };

export function projectMethodRunWorkerStatus(progress: ProjectMethodPoolProgress | null, now: number): ProjectMethodRunWorkerStatus {
  if (!progress) return IDLE;
  let oldest = null as ProjectMethodPoolProgress['pending'][number] | null;
  for (const photo of progress.pending) if (!oldest || photo.startedAt < oldest.startedAt) oldest = photo;
  const slowOrdinal = oldest && now - oldest.startedAt > SLOW_PHOTO_MS ? oldest.ordinal : null;
  return { slowOrdinal, retried: progress.retried };
}

/**
 * The live run's worker status for Review. Reads only while the run is live, and renders only when the slow
 * photo or the retry count changes, so the once-a-second read does not redraw the page.
 */
export function useProjectMethodRunWorkerStatus(jobId: string | null | undefined, live: boolean): ProjectMethodRunWorkerStatus {
  const [status, setStatus] = useState(IDLE);
  useEffect(() => {
    if (!jobId || !live) { setStatus(IDLE); return; }
    const read = () => {
      const next = projectMethodRunWorkerStatus(projectMethodPoolProgress(jobId), Date.now());
      setStatus(current => current.slowOrdinal === next.slowOrdinal && current.retried === next.retried ? current : next);
    };
    read();
    const timer = setInterval(read, SLOW_PHOTO_POLL_MS);
    return () => clearInterval(timer);
  }, [jobId, live]);
  return status;
}
