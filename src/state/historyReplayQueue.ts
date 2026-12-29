import type { Command, HistoryState } from './history';
import { historyStepTaken } from './memoryLimitNotice';

export type HistoryDirection = 'undo' | 'redo';

/** Long enough that ordinary in-memory or quick disk Undos show nothing at all. */
export const HISTORY_REPLAY_WAIT_SHOW_MS = 500;
/** How long the post-wait line naming multiple taken steps stays before fading away on its own. */
export const HISTORY_REPLAY_TAKEN_HIDE_MS = 5000;

export interface HistoryReplayTakenStep {
  readonly direction: HistoryDirection;
  readonly label: string;
}

export type HistoryReplayNotice =
  | {
      readonly id: number;
      readonly kind: 'waiting';
      readonly direction: HistoryDirection;
    }
  | {
      readonly id: number;
      readonly kind: 'taken';
      readonly steps: readonly HistoryReplayTakenStep[];
    };

const SHOWN_STEP_LIMIT = 3;

function joinStepNames(labels: readonly string[]): string {
  const clean = labels.map((label) => label.trim().replace(/\.+$/u, '')).filter(Boolean);
  const rest = clean.length - SHOWN_STEP_LIMIT;
  const shown = rest > 0 ? [...clean.slice(0, SHOWN_STEP_LIMIT), `${rest} more ${rest === 1 ? 'step' : 'steps'}`] : clean;
  if (shown.length < 2) return shown[0] ?? '';
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Plain sentence shared by the visible quiet line and the screen-reader live region. */
export function formatHistoryReplayNotice(notice: HistoryReplayNotice): string {
  if (notice.kind === 'waiting') {
    return notice.direction === 'undo' ? 'Undoing…' : 'Redoing…';
  }
  const groups: Array<{ direction: HistoryDirection; labels: string[] }> = [];
  for (const step of notice.steps) {
    const previous = groups.at(-1);
    if (previous && previous.direction === step.direction) previous.labels.push(step.label);
    else groups.push({ direction: step.direction, labels: [step.label] });
  }
  const clauses = groups.map((group, index) => {
    const verb = index === 0
      ? (group.direction === 'undo' ? 'Undid' : 'Redid')
      : (group.direction === 'undo' ? 'undid' : 'redid');
    return `${verb} ${joinStepNames(group.labels)}`;
  });
  return clauses.length > 0 ? `${clauses.join(', then ')}.` : '';
}

// Module-level status so the queue owns the flag without adding fields to editorStore.
let publishedReplayNotice: HistoryReplayNotice | null = null;
let nextReplayNoticeId = 0;
let takenHideTimer: ReturnType<typeof setTimeout> | undefined;
let pendingReplayCount = 0;
let activeWaitCheck: (() => boolean) | null = null;
let activeWaitAbandon: (() => void) | null = null;
const replayNoticeListeners = new Set<() => void>();

function notifyReplayNoticeListeners(): void {
  for (const listener of [...replayNoticeListeners]) listener();
}

function setPublishedReplayNotice(next: HistoryReplayNotice | null): void {
  clearTimeout(takenHideTimer);
  takenHideTimer = undefined;
  if (publishedReplayNotice === next) return;
  publishedReplayNotice = next;
  if (next?.kind === 'taken') {
    const { id } = next;
    takenHideTimer = setTimeout(() => {
      takenHideTimer = undefined;
      if (publishedReplayNotice?.id === id) {
        publishedReplayNotice = null;
        notifyReplayNoticeListeners();
      }
    }, HISTORY_REPLAY_TAKEN_HIDE_MS);
  }
  notifyReplayNoticeListeners();
}

/** Stable snapshot for `useSyncExternalStore`; null whenever no slow Undo/Redo notice is showing. */
export function getHistoryReplayNotice(): HistoryReplayNotice | null {
  return publishedReplayNotice;
}

export function subscribeHistoryReplayNotice(listener: () => void): () => void {
  replayNoticeListeners.add(listener);
  return () => { replayNoticeListeners.delete(listener); };
}

export function dismissHistoryReplayNotice(id?: number): void {
  if (publishedReplayNotice === null) return;
  if (id !== undefined && publishedReplayNotice.id !== id) return;
  setPublishedReplayNotice(null);
}

/** True while a disk-backed History step is still loading, including before the 500 ms notice appears. */
export function isHistoryReplayPending(): boolean {
  return pendingReplayCount > 0;
}

/** Drops a visible waiting line immediately when a document switch or edit superseded the load before disk reads finish. */
export function reconcileHistoryReplayWait(): void {
  if (activeWaitCheck && !activeWaitCheck()) {
    activeWaitAbandon?.();
  }
}

interface DeferredHistoryPress {
  readonly direction: HistoryDirection;
  readonly beforeReplay?: () => boolean;
  readonly whenSettled: () => void;
}

export type QueuedHistoryStep =
  | HistoryDirection
  | DeferredHistoryPress
  | { readonly jumpTo: number; readonly whenLoaded?: () => void };

interface QueuedHistorySteps {
  readonly steps: QueuedHistoryStep[];
  readonly isCurrent: () => boolean;
}

interface ActiveReplayRun {
  direction: HistoryDirection;
  hadQueuedPress: boolean;
  readonly takenSteps: HistoryReplayTakenStep[];
  showTimer: ReturnType<typeof setTimeout> | undefined;
  waitingNoticeId: number | null;
  pendingCounted: boolean;
}

export interface HistoryReplayQueuePorts {
  readonly getHistory: () => HistoryState;
  readonly step: (direction: HistoryDirection, request?: 'press') => void;
  readonly jumpToHistory: (entryIndex: number, whenLoaded?: () => void) => 'ran' | 'loading';
  readonly scheduleSpilledReplayContinuation: (
    commands: readonly Command[],
    resume: (releaseUnreplayed: () => void) => void,
    onAborted?: (cause: 'superseded' | 'load-failed') => void,
  ) => () => boolean;
  /** The steps are still on disk and nothing moved: without a word the press would look ignored. */
  readonly tellStepsUnread: (direction: HistoryDirection | 'jump') => void;
}

/**
 * Undo/Redo presses and History jumps made while the step they need is still loading from disk
 * (a returning tab's history was spilled when the tab was left, or a >1 MP geometry checkpoint
 * sits on disk) wait here and then run in order. Automation calls share this exact queue so
 * pending raster commits, draft commits, tombstone sanitization, and concurrent loads stay atomic.
 */
export function createHistoryReplayQueue(ports: HistoryReplayQueuePorts) {
  let queuedHistorySteps: QueuedHistorySteps | null = null;
  let activeDeferredPress: DeferredHistoryPress | null = null;
  let activeRun: ActiveReplayRun | null = null;
  let ownWaitCheck: (() => boolean) | null = null;

  const releaseOwnWaitHooks = (): void => {
    if (ownWaitCheck !== null && activeWaitCheck === ownWaitCheck) {
      activeWaitCheck = null;
      activeWaitAbandon = null;
    }
    ownWaitCheck = null;
  };

  const abandonRun = (): void => {
    const run = activeRun;
    activeRun = null;
    releaseOwnWaitHooks();
    if (!run) return;
    clearTimeout(run.showTimer);
    run.showTimer = undefined;
    if (run.pendingCounted) {
      run.pendingCounted = false;
      pendingReplayCount = Math.max(0, pendingReplayCount - 1);
    }
    if (run.waitingNoticeId !== null && publishedReplayNotice?.id === run.waitingNoticeId) {
      setPublishedReplayNotice(null);
    }
  };

  const finishRun = (): void => {
    const run = activeRun;
    activeRun = null;
    releaseOwnWaitHooks();
    if (!run) return;
    clearTimeout(run.showTimer);
    run.showTimer = undefined;
    if (run.pendingCounted) {
      run.pendingCounted = false;
      pendingReplayCount = Math.max(0, pendingReplayCount - 1);
    }
    if (run.hadQueuedPress && run.takenSteps.length >= 2) {
      setPublishedReplayNotice({ id: ++nextReplayNoticeId, kind: 'taken', steps: [...run.takenSteps] });
    } else if (run.waitingNoticeId !== null && publishedReplayNotice?.id === run.waitingNoticeId) {
      setPublishedReplayNotice(null);
    }
  };

  const directionOf = (step: QueuedHistoryStep): HistoryDirection => {
    if (step === 'undo' || step === 'redo') return step;
    if ('direction' in step) return step.direction;
    return Math.max(0, step.jumpTo + 1) < ports.getHistory().undoStack.length ? 'undo' : 'redo';
  };

  const recordHistoryDelta = (before: HistoryState, after: HistoryState): void => {
    const run = activeRun;
    if (!run || before === after) return;
    if (after.undoStack.length < before.undoStack.length) {
      for (let index = before.undoStack.length - 1; index >= after.undoStack.length; index -= 1) {
        const command = before.undoStack[index]!;
        if (after.redoStack.includes(command)) run.takenSteps.push({ direction: 'undo', label: command.label });
      }
    } else if (after.redoStack.length < before.redoStack.length) {
      for (let index = before.redoStack.length - 1; index >= after.redoStack.length; index -= 1) {
        const command = before.redoStack[index]!;
        if (after.undoStack.includes(command)) run.takenSteps.push({ direction: 'redo', label: command.label });
      }
    }
  };

  const reportDropped = (steps: readonly QueuedHistoryStep[]): void => {
    for (const step of steps) {
      if (typeof step === 'object') {
        try {
          if ('whenSettled' in step) step.whenSettled();
          else step.whenLoaded?.();
        } catch { /* The caller's own failure. */ }
      }
    }
  };

  const runQueued = (steps: readonly QueuedHistoryStep[], releaseUnreplayed?: () => void): void => {
    try {
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index]!;
        if (step === 'undo' || step === 'redo') {
          const historyBefore = ports.getHistory();
          const taken = historyStepTaken(() => { ports.step(step); });
          recordHistoryDelta(historyBefore, ports.getHistory());
          if (!taken) {
            reportDropped(steps.slice(index + 1));
            return;
          }
        } else if ('direction' in step) {
          if (step.beforeReplay && !step.beforeReplay()) {
            if (index === 0) releaseUnreplayed?.();
            reportDropped([step]);
            continue;
          }
          const historyBefore = ports.getHistory();
          let settledByRequeue = false;
          let taken = false;
          let threw = true;
          activeDeferredPress = step;
          try {
            taken = historyStepTaken(() => { ports.step(step.direction, 'press'); });
            threw = false;
            recordHistoryDelta(historyBefore, ports.getHistory());
            const next = queuedHistorySteps;
            if (next !== null && next.steps.includes(step)) {
              settledByRequeue = true;
              next.steps.push(...steps.slice(index + 1));
              return;
            }
          } finally {
            activeDeferredPress = null;
            if (!settledByRequeue) {
              if (index === 0 && ports.getHistory() === historyBefore) releaseUnreplayed?.();
              reportDropped(threw ? steps.slice(index) : [step]);
            }
          }
          if (!taken) {
            reportDropped(steps.slice(index + 1));
            return;
          }
        } else {
          const historyBefore = ports.getHistory();
          let outcome: 'ran' | 'loading' | 'threw' = 'threw';
          try {
            // Still waiting on a load of its own: that wait now owes the caller its call.
            outcome = ports.jumpToHistory(step.jumpTo, step.whenLoaded);
          } finally {
            if (outcome === 'ran') {
              recordHistoryDelta(historyBefore, ports.getHistory());
              reportDropped([step]);
            } else if (outcome === 'threw') {
              reportDropped(steps.slice(index));
            }
          }
        }
        const next = queuedHistorySteps;
        if (next !== null) {
          // That step is now waiting on a load of its own; the rest of the queue waits behind it.
          next.steps.push(...steps.slice(index + 1));
          return;
        }
      }
    } finally {
      if (queuedHistorySteps === null) finishRun();
    }
  };

  const queueBehindLoading = (direction: HistoryDirection): boolean => {
    const queue = queuedHistorySteps;
    // An edit, document change or newer load since the queue began makes it stale; that request runs as usual.
    if (!queue?.isCurrent()) return false;
    queue.steps.push(activeDeferredPress ?? direction);
    if (activeRun) activeRun.hadQueuedPress = true;
    return true;
  };

  const waitForSpilled = (step: HistoryDirection | { readonly jumpTo: number; readonly whenLoaded?: () => void }, commands: readonly Command[]): void => {
    const entry: QueuedHistoryStep = typeof step === 'string' ? (activeDeferredPress ?? step) : step;
    const direction = directionOf(entry);
    const steps: QueuedHistoryStep[] = [entry];
    let queue: QueuedHistorySteps | null = null;
    const isCurrent = ports.scheduleSpilledReplayContinuation(
      commands,
      (releaseUnreplayed) => {
        if (queue === null || queuedHistorySteps !== queue) {
          releaseUnreplayed();
          reportDropped(steps);
          return;
        }
        queuedHistorySteps = null;
        runQueued(steps, releaseUnreplayed);
      },
      (cause) => {
        if (queuedHistorySteps === queue) {
          queuedHistorySteps = null;
          abandonRun();
        }
        reportDropped(steps);
        if (cause === 'load-failed') ports.tellStepsUnread(typeof entry === 'string' ? entry : 'direction' in entry ? entry.direction : 'jump');
      },
    );
    queue = { steps, isCurrent };
    queuedHistorySteps = queue;

    if (activeRun === null) {
      if (publishedReplayNotice?.kind === 'taken') setPublishedReplayNotice(null);
      const run: ActiveReplayRun = {
        direction,
        hadQueuedPress: false,
        takenSteps: [],
        showTimer: undefined,
        waitingNoticeId: null,
        pendingCounted: true,
      };
      activeRun = run;
      pendingReplayCount += 1;
      run.showTimer = setTimeout(() => {
        run.showTimer = undefined;
        if (activeRun !== run || !queuedHistorySteps?.isCurrent()) return;
        const id = ++nextReplayNoticeId;
        run.waitingNoticeId = id;
        setPublishedReplayNotice({ id, kind: 'waiting', direction: run.direction });
      }, HISTORY_REPLAY_WAIT_SHOW_MS);
    } else {
      if (!activeRun.pendingCounted) {
        activeRun.pendingCounted = true;
        pendingReplayCount += 1;
      }
      if (activeRun.direction !== direction) {
        activeRun.direction = direction;
        if (activeRun.waitingNoticeId !== null) {
          const id = ++nextReplayNoticeId;
          activeRun.waitingNoticeId = id;
          setPublishedReplayNotice({ id, kind: 'waiting', direction });
        }
      }
    }
    ownWaitCheck = isCurrent;
    activeWaitCheck = isCurrent;
    activeWaitAbandon = abandonRun;
  };

  const stepForAutomation = (direction: HistoryDirection, beforeReplay?: () => boolean): void | Promise<void> => {
    if (beforeReplay && !beforeReplay()) return;
    let settle!: () => void;
    const promise = new Promise<void>((resolve) => { settle = resolve; });
    const press: DeferredHistoryPress = { direction, beforeReplay, whenSettled: settle };
    let deferred = false;
    activeDeferredPress = press;
    try {
      ports.step(direction, 'press');
      deferred = queuedHistorySteps !== null && queuedHistorySteps.steps.includes(press);
    } finally {
      activeDeferredPress = null;
    }
    return deferred ? promise : undefined;
  };

  const clear = (): void => {
    queuedHistorySteps = null;
    abandonRun();
    if (publishedReplayNotice?.kind === 'taken') setPublishedReplayNotice(null);
  };

  return { clear, queueBehindLoading, stepForAutomation, waitForSpilled };
}
