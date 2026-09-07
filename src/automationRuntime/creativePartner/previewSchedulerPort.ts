import type { CreativeAssignmentNativeResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentRefusedV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentDraftV1, parseCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

export interface CreativePartnerPreviewDrawPortV1 {
  /** Native owner checks actual display and retains its private frame lease. */
  progressive(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1, signal: AbortSignal): Promise<CreativeAssignmentFrameV1 | null>;
  exact(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1>;
}
/** One candidate's draw cadence only. Assignment replacement and work epochs stay in CP03. */
export function createCreativePartnerPreviewSchedulerV1(input: Readonly<{
  attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1; signal: AbortSignal;
  draw: CreativePartnerPreviewDrawPortV1;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
  isCurrent: () => boolean;
  /** Display-only observation; never evidence or Keep readiness. */
  onProgressive: (frame: CreativeAssignmentFrameV1) => void;
}>) {
  const { signal, draw, requestFrame, cancelFrame, isCurrent, onProgressive } = input;
  const attempt = parseCreativeAssignmentAttemptV1(input.attempt), draft = parseCreativeAssignmentDraftV1(input.draft);
  if (!attempt || !draft || attempt.assignmentId !== draft.assignmentId || attempt.intentRevision !== draft.intentRevision || attempt.parentBranchId !== draft.parentBranchId) return null;
  const attemptKey = JSON.stringify(attempt), draftKey = JSON.stringify(draft);
  const controller = new AbortController();
  let handle: number | null = null, queued = false, settling = false, disposed = false;
  let running: Promise<void> | null = null, final: Promise<CreativeAssignmentNativeResultV1> | null = null;
  let resolveCancelled: () => void = () => undefined;
  const cancelled = new Promise<void>(resolve => { resolveCancelled = resolve; });
  const stop = () => {
    if (disposed) return;
    disposed = true; queued = false;
    if (handle !== null) { cancelFrame(handle); handle = null; }
    controller.abort(); resolveCancelled(); signal.removeEventListener('abort', stop);
  };
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const current = () => {
    try { return !disposed && !controller.signal.aborted && isCurrent(); } catch { return false; }
  };
  const refusal = (): CreativeAssignmentRefusedV1 => Object.freeze({ code: 'refused', reason: controller.signal.aborted ? 'cancelled' : 'stale-frame' });
  const matches = (value: CreativeAssignmentFrameV1, quality: 'exact' | 'progressive') => {
    const frame = parseCreativeAssignmentFrameV1(value);
    return frame !== null && frame.quality === quality && frame.branchId === draft.branchId && frame.graphDigest === draft.graphDigest
      && JSON.stringify(frame.attempt) === attemptKey;
  };
  const schedule = () => {
    if (!current() || settling || running || handle !== null || !queued) return;
    handle = requestFrame(() => {
      handle = null;
      if (!current() || settling || !queued) return;
      queued = false;
      running = Promise.resolve().then(() => current() ? draw.progressive(attempt, draft, controller.signal) : null)
        .then(frame => { if (frame && current() && !settling && matches(frame, 'progressive')) onProgressive(frame); })
        .catch(() => undefined)
        .finally(() => { running = null; schedule(); });
    });
  };
  return Object.freeze({
    requestProgressive(): boolean { if (!current() || settling) return false; queued = true; schedule(); return true; },
    /** Returns the native owner's result unchanged, only after exact identity/currentness checks. */
    settle(): Promise<CreativeAssignmentNativeResultV1> {
      if (final) return final;
      settling = true; queued = false;
      if (handle !== null) { cancelFrame(handle); handle = null; }
      final = (async () => {
        if (running) await Promise.race([running, cancelled]);
        if (!current()) return refusal();
        try {
          const result = await Promise.race([draw.exact(attempt, draft, controller.signal), cancelled.then(refusal)]);
          if (!current()) return refusal();
          if (result.code === 'refused') return result;
          const resultDraft = parseCreativeAssignmentDraftV1(result.draft);
          return matches(result.frame, 'exact') && resultDraft && JSON.stringify(resultDraft) === draftKey ? result : refusal();
        } catch { return refusal(); }
        finally { signal.removeEventListener('abort', stop); }
      })();
      return final;
    },
    dispose: stop,
    snapshot: () => Object.freeze({ pendingFrame: handle !== null, running: running !== null, queued, settling, disposed }),
  });
}
