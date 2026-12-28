import { countNoun } from '@/lib/shell/copyFormat';

/**
 * The words the refine row's Less and More send. They live here, in the step stack's own copy, because the stack reads
 * them to fold a refined step and the refine row's copy loads later behind its lazy seat (importing it would tie the
 * two chunks in a cycle).
 */
export const ASK_REFINE_TURN_WORDS = Object.freeze({ less: 'A bit less', more: 'A bit more' });

/** Words of Ask's step stack ("On this photo"), its opened rows, and the prompt row that waits on the person. */
export const ASK_STEP_COPY = {
  /** Heads the stack once it holds a kept step, so the list reads as what is on the photo. */
  heading: 'On this photo',
  /** Heads the stack while it holds no kept step. */
  earlier: 'Earlier',
  /** The same headings with several photos open, so it is plain whose steps these are. */
  headingOn: (photo: string): string => `On “${photo}”`,
  earlierOn: (photo: string): string => `Earlier on “${photo}”`,
  /** One state word a row. A row with no word (an earlier session's turn, a note from Ask) claims nothing. */
  state: {
    kept: 'Kept',
    draft: 'Draft',
    'not-kept': 'Discarded',
    replaced: 'Replaced',
    undone: 'Undone',
    'no-change': 'No change',
    earlier: '',
    note: '',
  },
  /** A wish done by a button, a window or a click, which nobody pressed Keep for; and a request of which only a part is done. */
  done: 'Done',
  partlyDone: (done: number, wishes: number): string => `${done} of ${wishes} done`,
  /** Neighbouring tries that left nothing on the photo, as one line under one noun; each row keeps its own state word. */
  foldNotKept: (count: number): string => countNoun(count, 'earlier try', 'earlier tries'),
  foldReplaced: (count: number): string => countNoun(count, 'earlier try', 'earlier tries'),
  foldNoChange: (count: number): string => countNoun(count, 'earlier try', 'earlier tries'),
  foldMixed: (count: number): string => countNoun(count, 'earlier try', 'earlier tries'),
  /** Puts an opened row's words back in the box. */
  askAgain: 'Ask Again',
  /** The same control as an icon at a closed row's edge; it never sends. */
  askAgainMeaning: 'Ask Again: puts these words in the box',
  /** The same control while the box holds unsent words: it opens the review of replacing them. */
  askAgainReview: 'Ask Again: review replacing the words in the box',
  /** Said once, not drawn, when the engine's card closes and leaves Ask Again under the request. */
  askAgainCard: 'Ask Again under your last request opens that card again.',
  /** Copies a request's exact words to the clipboard. */
  copy: 'Copy',
  /** Shown briefly on the Copy button after the words are copied. */
  copied: 'Copied',
  /** Shown as briefly when the browser refused the copy, so the press is never silent. */
  copyFailed: 'Couldn’t copy',
  /** Ends the prompt row; the same action as Esc. */
  cancel: 'Cancel',
  /** At the right edge of the newest kept row while its Keep is the top of History: the same Undo as Ask's own. */
  undo: 'Undo',
  /** At the right edge of an undone row while its Keep waits in Redo. */
  redo: 'Redo',
  /** In an older kept row's opened state: opens the History panel. */
  showInHistory: 'Show in History',
  /** Heads steps read back from storage. It claims nothing about the photo: only a row's own Kept does. */
  earlierSession: 'Earlier session',
  earlierSessionOn: (photo: string): string => `Earlier session on “${photo}”`,
  /** One line over all but the newest steps of a long earlier session. */
  older: (count: number): string => countNoun(count, 'older step'),
  /** At the right of the stack's heading: takes the settled steps out of the thread. The composer's own Clear empties the box. */
  clear: 'Clear Steps',
  clearName: 'Clear Steps: kept edits stay on the photo',
  /** Where the cleared steps stood, with Undo beside it until the next request. */
  cleared: 'Earlier steps cleared.',
  conversationCleared: 'Conversation cleared.',
  /** Heads the parts of the request the draft on the photo has not done. */
  notDone: 'Not done yet',
} as const;
