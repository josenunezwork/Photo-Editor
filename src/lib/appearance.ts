import { hexToRgba, normalizeHexColor, rgbaToHex } from './color';

/**
 * Appearance = the two theme knobs a user can turn: light/dark surface palette
 * and the accent hue. Both are token-driven — the whole app reads semantic CSS
 * variables, so switching a theme or accent is one root-level override, no
 * component changes. Persisted to localStorage (mirrors the other pref stores)
 * and applied to `document.documentElement` before first paint to avoid a flash.
 */

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedThemeMode = 'dark' | 'light';

export const DEFAULT_ACCENT = '#3b82f6';

export interface AccentPreset {
  id: string;
  name: string;
  value: string;
}

/** Curated accent hues that stay legible against both surface palettes. */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'azure', name: 'Azure', value: '#3b82f6' },
  { id: 'indigo', name: 'Indigo', value: '#6366f1' },
  { id: 'violet', name: 'Violet', value: '#8b5cf6' },
  { id: 'magenta', name: 'Magenta', value: '#d946ef' },
  { id: 'rose', name: 'Rose', value: '#f43f5e' },
  { id: 'amber', name: 'Amber', value: '#f59e0b' },
  { id: 'emerald', name: 'Emerald', value: '#10b981' },
  { id: 'teal', name: 'Teal', value: '#14b8a6' },
];

export interface AppearanceState {
  theme: ThemeMode;
  accent: string;
}

export const DEFAULT_APPEARANCE: AppearanceState = { theme: 'dark', accent: DEFAULT_ACCENT };

const STORAGE_KEY = 'gimpshop:appearance';
export const APPEARANCE_RESOLVED_EVENT = 'gimpshop:appearance-resolved';

function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgba(a);
  const cb = hexToRgba(b);
  const k = Math.min(1, Math.max(0, t));

  return rgbaToHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
    a: 1,
  });
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'dark' || value === 'light' || value === 'system';
}

export function resolveThemeMode(mode: ThemeMode, systemPrefersDark?: boolean): ResolvedThemeMode {
  if (mode !== 'system') {
    return mode;
  }

  const prefersDark = systemPrefersDark ?? (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );

  return prefersDark ? 'dark' : 'light';
}

export function normalizeAppearance(input: unknown): AppearanceState {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_APPEARANCE };
  }

  const record = input as Record<string, unknown>;
  const theme = isThemeMode(record.theme) ? record.theme : DEFAULT_APPEARANCE.theme;
  const accent = typeof record.accent === 'string' ? normalizeHexColor(record.accent) ?? DEFAULT_ACCENT : DEFAULT_ACCENT;

  return { theme, accent };
}

export interface AccentVars {
  accent: string;
  accentHover: string;
  accentMuted: string;
}

/**
 * Derive the hover and muted accent tints for a theme. Hover lightens on dark
 * surfaces / deepens on light surfaces so it always reads as "brighter than
 * rest"; muted is a soft fill used for selection backgrounds and glows, so it
 * leans dark on the dark theme and pale on the light theme.
 */
export function accentVarsFor(accent: string, theme: ThemeMode): AccentVars {
  const base = normalizeHexColor(accent) ?? DEFAULT_ACCENT;
  const resolvedTheme = resolveThemeMode(theme);

  return {
    accent: base,
    accentHover: resolvedTheme === 'light' ? mixHex(base, '#000000', 0.16) : mixHex(base, '#ffffff', 0.3),
    accentMuted: resolvedTheme === 'light' ? mixHex(base, '#ffffff', 0.82) : mixHex(base, '#101015', 0.55),
  };
}

export function loadAppearance(): AppearanceState {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_APPEARANCE };
    }

    const raw = localStorage.getItem(STORAGE_KEY);

    return raw ? normalizeAppearance(JSON.parse(raw)) : { ...DEFAULT_APPEARANCE };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(state: AppearanceState): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeAppearance(state)));
  } catch {
    /* storage may be full or disabled; appearance is a progressive enhancement */
  }
}

/**
 * Apply appearance to the document root: a `data-theme` attribute drives the
 * surface palette (defined in tokens.css) and inline accent variables override
 * the token defaults. Safe to call before React renders, and idempotent.
 */
export function applyAppearance(state: AppearanceState): void {
  if (typeof document === 'undefined') {
    return;
  }

  const normalized = normalizeAppearance(state);
  const resolvedTheme = resolveThemeMode(normalized.theme);
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  root.dataset.themePreference = normalized.theme;
  // Native form controls, scrollbars, and the mobile/PWA browser chrome should
  // track the theme too — colorScheme drives UA widgets, theme-color the chrome.
  root.style.colorScheme = resolvedTheme;

  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  themeColorMeta?.setAttribute('content', resolvedTheme === 'light' ? '#e6e7ea' : '#1f1f22');

  const vars = accentVarsFor(normalized.accent, resolvedTheme);
  root.style.setProperty('--accent', vars.accent);
  root.style.setProperty('--accent-hover', vars.accentHover);
  root.style.setProperty('--accent-muted', vars.accentMuted);
}

/** Re-apply a System theme when the OS preference changes. */
export function watchSystemAppearance(): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }

  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const handleChange = () => {
    const appearance = loadAppearance();

    if (appearance.theme !== 'system') {
      return;
    }

    applyAppearance(appearance);
    window.dispatchEvent(new CustomEvent(APPEARANCE_RESOLVED_EVENT, {
      detail: { theme: resolveThemeMode('system', query.matches) },
    }));
  };

  query.addEventListener('change', handleChange);
  return () => query.removeEventListener('change', handleChange);
}

/**
 * sRGB 0..1 backdrop color for the WebGL viewport (the area around the image).
 * Kept in sync with `--bg-canvas` in tokens.css so the GPU-cleared backdrop
 * matches the DOM canvas backdrop under both themes.
 */
export function canvasBackdropRgb(theme: ThemeMode): [number, number, number] {
  const color = hexToRgba(resolveThemeMode(theme) === 'light' ? '#aeb2b9' : '#181818');
  return [color.r, color.g, color.b];
}

export function appearanceSummary(state: AppearanceState): string {
  const normalized = normalizeAppearance(state);
  const preset = ACCENT_PRESETS.find((entry) => entry.value === normalized.accent);
  const accentLabel = preset ? preset.name : normalized.accent.toUpperCase();

  const themeLabel = normalized.theme === 'system'
    ? 'System (' + (resolveThemeMode(normalized.theme) === 'light' ? 'Light' : 'Dark') + ')'
    : normalized.theme === 'light' ? 'Light' : 'Dark';

  return themeLabel + ' · ' + accentLabel;
}
