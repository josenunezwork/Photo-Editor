/** Dark `--canvas-ink`, for when the theme token cannot be read (jsdom, a stylesheet not loaded yet). */
export const CANVAS_INK_FALLBACK = '#54a7ff';

export interface CanvasInk {
  /** The one colour for marks drawn over the photo. A 2D context cannot read a CSS custom property. */
  readonly ink: string;
  /** The light theme's ink is dark, so it needs a light casing and thicker lines to read on any photo. */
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

/** The fill inside a handle at rest. White in both appearances: with the ink outline and its casing it reads on any photo. */
export const HANDLE_FILL = '#ffffff';

/** The line drawn under an ink stroke so it separates from the photo. */
export function inkCasing({ light }: CanvasInk, alpha: number): string {
  return `rgba(${light ? '255,255,255' : '14,14,16'},${alpha.toString()})`;
}
