import { OPEN_FOLDER, OPEN_FRAME, box, disc, glyph } from './draw';

const POINTER = 'M8.6 9.3a.55.55 0 0 1 .7-.7l5.4 1.95a.55.55 0 0 1 .03 1.02l-2.03.93a.6.6 0 0 0-.3.3l-.93 2.03a.55.55 0 0 1-1.02-.03Z';
/** What a click picks up. */
export const PickLayer = glyph('pick-layer', OPEN_FRAME, POINTER);
export const PickGroup = glyph('pick-group', OPEN_FOLDER, POINTER);

/** How far a click spreads: the one area it lands on, or that area and every island like it. */
const AREA = 'M4.2 6.91Q6.5 6.5 7.35 4.23A3.25 3.25 0 1 1 11.41 8.11Q9.4 9 8.88 11.39A3.75 3.75 0 1 1 4.2 6.91Z';
export const TouchingOnly = glyph('touching-only', '', AREA);
export const Everywhere = glyph('everywhere', '', AREA + disc(3.25, 3.25, 1.75) + disc(12.75, 12, 2));
const cells = (at: readonly (readonly [number, number])[]) => at.map(([x, y]) => box(x, y, 3.5, 3.5, 0.75)).join('');
export const SpreadByEdges = glyph('spread-by-edges', '', cells([[6.25, 1.75], [1.75, 6.25], [6.25, 6.25], [10.75, 6.25], [6.25, 10.75]]));
export const SpreadByCorners = glyph('spread-by-corners', '', cells([1.75, 6.25, 10.75].flatMap((x) => [1.75, 6.25, 10.75].map((y) => [x, y] as const))));

export const Lighten = glyph('lighten', disc(8, 8, 2.75) + 'M8 1.75V2.25M8 13.75V14.25M1.75 8H2.25M13.75 8H14.25M3.6 3.6L3.9 3.9M12.1 12.1L12.4 12.4M3.6 12.4L3.9 12.1M12.1 3.9L12.4 3.6');
export const Darken = glyph('darken', 'M13.5 9.5A5.75 5.75 0 1 1 6.5 2.5A4.75 4.75 0 0 0 13.5 9.5Z');
/** The range from light at the top to dark at the bottom; the solid band is the part that changes. */
const RANGE = disc(8, 8, 5.75);
export const Shadows = glyph('shadows', RANGE, 'M2.61 10H13.39A5.75 5.75 0 0 1 2.61 10Z');
export const Midtones = glyph('midtones', RANGE, 'M2.61 6H13.39A5.75 5.75 0 0 1 13.39 10H2.61A5.75 5.75 0 0 1 2.61 6Z');
export const Highlights = glyph('highlights', RANGE, 'M2.61 6A5.75 5.75 0 0 1 13.39 6Z');
export const Sharpen = glyph('sharpen', 'M8 2.5L14 13.25H2Z', 'M8 2.5V13.25H14Z');

/** A path's point: a corner, or a curve held by its bar. */
export const CornerPoint = glyph('corner-point', 'M1.75 13.25L8 5L14.25 13.25', box(5.75, 2.25, 4.5, 4.5, 0.75));
export const SmoothPoint = glyph('smooth-point', 'M1.75 13.25C2 7.5 4.5 4.5 8 4.5S14 7.5 14.25 13.25M1.75 4.5H14.25', box(5.75, 2.25, 4.5, 4.5, 0.75));
