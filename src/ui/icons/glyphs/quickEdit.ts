import { glyph } from './draw';

/** Only Search Commands draws these two, so they load with it (`scripts/chunk-policy.ts`) and not with the shared glyphs. */
export const Warmth = glyph('warmth', 'M8 1.75C10.75 4.75 12.75 7.25 12.75 10A4.75 4.75 0 1 1 3.25 10C3.25 8.15 4.2 6.5 5.4 5.15C5.5 6.5 6.3 7.25 7.1 7.25C7.1 5.1 7.35 3.3 8 1.75Z', 'M8 8.75C9.1 9.85 9.6 10.65 9.6 11.4A1.6 1.6 0 1 1 6.4 11.4C6.4 10.65 6.9 9.85 8 8.75Z');
export const Coolness = glyph('coolness', 'M8 1.75V14.25M1.75 8H14.25M3.75 3.75L12.25 12.25M12.25 3.75L3.75 12.25M6.25 3.25L8 4.75L9.75 3.25M6.25 12.75L8 11.25L9.75 12.75M3.25 6.25L4.75 8L3.25 9.75M12.75 6.25L11.25 8L12.75 9.75');
