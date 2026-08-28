/**
 * AX17 — harness-side traversal for one project goal, one document at a time.
 *
 * This dormant conductor starts no Agent Run and grants no authority. Its only
 * agent-side effects are publishing an ordinary goal draft and focusing the
 * existing Agent workspace. Each target is opened only after a durable CAS
 * reservation, and any persisted open/running/uncertain row blocks replay
 * after reload until a human explicitly resolves it.
 */
import {
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/agentWorkspaceGoalDraft';
import { openAgentWorkspace, useAgentWorkspaceStore } from '@/lib/agentWorkspaceLayout';
import { listAgentAssignmentsV1, type AgentAssignmentListResultV1 } from '@/lib/automation/agent/agentAssignmentStore';
import {
  completedAgentProjectFanOutTargetsV1,
  createAgentProjectFanOutRecordV1,
  fanOutLedgerProblem,
  markAgentProjectFanOutTargetOpenV1,
  markAgentProjectFanOutTargetUncertainV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  skipAgentProjectFanOutTargetV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/agentProjectFanOutLedger';
import {
  agentProjectFanOutAssignmentProblemV1,
  agentProjectFanOutProjectProblemV1,
  createAgentProjectFanOutPlanV1,
} from '@/lib/automation/agent/agentProjectFanOutPlan';
import {
  defaultAgentProjectFanOutStore,
  type AgentProjectFanOutStorePortV1,
  type AgentProjectFanOutStoreUpdateResultV1,
} from '@/lib/automation/agent/agentProjectFanOutStore';
import { loadProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

export interface AgentProjectFanOutTargetBindingV1 {
  readonly fanOutId: string;
  readonly ordinal: number;
}

export type ProjectFanOutStartResultV1 =
  | Readonly<{ readonly code: 'fanout-started'; readonly fanOutId: string; readonly record: AgentProjectFanOutRecordV1 }>
  | Readonly<{
      readonly code:
        | 'assignment-not-found'
        | 'assignment-closed'
        | 'assignment-store-unavailable'
        | 'assignment-store-unreadable'
        | 'assignment-scope-mismatch'
        | 'assignment-brief-unstable'
        | 'project-not-found'
        | 'project-targets-invalid'
        | 'fanout-store-unavailable'
        | 'fanout-store-corrupt'
        | 'fanout-at-capacity'
        | 'fanout-create-refused';
      readonly reason?: string;
    }>;

export type ProjectFanOutAdvanceResultV1 =
  | Readonly<{ readonly code: 'target-open'; readonly ordinal: number; readonly documentRefId: string }>
  | Readonly<{
      readonly code:
        | 'fanout-not-found'
        | 'fanout-store-unavailable'
        | 'fanout-store-corrupt'
        | 'fanout-closed'
        | 'fanout-parked'
        | 'fanout-complete'
        | 'ledger-unsafe'
        | 'open-target-blocks-advance'
        | 'running-target-blocks-advance'
        | 'target-review-required'
        | 'uncertain-target-blocks-advance'
        | 'canary-not-accepted'
        | 'assignment-not-found'
        | 'assignment-closed'
        | 'assignment-changed'
        | 'assignment-scope-mismatch'
        | 'assignment-brief-unstable'
        | 'assignment-store-unavailable'
        | 'assignment-store-unreadable'
        | 'project-changed'
        | 'tab-capacity'
        | 'resume-required'
        | 'fanout-conflict'
        | 'ledger-update-refused'
        | 'target-unavailable'
        | 'target-open-uncertain';
      readonly reason?: string;
    }>;

export interface ProjectFanOutStartDepsV1 {
  readonly store?: AgentProjectFanOutStorePortV1;
  readonly listAssignments?: () => Promise<AgentAssignmentListResultV1>;
  readonly getProject?: (projectId: string) => Promise<LibraryProject | null>;
  readonly now?: () => number;
  readonly fanOutId?: string;
}

export type ProjectFanOutSnapshotOpenResultV1 =
  | Readonly<{ readonly opened: true }>
  | Readonly<{ readonly opened: false; readonly reason: string }>;

export interface ProjectFanOutOpenDepsV1 extends ProjectFanOutStartDepsV1 {
  readonly canAddDocumentTab: boolean | (() => boolean);
  readonly openFileByMode: (file: File, mode: 'open') => Promise<void>;
  readonly openLibrarySnapshotInTab: (
    tileDocumentId: string,
    title: string,
  ) => Promise<ProjectFanOutSnapshotOpenResultV1>;
  readonly resolveDocumentFile: (documentRef: LibraryDocumentRef) => Promise<File | null>;
  readonly touchProjectOpened?: (projectId: string, documentRefId: string) => Promise<unknown> | unknown;
  readonly publishDraft?: (brief: string) => void;
  readonly openWorkspace?: () => void;
  readonly hasLiveRun?: () => boolean;
  readonly hasPendingDraft?: () => boolean;
  readonly isComposerOccupied?: () => boolean;
}

export interface ProjectFanOutOutcomeDepsV1 {
  readonly store?: AgentProjectFanOutStorePortV1;
}

let bound: AgentProjectFanOutTargetBindingV1 | null = null;

type ProjectFanOutStartFailureV1 = Exclude<ProjectFanOutStartResultV1, { readonly code: 'fanout-started' }>;
type ProjectFanOutAdvanceFailureV1 = Exclude<ProjectFanOutAdvanceResultV1, { readonly code: 'target-open' }>;

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

function startFailure(
  code: ProjectFanOutStartFailureV1['code'],
  reason?: string,
): ProjectFanOutStartFailureV1 {
  return freeze({ code, ...(reason ? { reason } : {}) });
}

function advanceFailure(
  code: ProjectFanOutAdvanceFailureV1['code'],
  reason?: string,
): ProjectFanOutAdvanceFailureV1 {
  return freeze({ code, ...(reason ? { reason } : {}) });
}

function storeFor(deps: Pick<ProjectFanOutStartDepsV1, 'store'>): AgentProjectFanOutStorePortV1 {
  return deps.store ?? defaultAgentProjectFanOutStore();
}

function assignmentReader(deps: Pick<ProjectFanOutStartDepsV1, 'listAssignments'>): () => Promise<AgentAssignmentListResultV1> {
  return deps.listAssignments ?? (() => listAgentAssignmentsV1());
}

function projectReader(deps: Pick<ProjectFanOutStartDepsV1, 'getProject'>): (projectId: string) => Promise<LibraryProject | null> {
  return deps.getProject ?? loadProject;
}

function currentTime(deps: Pick<ProjectFanOutStartDepsV1, 'now'>): number {
  return (deps.now ?? Date.now)();
}

function defaultLiveRun(): boolean {
  return useAgentWorkspaceStore.getState().liveRunGuard;
}

function defaultPendingDraft(): boolean {
  return useAgentWorkspaceGoalDraftStore.getState().pending !== null;
}

function defaultComposerOccupied(): boolean {
  return useAgentWorkspaceGoalDraftStore.getState().composerOccupied;
}

function runSurfaceLocked(deps: ProjectFanOutOpenDepsV1): boolean {
  try {
    return (deps.hasLiveRun ?? defaultLiveRun)()
      || (deps.hasPendingDraft ?? defaultPendingDraft)()
      || (deps.isComposerOccupied ?? defaultComposerOccupied)();
  } catch {
    return true;
  }
}

function tabCapacityAvailable(deps: ProjectFanOutOpenDepsV1): boolean {
  try {
    return typeof deps.canAddDocumentTab === 'function'
      ? deps.canAddDocumentTab()
      : deps.canAddDocumentTab;
  } catch {
    return false;
  }
}

function assignmentLoadProblem(
  loaded: AgentAssignmentListResultV1,
): Readonly<{ readonly code: 'assignment-store-unavailable' | 'assignment-store-unreadable'; readonly reason?: string }> | null {
  if (loaded.status === 'unavailable') return freeze({ code: 'assignment-store-unavailable', reason: loaded.reason });
  if (loaded.status === 'unreadable') return freeze({ code: 'assignment-store-unreadable', reason: loaded.reason });
  return null;
}

function mapStoreUpdateFailure(result: AgentProjectFanOutStoreUpdateResultV1): ProjectFanOutAdvanceResultV1 {
  if (result.status === 'conflict') return advanceFailure('fanout-conflict');
  if (result.status === 'unavailable') return advanceFailure('fanout-store-unavailable', result.reason);
  if (result.status === 'corrupt') return advanceFailure('fanout-store-corrupt', result.reason);
  return advanceFailure('ledger-update-refused');
}

export async function startProjectFanOut(
  input: Readonly<{
    readonly assignmentId: string;
    readonly projectId: string;
    readonly documentRefIds: readonly string[];
  }>,
  deps: ProjectFanOutStartDepsV1 = {},
): Promise<ProjectFanOutStartResultV1> {
  try {
    const loadedAssignments = await assignmentReader(deps)();
    const assignmentFailure = assignmentLoadProblem(loadedAssignments);
    if (assignmentFailure) return startFailure(assignmentFailure.code, assignmentFailure.reason);
    if (loadedAssignments.status !== 'ready') return startFailure('assignment-store-unreadable');
    const assignment = loadedAssignments.assignments.find((candidate) => candidate.id === input.assignmentId);
    if (!assignment) return startFailure('assignment-not-found');
    if (assignment.lifecycle === 'closed') return startFailure('assignment-closed');
    if (assignment.scope.kind !== 'project' || assignment.scope.projectId !== input.projectId) {
      return startFailure('assignment-scope-mismatch');
    }
    const project = await projectReader(deps)(input.projectId);
    if (!project) return startFailure('project-not-found');
    const now = currentTime(deps);
    const plan = await createAgentProjectFanOutPlanV1({
      assignment,
      project,
      documentRefIds: input.documentRefIds,
    }, { createdAt: now });
    if (!plan.ok) {
      if (plan.code === 'assignment-closed') return startFailure('assignment-closed');
      if (plan.code === 'assignment-scope-mismatch') return startFailure('assignment-scope-mismatch');
      if (plan.code === 'assignment-brief-unstable') return startFailure('assignment-brief-unstable');
      return startFailure('project-targets-invalid');
    }
    const record = await createAgentProjectFanOutRecordV1(plan.plan, { now, id: deps.fanOutId });
    if (!record.ok) return startFailure('fanout-create-refused', record.problem);
    const stored = await storeFor(deps).create(record.record);
    if (stored.status === 'stored') {
      return freeze({ code: 'fanout-started' as const, fanOutId: stored.record.id, record: stored.record });
    }
    if (stored.status === 'at-capacity') return startFailure('fanout-at-capacity');
    if (stored.status === 'unavailable') return startFailure('fanout-store-unavailable', stored.reason);
    if (stored.status === 'corrupt') return startFailure('fanout-store-corrupt', stored.reason);
    return startFailure('fanout-create-refused');
  } catch (error) {
    return startFailure('fanout-create-refused', error instanceof Error ? error.message : undefined);
  }
}

async function persistSkip(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  reason: string,
  deps: ProjectFanOutOpenDepsV1,
): Promise<void> {
  const next = await skipAgentProjectFanOutTargetV1(record, { ordinal, reason, endedAt: currentTime(deps) });
  if (!next.ok) return;
  await storeFor(deps).update({
    id: record.id,
    expectedRecordDigest: record.recordDigest,
    next: next.record,
  });
}

async function persistUncertain(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  deps: ProjectFanOutOpenDepsV1,
): Promise<void> {
  const next = await markAgentProjectFanOutTargetUncertainV1(record, { ordinal, updatedAt: currentTime(deps) });
  if (!next.ok) return;
  await storeFor(deps).update({
    id: record.id,
    expectedRecordDigest: record.recordDigest,
    next: next.record,
  });
}

function touchOpenedProject(projectId: string, documentRefId: string, deps: ProjectFanOutOpenDepsV1): void {
  if (!deps.touchProjectOpened) return;
  try {
    void Promise.resolve(deps.touchProjectOpened(projectId, documentRefId)).catch(() => undefined);
  } catch {
    // Analytics linkage is best-effort and never changes traversal currency.
  }
}

export async function advanceProjectFanOut(
  fanOutId: string,
  deps: ProjectFanOutOpenDepsV1,
): Promise<ProjectFanOutAdvanceResultV1> {
  try {
    const loaded = await storeFor(deps).load(fanOutId);
    if (loaded.status === 'not-found') return advanceFailure('fanout-not-found');
    if (loaded.status === 'unavailable') return advanceFailure('fanout-store-unavailable', loaded.reason);
    if (loaded.status === 'corrupt') return advanceFailure('fanout-store-corrupt', loaded.reason);
    const record = loaded.record;
    if (record.lifecycle === 'closed') return advanceFailure('fanout-closed');
    if (record.lifecycle === 'parked') return advanceFailure('fanout-parked');
    const problem = fanOutLedgerProblem(record);
    if (problem) return advanceFailure('ledger-unsafe', problem);
    const ordinal = completedAgentProjectFanOutTargetsV1(record);
    if (ordinal >= record.items.length) return advanceFailure('fanout-complete');
    const item = record.items[ordinal]!;
    if (item.status === 'open') return advanceFailure('open-target-blocks-advance');
    if (item.status === 'running') return advanceFailure('running-target-blocks-advance');
    if (item.status === 'awaiting-review') return advanceFailure('target-review-required');
    if (item.status === 'uncertain') return advanceFailure('uncertain-target-blocks-advance');
    if (ordinal > 0 && record.canaryDecision !== 'accepted') return advanceFailure('canary-not-accepted');

    const loadedAssignments = await assignmentReader(deps)();
    const assignmentLoadFailure = assignmentLoadProblem(loadedAssignments);
    if (assignmentLoadFailure) return advanceFailure(assignmentLoadFailure.code, assignmentLoadFailure.reason);
    if (loadedAssignments.status !== 'ready') return advanceFailure('assignment-store-unreadable');
    const assignment = loadedAssignments.assignments.find((candidate) => candidate.id === record.plan.assignmentId) ?? null;
    const assignmentProblem = await agentProjectFanOutAssignmentProblemV1(record.plan, assignment);
    if (assignmentProblem === 'assignment-missing') return advanceFailure('assignment-not-found');
    if (assignmentProblem) return advanceFailure(assignmentProblem);

    const project = await projectReader(deps)(record.plan.projectId);
    if (agentProjectFanOutProjectProblemV1(record.plan, project) !== null || !project) {
      return advanceFailure('project-changed');
    }
    const documentRef = project.documents.find((candidate) => candidate.id === item.documentRefId);
    if (!documentRef) return advanceFailure('project-changed');
    if (!tabCapacityAvailable(deps)) return advanceFailure('tab-capacity');
    if (runSurfaceLocked(deps)) return advanceFailure('resume-required');

    const opened = await markAgentProjectFanOutTargetOpenV1(record, {
      ordinal,
      openedAt: currentTime(deps),
    });
    if (!opened.ok) return advanceFailure('ledger-update-refused', opened.problem);
    const reserved = await storeFor(deps).update({
      id: record.id,
      expectedRecordDigest: record.recordDigest,
      next: opened.record,
    });
    if (reserved.status !== 'updated') return mapStoreUpdateFailure(reserved);
    const reservedRecord = reserved.record;

    let confirmedOpen = false;
    if (documentRef.source.kind === 'placeholder') {
      await persistSkip(reservedRecord, ordinal, 'document-unavailable', deps);
      return advanceFailure('target-unavailable');
    }
    if (documentRef.source.kind === 'snapshot') {
      let result: ProjectFanOutSnapshotOpenResultV1;
      try {
        result = await deps.openLibrarySnapshotInTab(documentRef.source.tileDocumentId, documentRef.title);
      } catch {
        await persistUncertain(reservedRecord, ordinal, deps);
        return advanceFailure('target-open-uncertain');
      }
      if (!result.opened) {
        await persistSkip(reservedRecord, ordinal, 'snapshot-open-refused', deps);
        return advanceFailure('target-unavailable', result.reason);
      }
      confirmedOpen = true;
    } else {
      let file: File | null;
      try {
        file = await deps.resolveDocumentFile(documentRef);
      } catch {
        await persistSkip(reservedRecord, ordinal, 'document-unavailable', deps);
        return advanceFailure('target-unavailable');
      }
      if (!file) {
        await persistSkip(reservedRecord, ordinal, 'document-unavailable', deps);
        return advanceFailure('target-unavailable');
      }
      try {
        await deps.openFileByMode(file, 'open');
      } catch {
        await persistUncertain(reservedRecord, ordinal, deps);
        return advanceFailure('target-open-uncertain');
      }
      confirmedOpen = true;
    }
    if (!confirmedOpen) return advanceFailure('target-unavailable');
    touchOpenedProject(project.id, documentRef.id, deps);

    // An awaited document open is a scheduling boundary. Re-check all three
    // locks before the draft can overwrite or collide with a newly-live run.
    if (runSurfaceLocked(deps)) {
      await persistUncertain(reservedRecord, ordinal, deps);
      return advanceFailure('resume-required');
    }
    try {
      (deps.publishDraft ?? publishAgentWorkspaceGoalDraft)(assignment!.brief);
    } catch {
      await persistUncertain(reservedRecord, ordinal, deps);
      return advanceFailure('target-open-uncertain');
    }
    bound = freeze({ fanOutId: record.id, ordinal });
    try {
      (deps.openWorkspace ?? openAgentWorkspace)();
    } catch {
      // The exact draft and foreground binding already exist; focus is best-effort.
    }
    return freeze({ code: 'target-open' as const, ordinal, documentRefId: documentRef.id });
  } catch (error) {
    return advanceFailure('ledger-update-refused', error instanceof Error ? error.message : undefined);
  }
}

/** One-shot foreground correlation for a future workspace owner. */
export function consumeBoundProjectFanOutTarget(): AgentProjectFanOutTargetBindingV1 | null {
  const current = bound;
  bound = null;
  return current;
}

/**
 * Best-effort terminal witness. It leaves the row `awaiting-review`; the human
 * Reviewed/Skip/Stop decision remains separate and must be persisted by the
 * future mounted controller.
 */
export function recordProjectFanOutTargetOutcome(
  input: Readonly<{
    readonly fanOutId: string;
    readonly ordinal: number;
    readonly runKey: string;
    readonly terminalStatus: string;
    readonly endedAt: number;
  }>,
  deps: ProjectFanOutOutcomeDepsV1 = {},
): void {
  void (async () => {
    try {
      const store = storeFor(deps);
      const loaded = await store.load(input.fanOutId);
      if (loaded.status !== 'loaded') return;
      const next = await recordAgentProjectFanOutTargetOutcomeV1(loaded.record, input);
      if (!next.ok) return;
      await store.update({
        id: loaded.record.id,
        expectedRecordDigest: loaded.record.recordDigest,
        next: next.record,
      });
    } catch {
      // Best-effort by contract; a fan-out witness cannot affect a run outcome.
    }
  })();
}

export function clearProjectFanOutConductorForTests(): void {
  bound = null;
}
