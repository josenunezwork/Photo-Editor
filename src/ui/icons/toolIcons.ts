import { SOLID, createIcon } from './createIcon';

/**
 * The tool rail's drawings. Each tool has its own outline first and detail second, so it is known at 16 px before
 * it is read: the brush has a solid tip, the pencil a sharp point, the dropper a solid bulb, the eraser a line it
 * rubs along, the stamp a foot, the bandage lies the other way.
 */
export const TransformBox = createIcon('transform', [
  ['path', { d: 'M5.5 3.5H10.5M12.5 5.5V10.5M10.5 12.5H5.5M3.5 10.5V5.5' }],
  ...([[2, 2], [11, 2], [2, 11], [11, 11]] as const).map(([x, y]) => ['rect', { x, y, width: 3, height: 3, rx: 0.75, ...SOLID }] as const),
]);
export const Magnet = createIcon('magnet', [
  ['path', { d: 'M2.25 2.75H6V8a2 2 0 0 0 4 0V2.75H13.75V8a5.75 5.75 0 0 1-11.5 0Z' }],
  ['path', { d: 'M2.25 6H6M10 6H13.75' }],
]);
export const WandSparkles = createIcon('wand', [
  ['path', { d: 'M2.5 13.5L8.75 7.25' }],
  ['path', { d: 'M10.5 1.75V3.25M14.25 5.5H12.75M13.25 2.75L12.5 3.5M7.75 2.75L8.5 3.5M13.25 8.25L12.5 7.5' }],
]);
export const QuickSelect = createIcon('quick-select', [
  ['path', { d: 'M9.6 2.5A5.25 5.25 0 1 0 13.5 8.25', strokeDasharray: '2.1 2' }],
  ['path', { d: 'M14 2L10.5 5.5' }],
  ['path', { d: 'M9.1 5.4c-1.25 0-1.95.85-1.95 1.9 0 .8-.3 1.3-.9 1.75 2.15.85 4.75.2 4.75-1.75a1.9 1.9 0 0 0-1.9-1.9Z', ...SOLID }],
]);
export const Brush = createIcon('brush', [
  ['path', { d: 'M13.5 2.5L8.25 7.75' }],
  ['path', { d: 'M5.75 7.5c-2 0-3.1 1.35-3.1 3.05 0 1.2-.5 2-1.4 2.7 3.4 1.35 7.5.35 7.5-2.8a3 3 0 0 0-3-2.95Z', ...SOLID }],
]);
export const Pencil = createIcon('pencil', [
  ['path', { d: 'M10.75 2.75a1.77 1.77 0 0 1 2.5 2.5L5.25 13.25L2.25 13.75L2.75 10.75Z' }],
  ['path', { d: 'M9 4.5L11.5 7' }],
]);
export const Eraser = createIcon('eraser', [
  ['path', { d: 'M8 13.25H5.5L2.7 10.45a1.25 1.25 0 0 1 0-1.77L8.43 2.95a1.25 1.25 0 0 1 1.77 0L13.3 6.05a1.25 1.25 0 0 1 0 1.77L7.9 13.25H13.75' }],
  ['path', { d: 'M5.5 5.9L10.35 10.75' }],
]);
export const PaintBucket = createIcon('paint-bucket', [
  ['path', { d: 'M5.25 1.75L12 8.5L7.6 12.9a1.25 1.25 0 0 1-1.77 0L2.35 9.42a1.25 1.25 0 0 1 0-1.77L6.75 3.25' }],
  ['path', { d: 'M2.25 8.5H12' }],
  ['path', { d: 'M13.5 10c.7 1 1.25 1.75 1.25 2.5a1.25 1.25 0 0 1-2.5 0c0-.75.55-1.5 1.25-2.5Z', ...SOLID }],
]);
export const GradientSwatch = createIcon('gradient', [
  ['path', { d: 'M4.5 3H6V13H4.5A1.5 1.5 0 0 1 3 11.5V4.5A1.5 1.5 0 0 1 4.5 3Z', ...SOLID }],
  ['rect', { x: 6, y: 3, width: 3, height: 10, ...SOLID, fillOpacity: 0.55 }],
  ['rect', { x: 9, y: 3, width: 3, height: 10, ...SOLID, fillOpacity: 0.22 }],
  ['rect', { x: 2.25, y: 2.25, width: 11.5, height: 11.5, rx: 2.25 }],
]);
export const Stamp = createIcon('stamp', [
  ['path', { d: 'M6.5 8.25C6.5 6.75 5.25 6.25 5.25 4.75a2.75 2.75 0 0 1 5.5 0C10.75 6.25 9.5 6.75 9.5 8.25' }],
  ['path', { d: 'M4 8.25H12A1.75 1.75 0 0 1 13.75 10V10.75H2.25V10A1.75 1.75 0 0 1 4 8.25Z' }],
  ['path', { d: 'M3.25 13.75H12.75' }],
]);
export const Bandage = createIcon('bandage', [
  ['rect', { x: 1, y: 5, width: 14, height: 6, rx: 3, transform: 'rotate(45 8 8)' }],
  ['path', { d: 'M8.3 4L4 8.3M12 7.7L7.7 12' }],
  ['circle', { cx: 8, cy: 8, r: 0.9, ...SOLID }],
]);
/** The brush under the turning-back arrow that stands for History. */
export const HistoryBrush = createIcon('history-brush', [
  ['path', { d: 'M13.75 4.25L9.25 8.75' }],
  ['path', { d: 'M7.1 8.4c-1.7 0-2.65 1.15-2.65 2.6 0 1.02-.42 1.7-1.2 2.3 2.9 1.15 6.4.3 6.4-2.4a2.55 2.55 0 0 0-2.55-2.5Z', ...SOLID }],
  ['path', { d: 'M1.75 5.75L3.2 4.3A4.9 4.9 0 0 1 9.25 3.6' }],
  ['path', { d: 'M1.75 2.5V5.75H5' }],
]);
export const DodgeBurn = createIcon('dodge-burn', [
  ['circle', { cx: 8, cy: 8, r: 2.75 }],
  ['path', { d: 'M8 5.25a2.75 2.75 0 0 1 0 5.5Z', ...SOLID }],
  ['path', { d: 'M8 1.75V2.5M8 13.5V14.25M1.75 8H2.5M13.5 8H14.25M3.6 3.6L4.1 4.1M11.9 11.9L12.4 12.4M3.6 12.4L4.1 11.9M11.9 4.1L12.4 3.6' }],
]);
export const Sponge = createIcon('sponge', [
  ['rect', { x: 1.75, y: 3.25, width: 12.5, height: 9.5, rx: 2.5 }],
  ['path', { d: 'M4.9 7.5a1.15 1.15 0 1 0 0-2.3 1.15 1.15 0 0 0 0 2.3ZM8.6 6.75a.7.7 0 1 0 0-1.4.7.7 0 0 0 0 1.4ZM11.4 9a1.05 1.05 0 1 0 0-2.1 1.05 1.05 0 0 0 0 2.1ZM8.1 10.9a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5ZM5 10.7a.65.65 0 1 0 0-1.3.65.65 0 0 0 0 1.3Z', ...SOLID }],
]);
export const Droplet = createIcon('droplet', [
  ['path', { d: 'M8 1.9c2.4 2.5 4.5 4.7 4.5 7.35a4.5 4.5 0 0 1-9 0C3.5 6.6 5.6 4.4 8 1.9Z' }],
  ['path', { d: 'M8 11.25a2 2 0 0 0 2-2' }],
]);
export const Smudge = createIcon('smudge', [
  ['path', { d: 'M4.75 9.25V3.5a1.25 1.25 0 0 1 2.5 0V7.25l3.6.75a1.9 1.9 0 0 1 1.5 2.25l-.4 2.1a2.3 2.3 0 0 1-2.25 1.9H7.5a2.5 2.5 0 0 1-2-1L2.9 10.2a1.1 1.1 0 0 1 1.6-1.5' }],
  ['path', { d: 'M9.75 4c.75-1 1.5-1 2.25-.25s1.5.75 2.25-.25' }],
]);
export const PenTool = createIcon('pen-tool', [
  ['path', { d: 'M4.75 2.25H11.25' }],
  ['path', { d: 'M5.25 4.75C3.75 6.2 3.4 7.7 4.1 9.1L8 14L11.9 9.1C12.6 7.7 12.25 6.2 10.75 4.75Z' }],
  ['path', { d: 'M8 13V9.25' }],
  ['circle', { cx: 8, cy: 8, r: 1.1, ...SOLID }],
]);
export const Shapes = createIcon('shapes', [
  ['path', { d: 'M5.25 6.25H3.75A1.5 1.5 0 0 0 2.25 7.75V12.25A1.5 1.5 0 0 0 3.75 13.75H8.25A1.5 1.5 0 0 0 9.75 12.25V10.75' }],
  ['circle', { cx: 9.75, cy: 6.25, r: 4 }],
]);
export const Pipette = createIcon('pipette', [
  ['path', { d: 'M8.1 5.4L3 10.5V13H5.5L10.6 7.9M3 13L2.25 13.75' }],
  ['path', { d: 'M7.25 4.5L11.5 8.75' }],
  ['path', { d: 'M9.5 4.5L11.2 2.6a1.8 1.8 0 0 1 2.2 2.2L11.5 6.5Z', fill: 'currentColor' }],
]);
/** Black over white: the two colors Reset puts back. */
export const DefaultColors = createIcon('default-colors', [
  ['rect', { x: 2, y: 2, width: 7.5, height: 7.5, rx: 1.75, ...SOLID }],
  ['path', { d: 'M12 6.5H12.25A1.5 1.5 0 0 1 13.75 8V12.25A1.5 1.5 0 0 1 12.25 13.75H8A1.5 1.5 0 0 1 6.5 12.25V12' }],
]);
/** One corner to the other and back: the two chips trade places. */
export const SwapColors = createIcon('swap-colors', [
  ['path', { d: 'M4 11.75V8.5A4.5 4.5 0 0 1 8.5 4H11.75' }],
  ['path', { d: 'M10.5 1.25L13.25 4L10.5 6.75M1.25 10.5L4 13.25L6.75 10.5' }],
]);
