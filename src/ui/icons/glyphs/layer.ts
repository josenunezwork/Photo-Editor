import { FOLDER, OPEN_FOLDER, OPEN_FRAME, PLUS, SLASH, box, disc, glyph, sheet, under } from './draw';

/** Making: an open sheet says what goes on it, the plus says it is new. */
export const NewLayer = glyph('new-layer', OPEN_FRAME + PLUS);
export const NewAdjustment = glyph('new-adjustment', 'M2.25 4.75H13.75M2.25 11.25H7' + PLUS, disc(9.75, 4.75, 2.25) + disc(5, 11.25, 2.25));
export const NewText = glyph('new-text', OPEN_FRAME + PLUS + 'M5.25 5.5H9.75M7.5 5.5V10');
export const PlaceImage = glyph('place-image', OPEN_FRAME + PLUS + 'M2.75 10L5.5 7L8 9.25', disc(9.5, 5.5, 1));
export const NewFrame = glyph('new-frame', OPEN_FRAME + PLUS + 'M4.75 9.75V6.25A1.5 1.5 0 0 1 6.25 4.75H9.75');
export const NewGroup = glyph('new-group', OPEN_FOLDER + PLUS);
export const DuplicateLayer = glyph('duplicate-layer', box(5.25, 5.25, 8.5, 8.5, 1.75) + 'M2.25 9V3.75A1.5 1.5 0 0 1 3.75 2.25H9M9.5 7.75V11.25M7.75 9.5H11.25');

/** Groups: a folder. */
export const GroupLayers = glyph('group-layers', FOLDER, box(5, 7.25, 6, 3.5, 0.75));
export const Ungroup = glyph('ungroup-layers', SLASH + 'M2.25 10V4.25A1.5 1.5 0 0 1 3.75 2.75H5.75L7.5 4.75H8M6.5 13.25H12A1.75 1.75 0 0 0 13.75 11.5V6.25');

/** Order: the sheet and the way it leaves. A line is the end of the stack. */
export const BringForward = glyph('bring-forward', 'M8 10V2.25M5 5.25L8 2.25L11 5.25M4.75 9.5L2.25 10.75L8 13.75L13.75 10.75L11.25 9.5');
export const SendBackward = glyph('send-backward', 'M8 6V13.75M5 10.75L8 13.75L11 10.75M4.75 6.5L2.25 5.25L8 2.25L13.75 5.25L11.25 6.5');
export const BringToFront = glyph('bring-to-front', 'M3.75 1.75H12.25M8 10.25V4.75M5.25 7.25L8 4.5L10.75 7.25M4.75 9.5L2.25 10.75L8 13.75L13.75 10.75L11.25 9.5');
export const SendToBack = glyph('send-to-back', 'M3.75 14.25H12.25M8 5.75V11.25M5.25 8.75L8 11.5L10.75 8.75M4.75 6.5L2.25 5.25L8 2.25L13.75 5.25L11.25 6.5');
export const ReorderLayer = glyph('reorder-layer', sheet(8) + 'M6 2.75L8 1.5L10 2.75M6 13.25L8 14.5L10 13.25');

/** The sheet passes behind what stands in front. */
export const PutBehind = glyph('put-behind', 'M5.25 11.75H3.75A1.5 1.5 0 0 1 2.25 10.25V3.75A1.5 1.5 0 0 1 3.75 2.25H10.25A1.5 1.5 0 0 1 11.75 3.75V5.25', disc(10.5, 10.5, 3.75));

/** Joining: what is above falls into the solid sheet. */
export const MergeDown = glyph('merge-down', 'M8 1.75V6.25M5.25 3.75L8 6.5L10.75 3.75', 'M8 8.5L14.5 11.75L8 15L1.5 11.75Z');
export const MergeVisible = glyph('merge-visible', under(2.25) + under(5.5), 'M8 9.75L2 12L8 15L14 12Z');
/** Which layers a tool reads. */
export const ThisLayer = glyph('this-layer', '', 'M8 3.75L15 8L8 12.25L1 8Z');
export const AllLayers = glyph('all-layers', under(7.75) + under(10.75), 'M8 1.5L14.5 4.75L8 8L1.5 4.75Z');

