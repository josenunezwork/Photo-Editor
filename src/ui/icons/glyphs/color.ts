import { box, glyph } from './draw';

/** One color from light to dark: a strip of swatches whose last one is full. */
export const Tints = glyph('tints', box(1.75, 4.25, 12.5, 7.5, 1.75) + 'M6 4.25V11.75', 'M10 4.25H12.5A1.75 1.75 0 0 1 14.25 6V10A1.75 1.75 0 0 1 12.5 11.75H10Z');
