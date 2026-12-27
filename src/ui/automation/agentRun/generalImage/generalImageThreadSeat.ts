import { createContext, type ReactNode } from 'react';

/**
 * What a live run hands Ask's box: the queue its words join (true when the engine took them), the run's Stop and its
 * one live row (`GeneralImageThreadLiveLine`), which the host seats as the turn's reply while the panel hides its own
 * pinned rail, requirements and tries. The row is one element for the whole run; it reads the task by itself.
 */
export interface GeneralImageLiveTurn {
  /** Absent while one picture is made: nothing reads more words before it is there. */
  readonly queue?: (text: string) => boolean;
  readonly stop: () => void;
  readonly live?: ReactNode;
}
/** One picture that waits for the person's Keep or Discard. Ask's box offers both as words, and keeps it before the next request. */
export interface GeneralImageWaitingPicture {
  /** The bar's own Keep, one History step; false when the picture did not reach the photo. */
  readonly keep: () => Promise<boolean>;
  readonly discard: () => void;
  /** The same request on a new card. Nothing is sent before its button is pressed. */
  readonly again: () => void;
}
/** Nothing in the turn waits for the person: its card holds no button that starts it, only the reason why, or its one picture did not come. */
export interface GeneralImageEmptyTurn {
  /** The turn's Back to Ask. */
  readonly putAway: () => void;
  /** Its one picture did not come: the same request on a new card, which is what "try again" in Ask's box asks for. */
  readonly again?: () => void;
}
/** A discarded result that still offers Undo. `finish` ends the wait now: the request stops and the panel closes, so Ask's box can send again at once. */
export interface GeneralImageDiscardWait {
  readonly finish: () => void;
  /** The Undo button. */
  readonly undo: () => void;
  /** It was one picture: ends the wait and shows the same request on a new card. */
  readonly again?: () => void;
}
/**
 * A paused engine request, handed to Ask's Activity so it shows as a Needs You card. The words are the panel's own,
 * passed through and never rebuilt: `status` is the paused sentence its status line reads, and `spend` is the spend
 * sentence its result shows (null when it shows none), so Activity can never word money differently from the run.
 */
export interface GeneralImagePausedTurn {
  readonly goal: string;
  readonly status: string;
  readonly spend: string | null;
}
/**
 * The panel drawn as the turn in progress of Ask's thread (one-thread): the person's words are their bubble above it
 * and Ask's box is the only request field, so the panel leaves out its header, its quote of the request and, while
 * the run is live, its own direction field. It hands its live turn to the host, or null when no run is live.
 */
export interface GeneralImageThreadSeat {
  readonly onLiveTurn: (turn: GeneralImageLiveTurn | null) => void;
  /** The panel shows the card (or form) that starts a request; false once a request ran, or the panel is gone. */
  readonly onStartShown?: (shown: boolean) => void;
  /** The next request puts such a turn away first. Null for everything else. */
  readonly onNothingToStart?: (turn: GeneralImageEmptyTurn | null) => void;
  /** The run is paused (its own status reads the paused sentence), or null once it is not. */
  readonly onPausedTurn?: (turn: GeneralImagePausedTurn | null) => void;
  /** Null when nothing waits or the person brought the result back. */
  readonly onDiscardWaiting?: (waiting: GeneralImageDiscardWait | null) => void;
  /** `coming` while one picture is made, the picture while it waits, null for everything else. */
  readonly onOnePicture?: (picture: GeneralImageWaitingPicture | 'coming' | null) => void;
  /**
   * Ask's box holds words. The turn's one Stop in Ask's column is the send button's seat, which turns back into Send
   * while words wait (AskExperience's `composerStop`); for exactly that time the live row (or the rail) draws a quiet Stop instead, so
   * the column never has zero Stops or two.
   */
  readonly composerHoldsWords?: boolean;
  /**
   * Ask's column is on screen, so its Stop is reachable. While it is hidden the photo's own line draws the turn's Stop
   * instead; an absent value counts as on screen.
   */
  readonly columnShown?: boolean;
}
/** Set by Ask's host around the engine entry; absent everywhere else, where the panel is unchanged. */
export const GeneralImageThreadContext = createContext<GeneralImageThreadSeat | null>(null);
