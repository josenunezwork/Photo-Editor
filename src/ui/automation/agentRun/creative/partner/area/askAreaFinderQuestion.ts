import { useSyncExternalStore } from 'react';
import { ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { promptObjectModelAllowed, rememberPromptObjectModelYes, withdrawPromptObjectModelYes } from '@/lib/segmentation/promptObjectModelChoice';
import { useEditorStore } from '@/state/editorStore';
import { askAreaSetAsideHides, setAskAreaSetAside } from './askAreaState';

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
/** When a Send was held because a clicked mark waits on the question or is still being found; null when nothing was said. */
let sendHeldAt = null as number | null;
const listeners = new Set<() => void>();

/** A click on the photo whose object is still being found. */
export interface AskAreaClickPick {
  /** False once it can no longer mark anything (its photo changed, its tool was put down): it then holds nothing. */
  readonly lands: () => boolean;
  /** A send is held for it. */
  readonly held: () => void;
  /** The person sends without it: it must never mark the photo, and the area it started from goes too. */
  readonly cancel: () => void;
}
const picks = new Set<AskAreaClickPick>();
const pickRuns = (): boolean => [...picks].some(pick => pick.lands());

/** The canvas names each click it starts to find. Returns the call that ends it, however it ended. */
export function noteAskAreaClickPick(pick: AskAreaClickPick): () => void {
  picks.add(pick);
  return () => {
    if (!picks.delete(pick) || clickWaits() || pickRuns()) return;
    settleHold();
  };
}

/** Enter held down on a chip clicks it again and again, and a click does not say it repeats. */
let keyRepeats = false;
const noteKey = (event: Event): void => { keyRepeats = event instanceof KeyboardEvent && event.type === 'keydown' && event.repeat; };
const PRESS_EVENTS = ['keydown', 'keyup', 'pointerdown'] as const;

/**
 * When a held click ended by itself (its mark landed, or nothing was found and the older mark came back). A press already
 * on its way then answers what was on screen before, so it is not taken; null once a deliberate press followed.
 */
let settledAt = null as number | null;
/** True while the press that sends without a hidden older mark is handled. */
let droppingMark = false;

/**
 * Whether the held request goes, or is going right now, without an older mark that the click was replacing. The words may
 * then mean another request, so an engine send of them stops at its Send card instead of starting.
 */
export const sendDropsAskMark = (): boolean => droppingMark || askAreaSetAsideHides(useEditorStore.getState().document);

function startHold(): void {
  settledAt = null;
  sendHeldAt = Date.now();
  if (picks.size > 0) setAskAreaSetAside(useEditorStore.getState().document?.id ?? false);
  for (const type of PRESS_EVENTS) window.addEventListener(type, noteKey, true);
}

function endHold(): void {
  if (sendHeldAt === null) return;
  sendHeldAt = null;
  setAskAreaSetAside(false);
  unwatchKeys();
}

function unwatchKeys(): void {
  keyRepeats = false;
  for (const type of PRESS_EVENTS) window.removeEventListener(type, noteKey, true);
}

/** Ends a hold that no press ended; the keys stay watched so one held down through it is still not a new press. */
function settleHold(): void {
  if (sendHeldAt === null) return;
  sendHeldAt = null;
  settledAt = Date.now();
  setAskAreaSetAside(false);
  notify();
}

/** Aborted by Not Now or Cancel; every selector call listens to it, so none starts the download again. */
let declined = new AbortController();
export const askAreaFinderDeclined = (): AbortSignal => declined.signal;

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function show(next: AskAreaFinderQuestion): void {
  if (question === next) return;
  // The hold's sentence names what it waits for, so a question that opens or closes is told afresh.
  if (question === 'ask' || next === 'ask') endHold();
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
      if (!clickWaits() && !pickRuns()) settleHold();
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
 * Called for each press that sends. True holds that press: a clicked mark still waits on the question or is still being
 * found, so the request would go without it, and a line in the composer says so. The next deliberate press answers false,
 * and that request goes with no mark at all: the click is stopped, so it cannot land on a later request, and the area it
 * was replacing is not used in its place. A held-down key and the second press of a double click are not deliberate, nor
 * is a press that meets the mark just as it lands: it said "without it".
 */
export function holdSendForWaitingMark(repeat: boolean): boolean {
  if (!clickWaits() && !pickRuns()) {
    // The click stopped being able to mark this photo without ending: an area it hid is shown again before it is sent.
    if (askAreaSetAsideHides(useEditorStore.getState().document)) settleHold();
    else if (!repeat && !keyRepeats) endHold();
    else if (sendHeldAt !== null) return true;
    if (settledAt === null) return false;
    if (repeat || keyRepeats || Date.now() - settledAt < ASK_ENTER_KEEP_GUARD_MS) return true;
    settledAt = null;
    unwatchKeys();
    return false;
  }
  if (sendHeldAt !== null && !repeat && !keyRepeats && Date.now() - sendHeldAt >= ASK_ENTER_KEEP_GUARD_MS) {
    droppingMark = askAreaSetAsideHides(useEditorStore.getState().document);
    // The press hands its request on in this same call stack.
    queueMicrotask(() => { droppingMark = false; });
    endHold();
    for (const pick of [...picks]) pick.cancel();
    notify();
    return false;
  }
  if (sendHeldAt === null) {
    startHold();
    for (const pick of [...picks]) pick.held();
    notify();
  }
  return true;
}

/** A Send is held for a clicked mark that waits on the question or is still being found. */
export function useAskAreaFinderSendHeld(): boolean {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, () => sendHeldAt !== null && (clickWaits() || pickRuns()), () => false);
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
  picks.clear();
  endHold();
  settledAt = null;
  unwatchKeys();
  withdrawPromptObjectModelYes();
  pressed = false;
  declined.abort();
  declined = new AbortController();
  show('none');
}
