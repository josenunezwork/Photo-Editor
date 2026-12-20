import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  DEFAULT_APPEARANCE,
  GRAPHITE_ACCENT,
  accentVarsFor,
  applyAppearance,
  isThemeMode,
  loadAppearance,
  normalizeAccent,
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

  it('keeps valid theme and accent', () => {
    expect(normalizeAppearance({ theme: 'light', accent: '#ff0000' })).toEqual({ theme: 'light', accent: '#ff0000' });
  });

  it('rejects an invalid theme but normalizes a shorthand accent', () => {
    expect(normalizeAppearance({ theme: 'sepia', accent: '#abc' })).toEqual({ theme: 'system', accent: '#aabbcc' });
  });

  it('keeps graphite, migrates unversioned retired blue, and keeps explicit #0a84ff', () => {
    expect(DEFAULT_ACCENT).toBe(GRAPHITE_ACCENT);
    expect(normalizeAppearance({ theme: 'dark', accent: 'graphite' }).accent).toBe(GRAPHITE_ACCENT);
    expect(normalizeAppearance({ theme: 'dark', accent: '#0A84FF' }).accent).toBe(GRAPHITE_ACCENT);
    expect(normalizeAppearance({ version: 1, theme: 'dark', accent: '#0A84FF' }).accent).toBe(GRAPHITE_ACCENT);
    expect(normalizeAppearance({ version: '2', theme: 'dark', accent: '#0A84FF' }).accent).toBe(GRAPHITE_ACCENT);
    expect(normalizeAppearance({ version: 2, theme: 'dark', accent: '#0A84FF' }).accent).toBe('#0a84ff');
    expect(normalizeAppearance({ version: 3, theme: 'dark', accent: '#0a84ff' }).accent).toBe('#0a84ff');
    expect(normalizeAccent('#0a84ff')).toBe('#0a84ff');
    expect(normalizeAccent('#0A84FF')).toBe('#0a84ff');
    expect(normalizeAccent('#10b981')).toBe('#10b981');
    expect(normalizeAccent('blue')).toBeNull();
  });

  it('falls back the accent when it is not a valid hex', () => {
    expect(normalizeAppearance({ theme: 'light', accent: 'rebeccapurple' })).toEqual({ theme: 'light', accent: DEFAULT_ACCENT });
    expect(normalizeAppearance({ version: 2, theme: 'light', accent: 'unknown-token' })).toEqual({ theme: 'light', accent: DEFAULT_ACCENT });
    expect(normalizeAppearance({ version: 2, theme: 'dark', accent: '' })).toEqual({ theme: 'dark', accent: DEFAULT_ACCENT });
    expect(normalizeAppearance({ version: 2, theme: 'dark', accent: 42 })).toEqual({ theme: 'dark', accent: DEFAULT_ACCENT });
    expect(normalizeAppearance({ version: 2, theme: 'dark', accent: '#0a84ffff' })).toEqual({ theme: 'dark', accent: DEFAULT_ACCENT });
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
    expect(accentVarsFor('not-a-color', 'dark')).toEqual(accentVarsFor(DEFAULT_ACCENT, 'dark'));
  });

  it('resolves graphite to a per-theme ink with the opposite ink on it', () => {
    const dark = accentVarsFor(GRAPHITE_ACCENT, 'dark');
    const light = accentVarsFor(GRAPHITE_ACCENT, 'light');
    expect(dark.accent).not.toBe(light.accent);
    expect(dark.onAccent).toBe('#1c1c1e');
    expect(light.onAccent).toBe('#ffffff');
  });
});

describe('persistence', () => {
  it('round-trips through storage, including explicit #0a84ff', () => {
    saveAppearance({ theme: 'light', accent: '#10b981' });
    expect(loadAppearance()).toEqual({ theme: 'light', accent: '#10b981' });

    saveAppearance({ theme: 'dark', accent: '#0a84ff' });
    expect(loadAppearance()).toEqual({ theme: 'dark', accent: '#0a84ff' });
  });

  it('keeps loading unversioned legacy saves unchanged', () => {
    localStorage.setItem('gimpshop:appearance', JSON.stringify({ theme: 'dark', accent: '#0A84FF' }));
    expect(loadAppearance()).toEqual({ theme: 'dark', accent: GRAPHITE_ACCENT });

    localStorage.setItem('gimpshop:appearance', JSON.stringify({ theme: 'light', accent: '#10b981' }));
    expect(loadAppearance()).toEqual({ theme: 'light', accent: '#10b981' });

    localStorage.setItem('gimpshop:appearance', JSON.stringify({ theme: 'system', accent: 'graphite' }));
    expect(loadAppearance()).toEqual({ theme: 'system', accent: GRAPHITE_ACCENT });

    localStorage.setItem('gimpshop:appearance', JSON.stringify({ theme: 'dark', accent: '#abc' }));
    expect(loadAppearance()).toEqual({ theme: 'dark', accent: '#aabbcc' });

    localStorage.setItem('gimpshop:appearance', JSON.stringify({ theme: 'light', accent: 'unknown-accent' }));
    expect(loadAppearance()).toEqual({ theme: 'light', accent: GRAPHITE_ACCENT });
  });

  it('applies an explicit #0a84ff accent instead of clearing it to graphite', () => {
    const props = new Map<string, string>();
    vi.stubGlobal('document', {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: {
          colorScheme: '',
          setProperty: (name: string, value: string) => { props.set(name, value); },
          removeProperty: (name: string) => { props.delete(name); },
        },
      },
      querySelector: () => null,
    });

    applyAppearance({ theme: 'dark', accent: '#0a84ff' });
    expect(props.get('--accent')).toBe('#0a84ff');

    applyAppearance({ theme: 'light', accent: '#0a84ff' });
    expect(props.get('--accent')).toBe(accentVarsFor('#0a84ff', 'light').accent);

    applyAppearance({ theme: 'light', accent: 'unknown-accent' });
    expect(props.has('--accent')).toBe(false);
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
  it('lead with graphite and are otherwise valid 6-digit hex colors with unique ids', () => {
    const ids = new Set(ACCENT_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(ACCENT_PRESETS.length);
    expect(ACCENT_PRESETS[0]?.value).toBe(GRAPHITE_ACCENT);
    for (const preset of ACCENT_PRESETS.slice(1)) {
      expect(preset.value).toMatch(/^#[\da-f]{6}$/);
    }
  });
});
