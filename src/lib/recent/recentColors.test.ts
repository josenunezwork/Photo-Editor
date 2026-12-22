import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadRecentColors, persistRecentColors } from './recentColors';
import { recentColorsActionMeta, recentColorsCountMeta, recentColorSwatchMeta } from './recentColorsCopy';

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

  it('builds target-aware recent swatch metadata', () => {
    expect(recentColorSwatchMeta('#abc', 0, 'foreground')).toEqual({
      label: 'Use most recent color #AABBCC for foreground',
      tooltip: 'Apply most recent color #AABBCC to foreground',
    });
    expect(recentColorSwatchMeta('123456', 2, 'background')).toEqual({
      label: 'Use recent color 3 #123456 for background',
      tooltip: 'Apply recent color 3 #123456 to background',
    });
  });

  it('keeps recent swatch metadata safe for invalid colors', () => {
    expect(recentColorSwatchMeta('not-a-color', 1, 'foreground')).toEqual({
      label: 'Use recent color 2 invalid color for foreground',
      tooltip: 'Apply recent color 2 invalid color to foreground',
    });
  });

  it('builds recent-color action copy from the current count', () => {
    expect(recentColorsActionMeta('copy', 3)).toEqual({
      label: 'Copy 3 recent colors',
      tooltip: 'Copy 3 recent colors as HEX values',
    });
    expect(recentColorsActionMeta('save', 1)).toEqual({
      label: 'Save 1 recent color',
      tooltip: 'Save 1 recent color to saved colors',
    });
    expect(recentColorsActionMeta('clear', 2)).toEqual({
      label: 'Clear 2 recent colors',
      tooltip: 'Clear 2 recent colors from this device',
    });
    expect(recentColorsActionMeta('css', 4)).toEqual({
      label: 'Copy 4 recent colors as CSS tokens',
      tooltip: 'Copy 4 recent colors as numbered CSS variables',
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
  beforeEach(() => { stored.clear(); vi.stubGlobal('window', { localStorage: storage }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('come back in the same order, and clearing removes them', () => {
    persistRecentColors(['#112233', '#445566']);
    expect(loadRecentColors()).toEqual(['#112233', '#445566']);
    persistRecentColors([]);
    expect(stored.size).toBe(0);
    expect(loadRecentColors()).toEqual([]);
  });

  it('drops damaged entries and repeats, and survives blocked storage', () => {
    stored.set('gimpshop.recentColors.v1', JSON.stringify(['#112233', 7, 'nope', '#112233', '#445566']));
    expect(loadRecentColors()).toEqual(['#112233', '#445566']);
    stored.set('gimpshop.recentColors.v1', '{');
    expect(loadRecentColors()).toEqual([]);
    vi.stubGlobal('window', { get localStorage(): never { throw new Error('blocked'); } });
    expect(loadRecentColors()).toEqual([]);
    expect(() => persistRecentColors(['#112233'])).not.toThrow();
  });
});
