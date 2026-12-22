import { normalizeHexColor } from '@/lib/color/color';

/** Dark graphite `--accent`, used where the theme token cannot be read. */
const FALLBACK_INK = '#d1d1d6';

/**
 * The colour a dialog's selection thumbnail is painted in, as 8-bit channels. A thumbnail sits on a checkerboard in
 * a dialog, not on the photo, so it takes the theme's `--accent` like the SVG fallback beside it, not `--canvas-ink`.
 * Read at paint time because a 2D canvas cannot resolve a CSS custom property.
 */
export function selectionPreviewInk(): readonly [number, number, number] {
  const root = typeof globalThis.document === 'undefined' ? null : globalThis.document.documentElement;
  const token = root ? globalThis.getComputedStyle(root).getPropertyValue('--accent') : '';
  const hex = normalizeHexColor(token) ?? FALLBACK_INK;
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as readonly [number, number, number];
}
