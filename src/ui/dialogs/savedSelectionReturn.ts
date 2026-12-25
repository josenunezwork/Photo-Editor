/** Why a saved-selection dialog is not taking a change right now. */
export type SavedSelectionHold =
  /** The window lost focus or the photo moved on; the list is read again by itself, and nothing on screen says so. */
  | 'away'
  /** The window is back and the editor is not free yet; the list is still read again by itself. */
  | 'busy'
  /** Only the person can say how to go on. */
  | 'person';

const AGAIN_MS = 300;

/**
 * Calls `attempt` when the window comes back and every so often until it answers true. What freed the editor does not
 * matter then: a tab that finished opening, a covering dialog that closed, a preview that ended.
 */
export function watchForReturn(attempt: () => boolean): () => void {
  let done = false;
  const stop = () => {
    done = true;
    window.clearTimeout(first); window.clearInterval(again);
    window.removeEventListener('focus', tryNow); document.removeEventListener('visibilitychange', tryNow);
  };
  const tryNow = () => { if (!done && attempt()) stop(); };
  const first = window.setTimeout(tryNow, 0);
  const again = window.setInterval(tryNow, AGAIN_MS);
  window.addEventListener('focus', tryNow);
  document.addEventListener('visibilitychange', tryNow);
  return stop;
}

export const windowIsHere = (): boolean => document.hasFocus() && document.visibilityState === 'visible';

/** What the two dialogs say about a list that is no longer the one they showed. */
export const SAVED_SELECTION_RETURN_COPY = {
  busy: 'The editor is finishing something else. This goes on by itself.',
  noPhoto: 'This photo is no longer open.',
  changed: 'The saved selections changed while this was open. This is the list as it is now.',
  gone: (name: string) => `“${name}” is no longer saved. Choose another.`,
  otherPhoto: (open: string, before: string) => `“${open}” is open now, and this list belongs to “${before}”. Show Saved Selections lists the ones in “${open}”.`,
  /** The one button left: another photo is open, or the last change could not be confirmed. */
  show: 'Show Saved Selections',
};
