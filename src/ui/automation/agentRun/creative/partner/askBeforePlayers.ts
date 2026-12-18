// The before preview's two players, apart from the preview itself: Ask calls them as it sends and discards, while the
// preview (which draws the before picture) loads once Ask has painted.

export function askReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

type DiscardWipePlayer = (done: () => void) => boolean;
type CoverPlayer = () => void;

/** The one Discard wipe player: the mounted before preview, while it has a picture that fits the photo. */
let discardWipePlayer: DiscardWipePlayer | null = null;
/** The one cover: the mounted before preview, which covers the photo with its picture as a request is sent. */
let coverPlayer: CoverPlayer | null = null;

/** Registers the mounted preview's Discard wipe; the returned function releases it if it is still the one held. */
export function holdAskDiscardWipePlayer(player: DiscardWipePlayer): () => void {
  discardWipePlayer = player;
  return () => { if (discardWipePlayer === player) discardWipePlayer = null; };
}

/** Registers the mounted preview's cover; the returned function releases it if it is still the one held. */
export function holdAskCoverPlayer(player: CoverPlayer): () => void {
  coverPlayer = player;
  return () => { if (coverPlayer === player) coverPlayer = null; };
}

/**
 * Discard through the reverse wipe when one can play: the photo slides back over the draft, and `done` (the real
 * Discard) runs once it covers. Without a picture, or with reduced motion, `done` runs at once.
 */
export function playAskDiscardWipe(done: () => void): void {
  if (!discardWipePlayer?.(done)) done();
}

/**
 * A request is being sent: cover the photo with its before picture now, in the same event, so neither the instant
 * preview nor the draft is ever seen before the arrival wipe. Does nothing while a draft is already on the photo.
 */
export function coverAskPhotoForRequest(): void {
  coverPlayer?.();
}
