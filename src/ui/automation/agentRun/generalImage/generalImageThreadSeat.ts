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
 * The panel drawn as the turn in progress of Ask's thread (one-thread): the person's words are their bubble above it
 * and Ask's box is the only request field, so the panel leaves out its header, its quote of the request and, while
 * the run is live, its own direction field. It hands its live turn to the host, or null when no run is live.
 */
export interface GeneralImageThreadSeat {
  readonly onLiveTurn: (turn: GeneralImageLiveTurn | null) => void;
}
/** Set by Ask's host around the engine entry; absent everywhere else, where the panel is unchanged. */
export const GeneralImageThreadContext = createContext<GeneralImageThreadSeat | null>(null);
