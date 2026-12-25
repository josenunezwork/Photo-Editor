import { DASHED, FRAME, OPEN_FRAME, box, disc, glyph, under } from './draw';

/** Everything visible, pressed into one new layer that lands on top. */
export const StampVisible = glyph('stamp-visible', under(7.75) + under(10.75), 'M8 1.5L14.5 4.75L8 8L1.5 4.75Z' + 'M11.25 11h1.5v1.5h1.5v1.5h-1.5v1.5h-1.5v-1.5h-1.5v-1.5h1.5Z');
/** A layer that keeps the photo it was made from: a sheet with a whole one in its corner. */
export const SmartObject = glyph('smart-object', OPEN_FRAME + box(9.75, 9.75, 4.5, 4.5, 1));
/** A layer held by its handles. */
export const TransformLayer = glyph('transform-layer', box(3.25, 3.25, 9.5, 9.5, 0.5),
  [[3.25, 3.25], [12.75, 3.25], [3.25, 12.75], [12.75, 12.75]].map(([x, y]) => box(x! - 1.75, y! - 1.75, 3.5, 3.5, 0.75)).join(''));
export const LayerLabel = glyph('layer-label', 'M2.25 4.25A2 2 0 0 1 4.25 2.25H7.5L13.25 8A1.75 1.75 0 0 1 13.25 10.25L10.25 13.25A1.75 1.75 0 0 1 8 13.25L2.25 7.5Z', disc(5.5, 5.5, 1.1));
export const FitToSelection = glyph('fit-to-selection', DASHED + 'M5.5 10.5L10.5 5.5M7.75 5.25H10.75V8.25M5.25 7.75V10.75H8.25');
/** Filling reaches past the edge; fitting stays inside it. */
export const FillCanvas = glyph('fill-canvas', FRAME, box(4.5, 4.5, 7, 7, 0.75));
export const FillSelection = glyph('fill-selection', DASHED, box(4.5, 4.5, 7, 7, 0.75));
export const CropToCanvas = glyph('crop-to-canvas', 'M4.25 1.75V11.75H14.25M1.75 4.25H11.75V14.25');
