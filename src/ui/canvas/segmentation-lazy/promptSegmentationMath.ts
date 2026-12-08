import { encodeSparsePrompt, parseSam2PromptConstants, sampleStrokePrompts, type Sam2PromptConstants } from '@/lib/segmentation/sam2PromptEncode';
import { resolveClickMask, resolveStrokeMask, type PromptPointDecode } from '@/lib/segmentation/sam2MaskSelection';
import type { PromptMode, PromptPoint } from './promptSegmentationProtocol';

/**
 * The pure prompt and mask rules the runtime calls between decoder runs. One seam so the runtime's tests can count
 * decodes with stand-in rules; the product always uses PROMPT_MASK_MATH (sam2PromptEncode.ts, sam2MaskSelection.ts).
 */
export interface PromptMaskMath {
  parseConstants(bytes: Uint8Array): unknown;
  /** The [1, 2, 256] sparse prompt for one point given in `width` x `height` pixels. */
  sparsePrompt(constants: unknown, point: PromptPoint, width: number, height: number): Float32Array;
  /** The points one stroke decodes (one decode each). */
  strokePoints(path: readonly PromptPoint[], width: number, height: number): PromptPoint[];
  /** One 0/255 mask at `width` x `height`, or null when no decode found an object. */
  resolve(mode: PromptMode, decodes: readonly PromptPointDecode[], width: number, height: number): Uint8Array | null;
}

export const PROMPT_MASK_MATH: PromptMaskMath = {
  parseConstants: bytes => parseSam2PromptConstants(bytes),
  sparsePrompt: (constants, point, width, height) => encodeSparsePrompt(constants as Sam2PromptConstants, [point], width, height),
  strokePoints: (path, width, height) => sampleStrokePrompts(path, width, height),
  resolve: (mode, decodes, width, height) => (mode === 'click'
    ? (decodes[0] ? resolveClickMask(decodes[0], decodes[0].point, width, height) : null)
    : resolveStrokeMask(decodes, width, height))?.alpha ?? null,
};
