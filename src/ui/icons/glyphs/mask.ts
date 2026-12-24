import { DASHED, FRAME, MINUS, OPEN_FRAME, PLUS, SLASH, TICK, box, disc, glyph } from './draw';

/** A mask: a circle in a frame. Solid ink is what shows. */
export const Mask = glyph('mask', FRAME, disc(8, 8, 3));
export const AddMask = glyph('add-mask', OPEN_FRAME + PLUS, disc(7.25, 7.25, 2.25));
export const MaskFromSelection = glyph('mask-from-selection', DASHED, disc(8, 8, 3));
export const HideSelectionMask = glyph('hide-selection-mask', DASHED + disc(8, 8, 2.75));
/** A whole mask, by what it shows: everything, or nothing yet. */
export const RevealAllMask = glyph('reveal-all-mask', FRAME, box(4.75, 4.75, 6.5, 6.5, 1));
export const HideAllMask = glyph('hide-all-mask', FRAME);
export const InvertMask = glyph('invert-mask', '', box(1.5, 1.5, 13, 13, 2.75) + disc(8, 8, 3.25));
export const MaskOff = glyph('mask-off', SLASH + 'M6.5 2.25H4.25A2 2 0 0 0 2.25 4.25V6.5M9.5 13.75H11.75A2 2 0 0 0 13.75 11.75V9.5',
  'M4.83 8.7A3.25 3.25 0 0 1 8.7 4.83ZM11.17 7.3A3.25 3.25 0 0 1 7.3 11.17Z');
export const DeleteMask = glyph('delete-mask', OPEN_FRAME + MINUS, disc(7.25, 7.25, 2.25));
export const ApplyMask = glyph('apply-mask', OPEN_FRAME + TICK, disc(7.25, 7.25, 2.25));
export const CopyMask = glyph('copy-mask', box(5.25, 5.25, 8.5, 8.5, 1.75) + 'M2.25 9V3.75A1.5 1.5 0 0 1 3.75 2.25H9', disc(9.5, 9.5, 2));
export const MaskLinked = glyph('mask-linked', 'M6.75 4.75H5a3.25 3.25 0 0 0 0 6.5H6.75M9.25 4.75H11a3.25 3.25 0 0 1 0 6.5H9.25M6 8H10');
export const MaskUnlinked = glyph('mask-unlinked', 'M5.5 4.75H5a3.25 3.25 0 0 0 0 6.5H5.5M10.5 4.75H11a3.25 3.25 0 0 1 0 6.5H10.5M8 2V3.75M8 12.25V14');
export const ViewPhoto = glyph('view-photo', FRAME + 'M2.75 12L6.25 8.25L8.5 10.5L10.25 8.75L13.25 11.75', disc(10, 5.75, 1));
export const ViewMaskOverlay = glyph('view-mask-overlay', FRAME + disc(8, 8, 2.75) + 'M2.75 5.75L5.75 2.75M10.25 13.25L13.25 10.25');
