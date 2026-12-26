import { OPEN_FOLDER, PLUS, box, disc, glyph } from './draw';

const PAGE = 'M9 1.75H4.75A1.5 1.5 0 0 0 3.25 3.25V12.75A1.5 1.5 0 0 0 4.75 14.25H7.5M9 1.75V5.5H12.75V7';
export const NewCanvas = glyph('new-canvas', PAGE + 'M9 1.75L12.75 5.5' + PLUS);
export const NewFromDesign = glyph('new-from-design', box(2.25, 1.75, 11.5, 12.5, 2) + 'M4.5 4.25H11.5V8.75H4.5ZM4.5 11H11.5M4.5 12.75H8.5');
export const NewFromPhotos = glyph('new-from-photos', box(2.25, 2.25, 11.5, 11.5, 2) + 'M8.75 2.25V13.75M8.75 8H13.75');
export const NewPhotoMosaic = glyph('new-photo-mosaic', box(2.25, 2.25, 11.5, 11.5, 2) + 'M6.1 2.25V13.75M9.9 2.25V13.75M2.25 6.1H13.75M2.25 9.9H13.75');
export const NewCalendar = glyph('new-calendar', box(2.25, 3.25, 11.5, 10.5, 2) + 'M5.5 1.75V4.25M10.5 1.75V4.25M2.25 6.75H13.75');
export const OpenPhoto = glyph('open-photo', box(1.75, 2.75, 12.5, 10.5, 2) + 'M2.25 11.75L5.75 8L8.25 10.5L10.25 8.75L13.75 11.75', disc(10.25, 5.9, 1));
export const ImportFolder = glyph('import-folder', OPEN_FOLDER + 'M12 8.5V14M9.75 11.75L12 14L14.25 11.75');
export const SaveProject = glyph('save-project', 'M10.75 2.25H4.25A2 2 0 0 0 2.25 4.25V11.75A2 2 0 0 0 4.25 13.75H11.75A2 2 0 0 0 13.75 11.75V5.25ZM5.25 13.5V9.25H10.75V13.5M5.5 2.5V5.25H9');
export const Export = glyph('export', 'M8 10V1.75M5 4.75L8 1.75L11 4.75M4.75 7.25H4.25A1.5 1.5 0 0 0 2.75 8.75V12.25A1.5 1.5 0 0 0 4.25 13.75H11.75A1.5 1.5 0 0 0 13.25 12.25V8.75A1.5 1.5 0 0 0 11.75 7.25H11.25');
export const ImageSizes = glyph('image-sizes', box(2.25, 2.25, 11.5, 11.5, 2) + 'M2.25 9.25H5.25A1.5 1.5 0 0 1 6.75 10.75V13.75M2.25 5.75H8.25A2 2 0 0 1 10.25 7.75V13.75');
/** Something from another size comes into this one. */
export const UpdateSizes = glyph('update-sizes', 'M5.25 5V4A1.75 1.75 0 0 1 7 2.25H12A1.75 1.75 0 0 1 13.75 4V12A1.75 1.75 0 0 1 12 13.75H7A1.75 1.75 0 0 1 5.25 12V11M1.75 8H9.5M7 5.5L9.5 8L7 10.5');
/** One photo becomes another. */
export const ConvertPhotos = glyph('convert-photos', box(1.75, 1.75, 5.5, 5.5, 1.5) + box(8.75, 8.75, 5.5, 5.5, 1.5) + 'M9.75 3H10A1.5 1.5 0 0 1 11.5 4.5V6.25M9.5 4.5L11.5 6.5L13.5 4.5');
/** Photos side by side, joined into one that goes round. */
export const Panorama = glyph('panorama', 'M1.75 4C5.5 5.5 10.5 5.5 14.25 4V12C10.5 10.5 5.5 10.5 1.75 12ZM6 5V11M10 5V11');
export const StorePhotos = glyph('store-photos', 'M8.25 2.25H12.25A1.5 1.5 0 0 1 13.75 3.75V7.75L8.3 13.2A1.75 1.75 0 0 1 5.85 13.2L2.8 10.15A1.75 1.75 0 0 1 2.8 7.7Z', disc(10.75, 5.25, 1.15));
export const BrandKit = glyph('brand-kit', box(2.25, 2.25, 4.5, 11.5, 1.5) + 'M6.75 5.5L9 3.25A1.25 1.25 0 0 1 10.75 3.25L12.6 5.1A1.25 1.25 0 0 1 12.6 6.85L6.75 12.7M10.5 9H12.5A1.25 1.25 0 0 1 13.75 10.25V12.5A1.25 1.25 0 0 1 12.5 13.75H6', disc(4.5, 11, 0.9));

export const Copy = glyph('copy', box(5.75, 5.75, 8, 8, 1.75) + 'M2.25 9.5V3.75A1.5 1.5 0 0 1 3.75 2.25H9.5');
export const Paste = glyph('paste', 'M5.5 3.25H4.75A1.5 1.5 0 0 0 3.25 4.75V12.25A1.5 1.5 0 0 0 4.75 13.75H11.25A1.5 1.5 0 0 0 12.75 12.25V4.75A1.5 1.5 0 0 0 11.25 3.25H10.5M8 7V11M6 9.25L8 11.25L10 9.25', box(5.5, 1.5, 5, 3.5, 1));
