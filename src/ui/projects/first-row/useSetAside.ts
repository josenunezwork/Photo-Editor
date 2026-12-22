/**
 * The page's set-aside results for the run on the grid. It reads the Review holds store (the one Keep reads), follows
 * it through `subscribeHolds` so a Hold set in the Looks dialog shows here without a re-mount, and loads the record
 * code with `import()` only when a press writes a row.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { loadHoldsWithAsides, setAsideHold, subscribeHolds } from '@/ui/projects/projectMethodReviewHolds';
import { putResultBack, setAsideIds, setResultAside, type ProjectRecordHolder, type SetAsidePorts } from './setAside';

export interface SetAsideView<T> {
  /** Set-aside photos, in run order. */
  readonly refs: readonly T[];
  readonly ids: ReadonlySet<string>;
  readonly count: number;
  /** Returns false, and changes nothing, when the photo is not offered or its hold could not be saved. */
  readonly setAside: (photo: T) => boolean;
  readonly putBack: (photos: readonly T[]) => void;
  /** Whether "Not This One" is offered on this photo: its state is 'ready' and the run is the one on the grid. */
  readonly offered: (photoId: string) => boolean;
}

/** Appends through the page's one record handle; any failure, including a failed `import()`, resolves false. */
async function appendToRecord(event: NewRecordEvent): Promise<boolean> {
  try {
    const record = await import('@/lib/automation/project/record/index');
    return (await record.projectRecord().appendEvent(event)).ok;
  } catch {
    return false;
  }
}

/** The page's ports: a set-aside never pushes another run's Holds out, and the Holds list's upkeep never drops it. */
export const SET_ASIDE_RECORD_PORTS: SetAsidePorts = { setHold: setAsideHold, record: appendToRecord };
const NO_HOLDS: ReadonlyMap<number, string> = new Map();

/**
 * `states` is the page's resolved map (a set-aside result reads `held` there); `ownStates` is the photos' own look
 * states before holds apply, which is what tells a set-aside result (`ready`) from a photo whose check failed
 * (`needs-check`). `ports` exists for tests.
 */
export function useSetAside<T extends { readonly id: string }>(input: {
  readonly project: ProjectRecordHolder;
  readonly jobId: string | null;
  readonly targetIds: readonly string[];
  readonly photoOf: (id: string) => T | undefined;
  readonly states: ReadonlyMap<string, string>;
  readonly ownStates: ReadonlyMap<string, string>;
  readonly evidence: readonly ResultEvidenceV1[];
  readonly ports?: SetAsidePorts;
}): SetAsideView<T> {
  const { project, jobId, targetIds, photoOf, states, ownStates, evidence } = input;
  const ports = input.ports ?? SET_ASIDE_RECORD_PORTS;
  const projectKey = useMemo(() => ({ id: project.id, createdAt: project.createdAt }), [project.id, project.createdAt]);
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribeHolds(() => setRevision(value => value + 1)), []);
  const loaded = useMemo(() => {
    void revision; // A saved Hold changes only device storage, so the revision alone triggers the re-read.
    return jobId ? loadHoldsWithAsides(projectKey, jobId, ordinal => targetIds[ordinal]) : null;
  }, [jobId, projectKey, revision, targetIds]);
  const readable = loaded?.ok === true;
  const holds = loaded?.ok ? loaded.holds : NO_HOLDS;

  const ids = useMemo(() => new Set(setAsideIds({
    holds, targetIds, hasOpenCheck: id => ownStates.get(id) !== 'ready',
  })), [holds, targetIds, ownStates]);
  const refs = useMemo(() => [...ids].flatMap(id => { const ref = photoOf(id); return ref ? [ref] : []; }), [ids, photoOf]);

  const targets = useMemo(() => new Set(targetIds), [targetIds]);
  // Asked once per tile on every page render, so it looks the photo up instead of searching the run.
  const offered = useCallback((photoId: string) => jobId !== null && readable && !ids.has(photoId)
    && states.get(photoId) === 'ready' && ownStates.get(photoId) === 'ready' && targets.has(photoId),
  [jobId, readable, ids, states, ownStates, targets]);

  const setAside = useCallback((photo: T) => {
    if (!jobId || !offered(photo.id)) return false;
    // Every ordinal of the photo in this run: its state is the photo's, so a photo listed twice leaves Keep as a whole.
    let saved = true;
    targetIds.forEach((id, ordinal) => {
      if (id !== photo.id) return;
      // The tile shows the draft, so its row names the picture set aside; the full-size row stands in when no draft row exists.
      const rows = evidence.filter(row => row.jobId === jobId && row.ordinal === ordinal && row.refId === photo.id);
      const outputDigest = (rows.find(row => row.stage === 'draft') ?? rows.find(row => row.stage === 'full-size'))?.outputDigest ?? null;
      if (!setResultAside(ports, { project: projectKey, jobId, ordinal, documentRefId: photo.id, outputDigest })) saved = false;
    });
    return saved;
  }, [jobId, offered, targetIds, evidence, ports, projectKey]);

  const putBack = useCallback((photos: readonly T[]) => {
    if (!jobId) return;
    for (const photo of photos) {
      if (!ids.has(photo.id)) continue;
      // The hold's own ordinal, so a photo listed twice in a run clears the hold that set it aside.
      for (const [ordinal, documentRefId] of holds) {
        if (documentRefId === photo.id && targetIds[ordinal] === photo.id) {
          putResultBack(ports, { project: projectKey, jobId, ordinal, documentRefId });
        }
      }
    }
  }, [jobId, ids, holds, ports, projectKey, targetIds]);

  return useMemo(() => ({ refs, ids, count: ids.size, setAside, putBack, offered }), [refs, ids, setAside, putBack, offered]);
}
