import { useSyncExternalStore } from 'react';
import {
  declineMiganModelForToday,
  miganModelAllowed,
  miganModelDeclinedToday,
  rememberMiganModelYes,
  withdrawMiganModelYes,
} from '@/lib/segmentation/miganModelChoice';

export interface InpaintModelAskState {
  readonly stage: 'ask' | 'downloading' | 'failed' | 'offline' | 'working';
  readonly progress?: { readonly loaded: number; readonly total: number };
  readonly workingLabel?: string;
  readonly workingFraction?: number | null;
  readonly onDownload: () => void;
  readonly onNotNow: () => void;
  readonly onCancel: () => void;
}

let currentAsk: InpaintModelAskState | null = null;
let settlePendingPrompt: (() => void) | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function askForInpaintModel(next: InpaintModelAskState | null): void {
  if (settlePendingPrompt && next !== currentAsk) {
    const cancelPending = settlePendingPrompt;
    settlePendingPrompt = null;
    cancelPending();
  }
  currentAsk = next;
  notify();
}

export function useInpaintModelAsk(): InpaintModelAskState | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => currentAsk,
    () => null,
  );
}

/**
 * Asks once before downloading the 16 MB on-device fill model.
 * - Already allowed -> `'allow'` immediately (no prompt).
 * - Declined earlier today -> `'decline'` immediately (no second question that day).
 * - Otherwise mounts the prompt card and waits for Download, Not Now, or abort (`signal`).
 * Any prior unresolved prompt is cancelled cleanly so no caller Promise is ever stranded.
 */
export function promptInpaintModelConsent(
  signal: AbortSignal,
  initialStage: 'ask' | 'failed' | 'offline' = 'ask',
): Promise<'allow' | 'decline' | 'cancelled'> {
  if (signal.aborted) return Promise.resolve('cancelled');
  if (initialStage === 'ask') {
    if (miganModelAllowed()) return Promise.resolve('allow');
    if (miganModelDeclinedToday()) return Promise.resolve('decline');
  }
  if (settlePendingPrompt) {
    const cancelPrior = settlePendingPrompt;
    settlePendingPrompt = null;
    cancelPrior();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (answer: 'allow' | 'decline' | 'cancelled', keepAsk = false) => {
      if (settled) return;
      settled = true;
      if (settlePendingPrompt === cancelSelf) settlePendingPrompt = null;
      signal.removeEventListener('abort', onAbort);
      if (!keepAsk && currentAsk === ownState) {
        currentAsk = null;
        notify();
      }
      resolve(answer);
    };
    const cancelSelf = () => finish('cancelled', true);
    const onAbort = () => finish('cancelled');
    signal.addEventListener('abort', onAbort, { once: true });

    const ownState: InpaintModelAskState = {
      stage: initialStage,
      onDownload: () => {
        rememberMiganModelYes();
        // Switch immediately to `'downloading'` before the fetch resolves so Download/Not Now cannot be pressed during TTFB.
        const downloadingState: InpaintModelAskState = {
          stage: 'downloading',
          progress: { loaded: 0, total: 0 },
          onDownload: () => undefined,
          onNotNow: () => undefined,
          onCancel: () => {
            withdrawMiganModelYes();
            if (currentAsk === downloadingState) {
              currentAsk = null;
              notify();
            }
          },
        };
        if (settlePendingPrompt === cancelSelf) settlePendingPrompt = null;
        currentAsk = downloadingState;
        notify();
        finish('allow', true);
      },
      onNotNow: () => {
        declineMiganModelForToday();
        finish('decline');
      },
      onCancel: () => {
        withdrawMiganModelYes();
        finish('cancelled');
      },
    };
    settlePendingPrompt = cancelSelf;
    currentAsk = ownState;
    notify();
  });
}

export function updateInpaintModelDownloadProgress(
  progress: { readonly loaded: number; readonly total: number },
  onCancel: () => void,
): void {
  askForInpaintModel({
    stage: 'downloading',
    progress,
    onDownload: () => undefined,
    onNotNow: () => undefined,
    onCancel: () => {
      withdrawMiganModelYes();
      askForInpaintModel(null);
      onCancel();
    },
  });
}

/** Shows long-running large-fill progress (e.g. >1 s Healing Brush stroke) without replacing an active consent/download card. */
export function updateInpaintWorkingProgress(
  workingLabel: string,
  workingFraction: number | null,
  onCancel: () => void,
): void {
  if (currentAsk && currentAsk.stage !== 'working') return;
  askForInpaintModel({
    stage: 'working',
    workingLabel,
    workingFraction,
    onDownload: () => undefined,
    onNotNow: () => undefined,
    onCancel: () => {
      askForInpaintModel(null);
      onCancel();
    },
  });
}

/** Clears the `'working'` pill only, leaving any unrelated consent/download card untouched. */
export function clearInpaintWorkingProgress(): void {
  if (currentAsk?.stage === 'working') askForInpaintModel(null);
}
