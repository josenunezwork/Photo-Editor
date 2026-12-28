import { encodeSparsePrompt, parseSam2PromptConstants, sampleStrokePrompts, type Sam2PromptConstants } from '@/lib/segmentation/sam2PromptEncode';
import { clickFollowUpPoint, clickSeedPoints, resolveClickMarkMask, resolvePartMask, resolveStrokeMask, resolveSurfaceMask, type PromptPointDecode, type PromptPointsDecode } from '@/lib/segmentation/sam2MaskSelection';
import { resolveZoomMask, zoomPlan, zoomProbeNeeded, type PromptZoomDecode, type PromptZoomStep } from '@/lib/segmentation/sam2ZoomSelection';
import { clickNudgePoints, resolveClickNudges } from '@/lib/segmentation/sam2ClickNudge';
import type { PromptMode, PromptPoint } from './promptSegmentationProtocol';

/**
 * The pure prompt and mask rules the runtime calls between decoder runs. One seam so the runtime's tests can count
 * decodes with stand-in rules; the product always uses PROMPT_MASK_MATH (sam2PromptEncode.ts, sam2MaskSelection.ts).
 */
export interface PromptMaskMath {
  parseConstants(bytes: Uint8Array): unknown;
  /** The [1, 2, 256] sparse prompt for one or two points given in `width` x `height` pixels. */
  sparsePrompt(constants: unknown, points: readonly PromptPoint[], width: number, height: number): Float32Array;
  /** The points one stroke decodes (one decode each). */
  strokePoints(path: readonly PromptPoint[], width: number, height: number): PromptPoint[];
  /** For a click: the second point of a follow-up two-point decode, or null for none. */
  clickFollowUp(decode: PromptPointDecode, width: number, height: number): PromptPoint | null;
  /** For a click, after its first decode and optional follow-up: points just beyond the mask, one decode each. */
  clickSeeds(decodes: readonly PromptPointsDecode[], width: number, height: number): PromptPoint[];
  /**
   * One 0/255 mask at `width` x `height`, or null when no decode found an object. A click's decodes are the click
   * alone, then (when {@link clickFollowUp} gave a point) the click and that point together, then one per
   * {@link clickSeeds} point.
   */
  resolve(mode: PromptMode, decodes: readonly PromptPointsDecode[], width: number, height: number): Uint8Array | null;
  /** After the full-frame decodes: windows to encode again and the prompts to decode in each (none for most marks). */
  zoomPlan?(mode: PromptMode, decodes: readonly PromptPointsDecode[], width: number, height: number): readonly PromptZoomStep[];
  /** Whether a step's prompt is decoded, given the step's lead answer (default: every prompt). */
  zoomPromptNeeded?(lead: PromptZoomDecode, prompt: readonly PromptPoint[], width: number, height: number): boolean;
  /** For a click nothing answered: points close by to ask about, one decode each. */
  clickNudges?(click: PromptPoint, width: number, height: number): readonly PromptPoint[];
  /** The mask those points agree on, or null when the click stays refused. */
  resolveNudges?(click: PromptPoint, decodes: readonly PromptPointDecode[], width: number, height: number): Uint8Array | null;
  /** The mask from the full-frame and window decodes, or null to keep {@link resolve}'s answer. */
  resolveZoom?(mode: PromptMode, decodes: readonly PromptPointsDecode[], zooms: readonly PromptZoomDecode[], width: number, height: number): Uint8Array | null;
}

export const PROMPT_MASK_MATH: PromptMaskMath = {
  parseConstants: bytes => parseSam2PromptConstants(bytes),
  sparsePrompt: (constants, points, width, height) => encodeSparsePrompt(constants as Sam2PromptConstants, points, width, height),
  strokePoints: (path, width, height) => sampleStrokePrompts(path, width, height),
  clickFollowUp: (decode, width, height) => clickFollowUpPoint(decode, decode.point, width, height),
  clickSeeds: (decodes, width, height) => clickSeedPoints(decodes, width, height),
  resolve: (mode, decodes, width, height) => (mode === 'click' ? resolveClickMarkMask(decodes, width, height)
    : mode === 'part' ? resolvePartMask(decodes[0]!, width, height)
    : mode === 'surface' ? resolveSurfaceMask(decodes[0]!, width, height)
    : resolveStrokeMask(decodes, width, height))?.alpha ?? null,
  zoomPlan: (mode, decodes, width, height) => (mode === 'surface' ? [] : zoomPlan(mode, decodes, width, height)),
  zoomPromptNeeded: (lead, prompt, width, height) => zoomProbeNeeded(lead, prompt[0]!, width, height),
  clickNudges: (click, width, height) => clickNudgePoints(click, width, height),
  resolveNudges: (click, decodes, width, height) => resolveClickNudges(click, decodes, width, height),
  resolveZoom: (mode, decodes, zooms, width, height) => (mode === 'surface' ? null : resolveZoomMask(mode, decodes, zooms, width, height)),
};
