/**
 * The project page's view of its record for one look run (ADR draft-ps-m1-recorder). Loads the record code with
 * `import()`, so it stays out of the Ask chunk and the first paint, writes what the run's stored results add to the
 * record, and reads the run's evidence rows back. It shows nothing itself, and a record failure never reaches the
 * person: the view then stays as it was.
 */
import { useEffect, useRef, useState } from 'react';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { LookRunItemLike } from '@/lib/automation/project/record/recorder';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { ProjectMethodFullSizeResult } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';

export interface ProjectRecordView {
  readonly evidence: readonly ResultEvidenceV1[];
  readonly unreadable: number;
}

const EMPTY: ProjectRecordView = { evidence: [], unreadable: 0 };
/** Store refreshes come every 700 ms during a run; catch-up runs at most this often. */
export const PROJECT_RECORD_MIN_GAP_MS = 1_500;

async function loadPieces() {
  const [record, jobs, catalog, head, plan] = await Promise.all([
    import('@/lib/automation/project/record/index'),
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/generalImage/methodLocalCatalog'),
    import('@/lib/library/projectPhotoHead'),
    import('@/lib/automation/project/jobs/projectMethodPlan'),
  ]);
  return { record, jobs, catalog, head, plan };
}
type Pieces = Awaited<ReturnType<typeof loadPieces>>;

const overrideOf = (value: ProjectMethodFullSizeResult['reviewOverride']) =>
  value === undefined ? undefined : typeof value === 'string' ? value : value.kind;

export interface ProjectRecordSession {
  /** Asks for a catch-up and a read. Requests during one are joined into the next. */
  refresh(): void;
  stop(): void;
}

/** A run that is still writing its items: catching up the whole run then would only compete with it. */
const isLive = (status: string | undefined) => status === 'queued' || status === 'running';

/**
 * One run's record work while the page is open. Exported for its test; the page uses `useProjectRecord`. All of it
 * goes through one queue: a full-size result first catches up only its own photo, and the whole run is caught up only
 * when the queue has been quiet for the minimum gap and the run is not live (its end refreshes the jobs list).
 */
