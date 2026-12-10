import { useEffect, useState } from 'react';
import { projectMethodPoolProgress, type ProjectMethodPoolProgress } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import {
  projectMethodRetriedCount, projectMethodSavedRetries, readProjectMethodRetryNotes, RETRY_NOTES_POLL_MS, type ProjectMethodRetryNotesReader,
} from './projectMethodRetryCount';

/** How long one photo may be in a worker before the run status names it. */
export const SLOW_PHOTO_MS = 15_000;
/** The status reads the workers once a second; nothing finer is worth a render of Review. */
export const SLOW_PHOTO_POLL_MS = 1_000;

export interface ProjectMethodRunWorkerStatus {
  /** The photo that has been in a worker longest, once that is more than SLOW_PHOTO_MS. */
  readonly slowOrdinal: number | null;
  /** Photos that needed a second worker: the run's saved notes joined with this tab's own, each photo once. */
  readonly retried: number;
}

const IDLE: ProjectMethodRunWorkerStatus = { slowOrdinal: null, retried: 0 };
const NO_SAVED_RETRIES: ReadonlySet<number> = new Set();

/** `saved` is the photos the run's notes name; a tab that is not running the job has only those. */
export function projectMethodRunWorkerStatus(progress: ProjectMethodPoolProgress | null, now: number,
  saved = NO_SAVED_RETRIES): ProjectMethodRunWorkerStatus {
  let oldest = null as ProjectMethodPoolProgress['pending'][number] | null;
  for (const photo of progress?.pending ?? []) if (!oldest || photo.startedAt < oldest.startedAt) oldest = photo;
  const slowOrdinal = oldest && now - oldest.startedAt > SLOW_PHOTO_MS ? oldest.ordinal : null;
  const retried = projectMethodRetriedCount(saved, progress?.retriedOrdinals ?? []);
  return slowOrdinal === null && retried === 0 ? IDLE : { slowOrdinal, retried };
}

/**
 * The live run's worker status for Review. Reads only while the run is live, and renders only when the slow
 * photo or the retry count changes, so the once-a-second read does not redraw the page. The saved retry notes
 * are read every RETRY_NOTES_POLL_MS; a failed read keeps the last notes it had.
 */
export function useProjectMethodRunWorkerStatus(jobId: string | null | undefined, live: boolean,
  readNotes: ProjectMethodRetryNotesReader = readProjectMethodRetryNotes): ProjectMethodRunWorkerStatus {
  const [status, setStatus] = useState(IDLE);
  useEffect(() => {
    if (!jobId || !live) { setStatus(IDLE); return; }
    let active = true;
    let saved = NO_SAVED_RETRIES;
    const read = () => {
      const next = projectMethodRunWorkerStatus(projectMethodPoolProgress(jobId), Date.now(), saved);
      setStatus(current => current.slowOrdinal === next.slowOrdinal && current.retried === next.retried ? current : next);
    };
    const readSaved = () => {
      Promise.resolve().then(() => readNotes(jobId)).then(({ events }) => {
        if (!active) return;
        saved = projectMethodSavedRetries(events);
        read();
      }, () => undefined);
    };
    read();
    readSaved();
    const timer = setInterval(read, SLOW_PHOTO_POLL_MS);
    const notes = setInterval(readSaved, RETRY_NOTES_POLL_MS);
    return () => { active = false; clearInterval(timer); clearInterval(notes); };
  }, [jobId, live, readNotes]);
  return status;
}
