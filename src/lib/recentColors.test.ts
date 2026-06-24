import { describe, expect, it } from 'vitest';

import { recentColorsActionMeta, recentColorsEmptyState, recentColorSwatchMeta } from './recentColors';

describe('recentColorsEmptyState', () => {
  it('builds recent-color empty-state copy around the active color', () => {
    expect(recentColorsEmptyState('#ABC')).toEqual({
      body: 'Pick, paste, or edit colors to build a quick-return history for this session.',
      previewColor: '#aabbcc',
      saveLabel: 'Save foreground #AABBCC',
      saveTooltip: 'Save current foreground color #AABBCC to saved colors',
      title: 'No recent colors yet',
    });
  });

  it('builds recent-color empty-state copy for the active target', () => {
    expect(recentColorsEmptyState('123456', 'background')).toMatchObject({
      previewColor: '#123456',
      saveLabel: 'Save background #123456',
      saveTooltip: 'Save current background color #123456 to saved colors',
    });
  });

  it('falls back to black for invalid active colors', () => {
    expect(recentColorsEmptyState('not-a-color').previewColor).toBe('#000000');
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
      tooltip: 'Clear 2 recent colors from this session',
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
  });
});
