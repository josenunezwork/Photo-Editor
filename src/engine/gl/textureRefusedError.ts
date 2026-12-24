/**
 * The graphics card gave no texture at all, for want of memory or because its context is gone. In a file of its own:
 * `glErrorPolicy.ts` is shared far beyond the renderer, and importing `texture.ts` there would load the whole engine.
 */
export class TextureRefusedError extends Error {}
