import { describe, expect, it } from 'vitest';

import { preferencesSummary } from './preferences';

describe('preferencesSummary', () => {
  it('summarizes the default workspace and normalized colors', () => {
    expect(preferencesSummary({
      backgroundColor: '#ffffff',
      canResetWorkspace: false,
      experienceMode: 'essentials',
      foregroundColor: '#000000',
      showPanels: true,
      showPixelGrid: false,
      showRulers: true,
    })).toBe('Essentials workspace · Rulers on · Pixel grid off · Panels shown · FG #000000 / BG #FFFFFF · Workspace default');
  });

  it('summarizes changed workspace toggles and reset availability', () => {
    expect(preferencesSummary({
      backgroundColor: '#eef',
      canResetWorkspace: true,
      experienceMode: 'pro',
      foregroundColor: '3b82f6',
      showPanels: false,
      showPixelGrid: true,
      showRulers: false,
    })).toBe('Pro workspace · Rulers off · Pixel grid on · Panels hidden · FG #3B82F6 / BG #EEEEFF · Reset available');
  });

  it('keeps invalid color values readable without throwing', () => {
    expect(preferencesSummary({
      backgroundColor: 'still-bad',
      canResetWorkspace: true,
      experienceMode: 'essentials',
      foregroundColor: 'not-a-color',
      showPanels: true,
      showPixelGrid: false,
      showRulers: false,
    })).toBe('Essentials workspace · Rulers off · Pixel grid off · Panels shown · FG Invalid / BG Invalid · Reset available');
  });
});
