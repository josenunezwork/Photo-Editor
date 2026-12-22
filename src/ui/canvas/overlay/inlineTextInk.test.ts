import { describe, expect, it } from 'vitest';

import { inlineTextCaretCasing } from './inlineTextInk';

describe('inline text caret casing', () => {
  it.each([['#ffffff', 'rgba(14,14,16'], ['#ffd166', 'rgba(14,14,16'], ['#111111', 'rgba(255,255,255'], ['#7a1f1f', 'rgba(255,255,255']])(
    'puts the opposite tone around a %s caret', (color, casing) => {
      expect(inlineTextCaretCasing(color)).toContain(casing);
    });
});
