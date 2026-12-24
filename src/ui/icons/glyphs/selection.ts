import { CORNERS, DASHED, FIGURE, box, disc, glyph } from './draw';

/** Selection: a dashed edge. Solid ink is the part that is selected. */
export const Selection = glyph('selection', DASHED);
export const SelectionEllipse = glyph('selection-ellipse', 'M6.3 2.5A5.75 5.75 0 0 1 9.7 2.5M12.4 4.3A5.75 5.75 0 0 1 13.6 6.8M13.6 9.2A5.75 5.75 0 0 1 12.4 11.7M9.7 13.5A5.75 5.75 0 0 1 6.3 13.5M3.6 11.7A5.75 5.75 0 0 1 2.4 9.2M2.4 6.8A5.75 5.75 0 0 1 3.6 4.3');
export const SelectAll = glyph('select-all', DASHED, box(5, 5, 6, 6, 1));
export const Deselect = glyph('deselect', DASHED + 'M6 6L10 10M10 6L6 10');
export const InvertSelection = glyph('invert-selection', 'M2.25 10.5V9.5M2.25 6.75V5.75M5.75 2.25H6.75M9.5 2.25H10.5M2.25 3V2.25H3', 'M13.7 3.1a.8.8 0 0 1 1.3.6V13a2 2 0 0 1-2 2H3.7a.8.8 0 0 1-.6-1.3Z');
/** The edge thins out instead of stopping. */
export const Feather = glyph('feather-edge', 'M8.25 2.75V13.25M11.25 2.75V4M11.25 7.4V8.6M11.25 12V13.25M14.25 5.6h.01M14.25 10.4h.01', box(1.5, 2, 4.25, 12, 1.25));
export const GrowSelection = glyph('grow-selection', 'M6.25 6.25L2.25 2.25M2.25 5.75V2.25H5.75M9.75 9.75L13.75 13.75M13.75 10.25V13.75H10.25M10.5 2.25H11.75A2 2 0 0 1 13.75 4.25V5.5M5.5 13.75H4.25A2 2 0 0 1 2.25 11.75V10.5');
export const ShrinkSelection = glyph('shrink-selection', 'M2.25 2.25L6.25 6.25M6.25 2.75V6.25H2.75M13.75 13.75L9.75 9.75M9.75 13.25V9.75H13.25M10.5 2.25H11.75A2 2 0 0 1 13.75 4.25V5.5M5.5 13.75H4.25A2 2 0 0 1 2.25 11.75V10.5');
export const SmoothSelection = glyph('smooth-selection', 'M2.25 10.25V6.25H6.25V2.25H10.25M5.75 13.75A8 8 0 0 1 13.75 5.75');
export const BorderSelection = glyph('border-selection', DASHED + box(5.75, 5.75, 4.5, 4.5, 1));
/** An edge under a magnifier. */
export const RefineEdge = glyph('refine-edge', disc(7, 7, 4.75) + 'M10.5 10.5L13.75 13.75', 'M7 4.25v5.5a2.75 2.75 0 0 1 0-5.5Z');
export const SelectSubject = glyph('select-subject', CORNERS, FIGURE);
export const SelectBackground = glyph('select-background', '', box(1.5, 1.5, 13, 13, 2.75) + disc(8, 6, 2) + 'M4.25 12.25a3.75 3.75 0 0 1 7.5 0Z');
export const SelectSky = glyph('select-sky', CORNERS, 'M5.75 11a2.1 2.1 0 0 1-.2-4.2 2.75 2.75 0 0 1 5.2.6A1.85 1.85 0 0 1 10.75 11Z');
export const SaveSelection = glyph('save-selection', DASHED, 'M5.75 5.5a.75.75 0 0 1 .75-.75h3a.75.75 0 0 1 .75.75v5.1a.4.4 0 0 1-.65.3L8 9.6l-1.6 1.3a.4.4 0 0 1-.65-.3Z');
export const TransformSelection = glyph('transform-selection', 'M7 3H9M7 13H9M3 7V9M13 7V9', box(1.25, 1.25, 3.5, 3.5, 0.75) + box(11.25, 1.25, 3.5, 3.5, 0.75) + box(1.25, 11.25, 3.5, 3.5, 0.75) + box(11.25, 11.25, 3.5, 3.5, 0.75));
/** The hole closes over with what is around it. */
export const FillFromAround = glyph('fill-from-around', DASHED + 'M5.25 8L8 5.25M5.25 11.25L11.25 5.25M8.25 11L11 8.25');
export const CropToSelection = glyph('crop-to-selection', 'M4.25 1.75V11.75H14.25M1.75 4.25H11.75V14.25', box(6.25, 6.25, 3.5, 3.5, 0.75));
export const SelectionToLayer = glyph('selection-to-layer', box(6.25, 6.25, 7.5, 7.5, 1.75) + 'M2.25 3.75A1.5 1.5 0 0 1 3.75 2.25M6 2.25H6.75M2.25 6V6.75M9.25 2.5A1.5 1.5 0 0 1 9.75 3.25M2.5 9.25A1.5 1.5 0 0 0 3.25 9.75');
/** A drawn edge that turns into a selection. */
export const ToSelection = glyph('to-selection', 'M8 2.25A5.75 5.75 0 0 0 8 13.75M10.52 2.83A5.75 5.75 0 0 1 11.99 3.86M13.68 7.1A5.75 5.75 0 0 1 13.68 8.9M11.99 12.14A5.75 5.75 0 0 1 10.52 13.17');
export const LassoFree = glyph('lasso-free', 'M8.5 2.25C4.5 1.75 1.75 5 2.5 8C3.25 11 5.5 10 6.5 11.5C7.5 13.25 10.25 14.5 12.25 12.5C14.25 10.5 14 6.75 12.5 4.75');
export const LassoPolygon = glyph('lasso-polygon', 'M10.25 3L3 4.25L4.25 12.25L10 13.25L13 7.5', disc(10.25, 3, 1.75) + disc(13, 7.5, 1.75));
/** Half a selection, half a mask: the same area, painted instead of outlined. */
export const QuickMask = glyph('quick-mask', 'M5 2.25H4.25A2 2 0 0 0 2.25 4.25V5M2.25 7.5V8.5M2.25 11V11.75A2 2 0 0 0 4.25 13.75H5', 'M8 5A3 3 0 0 0 8 11ZM8 1.5H11.75A2.75 2.75 0 0 1 14.5 4.25V11.75A2.75 2.75 0 0 1 11.75 14.5H8V11A3 3 0 0 0 8 5Z');
