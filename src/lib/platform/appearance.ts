import { storeText } from '@/lib/platform/storedList';
import { hexToRgba, srgbToLinearChannel } from '@/lib/color/color';

/**
 * Appearance = the light/dark surface palette. The app reads semantic CSS
 * variables, so switching a theme is one root-level override, no component
 * changes. Persisted to localStorage (mirrors the other pref stores)
 * and applied to `document.documentElement` before first paint to avoid a flash.
 */

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedThemeMode = 'dark' | 'light';

const APPEARANCE_STORAGE_VERSION = 2;
/**
 * The accent is always the theme's graphite ink (tokens.css). Saves keep the field because builds that offered a
 * choice of accents read it; a hue one of them stored is ignored on load.
 */
const STORED_ACCENT = 'graphite';

export interface AppearanceState {
  theme: ThemeMode;
}

export const DEFAULT_APPEARANCE: AppearanceState = { theme: 'system' };

const STORAGE_KEY = 'gimpshop:appearance';
export const APPEARANCE_RESOLVED_EVENT = 'gimpshop:appearance-resolved';

/** WCAG 2.1 AA floor for body text (1.4.3). */
export const TEXT_CONTRAST_FLOOR = 4.5;
/** WCAG 2.1 AA floor for focus rings and other non-text UI (1.4.11). */
export const NON_TEXT_CONTRAST_FLOOR = 3;

/** WCAG relative luminance of an opaque `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  const color = hexToRgba(hex);

  return 0.2126 * srgbToLinearChannel(color.r)
    + 0.7152 * srgbToLinearChannel(color.g)
    + 0.0722 * srgbToLinearChannel(color.b);
}

/** WCAG contrast ratio between two opaque colours; order-independent, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);

  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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
  const theme = input && typeof input === 'object' ? (input as Record<string, unknown>).theme : undefined;

  return { theme: isThemeMode(theme) ? theme : DEFAULT_APPEARANCE.theme };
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
  storeText(STORAGE_KEY, JSON.stringify({ version: APPEARANCE_STORAGE_VERSION, theme: normalizeAppearance(state).theme, accent: STORED_ACCENT }));
}

/**
 * Apply appearance to the document root: a `data-theme` attribute drives the
 * whole palette (defined in tokens.css). Safe to call before React renders, and idempotent.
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

  // Both tags (index.html has one per system scheme) take the resolved theme, so an explicit choice wins over the system.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', resolvedTheme === 'light' ? '#ececec' : '#1c1c1e');
  }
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
  const color = hexToRgba(resolveThemeMode(theme) === 'light' ? '#c4c4c4' : '#121212');
  return [color.r, color.g, color.b];
}

/** sRGB 0..1 greys of the transparency squares, the darker first. Kept in sync with `--canvas-checker-*` in tokens.css. */
export function canvasCheckerGreys(theme: ThemeMode): [darker: number, lighter: number] {
  return resolveThemeMode(theme) === 'light' ? [0xa2 / 255, 0xae / 255] : [0x2e / 255, 0x3a / 255];
}
