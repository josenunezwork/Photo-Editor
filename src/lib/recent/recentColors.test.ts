import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadRecentColors, persistRecentColors } from './recentColors';
import { recentColorsActionMeta, recentColorsCountMeta } from './recentColorsCopy';

describe('recentColorsCountMeta', () => {
  it('summarizes the recent-color count for the panel header', () => {
    expect(recentColorsCountMeta(3)).toEqual({
      label: '3/12',
      tooltip: '3 recent colors; 9 slots remaining.',
    });
    expect(recentColorsCountMeta(1)).toEqual({
      label: '1/12',
      tooltip: '1 recent color; 11 slots remaining.',
    });
    expect(recentColorsCountMeta(12)).toEqual({
      label: '12/12',
      tooltip: 'Recent colors full; new picks replace the oldest',
    });
    expect(recentColorsCountMeta(Number.NaN)).toEqual({
      label: '0/12',
      tooltip: 'No recent colors yet. Recent colors keep the newest 12 colors.',
    });
  });

  it('explains unavailable recent-color actions', () => {
    expect(recentColorsActionMeta('copy', 0)).toEqual({
      label: 'No recent colors to copy',
      tooltip: 'No recent colors to copy',
    });
    expect(recentColorsActionMeta('save', Number.NaN)).toEqual({
      label: 'No recent colors to save',
      tooltip: 'No recent colors to save',
    });
    expect(recentColorsActionMeta('clear', -2)).toEqual({
      label: 'No recent colors to clear',
      tooltip: 'No recent colors to clear',
    });
    expect(recentColorsActionMeta('css', 0)).toEqual({
      label: 'No recent colors for CSS tokens',
      tooltip: 'No recent colors for CSS tokens',
    });
  });
});

describe('stored recent colors', () => {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => { stored.delete(key); },
    setItem: (key: string, value: string) => { stored.set(key, value); },
  };
  beforeEach(() => { stored.clear(); vi.stubGlobal('localStorage', storage); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('come back in the same order, and clearing removes them', () => {
    persistRecentColors(['#112233', '#445566'], []);
    expect(loadRecentColors()).toEqual(['#112233', '#445566']);
    persistRecentColors([], ['#112233', '#445566']);
    expect(stored.size).toBe(0);
    expect(loadRecentColors()).toEqual([]);
  });

  it('drops damaged entries and repeats, and survives blocked storage', () => {
    stored.set('gimpshop.recentColors.v1', JSON.stringify(['#112233', 7, 'nope', '#112233', '#445566']));
    expect(loadRecentColors()).toEqual(['#112233', '#445566']);
    stored.set('gimpshop.recentColors.v1', '{');
    expect(loadRecentColors()).toEqual([]);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(loadRecentColors()).toEqual([]);
    expect(() => persistRecentColors(['#112233'], [])).not.toThrow();
  });
});
