import type { CapturedImagePalette } from '@/ui/canvas/CanvasActionsContext';
import { capturedPaletteBatch, planPaletteReview, type PaletteReviewPlan } from '@/ui/panels/color/paletteReviewModel';

export interface ExtractedPaletteReviewModel {
  readonly capture: CapturedImagePalette;
  readonly selectedMask: number;
  readonly plan: PaletteReviewPlan;
}

/** Keep the native candidate order; Saved normalization and displacement stay in planPaletteReview. */
export function buildExtractedPaletteReview(capture: CapturedImagePalette, selectedMask: number, base: readonly string[]): ExtractedPaletteReviewModel {
  const selected = capture.colors.filter((_, index) => (selectedMask & (1 << index)) !== 0);
  return { capture, selectedMask, plan: planPaletteReview(capturedPaletteBatch('sample', selected, null), base) };
}

export function detachedImagePalette(capture: CapturedImagePalette): CapturedImagePalette | null {
  if (capture.colors.length > 8 || capture.colors.some(color => !/^#[0-9a-f]{6}$/i.test(color))
    || capture.documentName.length > 256 || !Number.isFinite(capture.revision)) return null;
  return { colors: [...capture.colors], documentId: capture.documentId, documentName: capture.documentName, revision: capture.revision };
}

export function allExtractedColorsMask(capture: CapturedImagePalette): number {
  return (1 << capture.colors.length) - 1;
}
