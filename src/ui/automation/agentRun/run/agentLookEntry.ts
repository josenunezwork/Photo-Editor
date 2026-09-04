/**
 * CR6 — the bridge between the always-fetched Agent Run intake and the
 * `agent-look` first-use root (`.codex/cr6-marks-on-the-photo.md` §6).
 *
 * This module is the ONLY value edge into that root, and the edge is a dynamic
 * `import()`. Three consequences follow, and all three are the point:
 *
 *  1. App mount, document open/create/import/restore and a tab switch issue
 *     zero fetches, because nothing calls this.
 *  2. A human Look gesture schedules exactly one cancelable idle import.
 *  3. A rejected import becomes local "unavailable" copy in the intake, never
 *     the app error boundary — a first-use root can fail on a cold offline
 *     start, and a browser may cache that module-load failure.
 *
 * The 400 ms `requestIdleCallback` timeout is a scheduling CEILING, not a
 * latency promise: it bounds how long the browser may wait for idle before
 * running the import, and says nothing about how long the import itself takes.
 */

export type AgentLookModuleV1 = typeof import('@/ui/automation/agentRun/look/AgentLookController');

/*
  ── The door's four strings ───────────────────────────────────────────────

  Every OTHER Look string lives in `look/agentLookCopy.ts`, behind the root
  (§3.12), and that module re-exports these four so a reader still finds the
  whole vocabulary in one place. They are defined HERE because the door has to
  render them before the root has been fetched, and a static import of the
  pinned copy module from the intake would make `agent-look` a dependency of
  the workspace chunk — fetched on open rather than on a gesture, which is the
  one property this whole bridge exists to keep.
*/
export const AGENT_LOOK_BUTTON_COPY = 'Look';
export const AGENT_LOOK_TOOLTIP_COPY = 'Check this photo locally for clipping, color cast, and low contrast';
export const AGENT_LOOK_NO_DOCUMENT_COPY = 'Open or create a document to check its look';
export const AGENT_LOOK_UNAVAILABLE_COPY = 'Look could not complete a current local measurement. The photo is unchanged.';

/** The scheduling ceiling before the browser must run the queued import. */
export const AGENT_LOOK_IDLE_TIMEOUT_MS = 400;

export interface AgentLookEntryHandleV1 {
  /** Idempotent. After it runs, `onResolved` can no longer be called. */
  readonly cancel: () => void;
}

export interface AgentLookEntrySchedulerV1 {
  /** Returns its own cancel. Defaults to requestIdleCallback with a timeout. */
  readonly schedule: (task: () => void) => () => void;
  readonly load: () => Promise<AgentLookModuleV1>;
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * Idle when the browser offers it, a cancelable zero-delay task otherwise.
 * Safari has no `requestIdleCallback`, and a macrotask there is honest about
 * being a fallback rather than pretending to be idle time.
 */
export function defaultAgentLookSchedulerV1(): (task: () => void) => () => void {
  return (task: () => void) => {
    if (typeof window === 'undefined') {
      // No window at all (SSR, a bare test runner): run on a microtask so the
      // caller still gets its answer, and let cancellation win the race.
      let cancelled = false;
      void Promise.resolve().then(() => { if (!cancelled) task(); });
      return () => { cancelled = true; };
    }
    const idleWindow = window as IdleWindow;
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const handle = idleWindow.requestIdleCallback(task, { timeout: AGENT_LOOK_IDLE_TIMEOUT_MS });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(task, 0);
    return () => { window.clearTimeout(timer); };
  };
}

/**
 * Schedules one import of the Look root after a human gesture.
 *
 * `onResolved(null)` is the contained-failure answer: the caller renders the
 * local unavailable sentence and the photo is untouched. Cancelling before the
 * scheduled task runs never fetches anything at all.
 */
export function scheduleAgentLookImportV1(
  onResolved: (module: AgentLookModuleV1 | null) => void,
  scheduler?: Partial<AgentLookEntrySchedulerV1>,
): AgentLookEntryHandleV1 {
  let cancelled = false;
  const schedule = scheduler?.schedule ?? defaultAgentLookSchedulerV1();
  const load = scheduler?.load ?? (() => import('@/ui/automation/agentRun/look/AgentLookController'));
  const cancelSchedule = schedule(() => {
    if (cancelled) return;
    void load().then(
      (module) => { if (!cancelled) onResolved(module); },
      () => { if (!cancelled) onResolved(null); },
    );
  });
  return Object.freeze({
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      cancelSchedule();
    },
  });
}
