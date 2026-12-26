import type { CSSProperties } from 'react';

/** The one look of a saturation and brightness square and its strips, in the picker and in the Color panel. */
export const COLOR_SQUARE_CLASS = 'group/field focus-ring relative block w-full cursor-crosshair touch-none rounded shadow-[inset_0_0_0_1px_var(--hairline)] active:cursor-none';
export const COLOR_STRIP_CLASS = 'group/field focus-ring relative block h-3.5 w-full cursor-ew-resize touch-none rounded-full shadow-[inset_0_0_0_1px_var(--hairline)]';

// A round handle: a white ring for dark colors, with a thin dark ring outside and inside it for light ones. It grows at once under a press.
export const COLOR_THUMB_CLASS = 'pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white [box-shadow:0_0_0_1px_rgba(0,0,0,0.45),inset_0_0_0_1px_rgba(0,0,0,0.3),0_1px_3px_rgba(0,0,0,0.35)] group-active/field:scale-125';

export const HUE_TRACK = 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';

export function colorSquareStyle(pureHue: string): CSSProperties {
  return { backgroundColor: pureHue, backgroundImage: 'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)' };
}

/** One shared set of base swatches for both the Color panel and the color picker window. */
export const BASE_COLOR_SWATCHES: readonly string[] = [
  '#000000',
  '#404040',
  '#808080',
  '#bfbfbf',
  '#ffffff',
  '#ef4444',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#92400e',
  '#1e3a8a',
];
