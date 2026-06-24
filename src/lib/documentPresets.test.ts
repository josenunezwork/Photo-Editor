import { describe, expect, it } from 'vitest';

import { documentSetupSummary, presetMatchesSize, presetSizeLabel, type DocumentSizePreset } from './documentPresets';

const hdPreset: DocumentSizePreset = { label: 'HD', width: 1920, height: 1080 };

describe('document presets', () => {
  it('formats preset dimensions for compact dialog tiles', () => {
    expect(presetSizeLabel(hdPreset)).toBe('1920 x 1080');
  });

  it('matches rounded dialog dimensions to the selected preset', () => {
    expect(presetMatchesSize(hdPreset, 1920, 1080)).toBe(true);
    expect(presetMatchesSize(hdPreset, 1919.6, 1080.2)).toBe(true);
    expect(presetMatchesSize(hdPreset, 1080, 1920)).toBe(false);
  });

  it('summarizes a new transparent document setup', () => {
    expect(documentSetupSummary(1600, 1000, 72, 'transparent')).toBe('1600 x 1000 px · 72 DPI · Transparent background');
  });

  it('rounds and clamps numeric setup values for display', () => {
    expect(documentSetupSummary(0.4, 12.6, 0, 'white')).toBe('1 x 13 px · 1 DPI · White background');
  });

  it('labels foreground and background fill choices clearly', () => {
    expect(documentSetupSummary(320, 240, 300, 'foreground')).toBe('320 x 240 px · 300 DPI · Foreground fill');
    expect(documentSetupSummary(320, 240, 300, 'background')).toBe('320 x 240 px · 300 DPI · Background fill');
  });
});
