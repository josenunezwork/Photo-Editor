/**
 * "Not This One" is a Review Hold set from the grid. The holds store is the one thing Keep reads to skip a result
 * (`keepAllReadyOnPage`, Review's Keep All Ready), so setting a result aside writes the hold first and only then, in
 * the background, a person row in the project's record. A failed record write never undoes the hold: the result
 * stays out of Keep, which is the safe side.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import type { LibraryProject } from '@/lib/library/types';
import { setHold } from '@/ui/projects/projectMethodReviewHolds';

/** The id a look result has in the jobs database, as `lookResultId` writes it; spelled here so the page's static path holds no record code. */
const lookResultId = (jobId: string, ordinal: number): string => `method:${jobId}:${ordinal}`;

/** The project as both the holds store and the record key it: its id and the time it was made. */
export type ProjectRecordHolder = Pick<LibraryProject, 'id' | 'createdAt'>;

export interface SetAsidePorts {
  readonly setHold: typeof setHold;
  /** Appends to the project's record. Resolves false when the record could not be written; never throws. */
  readonly record: (event: NewRecordEvent) => Promise<boolean>;
}

/** Which of the run's photos are set aside: a hold on a photo that has a result and no open check. */
export function setAsideIds(input: {
  /** Ordinal to the photo the hold was saved for, from `loadHolds`. */
  readonly holds: ReadonlyMap<number, string>;
  /** The run's photos by ordinal. */
  readonly targetIds: readonly string[];
  /** The photo's own look state is `needs-check`: its hold is part of that check, not a set-aside result. */
  readonly hasOpenCheck: (documentRefId: string) => boolean;
}): readonly string[] {
  const ids: string[] = [];
  for (const [ordinal, documentRefId] of [...input.holds].sort(([left], [right]) => left - right)) {
    // A hold saved for a photo no longer at that ordinal names nothing in this run.
    if (input.targetIds[ordinal] !== documentRefId || input.hasOpenCheck(documentRefId)) continue;
    ids.push(documentRefId);
  }
  return ids;
}

const recordedListeners = new Set<() => void>();

/** Rows asked for and not yet written. */
let writing = 0;

/**
 * Called once the set-aside and put-back rows asked for have been written (or given up on), so a reader of the record
 * reads again. Once for a press that sets many aside: each reader takes the whole run.
 */
export function subscribeSetAsideRecorded(listener: () => void): () => void {
  recordedListeners.add(listener);
  return () => { recordedListeners.delete(listener); };
}

/** Fire and forget: the record port promises never to throw, and a rejection is swallowed in case one does. */
function recordInBackground(ports: SetAsidePorts, event: NewRecordEvent): void {
  writing += 1;
  void Promise.resolve().then(() => ports.record(event)).catch(() => false).then(() => {
    writing -= 1;
    if (writing > 0) return;
    for (const listener of [...recordedListeners]) {
      try { listener(); } catch { /* a reader's failure is the reader's */ }
    }
  });
}

/**
 * Sets one ready result aside. The caller checks that the photo is a ready result of the run on the grid at the press;
 * this writes no record row when the hold could not be saved. Returns whether the hold is saved.
 */
export function setResultAside(ports: SetAsidePorts, at: {
  readonly project: ProjectRecordHolder; readonly jobId: string; readonly ordinal: number;
  readonly documentRefId: string; readonly outputDigest: Sha256Hex | null;
}): boolean {
  if (!ports.setHold(at.project, at.jobId, at.ordinal, at.documentRefId, true)) return false;
  recordInBackground(ports, {
    type: 'result-set-aside', projectId: at.project.id, projectCreatedAt: at.project.createdAt, actor: 'person',
    refId: at.documentRefId, jobId: at.jobId, resultId: lookResultId(at.jobId, at.ordinal), outputDigest: at.outputDigest,
  });
  return true;
}

/** Puts a set-aside result back among the ready ones. Returns whether the hold is cleared. */
export function putResultBack(ports: SetAsidePorts, at: {
  readonly project: ProjectRecordHolder; readonly jobId: string; readonly ordinal: number; readonly documentRefId: string;
}): boolean {
  if (!ports.setHold(at.project, at.jobId, at.ordinal, at.documentRefId, false)) return false;
  recordInBackground(ports, {
    type: 'result-put-back', projectId: at.project.id, projectCreatedAt: at.project.createdAt, actor: 'person',
    refId: at.documentRefId, jobId: at.jobId, resultId: lookResultId(at.jobId, at.ordinal),
  });
  return true;
}

/** Appends through the page's one record handle; any failure, including a failed `import()`, resolves false. */
export async function appendToRecord(event: NewRecordEvent): Promise<boolean> {
  try {
    const record = await import('@/lib/automation/project/record/index');
    return (await record.projectRecord().appendEvent(event)).ok;
  } catch {
    return false;
  }
}

/**
 * Review's own Set Aside and its release. The Hold is saved as Review saves it, and the same rows are written as from
 * the grid: Keep N's rule reads the record alone, so a turn-down without a row would let the step's other results
 * through, and a release without one would leave them out for good. `was` is whether the photo was held before; a
 * change that changes nothing writes no row.
 */
export function changeReviewHold(at: {
  readonly project: ProjectRecordHolder; readonly jobId: string; readonly ordinal: number; readonly documentRefId: string;
}, on: boolean, was: boolean): boolean {
  if (on === was) return setHold(at.project, at.jobId, at.ordinal, at.documentRefId, on);
  const ports: SetAsidePorts = { setHold, record: appendToRecord };
  return on ? setResultAside(ports, { ...at, outputDigest: null }) : putResultBack(ports, at);
}
