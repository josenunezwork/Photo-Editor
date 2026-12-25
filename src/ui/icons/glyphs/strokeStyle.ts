import { disc, glyph } from './draw';

/** The shape's edge as a line, and where the stroke lies beside it. */
export const StrokeInside = glyph('stroke-inside', 'M2.25 13.75V4.25A2 2 0 0 1 4.25 2.25H13.75', 'M5 14.5V6A1 1 0 0 1 6 5H14.5V9H9V14.5Z');
export const StrokeCentered = glyph('stroke-centered', 'M6.25 13.75V8.25A2 2 0 0 1 8.25 6.25H13.75', 'M1.5 14.5V4.5A3 3 0 0 1 4.5 1.5H14.5V3.5H4.5A1 1 0 0 0 3.5 4.5V14.5ZM9 14.5V9H14.5V11H11V14.5Z');
export const StrokeOutside = glyph('stroke-outside', 'M8.75 13.75V9.75A1 1 0 0 1 9.75 8.75H13.75', 'M2 14.5V5A3 3 0 0 1 5 2H14.5V6H6V14.5Z');

/** The outer edge of a turn. */
export const JoinRound = glyph('join-round', 'M3.25 13.75V8.75A5.5 5.5 0 0 1 8.75 3.25H13.75');
export const JoinMiter = glyph('join-miter', 'M3.25 13.75V3.25H13.75');
export const JoinBevel = glyph('join-bevel', 'M3.25 13.75V8.25L8.25 3.25H13.75');

/** The end of a wide line, and the point it was drawn to. */
const POINT = disc(8.25, 8, 1.5);
export const CapRound = glyph('cap-round', 'M1.75 3.75H8.25A4.25 4.25 0 0 1 8.25 12.25H1.75', POINT);
export const CapButt = glyph('cap-butt', 'M1.75 3.75H8.25M8.25 12.25H1.75M8.25 3.75V5M8.25 11V12.25', POINT);
export const CapSquare = glyph('cap-square', 'M1.75 3.75H12.5V12.25H1.75', POINT);
