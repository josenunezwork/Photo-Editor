/** What Ask's face in the panel header shows. One state at a time; see `askPresenceState` for the order. */
export type AskPresenceState = 'idle' | 'listening' | 'thinking' | 'done' | 'held';

/** Facts already on screen. Nothing here is a guess about the engine: each is read from a mounted surface. */
export interface AskPresenceFacts {
  /** A lit energy edge or mark is mounted (`useEnergyLive`). */
  readonly working: boolean;
  /** A draft is on the photo waiting for Keep or Discard (`useCanvasDraftPresent`). */
  readonly draft: boolean;
  /** The Ask box has focus and words in it. */
  readonly listening: boolean;
  /** The paused-request block is on screen. */
  readonly held: boolean;
}

/**
 * Held wins because nothing will move until the person acts; work outranks a waiting draft because a second
 * request can run over one; a waiting draft outranks typing so the satellite stays lit until Keep or Discard.
 */
export function askPresenceState({ working, draft, listening, held }: AskPresenceFacts): AskPresenceState {
  if (held) return 'held';
  if (working) return 'thinking';
  if (draft) return 'done';
  if (listening) return 'listening';
  return 'idle';
}
