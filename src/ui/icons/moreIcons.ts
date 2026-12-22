import { SOLID, createIcon } from './createIcon';

const PAGE = 'M9 1.75H4.75A1.5 1.5 0 0 0 3.25 3.25V12.75A1.5 1.5 0 0 0 4.75 14.25H11.25A1.5 1.5 0 0 0 12.75 12.75V5.5L9 1.75V5.5H12.75';

/** Drawn icons for lazy surfaces, where the library's version holds more detail than 14 px can show. */
export const Keyboard = createIcon('keyboard', [
  ['rect', { x: 1.75, y: 3.25, width: 12.5, height: 9.5, rx: 2 }],
  ['path', { d: 'M4.6 6.4H4.61M6.87 6.4H6.88M9.13 6.4H9.14M11.4 6.4H11.41M4.75 9.6H11.25' }],
]);
export const MemoryStick = createIcon('memory-stick', [
  ['rect', { x: 1.75, y: 4.25, width: 12.5, height: 6, rx: 1.5 }],
  ['path', { d: 'M4.5 13V12.75M8 13V12.75M11.5 13V12.75M5.75 7.25H10.25' }],
]);
export const FileJson = createIcon('file-json', [
  ['path', { d: PAGE }],
  ['path', { d: 'M6.75 8.5L5.5 9.9L6.75 11.3M9.25 8.5L10.5 9.9L9.25 11.3' }],
]);
export const FileSpreadsheet = createIcon('file-spreadsheet', [
  ['path', { d: PAGE }],
  ['path', { d: 'M3.25 8.5H12.75M8 8.5V14.25' }],
]);
export const UserCog = createIcon('user-cog', [
  ['circle', { cx: 6.25, cy: 5, r: 2.75 }],
  ['path', { d: 'M1.75 13.25a4.5 4.5 0 0 1 6-4.25' }],
  ['circle', { cx: 11.5, cy: 11.5, r: 1.5 }],
  ['path', { d: 'M11.5 8.5V8.75M11.5 14.25V14.5M8.5 11.5H8.75M14.25 11.5H14.5' }],
]);
export const CalendarClock = createIcon('calendar-clock', [
  ['path', { d: 'M5 1.75V4M10.5 1.75V4M13.25 6.25V4.75A1.75 1.75 0 0 0 11.5 3H4A1.75 1.75 0 0 0 2.25 4.75V11.5A1.75 1.75 0 0 0 4 13.25H5.75M2.25 6.5H7' }],
  ['circle', { cx: 11, cy: 11, r: 3.25 }],
  ['path', { d: 'M11 9.75V11H12' }],
]);
export const Ungroup = createIcon('ungroup', [
  ['rect', { x: 2.25, y: 2.25, width: 5.5, height: 5.5, rx: 1.25 }],
  ['rect', { x: 8.25, y: 8.25, width: 5.5, height: 5.5, rx: 1.25 }],
]);
export const ListX = createIcon('list-x', [
  ['path', { d: 'M2.25 3.5H13.75M2.25 8H7M2.25 12.5H7M10 8.5L13.75 12.25M13.75 8.5L10 12.25' }],
]);
export const Aperture = createIcon('aperture', [
  ['circle', { cx: 8, cy: 8, r: 5.75 }],
  ['path', { d: 'M8 5.6L11.85 12.27M10.08 9.2H2.38M5.92 9.2L9.77 2.53' }],
]);
/** The two default colors, black and white: also "compare tones". The library's half disc is an outline that closes up. */
export const Contrast = createIcon('contrast', [
  ['circle', { cx: 8, cy: 8, r: 5.75 }],
  ['path', { d: 'M8 4.25a3.75 3.75 0 0 1 0 7.5Z', ...SOLID }],
]);
