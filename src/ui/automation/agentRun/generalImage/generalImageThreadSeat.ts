import { createContext, type ReactNode } from 'react';

/**
 * What a live run hands Ask's box: the queue its words join (true when the engine took them), the run's Stop and its
 * one live row (`GeneralImageThreadLiveLine`), which the host seats as the turn's reply while the panel hides its own
 * pinned rail, requirements and tries. The row is one element for the whole run; it reads the task by itself.
 */
export interface GeneralImageLiveTurn {
  readonly queue: (text: string) => boolean;
  readonly stop: () => void;
  readonly live?: ReactNode;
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
  /** The run is paused (its own status reads the paused sentence), or null once it is not. */
  readonly onPausedTurn?: (turn: GeneralImagePausedTurn | null) => void;
  /**
   * A discarded result is waiting out its Undo: `finish` ends the wait now (the request stops and the panel closes), so
   * Ask's box can send again at once; `undo` is the Undo button. Null when nothing waits or the person brought the result back.
   */
  readonly onDiscardWaiting?: (waiting: Readonly<{ finish: () => void; undo: () => void }> | null) => void;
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
