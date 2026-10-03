import type { ReviewedRegionCoverageV1 } from '@/ui/canvas/agent/creativePartnerReviewedRegionInspection';

export function clearReviewedAreaPreview(canvas: HTMLCanvasElement | null): void {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
}

/** Incidental mask diagram only. No preview bytes return to the native adapter. */
export function paintReviewedAreaPreview(canvas: HTMLCanvasElement, coverage: ReviewedRegionCoverageV1): boolean {
  clearReviewedAreaPreview(canvas);
  try {
    canvas.width = coverage.width; canvas.height = coverage.height;
    const context = canvas.getContext('2d');
    if (!context) { clearReviewedAreaPreview(canvas); return false; }
    const image = context.createImageData(coverage.width, coverage.height);
    for (let index = 0; index < coverage.alpha8.length; index++) {
      const value = coverage.alpha8[index]!;
      image.data[index * 4] = value; image.data[index * 4 + 1] = value; image.data[index * 4 + 2] = value;
      image.data[index * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return true;
  } catch { clearReviewedAreaPreview(canvas); return false; }
}
