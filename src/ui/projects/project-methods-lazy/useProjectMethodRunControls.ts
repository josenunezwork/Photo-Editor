import { useLayoutEffect, useRef, useState } from 'react';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { AutomationJobControlAction } from '@/lib/automation/project/jobs/database';
import { projectMethodSourceInput } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import { loadProjectDocumentSnapshotResource, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectMethodReviewIsLive, projectMethodReviewPaused } from '@/ui/projects/projectMethodReviewModel';
import { PROJECT_METHOD_RUN_CONTROL_COPY as COPY } from './projectMethodRunControlCopy';

type ControlPending = AutomationJobControlAction | 'checking';

function resumeCheckpoint(job: AutomationJobRecord, project: Pick<LibraryProject, 'id' | 'createdAt'>) {
  const { plan, batchSummary } = job;
  const scope = plan.projectMethod;
  if (!projectMethodReviewPaused(job) || job.control?.kind === 'cancel'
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
  return a.source.kind === 'snapshot'
    ? b.source.kind === 'snapshot' && a.source.tileDocumentId === b.source.tileDocumentId
    : a.source.kind === 'handle' && b.source.kind === 'handle' && a.source.handle === b.source.handle;
}

async function sourceIsReadable(ref: LibraryDocumentRef): Promise<boolean> {
  try {
    const source = await projectMethodSourceInput({ documents: [ref] }, ref.id, queryOnlyReadPermission);
    if (source.kind === 'handle') return true;
    const pixels = await loadProjectDocumentSnapshotResource(source.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
    return Boolean(pixels && pixels.width > 0 && pixels.height > 0 && pixels.data.length === pixels.width * pixels.height * 4);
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
  const live = job !== null && projectMethodReviewIsLive(job);
  const paused = job !== null && projectMethodReviewPaused(job);
  const storeCancelling = (live || paused) && job?.control?.kind === 'cancel';

  useLayoutEffect(() => {
    setPending(null);
    setRefusal(null);
    return () => { owner.current = null; };
  }, [jobId, project.id, project.createdAt]);

  useLayoutEffect(() => {
    const action = owner.current?.action;
    if (!action) return;
    if ((!live && !paused) || (action === 'pause' && (paused || storeCancelling))
      || (action === 'resume' && (!paused || storeCancelling))) {
      owner.current = null;
      setPending(null);
    }
  }, [live, paused, storeCancelling]);

  async function request(action: AutomationJobControlAction): Promise<void> {
    const latestJob = () => useAutomationJobsStore.getState().jobs.find(record => record.id === jobId);
    const current = latestJob();
    if (!current || current.control?.kind === 'cancel'
      || (owner.current && (action !== 'cancel' || owner.current.action === 'cancel'))) return;
    const currentPaused = projectMethodReviewPaused(current);
    const currentLive = projectMethodReviewIsLive(current);
    if (action === 'pause' && (!currentLive || current.control?.kind === 'pause')) return;
    if (action === 'resume' && !currentPaused) return;
    if (action === 'cancel' && !currentPaused && !currentLive) return;

    // Claim synchronously so a second activation cannot enter before React renders the pending state.
    const intent = { action };
    owner.current = intent;
    setPending(action === 'resume' ? 'checking' : action);
    setRefusal(null);
    const refuse = (message: string) => {
      if (owner.current !== intent) return;
      owner.current = null;
      setPending(null);
      setRefusal(message);
    };

    if (action === 'resume') {
      const checkpoint = resumeCheckpoint(current, project);
      if (!checkpoint) return refuse(COPY.invalidTransition);
      if (current.attempts.length >= DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob) return refuse(COPY.attemptLimit);
      const ids = checkpoint.scope.targets.slice(checkpoint.nextOrdinal).map(target => target.documentRefId);
      const refs = remainingSources(currentProject(project), ids);
      if (!refs) return refuse(COPY.unavailableSource);
      for (const ref of refs) {
        const readable = await sourceIsReadable(ref);
        if (owner.current !== intent) return;
        if (!readable) return refuse(COPY.unavailableSource);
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
    } catch (error) {
      refuse(error instanceof AutomationExecutionUnavailableError ? COPY.lockUnavailable : COPY.unconfirmed);
    }
  }

  return {
    pending: storeCancelling ? 'cancel' as const : pending ?? (live && job?.control?.kind === 'pause' ? 'pause' : null),
    refusal,
    request,
  };
}
