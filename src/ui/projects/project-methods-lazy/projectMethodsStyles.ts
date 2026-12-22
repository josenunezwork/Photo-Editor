import type { CSSProperties } from 'react';
import { CARD_KEEP, FOCUS_CARD, GHOST, GHOST_TOGGLE, PRIMARY, SECONDARY, TINTED } from '@/ui/projects/projectButtonStyles';

// The button looks live in `../projectButtonStyles`; these names stay for the method screens that import them here.
export { CARD_KEEP, FOCUS_CARD, GHOST, GHOST_TOGGLE, PRIMARY, TINTED };
export const BUTTON = SECONDARY;
export const SECTION = 'grid gap-3 rounded bg-panel p-3';
export const TOGGLE = `${SECONDARY} aria-pressed:bg-accent-surface-strong`;

export const MARGIN_MARK_PREVIEW_MIN_HEIGHT_PX = 28;
export const MARGIN_MARK_PREVIEW_MAX_SCALE = 3;

/**
 * Computes smooth display dimensions for a margin-mark crop so small marks enlarge to a readable height
 * (at least 28 px, capped at 3x and bounded by the preview box) with nearest-neighbour scaling disabled.
 */
export function marginMarkPreviewStyle(
  width: number,
  height: number,
  maxBoxWidth: number,
  maxBoxHeight: number,
): CSSProperties {
  if (!(width > 0) || !(height > 0)) return { imageRendering: 'auto' };
  const fitScale = Math.min(maxBoxWidth / width, maxBoxHeight / height);
  const scale = height < MARGIN_MARK_PREVIEW_MIN_HEIGHT_PX
    ? Math.min(MARGIN_MARK_PREVIEW_MAX_SCALE, Math.max(1, MARGIN_MARK_PREVIEW_MIN_HEIGHT_PX / height), fitScale)
    : Math.min(1, fitScale);
  return {
    width: `${Math.max(1, Math.round(width * scale))}px`,
    height: `${Math.max(1, Math.round(height * scale))}px`,
    imageRendering: 'auto',
  };
}

/** A hairline on the photo's own frame, so a white photo keeps its edge on a white panel. The frame must be positioned. */
export const PHOTO_EDGE = "after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--tile-edge)] after:content-['']";
