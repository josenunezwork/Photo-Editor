import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** What Image Size and Canvas Size let a person choose. The windows and the commands that carry values read the same lists. */

/** Row by row, from the top left. */
export const CANVAS_ANCHORS = [
  'top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right',
] as const satisfies readonly CanvasAnchor[];

/** How Image Size makes the new pixels: `smooth` is the engine's own resize, `hard` copies the nearest pixel. */
export type ResampleMethod = 'hard' | 'smooth';
export const RESAMPLE_ITEMS: ReadonlyArray<{ label: string; tooltip: string; value: ResampleMethod }> = [
  { label: 'Smooth', tooltip: 'Best for photos', value: 'smooth' },
  { label: 'Hard edges', tooltip: 'Nearest pixel, for pixel art and screenshots', value: 'hard' },
];
/** Where Detail's slider starts, from 0 (natural) to 100 (crisp). */
export const DEFAULT_DETAIL_CRISPNESS = 50;
