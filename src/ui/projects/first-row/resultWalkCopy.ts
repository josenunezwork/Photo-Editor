/** One key and what it does in the look-through; the cap is drawn as a key, the words beside it. */
export interface ResultWalkKey { readonly cap: string; readonly does: string }

/** The key help, once: the caps along the bottom and the sentence a screen reader hears are both made from this list. */
const KEYS: readonly ResultWalkKey[] = [
  { cap: '→', does: 'Next' },
  { cap: '←', does: 'Back' },
  { cap: 'Enter', does: 'Keep' },
  { cap: 'H', does: 'Set Aside' },
  { cap: '⌘Z', does: 'Undo' },
  { cap: 'B', does: 'Before' },
  { cap: 'Esc', does: 'Close' },
];

/** Words for looking through results one at a time. Nothing here counts or judges what the person saw. */
export const RESULT_WALK_COPY = {
  notThisOne: 'Set Aside',
  setAside: 'Set aside',
  spotCheck: (index: number, total: number) => `Spot check ${index} of ${total}`,
  ofRest: (index: number, total: number) => `${index} of ${total}`,
  notKept: (title: string, reason: string) => `${title} was not kept, and is back here. ${reason}`,
  stillKept: (title: string) => `${title} could not be taken back, so it stays kept. Open Review to undo it.`,
  notPutBack: (title: string) => `${title} could not be put back. It is still set aside.`,
  keys: KEYS,
  help: KEYS.map(key => `${key.cap} ${key.does}`).join(' · '),
} as const;
