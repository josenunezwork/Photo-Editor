/** What a process and the hidden page of the graphics chip (graphicsModels.ts) say to each other, in the frames of boxFrames.ts. */

/** `open`: the model as JSON, then each `view` as bytes; one answer for each. */
export const GRAPHICS_OPS = { open: 1, view: 2, made: 3, failed: 4, ready: 5 } as const;
export interface FileAt { readonly path: string; readonly byteLength: number; readonly sha256: string }
/** The runtime of a cut-out model comes before the model itself. `script`: what that runtime has to have run in the page before. */
export interface ModelAt { readonly is: 'fill' | 'strongCutter' | 'usualCutter'; readonly files: readonly FileAt[]; readonly script?: string }
