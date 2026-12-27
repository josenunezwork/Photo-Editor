import { DROP, FRAME, PLUS, TICK, box, disc, glyph } from './draw';

/** Automatic corrections: the thing that gets corrected, with a tick. */
export const AutoLevels = glyph('auto-levels', 'M2.25 12.75V9.25M5.25 12.75V3.25M8.25 8.5V5.75M11.25 7V6.25' + TICK);
export const AutoContrast = glyph('auto-contrast', 'M12.18 7.91A5 5 0 1 0 7.91 12.18' + TICK, 'M7.25 4.25a3 3 0 0 1 0 6Z');
export const AutoColor = glyph('auto-color', 'M7.5 13.5A4.5 4.5 0 0 1 2.75 9C2.75 6.25 5 4.25 7.25 1.75C9.25 4 11.25 5.75 11.7 7.75' + TICK);
export const AutoWhiteBalance = glyph('auto-white-balance', 'M8.25 7.25V4a2.25 2.25 0 0 0-4.5 0V8.25a3.25 3.25 0 1 0 4.1 5' + TICK, disc(6, 10.75, 1.5));
export const Warmth = glyph('warmth', 'M8 1.75C10.75 4.75 12.75 7.25 12.75 10A4.75 4.75 0 1 1 3.25 10C3.25 8.15 4.2 6.5 5.4 5.15C5.5 6.5 6.3 7.25 7.1 7.25C7.1 5.1 7.35 3.3 8 1.75Z', 'M8 8.75C9.1 9.85 9.6 10.65 9.6 11.4A1.6 1.6 0 1 1 6.4 11.4C6.4 10.65 6.9 9.85 8 8.75Z');
export const Coolness = glyph('coolness', 'M8 1.75V14.25M1.75 8H14.25M3.75 3.75L12.25 12.25M12.25 3.75L3.75 12.25M6.25 3.25L8 4.75L9.75 3.25M6.25 12.75L8 11.25L9.75 12.75M3.25 6.25L4.75 8L3.25 9.75M12.75 6.25L11.25 8L12.75 9.75');

/** An adjustment: a slider mark. */
export const Adjustment = glyph('adjustment', 'M2.25 4.75H13.75M2.25 11.25H13.75', disc(10.25, 4.75, 2.25) + disc(5.75, 11.25, 2.25));
export const Look = glyph('look', disc(6, 6.25, 3.75) + disc(10, 9.75, 3.75));
export const SaveLook = glyph('save-look', disc(5, 5, 3) + disc(9.25, 5, 3) + PLUS);
export const Reset = glyph('reset', 'M2.75 2.75V6H6M3.1 6A5.5 5.5 0 1 1 2.6 9.25');
export const Compare = glyph('compare', FRAME + 'M8 1.25V14.75', 'M8 3H4.25A1.25 1.25 0 0 0 3 4.25V11.75A1.25 1.25 0 0 0 4.25 13H8Z');
export const Shown = glyph('shown', 'M1.5 8C3 5 5.25 3.5 8 3.5S13 5 14.5 8C13 11 10.75 12.5 8 12.5S3 11 1.5 8Z', disc(8, 8, 2));
export const Hidden = glyph('hidden', 'M2.75 13.25L13.25 2.75M3.6 10.9C2.75 10.1 2 9.1 1.5 8C3 5 5.25 3.5 8 3.5C8.6 3.5 9.2 3.6 9.75 3.75M12.4 5.1C13.25 5.9 14 6.9 14.5 8C13 11 10.75 12.5 8 12.5C7.4 12.5 6.8 12.4 6.25 12.25');
export const ShowOnlyThis = glyph('show-only-this', 'M1.75 4.5V3.25A1.5 1.5 0 0 1 3.25 1.75H4.5M11.5 1.75H12.75A1.5 1.5 0 0 1 14.25 3.25V4.5M14.25 11.5V12.75A1.5 1.5 0 0 1 12.75 14.25H11.5M4.5 14.25H3.25A1.5 1.5 0 0 1 1.75 12.75V11.5M3.5 8C4.5 6 6 5 8 5S11.5 6 12.5 8C11.5 10 10 11 8 11S4.5 10 3.5 8Z', disc(8, 8, 1.25));

export const SaveColor = glyph('save-color', 'M7.25 13.5A4.5 4.5 0 0 1 2.75 9C2.75 6.25 5 4.25 7.25 1.75C9.25 4 11.25 5.75 11.7 7.5' + PLUS);
export const ColorsFromPhoto = glyph('colors-from-photo', box(2.25, 1.75, 11.5, 7.5, 1.75) + 'M3 8.25L6.25 5L10 8.75', disc(3.5, 13, 1.5) + disc(8, 13, 1.5) + disc(12.5, 13, 1.5));
export const Harmony = glyph('harmony', disc(8, 8, 4.75), disc(8, 3.25, 2) + disc(3.9, 10.4, 2) + disc(12.1, 10.4, 2));
export const ColorPair = glyph('color-pair', 'M9.6 4.1A4 4 0 1 1 9.6 11.9', disc(6, 8, 4.5));
export const Saturate = glyph('saturate', DROP, DROP);
export const Desaturate = glyph('desaturate', 'M2.25 13.75L13.75 2.25M3.6 9.75C3.25 6.9 5.5 4.6 8 1.9C8.9 2.85 9.8 3.75 10.55 4.65M12.4 8.3C12.9 11.5 10.6 13.75 8 13.75C7.3 13.75 6.7 13.6 6.1 13.3');
export const FillAndStroke = glyph('fill-and-stroke', FRAME, box(5, 5, 6, 6, 1));
