import { DROP, FRAME, TICK, box, disc, glyph, mirrored } from './draw';

/** Retouching: a ring is where the pixels come from, a solid dot is where they are painted. */
export const SetSource = glyph('set-source', disc(8, 8, 4.25) + 'M8 1.5V4.5M8 11.5V14.5M1.5 8H4.5M11.5 8H14.5', disc(8, 8, 1.25));
export const SameSpotSource = glyph('same-spot-source', disc(3.75, 8, 2) + 'M6.75 6.6L9.75 5M6.75 9.4L9.75 11', disc(12.25, 3.75, 2) + disc(12.25, 12.25, 2));
export const AlignedSource = glyph('aligned-source', disc(3.75, 3.75, 2) + disc(3.75, 12.25, 2) + 'M7 3.75H9M7 12.25H9', disc(12.25, 3.75, 2) + disc(12.25, 12.25, 2));
const PLASTER = 'M2.8 7L7 2.8A2.25 2.25 0 0 1 10.2 6L6 10.2A2.25 2.25 0 0 1 2.8 7Z';
export const HealSpot = glyph('heal-spot', PLASTER + TICK);
/** A glass over one speck. */
export const FindSpecks = glyph('find-specks', disc(6.75, 6.75, 4.5) + 'M10.25 10.25L13.75 13.75', disc(6.75, 6.75, 1.25));
export const HealSampled = glyph('heal-sampled', PLASTER + disc(12, 12, 2));

export const Blur = glyph('blur', DROP);

/** Liquify: what happens to the pixels under the brush. */
export const PushPixels = glyph('push-pixels', 'M10 1.75C10 4.5 13.75 5.5 13.75 8S10 11.5 10 14.25M1.75 8H9.5M6.75 5.25L9.5 8L6.75 10.75');
export const GrowPixels = glyph('grow-pixels', 'M10.75 5.25L13.75 2.25M10.5 2.25H13.75V5.5M5.25 10.75L2.25 13.75M2.25 10.5V13.75H5.5', disc(8, 8, 2.25));
export const ShrinkPixels = glyph('shrink-pixels', 'M13.75 2.25L10.25 5.75M10.25 2.5V5.75H13.5M2.25 13.75L5.75 10.25M5.75 13.5V10.25H2.5', disc(8, 8, 1.25));
export const TwirlPixels = mirrored('twirl-pixels', 'M7 8A1.5 1.5 0 0 1 10 8A3 3 0 0 1 4 8A4.5 4.5 0 0 1 13 8A5.5 5.5 0 0 1 7.5 13.5');

export const ScaleFrame = glyph('scale-frame', FRAME + 'M8 8L11 5M8.25 5H11V7.75', box(4.25, 9, 2.75, 2.75, 0.5));
export const DistortFrame = glyph('distort-frame', 'M3.25 4.5L12.5 3L11 12.75L4.75 11.25Z', disc(3.25, 4.5, 1.75) + disc(12.5, 3, 1.75) + disc(11, 12.75, 1.75) + disc(4.75, 11.25, 1.75));
/** The two corners that go together. */
export const PerspectiveFrame = glyph('perspective-frame', 'M5.25 3.5H10.75L13.5 12.75H2.5Z', disc(5.25, 3.5, 1.75) + disc(10.75, 3.5, 1.75));

/** The two painting colors as the tool rail stacks them; the solid one takes the pick. */
export const ToForeground = glyph('to-foreground', 'M12 6.25H12.25A1.5 1.5 0 0 1 13.75 7.75V12.25A1.5 1.5 0 0 1 12.25 13.75H7.75A1.5 1.5 0 0 1 6.25 12.25V12', box(1.5, 1.5, 8.5, 8.5, 1.75));
export const ToBackground = glyph('to-background', box(2.25, 2.25, 7, 7, 1.5), 'M11.5 6H12.75A1.75 1.75 0 0 1 14.5 7.75V12.75A1.75 1.75 0 0 1 12.75 14.5H7.75A1.75 1.75 0 0 1 6 12.75V11.5H9.75A1.75 1.75 0 0 0 11.5 9.75Z');
