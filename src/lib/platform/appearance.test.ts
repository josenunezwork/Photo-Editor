import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  applyAppearance,
  isThemeMode,
  loadAppearance,
  normalizeAppearance,
  resolveThemeMode,
  saveAppearance,
} from './appearance';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('normalizeAppearance', () => {
  it('follows the system for a new or invalid preference', () => {
    expect(DEFAULT_APPEARANCE.theme).toBe('system');
    expect(normalizeAppearance({ theme: 'invalid' }).theme).toBe('system');
  });
  it('falls back to defaults for non-object input', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance('nope')).toEqual(DEFAULT_APPEARANCE);
  });

  it('keeps the theme and drops any stored accent', () => {
    for (const accent of ['graphite', '#6366f1', '#0A84FF', 'unknown-token', '', 42, undefined]) {
      for (const version of [undefined, 1, 2, 3]) {
        expect(normalizeAppearance({ version, theme: 'light', accent })).toEqual({ theme: 'light' });
      }
    }
    expect(normalizeAppearance({ theme: 'sepia', accent: '#abc' })).toEqual({ theme: 'system' });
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

describe('persistence', () => {
  it('round-trips the theme and keeps the stored format older builds read', () => {
    saveAppearance({ theme: 'light' });
    expect(JSON.parse(localStorage.getItem('gimpshop:appearance')!)).toEqual({ version: 2, theme: 'light', accent: 'graphite' });
    expect(loadAppearance()).toEqual({ theme: 'light' });
  });

  it('loads a save that chose an accent with its theme intact and paints no inline accent', () => {
    localStorage.setItem('gimpshop:appearance', JSON.stringify({ version: 2, theme: 'light', accent: '#6366f1' }));
    const setProperty = vi.fn();
    const root = { dataset: {} as Record<string, string>, style: { colorScheme: '', setProperty } };
    const metas = ['', ''].map(content => ({ content, setAttribute(_name: string, value: string) { this.content = value; } }));
    vi.stubGlobal('document', { documentElement: root, querySelectorAll: () => metas });
    applyAppearance(loadAppearance());
    expect(root.dataset.theme).toBe('light');
    // index.html has one theme-color per system scheme; an explicit choice has to win in both.
    expect(metas.map(meta => meta.content)).toEqual(['#ececec', '#ececec']);
    expect(setProperty).not.toHaveBeenCalled();
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it('returns defaults when stored value is corrupt', () => {
    localStorage.setItem('gimpshop:appearance', '{not json');
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });
});
