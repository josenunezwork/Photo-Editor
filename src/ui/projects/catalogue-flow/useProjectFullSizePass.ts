import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectMethodReviewIsLive } from '@/ui/projects/projectMethodReviewModel';
import { quickLookReadsFullSize, subscribeQuickLookFullSize } from '@/ui/projects/page-frame/quickLookFullSize';
import type { FullSizePassPorts } from '@/ui/projects/project-methods-lazy/projectMethodFullSizePass';

type PassModule = typeof import('@/ui/projects/project-methods-lazy/projectMethodFullSizePass');

export interface ProjectFullSizePass {
  readonly measured: number;
  readonly total: number;
  /** Ready drafts that passed at full size. */
  readonly passedOrdinals: ReadonlySet<number>;
  /** Photos of ready drafts not yet measured; their tiles read as measuring. */
  readonly pendingPhotoIds: ReadonlySet<string>;
  /**
   * Photos of ready drafts the ended pass could not measure (see `FullSizePassState.unmeasured`). Not ready and not
   * working: Keep measures them itself, so they are offered to Keep, never counted as measured.
   */
  readonly unmeasuredPhotoIds: ReadonlySet<string>;
  /**
   * Keep All's `onlyOrdinals`: the passed drafts, plus the unmeasured ones once the pass has ended. Undefined for a
   * run the pass does not measure, where Keep All keeps every ready draft as before; an empty set would keep none.
   */
  readonly keepAllOrdinals: ReadonlySet<number> | undefined;
  /**
   * The pass could not be loaded for this run (an app update or a failed fetch while the page was open). The page then
   * behaves as it did before the pass existed: every ready draft is ready and offered to Keep, which measures each one
   * itself. A later run tries the load again.
   */
  readonly unavailable: boolean;
}

export interface ProjectFullSizePassOptions {
  /**
   * True while the page knows of other full-size work the pass cannot see, such as Review open for a hand Keep or its
   * own Keep All. The pass then waits, and gives up a photo in flight, as it does for the page's Keep All.
   */
  readonly paused?: boolean;
  /**
   * True when the run's saved look has changed since it ran (a rename aside), worked out by the page from the looks
   * it reads. Keep will refuse those drafts, so the pass does not measure them and reports nothing for the run.
   */
  readonly lookChanged?: boolean;
}

const noSubscription = () => () => undefined;
const NO_ORDINALS: ReadonlySet<number> = new Set();

/**
 * Runs the full-size pass for a finished review-draft run while the page is mounted. The pass and its ports load
 * with `import()` (a static edge here would put the first-use project-methods chunk on the page's boot path), and
 * only once a finished run has ready drafts. A new ready draft restarts the walk over the drafts ready then; one
 * leaving the ready list (kept, or moved to "need you") does not restart it.
 */
