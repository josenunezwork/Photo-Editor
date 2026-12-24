import { PLUS, box, disc, glyph, mirrored } from './draw';

const BACK = 'M5.25 2.75L2.25 5.75L5.25 8.75M2.5 5.75H9.75A4 4 0 0 1 9.75 13.75H5.5';
export const Undo = glyph('undo', BACK);
export const Redo = mirrored('redo', BACK);
export const Record = glyph('record', disc(8, 8, 5.75), disc(8, 8, 3));
export const StopRecording = glyph('stop-recording', disc(8, 8, 5.75), box(5.75, 5.75, 4.5, 4.5, 1));
export const Bookmark = glyph('bookmark', 'M3.75 13.25V3.75A1.5 1.5 0 0 1 5.25 2.25H10.75A1.5 1.5 0 0 1 12.25 3.75V13.25L8 10Z');
export const AddBookmark = glyph('add-bookmark', 'M11.75 6.75V3.75A1.5 1.5 0 0 0 10.25 2.25H4.25A1.5 1.5 0 0 0 2.75 3.75V13.25L7 10' + PLUS);
/** Steps, and the button that runs them again. */
export const SaveSteps = glyph('save-steps', 'M2.25 3.25H13.75M2.25 7.5H7M2.25 11.75H7', 'M9.75 7.4a.75.75 0 0 1 1.15-.63l4 2.6a.75.75 0 0 1 0 1.26l-4 2.6a.75.75 0 0 1-1.15-.63Z');
