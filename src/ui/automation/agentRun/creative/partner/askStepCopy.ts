import { countNoun } from '@/lib/shell/copyFormat';

/** Words of Ask's step stack ("On this photo"), its opened rows, and the prompt row that waits on the person. */
export const ASK_STEP_COPY = {
  /** Heads the stack once it holds a kept step, so the list reads as what is on the photo. */
  heading: 'On this photo',
  /** One state word a row. A row with no word (an earlier session's turn, a note from Ask) claims nothing. */
  state: {
    kept: 'Kept',
    draft: 'Draft',
    'not-kept': 'Not kept',
    replaced: 'Replaced',
    undone: 'Undone',
    'no-change': 'No change',
    earlier: '',
    note: '',
  },
  /** Neighbouring tries that left nothing on the photo, as one line. */
  foldNotKept: (count: number): string => `${countNoun(count, 'try', 'tries')} not kept`,
  foldReplaced: (count: number): string => `${countNoun(count, 'draft')} replaced`,
  foldNoChange: (count: number): string => `${countNoun(count, 'request')}, no change`,
  foldMixed: (count: number): string => `${countNoun(count, 'try', 'tries')}, none kept`,
  /** Puts an opened row's words back in the box. */
  askAgain: 'Ask Again',
  /** The same control while the box holds unsent words: it opens the review of replacing them. */
  askAgainReview: 'Ask Again: review replacing the words in the box',
  /** Ends the prompt row; the same action as Esc. */
  cancel: 'Cancel',
  /** Heads the parts of the request the draft on the photo has not done. */
  notDone: 'Not done yet',
} as const;
