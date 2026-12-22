import { useSyncExternalStore } from 'react';
import { ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { promptObjectModelAllowed, rememberPromptObjectModelYes, withdrawPromptObjectModelYes } from '@/lib/segmentation/promptObjectModelChoice';

/**
 * The question before the object finder's download, as the composer shows it:
 * - `ask`: a mark needs the model, it is not on this device, and there is no yes. The mark waits for the answer.
 * - `failed` / `offline`: the download the person pressed for ended without the model.
 * - `without`: they pressed Not Now or Cancel; the mark was made without the model.
 */
export type AskAreaFinderQuestion = 'none' | 'ask' | 'failed' | 'offline' | 'without';

let question: AskAreaFinderQuestion = 'none';
/** The person reopened the question themselves, so it stays without a mark waiting on it. */
let reopened = false;
/** They pressed Download on this page: a failure is then theirs to hear about. A saved yes fails quietly, as before. */
let pressed = false;
/** The waiting marks by their answer callback; true for a click, which marks nothing until the answer (a stroke is already an area). */
const waiting = new Map<(yes: boolean) => void, boolean>();
/** When a Send was held because a clicked mark waits on the question; null when nothing was said. */
let sendHeldAt = null as number | null;
const listeners = new Set<() => void>();

/** Aborted by Not Now or Cancel; every selector call listens to it, so none starts the download again. */
let declined = new AbortController();
export const askAreaFinderDeclined = (): AbortSignal => declined.signal;

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function show(next: AskAreaFinderQuestion): void {
  if (next !== 'ask') sendHeldAt = null;
  if (question === next) return;
  question = next;
  notify();
}

function answer(yes: boolean): void {
  const marks = [...waiting.keys()];
  waiting.clear();
  reopened = false;
  for (const mark of marks) mark(yes);
}

/** Shows the question and waits for the answer: true only for Download. An aborted mark stops waiting (false). `click`: see `waiting`. */
export function askForAskAreaFinder(signal: AbortSignal, click = false): Promise<boolean> {
  if (signal.aborted || declined.signal.aborted) return Promise.resolve(false);
  if (promptObjectModelAllowed()) return Promise.resolve(true);
  return new Promise(resolve => {
    const settle = (yes: boolean) => {
      signal.removeEventListener('abort', leave);
      resolve(yes);
    };
    const leave = () => {
      waiting.delete(settle);
      if (!clickWaits()) sendHeldAt = null;
      if (waiting.size === 0 && !reopened && question === 'ask') show('none');
      settle(false);
    };
    signal.addEventListener('abort', leave, { once: true });
    waiting.set(settle, click);
    show('ask');
  });
}

/**
 * The person's press on Download or Try Again: records the yes and lets the waiting marks go on. Returns whether any was
 * waiting; without one the caller starts the download itself.
 */
export function allowAskAreaFinder(): boolean {
  rememberPromptObjectModelYes();
  pressed = true;
  if (declined.signal.aborted) declined = new AbortController();
  const waited = waiting.size > 0;
  show('none');
  answer(true);
  return waited;
}

/** Not Now, or Cancel on the download: takes the yes back and stops everything that would download the model. */
export function declineAskAreaFinder(): void {
  withdrawPromptObjectModelYes();
  show('without');
  // Before the abort, which would otherwise read as each waiting mark leaving by itself.
  answer(false);
  declined.abort();
}

/** The way back from `without`: the question again, and the next mark may ask too. */
export function reopenAskAreaFinderQuestion(): void {
  if (declined.signal.aborted) declined = new AbortController();
  reopened = true;
  show('ask');
}

export function noteAskAreaFinderFailure(reason: 'offline' | 'download-failed'): void {
  if (!pressed || !promptObjectModelAllowed()) return;
  show(reason === 'offline' && globalThis.navigator?.onLine === false ? 'offline' : 'failed');
}

/** A new mark: what was said about the last one goes, and after Not Now this one is made without the model too. */
export function noteAskAreaMarkStarted(): void {
  if (declined.signal.aborted) show('without');
  else dismissAskAreaFinderNote();
}

/** What was said about the last mark or download goes with an edit or another photo; an open question stays. */
export function dismissAskAreaFinderNote(): void {
  if (question !== 'ask') show('none');
}

const clickWaits = (): boolean => question === 'ask' && [...waiting.values()].includes(true);

/**
 * Called for each press of Send. True holds that press: a clicked mark still waits on the question, so the request would
 * go without it, and the line beside the question says so. The next deliberate press answers false and the request goes
 * exactly as it would have. A held-down key and the second press of a double click are not deliberate.
 */
export function holdSendForWaitingMark(repeat: boolean): boolean {
  if (!clickWaits()) return false;
  const now = Date.now();
  if (sendHeldAt !== null && !repeat && now - sendHeldAt >= ASK_ENTER_KEEP_GUARD_MS) {
    sendHeldAt = null;
    notify();
    return false;
  }
  if (sendHeldAt === null) {
    sendHeldAt = now;
    notify();
  }
  return true;
}

/** A Send is held for the mark that waits on the question. */
export function useAskAreaFinderSendHeld(): boolean {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, () => sendHeldAt !== null, () => false);
}

export const readAskAreaFinderQuestion = (): AskAreaFinderQuestion => question;

export function useAskAreaFinderQuestion(): AskAreaFinderQuestion {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, readAskAreaFinderQuestion, () => 'none' as const);
}

/** Test seam: no question, no answer this visit and no saved yes. */
export function resetAskAreaFinderQuestionForTests(): void {
  answer(false);
  withdrawPromptObjectModelYes();
  pressed = false;
  declined.abort();
  declined = new AbortController();
  show('none');
}
