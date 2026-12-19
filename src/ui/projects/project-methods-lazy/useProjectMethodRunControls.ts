import { useLayoutEffect, useRef, useState } from 'react';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { AutomationJobControlAction } from '@/lib/automation/project/jobs/database';
import { ProjectMethodSourceError, projectMethodSourceInput } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import { sameFolderFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentSnapshotHeaders } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectMethodReviewIsLive, projectMethodReviewPaused, projectMethodReviewResumable } from '@/ui/projects/projectMethodReviewModel';
import { PROJECT_METHOD_RUN_CONTROL_COPY as COPY, type ProjectMethodUnreadableSource } from './projectMethodRunControlCopy';

const CHECK_COUNT_EVERY = 10;

type ControlPending = AutomationJobControlAction | 'checking';

function resumeCheckpoint(job: AutomationJobRecord, project: Pick<LibraryProject, 'id' | 'createdAt'>) {
  const { plan, batchSummary } = job;
  const scope = plan.projectMethod;
  if (!projectMethodReviewResumable(job) || job.control?.kind === 'cancel'
    || plan.kind !== PROJECT_METHOD_JOB_KIND || plan.target.kind !== 'project' || plan.target.projectId !== project.id
    || scope?.projectCreatedAt !== project.createdAt || batchSummary?.resumeSafety !== 'safe') return null;
  const { nextOrdinal } = batchSummary;
  if (!Number.isInteger(nextOrdinal) || nextOrdinal < 0 || nextOrdinal > scope.targets.length) return null;
  return { scope, nextOrdinal };
}

function currentProject({ id, createdAt }: Pick<LibraryProject, 'id' | 'createdAt'>) {
  return useLibraryStore.getState().projects.find(project => project.id === id
    && project.createdAt === createdAt && project.deletedAt === undefined);
}

function remainingSources(project: LibraryProject | undefined, ids: readonly string[]) {
  if (!project || new Set(ids).size !== ids.length) return null;
  const byId = new Map<string, LibraryDocumentRef | null>();
  for (const ref of project.documents) byId.set(ref.id, byId.has(ref.id) ? null : ref);
  const refs = ids.map(id => byId.get(id));
  if (!refs.every((ref): ref is LibraryDocumentRef => Boolean(ref && ref.source.kind !== 'placeholder'))) return null;
  return refs;
}

function sameSource(a: LibraryDocumentRef, b: LibraryDocumentRef): boolean {
  if (a.revisionAtAdd !== b.revisionAtAdd) return false;
  if (a.source.kind === 'snapshot') return b.source.kind === 'snapshot' && a.source.tileDocumentId === b.source.tileDocumentId;
  if (a.source.kind === 'folder') return sameFolderFile(a.source, b.source);
  return a.source.kind === 'handle' && b.source.kind === 'handle' && a.source.handle === b.source.handle;
}

/** A handle gets its own permission query; a snapshot is judged by its header from one batched read. */
async function sourceState(ref: LibraryDocumentRef, headers: ReadonlyMap<string, unknown>): Promise<'readable' | ProjectMethodUnreadableSource['state']> {
  try {
    const source = await projectMethodSourceInput({ documents: [ref] }, ref.id, queryOnlyReadPermission);
    if (source.kind === 'handle') return 'readable';
    return headers.get(source.tileDocumentId) ? 'readable' : 'unreadable';
  } catch (error) {
    return error instanceof ProjectMethodSourceError && error.unreadable || 'unreadable';
  }
}

/** Only ever called from a click: a native permission prompt needs the person's activation. */
async function requestReadAccess(handle: FileSystemFileHandle): Promise<boolean> {
  try {
    return typeof handle.requestPermission === 'function' && await handle.requestPermission({ mode: 'read' }) === 'granted';
  } catch {
    return false;
  }
}

