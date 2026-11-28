import { expect, it } from 'vitest';
import { inferRequestedTextBadgeColour, isOverlayMarkNoun } from './overlayStrokeFootprint';

it.each([
  ['sticker', 'stickers'], ['badge', 'badges'], ['logo', 'logos'], ['seal', 'seals'],
  ['emblem', 'emblems'], ['mark', 'marks'], ['text', 'texts'], ['watermark', 'watermarks'],
  ['overlay', 'overlays'], ['label', 'labels'], ['stamp', 'stamps'], ['caption', 'captions'],
])('recognizes the same scoped colour for %s and %s', (singular, plural) => {
  for (const noun of [singular, plural]) {
    expect(isOverlayMarkNoun(noun)).toBe(true);
    expect(inferRequestedTextBadgeColour([`red ${noun}`], { isText: true, isBadge: true })).toBe('red');
  }
});
