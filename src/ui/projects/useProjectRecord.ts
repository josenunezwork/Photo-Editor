/**
 * The project page's view of its record for one look run (ADR draft-ps-m1-recorder). Loads the record code with
 * `import()`, so it stays out of the Ask chunk and the first paint, writes what the run's stored results add to the
 * record, and reads the run's evidence rows back. It shows nothing itself, and a record failure never reaches the
 * person: the view then stays as it was.
 */
import { useEffect, useRef, useState } from 'react';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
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
  const [record, jobs, catalog, head] = await Promise.all([
    import('@/lib/automation/project/record/index'),
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/generalImage/methodLocalCatalog'),
    import('@/lib/library/projectPhotoHead'),
  ]);
  return { record, jobs, catalog, head };
}
type Pieces = Awaited<ReturnType<typeof loadPieces>>;

const overrideOf = (value: ProjectMethodFullSizeResult['reviewOverride']) =>
  value === undefined ? undefined : typeof value === 'string' ? value : value.kind;

export interface ProjectRecordSession {
  /** Asks for a catch-up and a read. Requests during one are joined into the next. */
  refresh(): void;
  stop(): void;
}

/** One run's record work while the page is open. Exported for its test; the page uses `useProjectRecord`. */
export function startProjectRecordSession(getProject: () => LibraryProject, jobId: string, onView: (view: ProjectRecordView) => void,
  load: () => Promise<Pieces> = loadPieces, now: () => number = Date.now): ProjectRecordSession {
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let lastEnded = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let offFullSize: (() => void) | null = null;
  const pieces = load().catch(() => null);

  function context(p: Pieces) {
    const project = getProject();
    const job = useAutomationJobsStore.getState().jobs.find(row => row.id === jobId);
    const scope = job?.plan.projectMethod;
    if (!scope || scope.projectCreatedAt !== project.createdAt) return null;
    const facts = p.record.lookRunFactsFromScope(scope, p.catalog.LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    if (!facts) return null;
    const db: ProjectRecordDb = p.record.projectRecord();
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    const epochOf = (refId: string): number | null => {
      const ref = getProject().documents.find(row => row.id === refId);
      return ref ? p.head.photoReplacementEpoch(ref) : null;
    };
    const source = {
      readRun: async () => facts,
      listItems: async (id: string) => (await p.jobs.automationJobsDatabase.listItems(id)).items,
      replacementEpochOf: epochOf,
    };
    return { db, key, facts, source, epochOf };
  }

  async function pass(): Promise<void> {
    const p = await pieces;
    const ctx = p && !stopped ? context(p) : null;
    if (!p || !ctx) return;
    await p.record.catchUpLookRun(ctx.db, ctx.source, ctx.key, jobId);
    const read = await ctx.db.readResultEvidenceOfJob(jobId);
    if (stopped) return;
    onView({
      evidence: read.rows.filter(row => row.projectId === ctx.key.projectId && row.projectCreatedAt === ctx.key.projectCreatedAt),
      unreadable: read.unreadable,
    });
  }

  function run(): void {
    if (stopped) return;
    if (running) { again = true; return; }
    const wait = lastEnded + PROJECT_RECORD_MIN_GAP_MS - now();
    if (wait > 0) {
      if (!timer) timer = setTimeout(() => { timer = null; run(); }, wait);
      return;
    }
    running = pass().catch(() => undefined).finally(() => {
      running = null;
      lastEnded = now();
      if (again) { again = false; run(); }
    });
  }

  async function fullSize(result: ProjectMethodFullSizeResult): Promise<void> {
    const p = await pieces;
    const ctx = p && !stopped ? context(p) : null;
    const target = ctx?.facts.targets[result.ordinal] as { readonly documentRefId?: string } | undefined;
    const refId = target?.documentRefId;
    const epoch = refId ? ctx!.epochOf(refId) : null;
    if (!p || !ctx || !refId || epoch === null) return;
    // The full-size row takes its basis from the draft row, so the draft is caught up first.
    await running;
    await p.record.catchUpLookRun(ctx.db, ctx.source, ctx.key, jobId);
    await p.record.recordFullSizeResult(ctx.db, {
      project: ctx.key, refId, jobId, ordinal: result.ordinal, receipt: result.receipt, checks: ctx.facts.checks,
      parameters: ctx.facts.parameters, replacementEpoch: epoch, override: overrideOf(result.reviewOverride),
    });
    run();
  }

  void import('@/ui/projects/project-methods-lazy/projectMethodKeepHost').then(host => {
    if (stopped) return;
    offFullSize = host.onFullSizeResult(result => {
      if (result.jobId !== jobId) return;
      // Off Keep's path: the listener returns at once and the record work starts on a later task.
      setTimeout(() => { void fullSize(result).catch(() => undefined); }, 0);
    });
  }).catch(() => undefined);

  return {
    refresh: run,
    stop() {
      stopped = true;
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
