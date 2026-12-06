import type { CSSProperties } from 'react';

export const BUTTON = 'focus-ring inline-flex min-h-8 items-center rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50';
export const PRIMARY = 'focus-ring inline-flex min-h-8 items-center rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50';
/** The repeated per-row forward action (Keep, Accept) when the screen already has its one primary. */
export const TINTED = 'focus-ring inline-flex min-h-8 items-center rounded border border-transparent bg-accent-surface px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent-surface-strong disabled:cursor-not-allowed disabled:opacity-50';
/** No fill until hover, secondary text: quiet row actions such as Hold and Reject. */
export const GHOST = 'focus-ring inline-flex min-h-8 items-center rounded border border-transparent px-3 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50';
/** A ghost on/off choice. Pressed is a neutral fill, so blue stays reserved for the forward action. */
export const GHOST_TOGGLE = `${GHOST} aria-pressed:bg-active aria-pressed:text-primary`;
/** A Review card that holds keyboard focus wears the accent ring, and its Keep turns Primary: one clear target for J/K. */
export const FOCUS_CARD = 'group/card has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--accent-hover)]';
export const CARD_KEEP = `${TINTED} group-focus-visible/card:border-action-border group-focus-visible/card:bg-action group-focus-visible/card:text-white group-has-[:focus-visible]/card:border-action-border group-has-[:focus-visible]/card:bg-action group-has-[:focus-visible]/card:text-white`;
export const SECTION = 'grid gap-3 rounded border border-border bg-panel p-3';
export const TOGGLE = `${BUTTON} aria-pressed:border-accent aria-pressed:bg-accent-surface`;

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
