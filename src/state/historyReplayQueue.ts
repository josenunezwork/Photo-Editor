import type { Command, HistoryState } from './history';
import { historyStepTaken } from './memoryLimitNotice';

export type HistoryDirection = 'undo' | 'redo';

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
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index]!;
      if (step === 'undo' || step === 'redo') {
        if (!historyStepTaken(() => { ports.step(step); })) {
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
        let outcome: 'ran' | 'loading' | 'threw' = 'threw';
        try {
          // Still waiting on a load of its own: that wait now owes the caller its call.
          outcome = ports.jumpToHistory(step.jumpTo, step.whenLoaded);
        } finally {
          if (outcome === 'ran') reportDropped([step]);
          else if (outcome === 'threw') reportDropped(steps.slice(index));
        }
      }
      const next = queuedHistorySteps;
      if (next !== null) {
        // That step is now waiting on a load of its own; the rest of the queue waits behind it.
        next.steps.push(...steps.slice(index + 1));
        return;
      }
    }
  };

  const queueBehindLoading = (direction: HistoryDirection): boolean => {
    const queue = queuedHistorySteps;
    // An edit, document change or newer load since the queue began makes it stale; that request runs as usual.
    if (!queue?.isCurrent()) return false;
    queue.steps.push(activeDeferredPress ?? direction);
    return true;
  };

  const waitForSpilled = (step: HistoryDirection | { readonly jumpTo: number; readonly whenLoaded?: () => void }, commands: readonly Command[]): void => {
    const entry: QueuedHistoryStep = typeof step === 'string' ? (activeDeferredPress ?? step) : step;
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
        if (queuedHistorySteps === queue) queuedHistorySteps = null;
        reportDropped(steps);
        if (cause === 'load-failed') ports.tellStepsUnread(typeof entry === 'string' ? entry : 'direction' in entry ? entry.direction : 'jump');
      },
    );
    queue = { steps, isCurrent };
    queuedHistorySteps = queue;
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
  };

  return { clear, queueBehindLoading, stepForAutomation, waitForSpilled };
}
