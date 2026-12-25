/**
 * The graphics card gave no texture at all, for want of memory or because its context is gone. In a file of its own:
 * `glErrorPolicy.ts` is shared far beyond the renderer, and importing `texture.ts` there would load the whole engine.
 */
export class TextureRefusedError extends Error {}

/** From the refusal to the sentence about it: a read that comes back empty says so within a frame or two. */
const JUST_NOW_MS = 2_000;
let lastRefusedAt = -Infinity;

export function noteGraphicsMemoryRefused(): void {
  lastRefusedAt = performance.now();
}

/** For a render target that came out incomplete: its texture has no memory, unless the whole context is gone. */
export function incompleteTargetError(gl: WebGL2RenderingContext, message: string): TextureRefusedError {
  if (!gl.isContextLost()) noteGraphicsMemoryRefused();
  return new TextureRefusedError(message);
}

/**
 * Whether the graphics card has just refused memory. For a failure that lost its reason on the way: most reads give
 * null, or fall back, where the card had no room.
 */
export function graphicsMemoryJustRefused(): boolean {
  return performance.now() - lastRefusedAt < JUST_NOW_MS;
}
