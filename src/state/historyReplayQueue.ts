import { create } from 'zustand';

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

/** The line that stands now, null whenever no slow Undo or Redo is told about. The queue owns it, not the editor's state. */
export const useHistoryReplayNotice = create<{ readonly notice: HistoryReplayNotice | null }>()(() => ({ notice: null }));
export const getHistoryReplayNotice = (): HistoryReplayNotice | null => useHistoryReplayNotice.getState().notice;

let nextReplayNoticeId = 0;
let takenHideTimer: ReturnType<typeof setTimeout> | undefined;
/** The run of steps that waits for the disk, from its first press until its last step is taken or given up. */
let activeWait: { readonly isCurrent: () => boolean; readonly abandon: () => void } | null = null;

function publishReplayNotice(notice: HistoryReplayNotice | null): void {
  clearTimeout(takenHideTimer);
  if (getHistoryReplayNotice() !== notice) useHistoryReplayNotice.setState({ notice });
  if (notice?.kind === 'taken') takenHideTimer = setTimeout(publishReplayNotice, HISTORY_REPLAY_TAKEN_HIDE_MS, null);
}

/** Takes the line away: the one with `id`, or without it whichever stands. */
export function dismissHistoryReplayNotice(id = getHistoryReplayNotice()?.id): void {
  if (getHistoryReplayNotice()?.id === id) publishReplayNotice(null);
}

/** True while a disk-backed History step is still loading, including before the 500 ms notice appears. */
export function isHistoryReplayPending(): boolean {
  return activeWait !== null;
}

/** Drops a visible waiting line immediately when a document switch or edit superseded the load before disk reads finish. */
export function reconcileHistoryReplayWait(): void {
  if (activeWait && !activeWait.isCurrent()) activeWait.abandon();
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
  /** The steps could not be read from disk and nothing moved: without a word the press would look ignored. */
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
  let ownWait: typeof activeWait = null;

  /** `finished` says the steps were taken; otherwise the wait was given up, and its line only goes away. */
  const endRun = (finished: boolean): void => {
    const run = activeRun;
    activeRun = null;
    if (activeWait === ownWait) activeWait = null;
    if (!run) return;
    clearTimeout(run.showTimer);
    if (finished && run.hadQueuedPress && run.takenSteps.length >= 2) {
      publishReplayNotice({ id: ++nextReplayNoticeId, kind: 'taken', steps: run.takenSteps });
    } else if (run.waitingNoticeId !== null) {
      dismissHistoryReplayNotice(run.waitingNoticeId);
    }
  };
  const abandonRun = (): void => { endRun(false); };

  const directionOf = (step: QueuedHistoryStep): HistoryDirection => {
    if (step === 'undo' || step === 'redo') return step;
    if ('direction' in step) return step.direction;
    return Math.max(0, step.jumpTo + 1) < ports.getHistory().undoStack.length ? 'undo' : 'redo';
  };

  const recordHistoryDelta = (before: HistoryState, after: HistoryState): void => {
    const record = (direction: HistoryDirection, from: 'undoStack' | 'redoStack', to: 'undoStack' | 'redoStack') => {
      for (const command of before[from].slice(after[from].length).reverse()) {
        if (after[to].includes(command)) activeRun?.takenSteps.push({ direction, label: command.label });
      }
    };
    record('undo', 'undoStack', 'redoStack');
    record('redo', 'redoStack', 'undoStack');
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
      if (queuedHistorySteps === null) endRun(true);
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

    const showWaiting = (run: ActiveReplayRun) => {
      run.waitingNoticeId = ++nextReplayNoticeId;
      publishReplayNotice({ id: run.waitingNoticeId, kind: 'waiting', direction: run.direction });
    };
    if (activeRun === null) {
      if (getHistoryReplayNotice()?.kind === 'taken') publishReplayNotice(null);
      const run: ActiveReplayRun = { direction, hadQueuedPress: false, takenSteps: [], showTimer: undefined, waitingNoticeId: null };
      activeRun = run;
      run.showTimer = setTimeout(() => {
        if (activeRun === run && queuedHistorySteps?.isCurrent()) showWaiting(run);
      }, HISTORY_REPLAY_WAIT_SHOW_MS);
    } else if (activeRun.direction !== direction) {
      activeRun.direction = direction;
      if (activeRun.waitingNoticeId !== null) showWaiting(activeRun);
    }
    activeWait = ownWait = { isCurrent, abandon: abandonRun };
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
    if (getHistoryReplayNotice()?.kind === 'taken') publishReplayNotice(null);
  };

  return { clear, queueBehindLoading, stepForAutomation, waitForSpilled };
}
