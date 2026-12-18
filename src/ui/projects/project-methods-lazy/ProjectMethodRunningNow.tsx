import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { RUN_NOW_MAKING_LIMIT, useProjectRunNowPhotos } from './useProjectRunNowPhotos';

/** Kept for Review, which still sizes its list of finished photos by them; the strip they laid out is gone. */
export const RUN_NOW_SLOTS = 8;
export const RUN_NOW_DONE_SLOTS = RUN_NOW_SLOTS - RUN_NOW_MAKING_LIMIT;

export interface RunNowPhoto {
  readonly id: string;
  readonly title: string;
  readonly thumbnail: string | null | undefined;
  /** Held = the run sent it to Need a check. Absent reads as ready. */
  readonly state?: 'ready' | 'held';
}

/**
 * Which photos the live run is making now, in one line for the band's Details. The grid shows the photos themselves
 * (the working tiles carry the light and each turns to its result in place), so the strip of small copies that used
 * to stand here is gone. `recent` is read by older callers only. Nothing is drawn while no photo is in work.
 */
export function ProjectMethodRunningNow({ projectId, jobId, photoOf }: {
  readonly recent?: readonly RunNowPhoto[];
  readonly projectId?: string;
  readonly jobId?: string;
  readonly photoOf?: (id: string) => { readonly title: string; readonly thumbnail: string | null | undefined } | undefined;
}) {
  const makingIds = useProjectRunNowPhotos(projectId, jobId);
  if (makingIds.length === 0) return null;
  return <p className="truncate text-[12px] text-primary" data-project-run-now="true" data-project-run-now-making="true">
    {COPY.making(makingIds.map(id => photoOf?.(id)?.title ?? id))}
  </p>;
}
