import { describe, expect, it } from 'vitest';

import {
  MAX_FAVORITE_COMMANDS,
  isFavoriteCommand,
  toggleFavoriteCommand,
} from './favoriteCommands';

describe('favoriteCommands', () => {
  it('adds a new favorite to the front', () => {
    expect(toggleFavoriteCommand(['a', 'b'], 'c')).toEqual(['c', 'a', 'b']);
  });

  it('removes an existing favorite', () => {
    expect(toggleFavoriteCommand(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });

  it('reports membership', () => {
    expect(isFavoriteCommand(['a', 'b'], 'b')).toBe(true);
    expect(isFavoriteCommand(['a', 'b'], 'z')).toBe(false);
  });

  it('ignores blank ids and dedupes', () => {
    expect(toggleFavoriteCommand(['a'], '  ')).toEqual(['a']);
    expect(toggleFavoriteCommand(['a', 'a', 'b'], 'c')).toEqual(['c', 'a', 'b']);
  });

  it('caps the number of favorites', () => {
    const ids = Array.from({ length: MAX_FAVORITE_COMMANDS + 5 }, (_, index) => 'cmd-' + index.toString());
    const result = toggleFavoriteCommand(ids, 'new');
    expect(result.length).toBe(MAX_FAVORITE_COMMANDS);
    expect(result[0]).toBe('new');
  });
});
