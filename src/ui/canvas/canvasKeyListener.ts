import { editorSurfaceKeysSuspended } from '@/lib/shell/shortcutBoundaries';

/**
 * The one way the canvas listens for keys on `window` or `document`.
 *
 * The canvas stays mounted behind the Project Hub, inert and invisible. `inert` fences focus and hit-testing but not
 * `window` or `document` listeners, so every key pressed on a Hub tile, pane or button still reaches them. A key must
 * not act on a photo hidden behind the Hub, so a listener added here does nothing while the Hub is open, unless
 * `runsBehindHub` says why it may. `hubKeyFence.test.ts` fails on a raw window or document key listener in the canvas.
 */
export interface CanvasKeyListenerOptions {
  readonly capture?: boolean;
  /** Why this listener may run while the Hub covers the editor. Without it the listener is fenced. */
  readonly runsBehindHub?: string;
  /** For a leaf that reads the Hub through its ports; the editor store's Hub state otherwise. */
  readonly isHubOpen?: () => boolean;
}

/** Adds `handler` for `type` on `target` and returns the function that removes it. */
export function addCanvasKeyListener(
  target: Window | Document,
  type: 'keydown' | 'keyup',
  handler: (event: KeyboardEvent) => void,
  { capture = false, runsBehindHub, isHubOpen = editorSurfaceKeysSuspended }: CanvasKeyListenerOptions = {},
): () => void {
  const listener = runsBehindHub ? handler : (event: KeyboardEvent) => { if (!isHubOpen()) handler(event); };
  target.addEventListener(type, listener as EventListener, capture);
  return () => target.removeEventListener(type, listener as EventListener, capture);
}