export function startProjectRecordSession(getProject: () => LibraryProject, jobId: string, onView: (view: ProjectRecordView) => void,
  load: () => Promise<Pieces> = loadPieces, now: () => number = Date.now): ProjectRecordSession {
  let stopped = false;
  let working = false;
  let catchUpWanted = false;
  let readWanted = false;
  let lastWork = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let offFullSize: (() => void) | null = null;
  /** By ordinal; a later measurement of the same result replaces an earlier one. */
  const fullSizes = new Map<number, ProjectMethodFullSizeResult>();
  /** Handed over by Keep before it decided: tried again after each jobs refresh, dropped when the session stops. */
  const notYetKept = new Map<number, ProjectMethodFullSizeResult>();
  const pieces = load().catch(() => null);

  function context(p: Pieces) {
    const project = getProject();
    const job = useAutomationJobsStore.getState().jobs.find(row => row.id === jobId);
    const scope = job?.plan.projectMethod;
    if (!job || !scope || scope.projectCreatedAt !== project.createdAt) return null;
    const facts = p.record.lookRunFactsFromScope(scope, p.catalog.LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    if (!facts) return null;
    const db: ProjectRecordDb = p.record.projectRecord();
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    const source = {
      readRun: async () => facts,
      listItems: async (id: string) => (await p.jobs.automationJobsDatabase.listItems(id)).items,
      readItem: async (id: string, ordinal: number) => (await p.jobs.automationJobsDatabase.loadItemWithJob(id, ordinal)).item,
      replacementEpochOf: (refId: string): number | null => {
        const ref = getProject().documents.find(row => row.id === refId);
        return ref ? p.head.photoReplacementEpoch(ref) : null;
      },
      resultIsCurrent: (item: LookRunItemLike): boolean => {
        const target = scope.targets[item.ordinal];
        if (!target || target.documentRefId !== item.documentRefId) return false;
        const head = item.methodResult?.sourceHead ?? item.methodFailureSourceHead ?? p.plan.projectMethodTargetHead(target);
        return p.plan.projectMethodHeadCurrent(getProject(), scope.projectCreatedAt, item.documentRefId, head);
      },
    };
    return { db, key, source, live: isLive(job.status) };
  }

  async function step(p: Pieces): Promise<boolean> {
    const ctx = context(p);
    if (!ctx) { fullSizes.clear(); notYetKept.clear(); catchUpWanted = false; readWanted = false; return false; }
    const next = fullSizes.entries().next();
    if (!next.done) {
      const [ordinal, result] = next.value;
      fullSizes.delete(ordinal);
      const done = await p.record.catchUpLookRunItem(ctx.db, ctx.source, ctx.key, jobId, ordinal,
        { receipt: result.receipt, override: overrideOf(result.reviewOverride), onlyWhenKept: true });
      if (done.waiting && !fullSizes.has(ordinal)) notYetKept.set(ordinal, result);
      readWanted = true;
      lastWork = now();
      return true;
    }
    if (!catchUpWanted && !readWanted) return false;
    const wait = lastWork + PROJECT_RECORD_MIN_GAP_MS - now();
    if (wait > 0) {
      timer ??= setTimeout(() => { timer = null; void drain(); }, wait);
      return false;
    }
    const catchUp = catchUpWanted && !ctx.live;
    // While live, the wish is dropped: the run's end refreshes the jobs list, which asks again.
    catchUpWanted = false;
    readWanted = false;
    if (catchUp) await p.record.catchUpLookRun(ctx.db, ctx.source, ctx.key, jobId);
    const read = await ctx.db.readResultEvidenceOfJob(jobId);
    lastWork = now();
    if (!stopped) {
      onView({
        evidence: read.rows.filter(row => row.projectId === ctx.key.projectId && row.projectCreatedAt === ctx.key.projectCreatedAt),
        unreadable: read.unreadable,
      });
    }
    return true;
  }

  async function drain(): Promise<void> {
    if (working || stopped) return;
    working = true;
    try {
      const p = await pieces;
      for (let more = !!p; more && !stopped;) more = await step(p!).catch(() => false);
    } finally { working = false; }
  }

  void import('@/ui/projects/project-methods-lazy/projectMethodKeepHost').then(host => {
    if (stopped) return;
    offFullSize = host.onFullSizeResult(result => {
      if (result.jobId !== jobId) return;
      // Off Keep's path: the listener returns at once and the record work starts on a later task.
      notYetKept.delete(result.ordinal);
      fullSizes.set(result.ordinal, result);
      setTimeout(() => { void drain(); }, 0);
    });
  }).catch(() => undefined);

  return {
    refresh() {
      for (const [ordinal, result] of notYetKept) if (!fullSizes.has(ordinal)) fullSizes.set(ordinal, result);
      notYetKept.clear();
      catchUpWanted = true;
      readWanted = true;
      void drain();
    },
    stop() {
      stopped = true;
      fullSizes.clear();
      notYetKept.clear();
      if (timer) clearTimeout(timer);
      offFullSize?.();
    },
  };
}

/**
 * The evidence rows of `runJobId`, kept up to date while mounted: caught up when the run changes, ends, or a Keep or
 * Undo refreshes the jobs list. Empty when the project has no look run.
 */
export function useProjectRecord(project: LibraryProject, runJobId: string | null): ProjectRecordView {
  const [view, setView] = useState<ProjectRecordView>(EMPTY);
  const projectRef = useRef(project);
  projectRef.current = project;
  // A new job object arrives on every jobs refresh: after a Keep, an Undo, a run step or the run's end.
  const job = useAutomationJobsStore(state => (runJobId ? state.jobs.find(row => row.id === runJobId) ?? null : null));
  const isLookRun = !!job?.plan.projectMethod;
  const session = useRef<ProjectRecordSession | null>(null);

  useEffect(() => {
    setView(EMPTY);
    if (!runJobId || !isLookRun) return undefined;
    const started = startProjectRecordSession(() => projectRef.current, runJobId, setView);
    session.current = started;
    return () => { started.stop(); if (session.current === started) session.current = null; };
  }, [runJobId, isLookRun, project.id, project.createdAt]);

  useEffect(() => { session.current?.refresh(); }, [job, runJobId, isLookRun, project.id, project.createdAt]);

  return view;
}