export function useProjectFullSizePass(project: LibraryProject, job: AutomationJobRecord | null, readyOrdinals: readonly number[],
  ports: Pick<FullSizePassPorts, 'recordPassed' | 'measuredBefore'>, options: ProjectFullSizePassOptions = {}): ProjectFullSizePass {
  const eligible = !!job?.plan.projectMethod?.reviewDrafts && !projectMethodReviewIsLive(job) && readyOrdinals.length > 0 && !options.lookChanged;
  const jobId = eligible ? job!.id : null;
  const [pass, setPass] = useState<PassModule | null>(null);
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const jobRef = useRef(job);
  jobRef.current = job;
  const paused = !!options.paused;
  const pausedRef = useRef(paused);
  const [pauseListeners] = useState(() => new Set<() => void>());
  useEffect(() => {
    pausedRef.current = paused;
    for (const listener of pauseListeners) listener();
  }, [paused, pauseListeners]);

  const [unloadableFor, setUnloadableFor] = useState<string | null>(null);
  useEffect(() => {
    if (!jobId || pass || unloadableFor === jobId) return;
    let live = true;
    void import('@/ui/projects/project-methods-lazy/projectMethodFullSizePass')
      .then(module => { if (live) setPass(module); }, () => { if (live) setUnloadableFor(jobId); });
    return () => { live = false; };
  }, [jobId, pass, unloadableFor]);
  const unavailable = jobId !== null && !pass && unloadableFor === jobId;

  const [walk, setWalk] = useState<{ readonly jobId: string | null; readonly ordinals: readonly number[] }>({ jobId: null, ordinals: [] });
  useEffect(() => {
    setWalk(current => {
      if (!jobId) return current.jobId === null ? current : { jobId: null, ordinals: [] };
      const known = current.jobId === jobId ? new Set(current.ordinals) : new Set<number>();
      if (current.jobId === jobId && readyOrdinals.every(ordinal => known.has(ordinal))) return current;
      // A restart walks only what is ready now: a draft kept or moved to "need you" since is not measured again.
      return { jobId, ordinals: [...new Set(readyOrdinals)].sort((a, b) => a - b) };
    });
  }, [jobId, readyOrdinals]);

  const projectId = project.id;
  useEffect(() => {
    const current = jobRef.current;
    if (!pass || !current || walk.jobId !== current.id || !walk.ordinals.length) return;
    const real = pass.createFullSizePassPorts(projectId, {
      recordPassed: input => portsRef.current.recordPassed(input),
      measuredBefore: id => portsRef.current.measuredBefore(id),
    });
    const handle = pass.startFullSizePass(current, walk.ordinals, {
      ...real,
      mayWork: () => !pausedRef.current && !quickLookReadsFullSize() && real.mayWork(),
      subscribeMayWork(listener) {
        const off = real.subscribeMayWork?.(listener);
        const offQuickLook = subscribeQuickLookFullSize(listener);
        pauseListeners.add(listener);
        return () => { off?.(); offQuickLook(); pauseListeners.delete(listener); };
      },
    });
    return () => {
      handle.stop();
      real.dispose();
    };
  }, [pass, projectId, walk, pauseListeners]);

  const state = useSyncExternalStore(pass?.subscribeFullSizePass ?? noSubscription,
    () => (jobId && pass?.fullSizePassState(jobId)) || null);

  // A draft the pass moved to "need you" changed only the stored job; the jobs store does not hear of that write by
  // itself (its peer hint goes to other tabs), so the grid, band and Need You would show it ready until something
  // else refreshed. One refresh per newly failed draft brings it to Need You at once.
  const failedKey = state ? [...state.failedOrdinals ?? []].sort((a, b) => a - b).join(',') : '';
  useEffect(() => {
    if (failedKey) void useAutomationJobsStore.getState().refresh().catch(() => undefined);
  }, [failedKey]);

  return useMemo(() => {
    const passedOrdinals = new Set(readyOrdinals.filter(ordinal => state?.passed.has(ordinal)));
    // Only an ended walk gives up on a draft; while it walks, a draft it has not answered still reads as measuring.
    const unmeasured = new Set(state && !state.working ? readyOrdinals.filter(ordinal => state.unmeasured.has(ordinal) && !passedOrdinals.has(ordinal)) : []);
    // Moved to "need you" by the pass, still listed ready until the jobs refresh lands: neither working nor keepable.
    const failed = state?.failedOrdinals ?? NO_ORDINALS;
    const targets = job?.plan.projectMethod?.targets;
    const pendingPhotoIds = new Set<string>();
    const unmeasuredPhotoIds = new Set<string>();
    if (unavailable) {
      return { measured: 0, total: readyOrdinals.length, passedOrdinals, pendingPhotoIds, unmeasuredPhotoIds, keepAllOrdinals: undefined, unavailable };
    }
    if (jobId) {
      for (const ordinal of readyOrdinals) {
        const refId = targets?.[ordinal]?.documentRefId;
        if (!refId || passedOrdinals.has(ordinal) || failed.has(ordinal)) continue;
        (unmeasured.has(ordinal) ? unmeasuredPhotoIds : pendingPhotoIds).add(refId);
      }
    }
    const keepAllOrdinals = jobId ? new Set([...passedOrdinals, ...unmeasured]) : undefined;
    return { measured: passedOrdinals.size, total: readyOrdinals.length, passedOrdinals, pendingPhotoIds, unmeasuredPhotoIds, keepAllOrdinals,
      unavailable };
  }, [job, jobId, readyOrdinals, state, unavailable]);
}
