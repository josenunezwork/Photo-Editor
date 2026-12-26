/** `--canvas-ink` fallback for when the theme token cannot be read (jsdom, a stylesheet not loaded yet). */
export const CANVAS_INK_FALLBACK = '#ffffff';

export interface CanvasInk {
  /** The one colour for marks drawn over the photo. A 2D context cannot read a CSS custom property. */
  readonly ink: string;
  /** True in the light appearance. Marks over the photo stay white in a dark casing in both appearances. */
  readonly light: boolean;
}

export const DEFAULT_CANVAS_INK: CanvasInk = { ink: CANVAS_INK_FALLBACK, light: false };

let known: { readonly theme: string | undefined; readonly ink: CanvasInk } | null = null;

/** Kept per theme, since only the theme changes the token: a computed style read makes the browser restyle the page mid-drag. */
export function readCanvasInk(): CanvasInk {
  const root = globalThis.document.documentElement;
  const { theme } = root.dataset;
  if (known && known.theme === theme) return known.ink;
  const read = getComputedStyle(root).getPropertyValue('--canvas-ink').trim();
  const ink = { ink: read || CANVAS_INK_FALLBACK, light: theme === 'light' };
  known = read ? { theme, ink } : null;
  return ink;
}

/** `alpha` 0..1 on a `#rrggbb` ink; any other spelling is returned opaque rather than made invalid. */
export function inkAlpha(ink: string, alpha: number): string {
  return /^#[0-9a-f]{6}$/iu.test(ink) ? ink + Math.round(alpha * 255).toString(16).padStart(2, '0') : ink;
}

/** The fill inside a handle at rest: white with a thin dark edge, so it reads on any photo in both appearances. */
export const HANDLE_FILL = '#ffffff';
/** Thin dark rim around a resting white handle, strong enough to separate from white paper. */
export const HANDLE_EDGE = 'rgba(14,14,16,0.78)';
/** Fill of a held or chosen handle (drawn with a white edge), and the bolder rim of a hovered one. */
export const HANDLE_ACTIVE_FILL = '#141416';

/** The dark edge drawn under a white ink stroke so it separates from white paper and busy photos alike. */
export function inkCasing(_ink: CanvasInk, alpha: number): string {
  return `rgba(14,14,16,${alpha.toString()})`;
}

/** `--ask` as 8-bit channels, for the area a preview in a window marks: a see-through tint, never a line. */
export const AREA_TINT = [255, 106, 92] as const;

/** Neutral mid-gray wash for translucent fills over the photo, so they read on both white and black without adding color. */
export function inkVeil(alpha: number): string {
  return `rgba(110,110,122,${alpha.toString()})`;
}
