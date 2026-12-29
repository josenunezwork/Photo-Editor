import { useMemo, useState, useSyncExternalStore } from 'react';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { usePhotosBeingRedone } from '@/ui/projects/photosBeingRedone';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import type { ReviewStillHeld } from './projectMethodReviewResolve';
import { projectMethodReasonText } from './projectMethodsCopy';
import { SHOW_PRODUCT_COPY as COPY } from './showProductCopy';
import { runWithShownOutline, type ShownPhotoInput } from './showProductReview';

/** What became of the outlines a person gave for one run's photos, by photo id. It outlives the window they were given in. */
export interface ShownOutlineRuns {
  /** The look is on its way: these ask nothing of the person. */
  readonly running: ReadonlySet<string>;
  /** The look went through and the photo is still held, for this. */
  readonly still: ReadonlyMap<string, ReviewStillHeld>;
}

const NONE: ShownOutlineRuns = { running: new Set(), still: new Map() };
const runs = new Map<string, ShownOutlineRuns>(), listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();

export const shownOutlineRuns = (jobId: string): ShownOutlineRuns => runs.get(jobId) ?? NONE;
function setRun(jobId: string, photoId: string, isRunning: boolean, why: ReviewStillHeld | null): void {
  const before = shownOutlineRuns(jobId), running = new Set(before.running), still = new Map(before.still);
  if (isRunning) running.add(photoId); else running.delete(photoId);
  if (why === null) still.delete(photoId); else still.set(photoId, why);
  runs.set(jobId, { running, still });
  usePhotosBeingRedone.setState({ ids: new Set([...runs.values()].flatMap(run => [...run.running])) });
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useShownOutlineRuns = (jobId: string): ShownOutlineRuns => useSyncExternalStore(subscribe, () => shownOutlineRuns(jobId));

/** Puts the look on a photo once its outline is `kept`, after the ones asked for before, whichever window asked. Null: it is ready. */
export function applyShownOutline(input: ShownPhotoInput, kept: Promise<void>): Promise<ReviewStillHeld | null> {
  const { jobId, documentRefId } = input, saved = kept.then(() => true, () => false);
  setRun(jobId, documentRefId, true, null);
  const made = queue.then(async (): Promise<ReviewStillHeld | null> => await saved ? runWithShownOutline({ ...input, ensureReadPermission }).catch(() => []) : 'not-saved');
  queue = made;
  return made.then(async why => {
    // The page reads its rows again from this; until then the photo would be listed as it was before.
    await useAutomationJobsStore.getState().refresh().catch(() => undefined);
    setRun(jobId, documentRefId, false, why);
    return why;
  });
}

export function stillHeldText(title: string, why: ReviewStillHeld): string {
  const text = why === 'not-saved' ? COPY.notSaved : typeof why === 'string' ? COPY.photoChanged : why.length ? projectMethodReasonText(why) : COPY.failed;
  return COPY.still(title, text);
}

const NO_IDS: ReadonlyMap<string, ProjectMethodResultRow | undefined> = new Map();
/**
 * The photos of `heldIds` that ask nothing of the person. A photo that is ready is still in the page's rows until they are read
 * again, so it stays out until it has left them, or until a row read since then holds it again. The list is also rebuilt from the same rows.
 */
export function useAnsweredPhotos(jobId: string, heldIds: ReadonlySet<string>, rows: ReadonlyMap<string, { readonly row: ProjectMethodResultRow }>): ReadonlySet<string> {
  const { running, still } = useShownOutlineRuns(jobId);
  const [seen, setSeen] = useState({ running, leaving: NO_IDS });
  const leaving = new Map([...seen.leaving, ...[...seen.running].filter(id => !running.has(id) && !still.has(id)).map(id => [id, rows.get(id)?.row] as const)]
    .filter(([id, before]) => heldIds.has(id) && !running.has(id) && (!rows.has(id) || rows.get(id)?.row === before)));
  if (seen.running !== running || leaving.size !== seen.leaving.size) setSeen({ running, leaving });
  return useMemo(() => new Set([...running, ...seen.leaving.keys()]), [running, seen.leaving]);
}
