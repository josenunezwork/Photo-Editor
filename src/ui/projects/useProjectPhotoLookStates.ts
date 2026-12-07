import { useEffect, useMemo, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs,
  readProjectPhotoLookStates,
  type ProjectPhotoLookState,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  PROJECT_METHOD_FIX_KINDS, resolveFixedLookStates, validFixedPhotoIds,
  type ProjectMethodFixKind, type ProjectPhotoResolvedLookState,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { loadFixes, subscribeFixes } from './projectMethodFixes';

const EMPTY_LOOK_STATES: ReadonlyMap<string, ProjectPhotoLookState> = new Map();
const NO_FIXED_PHOTOS: ReadonlySet<string> = new Set();
const NO_FIX_KINDS: ReadonlyMap<string, ProjectMethodFixKind> = new Map();

/**
 * Photos whose run result the person resolved themselves (the on-device Fix ledger), still on the head they had
 * when the fix finished. A project with no valid fix always returns the same empty set.
 */
export function useProjectFixedPhotoIds(
  project: LibraryProject,
  kinds: readonly ProjectMethodFixKind[] = PROJECT_METHOD_FIX_KINDS,
): ReadonlySet<string> {
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribeFixes(() => setRevision(value => value + 1)), []);
  return useMemo(() => {
    void revision; // A saved fix changes only the ledger, so the revision alone triggers the re-read.
    const loaded = loadFixes(project);
    if (!loaded.ok || !loaded.fixes.length) return NO_FIXED_PHOTOS;
    const fixed = validFixedPhotoIds(project.documents, loaded.fixes, kinds);
    return fixed.size ? fixed : NO_FIXED_PHOTOS;
  }, [kinds, project, revision]);
}

/**
 * The kind of each valid fix, keyed by photo id, so the audit can say how a photo was resolved. A photo with more
 * than one valid fix reads its newest. A project with no valid fix returns the same empty map.
 */
export function useProjectFixKinds(project: LibraryProject): ReadonlyMap<string, ProjectMethodFixKind> {
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribeFixes(() => setRevision(value => value + 1)), []);
  return useMemo(() => {
    void revision; // Same trigger as the fixed-photo ids: a saved fix changes only the ledger.
    const loaded = loadFixes(project);
    if (!loaded.ok || !loaded.fixes.length) return NO_FIX_KINDS;
    const kinds = new Map<string, ProjectMethodFixKind>();
    for (const fix of [...loaded.fixes].sort((left, right) => left.decidedAt - right.decidedAt)) {
      if (validFixedPhotoIds(project.documents, [fix]).size) kinds.set(fix.documentRefId, fix.kind);
    }
    return kinds.size ? kinds : NO_FIX_KINDS;
  }, [project, revision]);
}

/** Tracks each photo's highest-settled look state from saved job ledgers without reading pixel bytes. */
export function useProjectPhotoLookStates(project: LibraryProject): ReadonlyMap<string, ProjectPhotoLookState> {
  return useProjectPhotoLookSnapshot(project).states;
}

export type ProjectPhotoLookStatus = 'loading' | 'unavailable' | 'ready';

export function useProjectPhotoLookSnapshot(project: LibraryProject): {
  readonly states: ReadonlyMap<string, ProjectPhotoLookState>;
  /** `states` with fixed photos read as `fixed`; the same map as `states` when nothing is fixed. */
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly fixedPhotoIds: ReadonlySet<string>;
  readonly status: ProjectPhotoLookStatus;
} {
  const fixedPhotoIds = useProjectFixedPhotoIds(project);
  const hydration = useAutomationJobsStore(state => state.hydrationState);
  const jobRevision = useAutomationJobsStore(state =>
    JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.status, job.updatedAt])));
  const [snapshot, setSnapshot] = useState<{
    project: LibraryProject;
    jobRevision: string;
    states: ReadonlyMap<string, ProjectPhotoLookState> | null;
  } | null>(null);
  useEffect(() => {
    if (jobRevision === '[]') return;
    const controller = new AbortController();
    void readProjectPhotoLookStates(project, {
      list: async () => ({ jobs: [...useAutomationJobsStore.getState().jobs], corruptCount: 0 }),
      listItems: id => automationJobsDatabase.listItems(id),
    }, controller.signal).then(states => {
      if (!controller.signal.aborted) setSnapshot({ project, jobRevision, states });
    }).catch(() => {
      if (!controller.signal.aborted) setSnapshot({ project, jobRevision, states: null });
    });
    return () => { controller.abort(); };
  }, [jobRevision, project]);
  // Keep settled badges across metadata-only project updates (rating, flag, rename, added photos)
  // while the background ledger read refreshes, so tile pills do not flash empty.
  const sameProject = snapshot?.project.id === project.id && snapshot.project.createdAt === project.createdAt;
  const states = jobRevision !== '[]' && sameProject ? snapshot.states ?? EMPTY_LOOK_STATES : EMPTY_LOOK_STATES;
  const current = snapshot?.project === project && snapshot.jobRevision === jobRevision;
  const status = hydration === 'error' ? 'unavailable'
    : hydration !== 'ready' || (jobRevision !== '[]' && !current) ? 'loading'
      : jobRevision !== '[]' && snapshot?.states === null ? 'unavailable' : 'ready';
  const resolvedStates = useMemo(() => resolveFixedLookStates(states, fixedPhotoIds), [states, fixedPhotoIds]);
  return { states, resolvedStates, fixedPhotoIds, status };
}
