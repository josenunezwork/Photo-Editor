import { SOLID, createIcon } from './createIcon';

/** Drawn icons that start-up files name. Anything only a lazy surface uses belongs in `moreIcons`, or it is preloaded. */
export const SlidersHorizontal = createIcon('sliders-horizontal', [
  ['path', { d: 'M2 5H4M8 5H14M2 11H8M12 11H14' }],
  ['circle', { cx: 6, cy: 5, r: 2 }],
  ['circle', { cx: 10, cy: 11, r: 2 }],
]);
export const Sparkles = createIcon('sparkles', [
  ['path', { d: 'M6.75 3.5Q7.45 8.05 12 8.75Q7.45 9.45 6.75 14Q6.05 9.45 1.5 8.75Q6.05 8.05 6.75 3.5Z' }],
  ['path', { d: 'M12.5 1.25Q12.85 3.4 15 3.75Q12.85 4.1 12.5 6.25Q12.15 4.1 10 3.75Q12.15 3.4 12.5 1.25Z', ...SOLID }],
]);
export const Trash2 = createIcon('trash-2', [
  ['path', { d: 'M2.25 4H13.75' }],
  ['path', { d: 'M5.75 4V3.25A1.25 1.25 0 0 1 7 2H9A1.25 1.25 0 0 1 10.25 3.25V4' }],
  ['path', { d: 'M3.75 4L4.3 12.4A1.5 1.5 0 0 0 5.8 13.75H10.2A1.5 1.5 0 0 0 11.7 12.4L12.25 4' }],
]);
