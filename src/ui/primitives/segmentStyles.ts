/**
 * The one look of a segmented control (docs/design/dialog-language.md, Controls), for groups `ToggleGroup` cannot draw:
 * segments that wrap, share a track with steppers, or carry their own attributes. Prefer `ToggleGroup` otherwise.
 * `src/theme/segmentScan.contract.test.ts` fails on a chosen segment drawn any other way: a neutral panel fill is
 * nearly the track's own tone in the dark theme. This module imports nothing, so lazy chunks may share it without
 * growing the entry. The classes are literals because Tailwind scans source text.
 */

/** The track's fill and inset; the caller adds the layout (`inline-flex`, `grid grid-cols-3`). */
export const SEGMENT_TRACK_CLASS = 'control-segmented gap-0.5 rounded bg-control-fill p-0.5';

/** The raised plate under the chosen segment; `ToggleGroup`'s gliding pill wears it too. */
export const SEGMENT_THUMB_CLASS = 'bg-[var(--segment-thumb)] shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';

const CHOSEN = `${SEGMENT_THUMB_CLASS} text-primary disabled:cursor-default disabled:opacity-60`;
const IDLE = 'text-secondary hover:bg-control-fill-hover hover:text-primary disabled:cursor-default disabled:bg-transparent disabled:text-[var(--button-disabled-text)]';

/** Fill, ink, hover and disabled look of one segment. The caller's own classes hold only its box and type size. */
export function segmentStateClass(chosen: boolean): string {
  return chosen ? CHOSEN : IDLE;
}
