import type { CreativeAssignmentAttemptV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** Equality only fences scheduling; the native port still checks its live witnesses. */
export function assignmentSourcesMatchV1(left: CreativeAssignmentSourceV1, right: CreativeAssignmentSourceV1): boolean {
  return left.documentId === right.documentId && left.revision === right.revision
    && left.replacementEpoch === right.replacementEpoch && left.historyEpoch === right.historyEpoch
    && left.resourceGeneration === right.resourceGeneration && left.rendererGeneration === right.rendererGeneration
    && left.width === right.width && left.height === right.height && left.sourceDigest === right.sourceDigest
    && left.sourceDigestAlgorithm === right.sourceDigestAlgorithm && left.sourceTier === right.sourceTier;
}

export function assignmentAttemptsMatchV1(left: CreativeAssignmentAttemptV1, right: CreativeAssignmentAttemptV1): boolean {
  return left.sessionId === right.sessionId && left.assignmentId === right.assignmentId
    && left.intentRevision === right.intentRevision && left.workEpoch === right.workEpoch
    && left.attemptId === right.attemptId && left.parentBranchId === right.parentBranchId
    && left.origin === right.origin && assignmentSourcesMatchV1(left.source, right.source);
}

/** One cancellable stage lease; abort does not pretend its asynchronous cleanup has finished. */
export function createAssignmentInterruptionV1() {
  let controller: AbortController | null = null;
  let current: CreativeAssignmentAttemptV1 | null = null;
  return {
    begin(attempt: CreativeAssignmentAttemptV1): AbortSignal | null {
      if (controller !== null) return null;
      current = attempt;
      controller = new AbortController();
      return controller.signal;
    },
    isCurrent(attempt: CreativeAssignmentAttemptV1): boolean {
      return current !== null && controller !== null && !controller.signal.aborted
        && assignmentAttemptsMatchV1(current, attempt);
    },
    abort(): void { controller?.abort(); },
    settle(attempt: CreativeAssignmentAttemptV1): boolean {
      if (current === null || !assignmentAttemptsMatchV1(current, attempt)) return false;
      controller = null;
      current = null;
      return true;
    },
    hasPending(): boolean { return controller !== null; },
  };
}
