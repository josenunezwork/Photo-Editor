/** Dark `--canvas-ink`, for when the theme token cannot be read (jsdom, a stylesheet not loaded yet). */
export const CANVAS_INK_FALLBACK = '#54a7ff';

export interface CanvasInk {
  /** The one colour for marks drawn over the photo. A 2D context cannot read a CSS custom property. */
  readonly ink: string;
  /** The light theme's ink is dark, so it needs a light casing and thicker lines to read on any photo. */
  readonly light: boolean;
}

export const DEFAULT_CANVAS_INK: CanvasInk = { ink: CANVAS_INK_FALLBACK, light: false };

export function readCanvasInk(): CanvasInk {
  const root = globalThis.document.documentElement;
  return {
    ink: getComputedStyle(root).getPropertyValue('--canvas-ink').trim() || CANVAS_INK_FALLBACK,
    light: root.dataset.theme === 'light',
  };
}

/** `alpha` 0..1 on a `#rrggbb` ink; any other spelling is returned opaque rather than made invalid. */
export function inkAlpha(ink: string, alpha: number): string {
  return /^#[0-9a-f]{6}$/iu.test(ink) ? ink + Math.round(alpha * 255).toString(16).padStart(2, '0') : ink;
}

/** The fill inside a square or diamond handle. A dark fill swallows the light theme's dark ink, so it turns white there. */
export function inkHandleFill({ light }: CanvasInk): string {
  return light ? '#ffffff' : '#1f1f22';
}

/** The line drawn under an ink stroke so it separates from the photo. */
export function inkCasing({ light }: CanvasInk, alpha: number): string {
  return `rgba(${light ? '255,255,255' : '14,14,16'},${alpha.toString()})`;
}

/**
 * Strokes the current path as a mark over the photo: a casing two pixels wider, then the ink at the
 * context's own line width and dash. A bare one-pixel ink line disappears over busy or like-colored areas.
 */
export function strokeInk(context: CanvasRenderingContext2D, canvasInk: CanvasInk, alpha = 1): void {
  const { lineWidth } = context;
  context.lineWidth = lineWidth + 2;
  context.strokeStyle = inkCasing(canvasInk, 0.7 * alpha);
  context.stroke();
  context.lineWidth = lineWidth;
  context.strokeStyle = inkAlpha(canvasInk.ink, alpha);
  context.stroke();
}
