// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';

import { selectionPreviewInk } from './selectionPreviewInk';

afterEach(() => document.documentElement.style.removeProperty('--accent'));

it('paints selection thumbnails in the theme accent, and in graphite when the token cannot be read', () => {
  expect(selectionPreviewInk()).toEqual([209, 209, 214]);
  document.documentElement.style.setProperty('--accent', ' #2c2c2e');
  expect(selectionPreviewInk()).toEqual([44, 44, 46]);
});
