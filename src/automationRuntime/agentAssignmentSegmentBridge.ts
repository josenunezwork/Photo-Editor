/**
 * The Assignment → workspace segment seam (ADR 0058).
 *
 * `startAgentAssignmentSegment` drafts an Assignment's brief into the goal
 * composer and focuses the Agent workspace. **It starts nothing and grants
 * nothing**: the only two effects reachable from here are
 * `publishAgentWorkspaceGoalDraft` (whose module contract is "draft only")
 * and `openAgentWorkspace` (focus). Every review step that stands between a
 * hand-typed goal and an edit still stands between an Assignment segment and
 * an edit — each segment re-prepares from zero.
 *
 * The bound `{ assignmentId, segmentId }` pair is foreground-only, single-use
 * state on the `interactiveAgentRunRecoveryBridge` model: the workspace side
 * (AX9) consumes it exactly once at run start and reports the terminal
 * outcome back through `recordAgentAssignmentSegmentOutcome`, which is
 * best-effort by contract — a store failure can never affect a run.
 */
import { publishAgentWorkspaceGoalDraft, useAgentWorkspaceGoalDraftStore } from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { openAgentWorkspace } from '@/lib/automation/agent/agentWorkspaceLayout';
import {
  appendPendingAgentAssignmentSegmentV1,
  closePendingAgentAssignmentSegmentV1,
} from '@/lib/automation/agent/agentAssignmentRecord';
import { listAgentAssignmentsV1, updateAgentAssignmentV1 } from '@/lib/automation/agent/agentAssignmentStore';

export interface AgentAssignmentSegmentBindingV1 {
  readonly assignmentId: string;
  readonly segmentId: string;
}

export type AgentAssignmentSegmentStartResultV1 =
  | Readonly<{ readonly code: 'segment-started'; readonly assignmentId: string; readonly segmentId: string }>
  | Readonly<{
      readonly code:
        | 'assignment-not-found'
        | 'assignment-closed'
        | 'assignment-store-unavailable'
        | 'assignment-store-unreadable'
        | 'assignment-update-refused'
        | 'composer-occupied'
        | 'draft-publish-failed';
    }>;

export interface AgentAssignmentSegmentBridgeRuntime {
  readonly storage?: Storage | null;
  readonly now?: () => number;
  readonly publishDraft?: (text: string) => void;
  readonly openWorkspace?: () => void;
  readonly isComposerOccupied?: () => boolean;
}

let bound: AgentAssignmentSegmentBindingV1 | null = null;

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

function failure(code: Exclude<AgentAssignmentSegmentStartResultV1['code'], 'segment-started'>): AgentAssignmentSegmentStartResultV1 {
  return freeze({ code });
}

function composerOccupied(): boolean {
  return useAgentWorkspaceGoalDraftStore.getState().composerOccupied;
}

/**
 * Drafts the brief and focuses the workspace. Starts nothing, grants nothing.
 * Appends a pending segment to the Assignment first, so the record is honest
 * even if the operator then walks away: an unfinished segment is closed as
 * `segment-unwitnessed` by the next start, never invented into an outcome.
 */
export async function startAgentAssignmentSegment(
  assignmentId: string,
  runtime: AgentAssignmentSegmentBridgeRuntime = {},
): Promise<AgentAssignmentSegmentStartResultV1> {
  try {
    const loaded = await listAgentAssignmentsV1(runtime.storage);
    if (loaded.status === 'unavailable') return failure('assignment-store-unavailable');
    if (loaded.status !== 'ready') return failure('assignment-store-unreadable');
    const record = loaded.assignments.find((candidate) => candidate.id === assignmentId);
    if (!record) return failure('assignment-not-found');
    if (record.lifecycle === 'closed') return failure('assignment-closed');
    // The composer holds the operator's own unfinished text; an Assignment
    // never overwrites it (the Studio handoff's occupancy rule).
    try {
      if ((runtime.isComposerOccupied ?? composerOccupied)()) return failure('composer-occupied');
    } catch {
      return failure('composer-occupied');
    }
    const now = (runtime.now ?? Date.now)();
    const appended = await appendPendingAgentAssignmentSegmentV1(record, { now });
    if (!appended.ok) return failure('assignment-update-refused');
    const updated = await updateAgentAssignmentV1(
      { id: record.id, expectedRecordDigest: record.recordDigest, next: appended.record },
      runtime.storage,
    );
    if (updated.status !== 'updated') return failure('assignment-update-refused');
    const segments = updated.record.segments;
    const segmentId = segments[segments.length - 1]!.segmentId;
    bound = freeze({ assignmentId, segmentId });
    try {
      (runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(record.brief);
    } catch {
      bound = null;
      return failure('draft-publish-failed');
    }
    try {
      (runtime.openWorkspace ?? openAgentWorkspace)();
    } catch {
      // The draft is already parked in the mailbox; focus failing is not a
      // reason to unbind the segment.
    }
    return freeze({ code: 'segment-started' as const, assignmentId, segmentId });
  } catch {
    return failure('assignment-update-refused');
  }
}

/**
 * One-shot read for the workspace side: which Assignment (if any) the next
 * run belongs to. Clears on read so one segment's binding can never leak into
 * a later run.
 */
export function consumeBoundAgentAssignmentSegment(): AgentAssignmentSegmentBindingV1 | null {
  const current = bound;
  bound = null;
  return current;
}

/**
 * Best-effort terminal write. Never throws and returns nothing; a store
 * failure can never affect a run. Wired by the workspace (AX9) beside the
 * run-history append.
 */
export function recordAgentAssignmentSegmentOutcome(
  input: Readonly<{
    readonly assignmentId: string;
    readonly segmentId: string;
    readonly runKey: string;
    readonly terminalStatus: string;
    readonly endedAt: number;
  }>,
  runtime: AgentAssignmentSegmentBridgeRuntime = {},
): void {
  void (async () => {
    try {
      const loaded = await listAgentAssignmentsV1(runtime.storage);
      if (loaded.status !== 'ready') return;
      const record = loaded.assignments.find((candidate) => candidate.id === input.assignmentId);
      if (!record) return;
      const closed = await closePendingAgentAssignmentSegmentV1(record, {
        segmentId: input.segmentId,
        runKey: input.runKey,
        terminalStatus: input.terminalStatus,
        endedAt: input.endedAt,
      });
      if (!closed.ok) return;
      await updateAgentAssignmentV1(
        { id: record.id, expectedRecordDigest: record.recordDigest, next: closed.record },
        runtime.storage,
      );
    } catch {
      // Best-effort by contract.
    }
  })();
}

/** Test-only cleanup for module-level foreground state. */
export function clearAgentAssignmentSegmentBridgeForTests(): void {
  bound = null;
}
