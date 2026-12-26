export interface HealRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The part of `rect` that lies on the image, or null when none of it does. */
export function rectOnImage(rect: HealRect, { width, height }: { readonly width: number; readonly height: number }): HealRect | null {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const w = Math.min(width, rect.x + rect.w) - x;
  const h = Math.min(height, rect.y + rect.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
