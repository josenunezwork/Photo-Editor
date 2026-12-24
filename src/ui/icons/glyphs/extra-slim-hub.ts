import { box, disc, glyph } from './draw';

/** Rows from long to short with an arrow beside them: the order of a list. */
export const SortOrder = glyph('sort-order', 'M2 4H9M2 8H7M2 12H5M12 3.75V12.25M9.75 10L12 12.25L14.25 10');
/** A drive: a box with its light on, for what is kept on this device. */
export const DeviceStorage = glyph('device-storage', box(1.75, 8.25, 12.5, 5.5, 1.75) + 'M2.25 9L4.2 3.6A1.5 1.5 0 0 1 5.6 2.5H10.4A1.5 1.5 0 0 1 11.8 3.6L13.75 9', disc(11.25, 11, 1));
