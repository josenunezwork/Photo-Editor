import type { Document } from '@/model/Document';

export interface AnnotationPoint {
  x: number;
  y: number;
}

/**
 * Keeps persisted note anchors inside the image. The input comes from pointer
 * coordinates or a project manifest, so it must be finite before it becomes
 * document metadata.
 */
export function normalizeAnnotationPoint(
  x: number,
  y: number,
  document: Pick<Document, 'height' | 'width'>,
): AnnotationPoint | null {
  if (
    !Number.isFinite(x)
    || !Number.isFinite(y)
    || !Number.isFinite(document.width)
    || !Number.isFinite(document.height)
    || document.width < 0
    || document.height < 0
  ) {
    return null;
  }

  const normalizedX = Math.min(document.width, Math.max(0, x));
  const normalizedY = Math.min(document.height, Math.max(0, y));

  return {
    x: Object.is(normalizedX, -0) ? 0 : normalizedX,
    y: Object.is(normalizedY, -0) ? 0 : normalizedY,
  };
}
