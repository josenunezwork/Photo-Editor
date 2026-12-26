/**
 * Ask's line under a request that opened the engine's panel. It names the route and never says anything was sent: the
 * Send card can still be cancelled, and only the engine's own rows, which read its receipts, say what left. The line is
 * stored as the turn's reply, so it must stay true after the panel closes, whatever the person chose there.
 */
export const ASK_ENGINE_TURN_COPY = Object.freeze({
  line: Object.freeze({
    engine: 'This one is for the image engine.',
    /** The panel's on-device work (a larger copy, a frame or a straighten): no provider is asked. */
    device: 'This one runs on this device.',
  }),
  /** In place of that line once the person kept the one picture made for their words. */
  pictureKept: 'Google made this change.',
  show: 'Show',
  /** The link's full name; it starts with its visible word. */
  showName: Object.freeze({ engine: 'Show image engine', device: 'Show this step' }),
});
