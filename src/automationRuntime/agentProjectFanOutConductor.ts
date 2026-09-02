/**
 * AX17 — harness-side traversal for one project goal, one document at a time.
 *
 * This dormant conductor starts no Agent Run and grants no authority. Its only
 * agent-side effects are publishing an ordinary goal draft and focusing the
 * existing Agent workspace. Each target is opened only after a durable CAS
 * reservation, and any persisted reserved/open/running/uncertain row blocks replay
 * after reload until a human explicitly resolves it.
 */
import {
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { openAgentWorkspace, useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import { listAgentAssignmentsV1, type AgentAssignmentListResultV1 } from '@/lib/automation/agent/agentAssignmentStore';
import {
  completedAgentProjectFanOutTargetsV1,
  confirmAgentProjectFanOutTargetOpenedV1,
  createAgentProjectFanOutRecordV1,
  fanOutLedgerProblem,
  markAgentProjectFanOutTargetUncertainV1,
  quarantineAgentProjectFanOutAfterReloadV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  reserveAgentProjectFanOutTargetV1,
  skipAgentProjectFanOutTargetV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/project/agentProjectFanOutLedger';
import {
  agentProjectFanOutAssignmentProblemV1,
  agentProjectFanOutProjectProblemV1,
  createAgentProjectFanOutPlanV1,
} from '@/lib/automation/agent/project/agentProjectFanOutPlan';
import {
  defaultAgentProjectFanOutStore,
  type AgentProjectFanOutStorePortV1,
  type AgentProjectFanOutStoreUpdateResultV1,
} from '@/lib/automation/agent/project/agentProjectFanOutStore';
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
        | 'reserved-target-blocks-advance'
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

export type ProjectFanOutDocumentOpenResultV1 =
  | Readonly<{ readonly opened: true; readonly documentRefId: string }>
  | Readonly<{ readonly opened: false; readonly reason: string }>;

/**
 * Scratch-only preparation for a future Canvas adapter. Preparation must not
 * add a tab or change the active document. `commit` is deliberately
 * synchronous so no browser task can interleave after the conductor's final
 * live-lock check; `discard` releases only uncommitted scratch resources.
 */
export type ProjectFanOutDocumentPreparationResultV1 =
  | Readonly<{
      readonly prepared: true;
      readonly documentRefId: string;
      readonly commit: () => ProjectFanOutDocumentOpenResultV1;
      readonly discard: () => void;
    }>
  | Readonly<{ readonly prepared: false; readonly reason: string }>;

export interface ProjectFanOutOpenDepsV1 extends ProjectFanOutStartDepsV1 {
  /** A live getter: every awaited boundary invalidates a captured capacity value. */
  readonly canAddDocumentTab: () => boolean;
  /** A future host must prepare off-document, then expose an exact, synchronous commit. */
  readonly prepareFileByMode: (file: File, mode: 'open') => Promise<ProjectFanOutDocumentPreparationResultV1>;
  readonly prepareLibrarySnapshotForTab: (
    tileDocumentId: string,
    title: string,
  ) => Promise<ProjectFanOutDocumentPreparationResultV1>;
  readonly resolveDocumentFile: (documentRef: LibraryDocumentRef) => Promise<File | null>;
  /** Live active-document witness, re-read after confirmed-open persistence. */
  readonly activeDocumentRefId: () => string | null;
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

export type ProjectFanOutReloadResultV1 =
  | Readonly<{ readonly code: 'fanout-quarantined'; readonly ordinal: number }>
  | Readonly<{ readonly code: 'no-recovery-required' }>
  | Readonly<{
      readonly code:
        | 'fanout-not-found'
        | 'fanout-store-unavailable'
        | 'fanout-store-corrupt'
        | 'ledger-unsafe'
        | 'fanout-conflict'
        | 'ledger-update-refused';
      readonly reason?: string;
    }>;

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
    return deps.canAddDocumentTab();
  } catch {
    return false;
  }
}

function activeDocumentMatches(documentRefId: string, deps: ProjectFanOutOpenDepsV1): boolean {
  try {
    return deps.activeDocumentRefId() === documentRefId;
  } catch {
    return false;
  }
}

function sameDocumentSource(left: LibraryDocumentRef, right: LibraryDocumentRef): boolean {
  if (left.source.kind !== right.source.kind) return false;
  if (left.source.kind === 'snapshot' && right.source.kind === 'snapshot') {
    return left.source.tileDocumentId === right.source.tileDocumentId;
  }
  return left.source.kind === 'handle' && right.source.kind === 'handle';
}

function discardPreparedDocument(
  prepared: Extract<ProjectFanOutDocumentPreparationResultV1, { readonly prepared: true }>,
): void {
  try {
    prepared.discard();
  } catch {
    // Scratch cleanup is best-effort; it must never widen document authority.
  }
}

function assignmentLoadProblem(
  loaded: AgentAssignmentListResultV1,
): Readonly<{ readonly code: 'assignment-store-unavailable' | 'assignment-store-unreadable'; readonly reason?: string }> | null {
  if (loaded.status === 'unavailable') return freeze({ code: 'assignment-store-unavailable', reason: loaded.reason });
  if (loaded.status === 'unreadable') return freeze({ code: 'assignment-store-unreadable', reason: loaded.reason });
  return null;
}

function mapStoreUpdateFailure(result: AgentProjectFanOutStoreUpdateResultV1): ProjectFanOutAdvanceFailureV1 {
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
): Promise<ProjectFanOutAdvanceFailureV1 | null> {
  const next = await skipAgentProjectFanOutTargetV1(record, { ordinal, reason, endedAt: currentTime(deps) });
  if (!next.ok) return advanceFailure('ledger-update-refused', next.problem);
  const stored = await storeFor(deps).update({
    id: record.id,
    expectedRecordDigest: record.recordDigest,
    next: next.record,
  });
  return stored.status === 'updated' ? null : mapStoreUpdateFailure(stored);
}

async function persistUncertain(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  deps: ProjectFanOutOpenDepsV1,
): Promise<ProjectFanOutAdvanceFailureV1 | null> {
  const next = await markAgentProjectFanOutTargetUncertainV1(record, { ordinal, updatedAt: currentTime(deps) });
  if (!next.ok) return advanceFailure('ledger-update-refused', next.problem);
  const stored = await storeFor(deps).update({
    id: record.id,
    expectedRecordDigest: record.recordDigest,
    next: next.record,
  });
  return stored.status === 'updated' ? null : mapStoreUpdateFailure(stored);
}

async function refuseAfterReservation(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  refusal: ProjectFanOutAdvanceFailureV1,
  deps: ProjectFanOutOpenDepsV1,
): Promise<ProjectFanOutAdvanceFailureV1> {
  const persistenceFailure = await persistUncertain(record, ordinal, deps);
  return persistenceFailure ?? refusal;
}

function touchOpenedProject(projectId: string, documentRefId: string, deps: ProjectFanOutOpenDepsV1): void {
  if (!deps.touchProjectOpened) return;
  try {
    void Promise.resolve(deps.touchProjectOpened(projectId, documentRefId)).catch(() => undefined);
  } catch {
    // Analytics linkage is best-effort and never changes traversal currency.
  }
}

/**
 * Cold-start-only recovery seam for the future mounted controller. It performs
 * one narrowing CAS and no document, draft, workspace, run, or provider side
 * effect. Ordinary loads and React remounts must not call it.
 */
export async function quarantineProjectFanOutAfterReload(
  fanOutId: string,
  deps: ProjectFanOutStartDepsV1 = {},
): Promise<ProjectFanOutReloadResultV1> {
  try {
    const store = storeFor(deps);
    const loaded = await store.load(fanOutId);
    if (loaded.status === 'not-found') return freeze({ code: 'fanout-not-found' as const });
    if (loaded.status === 'unavailable') {
      return freeze({ code: 'fanout-store-unavailable' as const, reason: loaded.reason });
    }
    if (loaded.status === 'corrupt') {
      return freeze({ code: 'fanout-store-corrupt' as const, reason: loaded.reason });
    }
    const problem = fanOutLedgerProblem(loaded.record);
    if (problem) return freeze({ code: 'ledger-unsafe' as const, reason: problem });
    const ordinal = completedAgentProjectFanOutTargetsV1(loaded.record);
    const item = loaded.record.items[ordinal];
    if (!item || (item.status !== 'reserved' && item.status !== 'open' && item.status !== 'running')) {
      return freeze({ code: 'no-recovery-required' as const });
    }
    const quarantined = await quarantineAgentProjectFanOutAfterReloadV1(
      loaded.record,
      currentTime(deps),
    );
    if (!quarantined.ok) return freeze({ code: 'ledger-update-refused' as const, reason: quarantined.problem });
    const stored = await store.update({
      id: loaded.record.id,
      expectedRecordDigest: loaded.record.recordDigest,
      next: quarantined.record,
    });
    if (stored.status === 'updated') return freeze({ code: 'fanout-quarantined' as const, ordinal });
    if (stored.status === 'conflict') return freeze({ code: 'fanout-conflict' as const });
    if (stored.status === 'unavailable') {
      return freeze({ code: 'fanout-store-unavailable' as const, reason: stored.reason });
    }
    if (stored.status === 'corrupt') {
      return freeze({ code: 'fanout-store-corrupt' as const, reason: stored.reason });
    }
    return freeze({ code: 'ledger-update-refused' as const });
  } catch (error) {
    return freeze({
      code: 'ledger-update-refused' as const,
      ...(error instanceof Error && error.message ? { reason: error.message } : {}),
    });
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
    if (item.status === 'reserved') return advanceFailure('reserved-target-blocks-advance');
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

    let resolvedFile: File | null = null;
    if (documentRef.source.kind === 'placeholder') {
      const persistenceFailure = await persistSkip(record, ordinal, 'document-unavailable', deps);
      return persistenceFailure ?? advanceFailure('target-unavailable');
    }
    if (documentRef.source.kind === 'handle') {
      try {
        resolvedFile = await deps.resolveDocumentFile(documentRef);
      } catch {
        const persistenceFailure = await persistSkip(record, ordinal, 'document-unavailable', deps);
        return persistenceFailure ?? advanceFailure('target-unavailable');
      }
      if (!resolvedFile) {
        const persistenceFailure = await persistSkip(record, ordinal, 'document-unavailable', deps);
        return persistenceFailure ?? advanceFailure('target-unavailable');
      }
    }
    if (!tabCapacityAvailable(deps)) return advanceFailure('tab-capacity');
    if (runSurfaceLocked(deps)) return advanceFailure('resume-required');

    const reservation = await reserveAgentProjectFanOutTargetV1(record, {
      ordinal,
      reservedAt: currentTime(deps),
    });
    if (!reservation.ok) return advanceFailure('ledger-update-refused', reservation.problem);
    const reserved = await storeFor(deps).update({
      id: record.id,
      expectedRecordDigest: record.recordDigest,
      next: reservation.record,
    });
    if (reserved.status !== 'updated') return mapStoreUpdateFailure(reserved);
    const reservedRecord = reserved.record;

    // Assignment/project reads are awaited scheduling boundaries. Repeat them
    // after the reservation so the final capacity/lock check immediately
    // precedes the only document-open call.
    const finalAssignments = await assignmentReader(deps)();
    const finalAssignmentLoadFailure = assignmentLoadProblem(finalAssignments);
    if (finalAssignmentLoadFailure) {
      return refuseAfterReservation(
        reservedRecord,
        ordinal,
        advanceFailure(finalAssignmentLoadFailure.code, finalAssignmentLoadFailure.reason),
        deps,
      );
    }
    if (finalAssignments.status !== 'ready') {
      return refuseAfterReservation(
        reservedRecord,
        ordinal,
        advanceFailure('assignment-store-unreadable'),
        deps,
      );
    }
    const finalAssignment = finalAssignments.assignments
      .find((candidate) => candidate.id === record.plan.assignmentId) ?? null;
    const finalAssignmentProblem = await agentProjectFanOutAssignmentProblemV1(record.plan, finalAssignment);
    if (finalAssignmentProblem) {
      const code = finalAssignmentProblem === 'assignment-missing'
        ? 'assignment-not-found'
        : finalAssignmentProblem;
      return refuseAfterReservation(reservedRecord, ordinal, advanceFailure(code), deps);
    }
    const finalProject = await projectReader(deps)(record.plan.projectId);
    if (agentProjectFanOutProjectProblemV1(record.plan, finalProject) !== null || !finalProject) {
      return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('project-changed'), deps);
    }
    const finalDocumentRef = finalProject.documents.find((candidate) => candidate.id === item.documentRefId);
    if (!finalDocumentRef || finalDocumentRef.source.kind !== documentRef.source.kind) {
      return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('project-changed'), deps);
    }
    if (!tabCapacityAvailable(deps)) {
      return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('tab-capacity'), deps);
    }
    if (runSurfaceLocked(deps)) {
      return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('resume-required'), deps);
    }

    let preparation: ProjectFanOutDocumentPreparationResultV1;
    try {
      preparation = finalDocumentRef.source.kind === 'snapshot'
        ? await deps.prepareLibrarySnapshotForTab(finalDocumentRef.source.tileDocumentId, finalDocumentRef.title)
        : await deps.prepareFileByMode(resolvedFile!, 'open');
    } catch {
      const reasonCode = finalDocumentRef.source.kind === 'snapshot'
        ? 'snapshot-open-refused'
        : 'document-open-refused';
      const persistenceFailure = await persistSkip(reservedRecord, ordinal, reasonCode, deps);
      return persistenceFailure ?? advanceFailure('target-unavailable');
    }
    if (!preparation.prepared) {
      const reasonCode = finalDocumentRef.source.kind === 'snapshot'
        ? 'snapshot-open-refused'
        : 'document-open-refused';
      const persistenceFailure = await persistSkip(reservedRecord, ordinal, reasonCode, deps);
      return persistenceFailure ?? advanceFailure('target-unavailable', preparation.reason);
    }

    let exactCommitSucceeded = false;
    try {
      if (preparation.documentRefId !== finalDocumentRef.id) {
        await persistUncertain(reservedRecord, ordinal, deps);
        return advanceFailure('target-open-uncertain');
      }

      // Preparation is awaited and therefore cannot carry any currentness or
      // lock proof. Re-read every durable witness, capacity, and foreground
      // lock before the conductor alone invokes the synchronous commit.
      const commitAssignments = await assignmentReader(deps)();
      const commitAssignmentLoadFailure = assignmentLoadProblem(commitAssignments);
      if (commitAssignmentLoadFailure) {
        return refuseAfterReservation(
          reservedRecord,
          ordinal,
          advanceFailure(commitAssignmentLoadFailure.code, commitAssignmentLoadFailure.reason),
          deps,
        );
      }
      if (commitAssignments.status !== 'ready') {
        return refuseAfterReservation(
          reservedRecord,
          ordinal,
          advanceFailure('assignment-store-unreadable'),
          deps,
        );
      }
      const commitAssignment = commitAssignments.assignments
        .find((candidate) => candidate.id === record.plan.assignmentId) ?? null;
      const commitAssignmentProblem = await agentProjectFanOutAssignmentProblemV1(record.plan, commitAssignment);
      if (commitAssignmentProblem) {
        const code = commitAssignmentProblem === 'assignment-missing'
          ? 'assignment-not-found'
          : commitAssignmentProblem;
        return refuseAfterReservation(reservedRecord, ordinal, advanceFailure(code), deps);
      }
      const commitProject = await projectReader(deps)(record.plan.projectId);
      if (agentProjectFanOutProjectProblemV1(record.plan, commitProject) !== null || !commitProject) {
        return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('project-changed'), deps);
      }
      const commitDocumentRef = commitProject.documents
        .find((candidate) => candidate.id === item.documentRefId);
      if (!commitDocumentRef || !sameDocumentSource(finalDocumentRef, commitDocumentRef)) {
        return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('project-changed'), deps);
      }
      if (!tabCapacityAvailable(deps)) {
        return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('tab-capacity'), deps);
      }
      if (runSurfaceLocked(deps)) {
        return refuseAfterReservation(reservedRecord, ordinal, advanceFailure('resume-required'), deps);
      }

      let openResult: ProjectFanOutDocumentOpenResultV1;
      try {
        openResult = preparation.commit();
      } catch {
        await persistUncertain(reservedRecord, ordinal, deps);
        return advanceFailure('target-open-uncertain');
      }
      if (!openResult.opened) {
        const reasonCode = finalDocumentRef.source.kind === 'snapshot'
          ? 'snapshot-open-refused'
          : 'document-open-refused';
        const persistenceFailure = await persistSkip(reservedRecord, ordinal, reasonCode, deps);
        return persistenceFailure ?? advanceFailure('target-unavailable', openResult.reason);
      }
      if (openResult.documentRefId !== finalDocumentRef.id) {
        await persistUncertain(reservedRecord, ordinal, deps);
        return advanceFailure('target-open-uncertain');
      }
      exactCommitSucceeded = true;
    } catch {
      await persistUncertain(reservedRecord, ordinal, deps);
      return advanceFailure('target-open-uncertain');
    } finally {
      if (!exactCommitSucceeded) discardPreparedDocument(preparation);
    }

    const confirmed = await confirmAgentProjectFanOutTargetOpenedV1(reservedRecord, {
      ordinal,
      openedAt: currentTime(deps),
    });
    if (!confirmed.ok) {
      await persistUncertain(reservedRecord, ordinal, deps);
      return advanceFailure('target-open-uncertain');
    }
    const storedConfirmation = await storeFor(deps).update({
      id: record.id,
      expectedRecordDigest: reservedRecord.recordDigest,
      next: confirmed.record,
    });
    if (storedConfirmation.status !== 'updated') {
      await persistUncertain(reservedRecord, ordinal, deps);
      return advanceFailure('target-open-uncertain');
    }
    const confirmedRecord = storedConfirmation.record;

    // Confirmed-open persistence is another awaited boundary. Re-read the
    // Assignment/project and active document before publishing the brief.
    const publicationAssignments = await assignmentReader(deps)();
    const publicationAssignmentLoadFailure = assignmentLoadProblem(publicationAssignments);
    if (publicationAssignmentLoadFailure) {
      return refuseAfterReservation(
        confirmedRecord,
        ordinal,
        advanceFailure(publicationAssignmentLoadFailure.code, publicationAssignmentLoadFailure.reason),
        deps,
      );
    }
    if (publicationAssignments.status !== 'ready') {
      return refuseAfterReservation(
        confirmedRecord,
        ordinal,
        advanceFailure('assignment-store-unreadable'),
        deps,
      );
    }
    const publicationAssignment = publicationAssignments.assignments
      .find((candidate) => candidate.id === record.plan.assignmentId) ?? null;
    const publicationAssignmentProblem = await agentProjectFanOutAssignmentProblemV1(
      record.plan,
      publicationAssignment,
    );
    if (publicationAssignmentProblem) {
      const code = publicationAssignmentProblem === 'assignment-missing'
        ? 'assignment-not-found'
        : publicationAssignmentProblem;
      return refuseAfterReservation(confirmedRecord, ordinal, advanceFailure(code), deps);
    }
    const publicationProject = await projectReader(deps)(record.plan.projectId);
    if (agentProjectFanOutProjectProblemV1(record.plan, publicationProject) !== null || !publicationProject) {
      return refuseAfterReservation(confirmedRecord, ordinal, advanceFailure('project-changed'), deps);
    }
    const publicationDocumentRef = publicationProject.documents
      .find((candidate) => candidate.id === finalDocumentRef.id);
    if (!publicationDocumentRef || publicationDocumentRef.source.kind !== finalDocumentRef.source.kind) {
      return refuseAfterReservation(confirmedRecord, ordinal, advanceFailure('project-changed'), deps);
    }
    if (!activeDocumentMatches(publicationDocumentRef.id, deps)) {
      return refuseAfterReservation(
        confirmedRecord,
        ordinal,
        advanceFailure('target-open-uncertain'),
        deps,
      );
    }

    // An awaited document open is a scheduling boundary. Re-check all three
    // locks before the draft can overwrite or collide with a newly-live run.
    if (runSurfaceLocked(deps)) {
      await persistUncertain(confirmedRecord, ordinal, deps);
      return advanceFailure('resume-required');
    }
    touchOpenedProject(publicationProject.id, publicationDocumentRef.id, deps);
    try {
      (deps.publishDraft ?? publishAgentWorkspaceGoalDraft)(publicationAssignment!.brief);
    } catch {
      await persistUncertain(confirmedRecord, ordinal, deps);
      return advanceFailure('target-open-uncertain');
    }
    bound = freeze({ fanOutId: record.id, ordinal });
    try {
      (deps.openWorkspace ?? openAgentWorkspace)();
    } catch {
      // The exact draft and foreground binding already exist; focus is best-effort.
    }
    return freeze({ code: 'target-open' as const, ordinal, documentRefId: finalDocumentRef.id });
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
