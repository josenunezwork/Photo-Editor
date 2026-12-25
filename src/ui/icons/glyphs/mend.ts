import { MINUS, PLUS, disc, glyph } from './draw';

/** Mending a cut-out: a brush's own round mark with what it does, and a pointer on the product it means. */
const PARTLY_DRAWN = 'M8.1 12.1A5 5 0 1 1 12.1 8.1';
export const MendAdd = glyph('mend-add', PARTLY_DRAWN + PLUS, disc(7.25, 7.25, 2.25));
export const MendTakeAway = glyph('mend-take-away', PARTLY_DRAWN + MINUS, disc(7.25, 7.25, 2.25));
/** The brush stops at the edge of the thing beside it. */
export const MendEdge = glyph('mend-edge', 'M8.9 11.2A4.25 4.25 0 1 1 8.9 4.8M10.75 1.75C9.25 4.75 13.25 7 11.75 10.25C11.25 11.5 11 12.75 11.5 14.25', disc(5.75, 8, 1.75));
export const MendPick = glyph('mend-pick', 'M6.75 12.25H4.25A2 2 0 0 1 2.25 10.25V4.25A2 2 0 0 1 4.25 2.25H10.25A2 2 0 0 1 12.25 4.25V6.75',
  'M7.1 6.4 14.6 9.2a.55.55 0 0 1 0 1L11.6 11.4 10.4 14.5a.55.55 0 0 1-1 0L6.4 7.1a.55.55 0 0 1 .7-.7Z');