export function useProjectMethodRunControls(job: AutomationJobRecord | null, project: LibraryProject) {
  const { requestJobControl } = useAutomationJobCoordinator();
  const jobId = job?.id;
  const owner = useRef<{ action: AutomationJobControlAction } | null>(null);
  const [pending, setPending] = useState<ControlPending | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [accessLost, setAccessLost] = useState(false);
  const granting = useRef(false);
  // Counts job and project switches, so a late answer cannot write onto the next run's controls.
  const generation = useRef(0);
  const live = job !== null && projectMethodReviewIsLive(job);
  const paused = job !== null && projectMethodReviewPaused(job);
  const resumable = job !== null && projectMethodReviewResumable(job);
  const storeCancelling = (live || paused) && job?.control?.kind === 'cancel';

  useLayoutEffect(() => {
    setPending(null);
    setChecking(null);
    setRefusal(null);
    setNotice(null);
    setAccessLost(false);
    return () => { owner.current = null; generation.current += 1; };
  }, [jobId, project.id, project.createdAt]);

  useLayoutEffect(() => {
    const action = owner.current?.action;
    if (!action) return;
    if ((!live && !resumable) || (action === 'pause' && (paused || storeCancelling))
      || (action === 'resume' && (!resumable || storeCancelling))) {
      owner.current = null;
      setPending(null);
      setChecking(null);
    }
  }, [live, paused, resumable, storeCancelling]);

  const latestJob = () => useAutomationJobsStore.getState().jobs.find(record => record.id === jobId);

  async function request(action: AutomationJobControlAction): Promise<void> {
    const current = latestJob();
    if (!current || current.control?.kind === 'cancel'
      || (owner.current && (action !== 'cancel' || owner.current.action === 'cancel'))) return;
    const currentPaused = projectMethodReviewPaused(current);
    const currentLive = projectMethodReviewIsLive(current);
    if (action === 'pause' && (!currentLive || current.control?.kind === 'pause')) return;
    if (action === 'resume' && !projectMethodReviewResumable(current)) return;
    if (action === 'cancel' && !currentPaused && !currentLive) return;

    // Claim synchronously so a second activation cannot enter before React renders the pending state.
    const intent = { action };
    const started = generation.current;
    owner.current = intent;
    setPending(action === 'resume' ? 'checking' : action);
    setRefusal(null);
    setNotice(null);
    setAccessLost(false);
    const refuse = (message: string, lostAccess = false) => {
      if (owner.current !== intent) return;
      owner.current = null;
      setPending(null);
      setChecking(null);
      setRefusal(message);
      setAccessLost(lostAccess);
    };
    const unreadable: ProjectMethodUnreadableSource[] = [];

    if (action === 'resume') {
      const checkpoint = resumeCheckpoint(current, project);
      if (!checkpoint) return refuse(COPY.invalidTransition);
      if (current.attempts.length >= DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob) return refuse(COPY.attemptLimit);
      const ids = checkpoint.scope.targets.slice(checkpoint.nextOrdinal).map(target => target.documentRefId);
      const refs = remainingSources(currentProject(project), ids);
      if (!refs) return refuse(COPY.unavailableSource);
      const snapshotIds = refs.flatMap(ref => ref.source.kind === 'snapshot' ? [ref.source.tileDocumentId] : []);
      let headers = new Map<string, unknown>();
      if (snapshotIds.length) {
        headers = await loadProjectDocumentSnapshotHeaders(snapshotIds).catch(() => headers);
        if (owner.current !== intent) return;
      }
      for (const [index, ref] of refs.entries()) {
        const state = await sourceState(ref, headers);
        if (owner.current !== intent) return;
        if (state !== 'readable') unreadable.push({ title: ref.title, state });
        // Counting every 10th photo keeps a few hundred checks from re-rendering the screen each time.
        if ((index + 1) % CHECK_COUNT_EVERY === 0 && index + 1 < refs.length) setChecking({ done: index + 1, total: refs.length });
      }
      setChecking(null);
      // The run skips a photo it cannot read and reports it, so one lost original must not hold back the rest.
      if (refs.length && unreadable.length === refs.length) {
        return unreadable.every(source => source.state === 'no-access') && refs.some(ref => ref.source.kind === 'handle')
          ? refuse(COPY.lostAccess, true)
          : refuse(COPY.noneReadable(unreadable));
      }
      const latest = latestJob();
      const next = latest && resumeCheckpoint(latest, project);
      if (owner.current !== intent) return;
      if (!latest || !next || latest.updatedAt !== current.updatedAt || latest.fencingEpoch !== current.fencingEpoch || next.nextOrdinal !== checkpoint.nextOrdinal
        || (next.scope !== checkpoint.scope && JSON.stringify(next.scope) !== JSON.stringify(checkpoint.scope))) {
        return refuse(COPY.invalidTransition);
      }
      const reread = remainingSources(currentProject(project), ids);
      if (!reread || !reread.every((ref, index) => sameSource(refs[index]!, ref))) return refuse(COPY.unavailableSource);
      setPending('resume');
    }

    try {
      const result = await requestJobControl(current.id, action);
      if (result.status !== 'updated') refuse(COPY.invalidTransition);
      else if (unreadable.length && generation.current === started) setNotice(COPY.resumedWithUnreadable(unreadable));
    } catch (error) {
      refuse(error instanceof AutomationExecutionUnavailableError ? COPY.lockUnavailable : COPY.unconfirmed);
    }
  }

  /** Asks for read access to the remaining originals, one native prompt at a time, then resumes. */
  async function grantAccess(): Promise<void> {
    const current = latestJob();
    if (!current || owner.current || granting.current) return;
    const checkpoint = resumeCheckpoint(current, project);
    const refs = checkpoint && remainingSources(currentProject(project),
      checkpoint.scope.targets.slice(checkpoint.nextOrdinal).map(target => target.documentRefId));
    const started = generation.current;
    granting.current = true;
    try {
      for (const ref of refs ?? []) {
        if (ref.source.kind !== 'handle' || await queryOnlyReadPermission(ref.source.handle)) continue;
        if (!await requestReadAccess(ref.source.handle)) return;
      }
    } finally {
      granting.current = false;
    }
    if (generation.current === started) await request('resume');
  }

  return {
    pending: storeCancelling ? 'cancel' as const : pending ?? (live && job?.control?.kind === 'pause' ? 'pause' : null),
    checking,
    refusal,
    notice,
    grantAccess: accessLost && refusal ? grantAccess : null,
    request,
  };
}
