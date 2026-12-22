import { describe, expect, it } from 'vitest';

import { DOCUMENT_SIZE_PRESETS, documentSetupSummary, presetMatchesSize, presetSizeLabel, type DocumentSizePreset } from './documentPresets';

const hdPreset: DocumentSizePreset = { label: 'HD', width: 1920, height: 1080 };

describe('document presets', () => {
  it('formats preset dimensions for compact dialog tiles', () => {
    expect(presetSizeLabel(hdPreset)).toBe('1920 × 1080');
  });

  it('matches rounded dialog dimensions to the selected preset', () => {
    expect(presetMatchesSize(hdPreset, 1920, 1080)).toBe(true);
    expect(presetMatchesSize(hdPreset, 1919.6, 1080.2)).toBe(true);
    expect(presetMatchesSize(hdPreset, 1080, 1920)).toBe(false);
  });

  it('gives each preset the resolution its size is meant for', () => {
    expect(DOCUMENT_SIZE_PRESETS.map((preset) => [preset.label, preset.dpi])).toEqual([
      ['HD', 72],
      ['Letter', 300],
      ['Square', 72],
    ]);
  });

  it('matches the resolution too when one is given', () => {
    const letterPreset = { label: 'Letter', width: 2550, height: 3300, dpi: 300 };
    expect(presetMatchesSize(letterPreset, 2550, 3300, 300)).toBe(true);
    expect(presetMatchesSize(letterPreset, 2550, 3300, 72)).toBe(false);
    expect(presetMatchesSize(letterPreset, 2550, 3300)).toBe(true);
  });

  it('summarizes a new transparent document setup', () => {
    expect(documentSetupSummary(1600, 1000, 72, 'transparent')).toBe('1600 × 1000 px · 72 DPI · Transparent background');
  });

  it('rounds and clamps numeric setup values for display', () => {
    expect(documentSetupSummary(0.4, 12.6, 0, 'white')).toBe('1 × 13 px · 1 DPI · White background');
  });

  it('labels foreground and background fill choices clearly', () => {
    expect(documentSetupSummary(320, 240, 300, 'foreground')).toBe('320 × 240 px · 300 DPI · Foreground fill');
    expect(documentSetupSummary(320, 240, 300, 'background')).toBe('320 × 240 px · 300 DPI · Background fill');
  });
});
