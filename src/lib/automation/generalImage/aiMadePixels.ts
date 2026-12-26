import type { GeneralImagePixels } from './types';

/**
 * The drafts a trained image model painted a part of, by their pixels. Keep reads it where a draft is written as one
 * picture; a draft written step by step says it for each patch (`GeneralImageMaskedPatchStep.aiMade`).
 */
const drafts = new WeakSet<GeneralImagePixels>();

export function noteAiMadePixels(pixels: GeneralImagePixels): void {
  drafts.add(pixels);
}

export const hasAiMadePixels = (pixels: GeneralImagePixels): boolean => drafts.has(pixels);