export const ClipToBelow = glyph('clip-to-below', 'M12.75 2.25H8A2 2 0 0 0 6 4.25V10M3.25 7.25L6 10L8.75 7.25M2.25 13.75H13.75');
export const ReleaseClip = glyph('release-clip', 'M12.75 10.25H8A2 2 0 0 1 6 8.25V2.25M3.25 5L6 2.25L8.75 5M2.25 13.75H13.75');
/** Clean edges on one side, pixels on the other. */
const PIXELS = [[8.25, 1.75], [8.25, 6.75], [8.25, 11.75], [10.75, 4.25], [10.75, 9.25], [13.25, 6.75]] as const;
export const Rasterize = glyph('rasterize', '', 'M7.25 1.75V14.25A6.25 6.25 0 0 1 7.25 1.75Z' + PIXELS.map(([x, y]) => `M${x} ${y}h2.5v2.5h-2.5Z`).join(''));
export const RenameLayer = glyph('rename-layer', 'M6.5 4.25H3.75A1.5 1.5 0 0 0 2.25 5.75V10.25A1.5 1.5 0 0 0 3.75 11.75H6.5M12.75 4.25A1.5 1.5 0 0 1 14.25 5.75V10.25A1.5 1.5 0 0 1 12.75 11.75M8.25 2.25H11.25M8.25 13.75H11.25M9.75 2.25V13.75');
/** Locked is solid, so the two can be told apart without reading the shackle. */
export const Locked = glyph('locked', 'M5.25 7.5V5a2.75 2.75 0 0 1 5.5 0V7.5', box(2.5, 7, 11, 7.5, 2));
export const Unlocked = glyph('unlocked', box(3.25, 7.25, 9.5, 6.5, 1.5) + 'M5.25 7.25V4.75a2.75 2.75 0 0 1 5.25-1.1');
/** The same lock with clear squares in it: color can change, clear areas cannot. */
export const LockedWhereClear = glyph('locked-where-clear', 'M5.25 7.5V5a2.75 2.75 0 0 1 5.5 0V7.5' + box(2.5, 7, 11, 7.5, 2), 'M4.5 7H8V10.75H2.5V9A2 2 0 0 1 4.5 7ZM8 10.75H13.5V12.5A2 2 0 0 1 11.5 14.5H8Z');
/** The clear squares of a see-through layer, held in a frame. */
export const TransparencyLocked = glyph('transparency-locked', box(2.25, 2.25, 11.5, 11.5, 1.75) + 'M8 2.25V13.75M2.25 8H13.75', 'M2.75 4a1.25 1.25 0 0 1 1.25-1.25H8V8H2.75ZM8 8H13.25V12a1.25 1.25 0 0 1-1.25 1.25H8Z');
export const PhotoMerge = glyph('photo-merge', box(2.25, 5.75, 11.5, 8, 1.75) + 'M4 2.75H12M3 12.5L6.25 9.25L10.25 13.25');
export const LayerStyle = glyph('layer-style', box(2.25, 2.25, 8.5, 8.5, 1.75), 'M12.5 5a2 2 0 0 1 2 2V11.5a3 3 0 0 1-3 3H7a2 2 0 0 1-2-2H10.25A2.25 2.25 0 0 0 12.5 10.25Z');
export const ContactShadow = glyph('contact-shadow', disc(8, 6, 3.75), 'M2.25 13.5a5.75 1.25 0 1 0 11.5 0a5.75 1.25 0 1 0-11.5 0Z');
export const AlignLayers = glyph('align-layers', 'M2.25 1.75V14.25' + box(5.25, 2.75, 8.5, 3.5, 1), box(4.5, 9, 6.5, 5, 1.5));
/** Three corner eyes and a few modules: a QR code. */
export const QrCode = glyph('qr-code', box(2.25, 2.25, 4.25, 4.25, 0.75) + box(9.5, 2.25, 4.25, 4.25, 0.75) + box(2.25, 9.5, 4.25, 4.25, 0.75) + 'M9.75 9.75h1.5v1.5h-1.5ZM12.25 12.25h1.5v1.5h-1.5ZM12.25 9.75h1.5M9.75 12.25v1.5');
