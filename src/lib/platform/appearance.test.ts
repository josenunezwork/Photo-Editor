import { describe, expect, it } from 'vitest';

import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  DEFAULT_APPEARANCE,
  accentVarsFor,
  appearanceSummary,
  isThemeMode,
  loadAppearance,
  normalizeAppearance,
  resolveThemeMode,
  saveAppearance,
} from './appearance';

describe('normalizeAppearance', () => {
  it('falls back to defaults for non-object input', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance('nope')).toEqual(DEFAULT_APPEARANCE);
  });

  it('keeps valid theme and accent', () => {
    expect(normalizeAppearance({ theme: 'light', accent: '#ff0000' })).toEqual({ theme: 'light', accent: '#ff0000' });
  });

  it('rejects an invalid theme but normalizes a shorthand accent', () => {
    expect(normalizeAppearance({ theme: 'sepia', accent: '#abc' })).toEqual({ theme: 'dark', accent: '#aabbcc' });
  });

  it('falls back the accent when it is not a valid hex', () => {
    expect(normalizeAppearance({ theme: 'light', accent: 'rebeccapurple' })).toEqual({ theme: 'light', accent: DEFAULT_ACCENT });
  });
});

describe('isThemeMode', () => {
  it('recognizes dark, light, and system theme modes', () => {
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('system')).toBe(true);
    expect(isThemeMode('auto')).toBe(false);
    expect(isThemeMode(undefined)).toBe(false);
  });
});

describe('resolveThemeMode', () => {
  it('keeps explicit themes and resolves system from the media preference', () => {
    expect(resolveThemeMode('dark', false)).toBe('dark');
    expect(resolveThemeMode('light', true)).toBe('light');
    expect(resolveThemeMode('system', true)).toBe('dark');
    expect(resolveThemeMode('system', false)).toBe('light');
  });
});

describe('accentVarsFor', () => {
  it('normalizes the base accent and derives hover/muted', () => {
    const vars = accentVarsFor('#3b82f6', 'dark');
    expect(vars.accent).toBe('#3b82f6');
    expect(vars.accentHover).toMatch(/^#[\da-f]{6}$/);
    expect(vars.accentMuted).toMatch(/^#[\da-f]{6}$/);
  });

  it('produces different muted tints per theme (pale on light, deep on dark)', () => {
    const dark = accentVarsFor('#3b82f6', 'dark');
    const light = accentVarsFor('#3b82f6', 'light');
    expect(dark.accentMuted).not.toBe(light.accentMuted);
    expect(dark.accentHover).not.toBe(light.accentHover);
  });

  it('coerces a bad accent to the default', () => {
    expect(accentVarsFor('not-a-color', 'dark').accent).toBe(DEFAULT_ACCENT);
  });
});

describe('appearanceSummary', () => {
  it('names a preset accent', () => {
    expect(appearanceSummary({ theme: 'dark', accent: '#3b82f6' })).toBe('Dark · Azure');
  });

  it('shows the hex for a custom accent and the theme label', () => {
    expect(appearanceSummary({ theme: 'light', accent: '#123456' })).toBe('Light · #123456');
  });

  it('makes a system-selected theme explicit', () => {
    expect(appearanceSummary({ theme: 'system', accent: '#3b82f6' })).toMatch(/^System \((Dark|Light)\) · Azure$/);
  });
});

describe('persistence', () => {
  it('round-trips through storage', () => {
    saveAppearance({ theme: 'light', accent: '#10b981' });
    expect(loadAppearance()).toEqual({ theme: 'light', accent: '#10b981' });
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it('returns defaults when stored value is corrupt', () => {
    localStorage.setItem('gimpshop:appearance', '{not json');
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });
});

describe('ACCENT_PRESETS', () => {
  it('are all valid 6-digit hex colors with unique ids', () => {
    const ids = new Set(ACCENT_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(ACCENT_PRESETS.length);
    for (const preset of ACCENT_PRESETS) {
      expect(preset.value).toMatch(/^#[\da-f]{6}$/);
    }
  });
});
