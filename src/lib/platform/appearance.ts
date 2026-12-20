import { hexToRgba, normalizeHexColor, rgbaToHex, srgbToLinearChannel } from '@/lib/color/color';

/**
 * Appearance = the two theme knobs a user can turn: light/dark surface palette
 * and the accent hue. Both are token-driven — the whole app reads semantic CSS
 * variables, so switching a theme or accent is one root-level override, no
 * component changes. Persisted to localStorage (mirrors the other pref stores)
 * and applied to `document.documentElement` before first paint to avoid a flash.
 */

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedThemeMode = 'dark' | 'light';

/**
 * The default accent is not a hue: it names the theme's graphite ink in tokens.css, which is near-black on the light
 * theme and light grey on the dark one, so no single hex can stand for it. Any other stored accent is a `#rrggbb`.
 */
export const GRAPHITE_ACCENT = 'graphite';
export const DEFAULT_ACCENT = GRAPHITE_ACCENT;
/** The blue default every build before Graphite ink saved with any appearance change; unversioned saves load as the new default. */
const RETIRED_DEFAULT_ACCENT = '#0a84ff';
const APPEARANCE_STORAGE_VERSION = 2;

export interface AccentPreset {
  id: string;
  name: string;
  value: string;
}

/** Curated accent hues that stay legible against both surface palettes. */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'graphite', name: 'Graphite', value: GRAPHITE_ACCENT },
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

export const DEFAULT_APPEARANCE: AppearanceState = { theme: 'system', accent: DEFAULT_ACCENT };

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

/**
 * The panel surface every derived accent value is measured against. `--bg-panel`
 * is the surface accent text and focus rings sit on most often, and it is the
 * lightest common backdrop on the dark theme / darkest common backdrop on the
 * light one — so clearing a floor here clears it on the app chrome and raised
 * panels too. Kept in sync with `tokens.css` by `appearance.contrast.test.ts`.
 */
const PANEL_SURFACE: Readonly<Record<ResolvedThemeMode, string>> = {
  dark: '#2c2c2e',
  light: '#f2f2f2',
};

/** WCAG 2.1 AA floor for body text (1.4.3). */
export const TEXT_CONTRAST_FLOOR = 4.5;
/** WCAG 2.1 AA floor for focus rings and other non-text UI (1.4.11). */
export const NON_TEXT_CONTRAST_FLOOR = 3;

/** Steps the clamp walks toward black/white; 1/100 is finer than an 8-bit channel step. */
const CONTRAST_CLAMP_STEPS = 100;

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

/**
 * Walks `color` toward `toward` (black on light surfaces, white on dark ones)
 * until it clears `ratio` against `background`, and returns the first step that
 * does. Contrast is monotonic along that mix, so the first hit is also the
 * closest colour to the user's chosen hue that satisfies the floor — the point
 * is to keep the accent recognisable, not to snap it to a safe palette.
 */
function clampToContrast(color: string, background: string, ratio: number, toward: string): string {
  if (contrastRatio(color, background) >= ratio) {
    return color;
  }

  for (let step = 1; step <= CONTRAST_CLAMP_STEPS; step += 1) {
    const candidate = mixHex(color, toward, step / CONTRAST_CLAMP_STEPS);

    if (contrastRatio(candidate, background) >= ratio) {
      return candidate;
    }
  }

  return toward;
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

function normalizeLiveAppearance(input: unknown): AppearanceState {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_APPEARANCE };
  }

  const record = input as Record<string, unknown>;
  const theme = isThemeMode(record.theme) ? record.theme : DEFAULT_APPEARANCE.theme;
  const accent = typeof record.accent === 'string' ? normalizeAccent(record.accent) ?? DEFAULT_ACCENT : DEFAULT_ACCENT;

  return { theme, accent };
}

export function normalizeAppearance(input: unknown): AppearanceState {
  const state = normalizeLiveAppearance(input);
  if (!input || typeof input !== 'object') {
    return state;
  }

  // Only unversioned/v1 saves from before Graphite migrate `#0a84ff`; explicit picks save version 2+ and keep it.
  const record = input as Record<string, unknown>;
  const version = typeof record.version === 'number' && Number.isFinite(record.version) ? record.version : 0;
  if (version < APPEARANCE_STORAGE_VERSION && state.accent === RETIRED_DEFAULT_ACCENT) {
    return { ...state, accent: GRAPHITE_ACCENT };
  }

  return state;
}

/** `graphite` or a `#rrggbb` accent; null for anything else. */
export function normalizeAccent(value: string): string | null {
  if (value.trim().toLowerCase() === GRAPHITE_ACCENT) {
    return GRAPHITE_ACCENT;
  }

  return normalizeHexColor(value);
}

export interface AccentVars {
  accent: string;
  accentHover: string;
  accentMuted: string;
  /** Icons and marks drawn on an `accent` fill: whichever of the two inks reads better on it. */
  onAccent: string;
}

/** The graphite ink trio, mirrored from tokens.css (`appearance.contrast.test.ts` holds the two in step). */
const GRAPHITE_ACCENT_VARS: Readonly<Record<ResolvedThemeMode, AccentVars>> = {
  dark: { accent: '#d1d1d6', accentHover: '#e5e5ea', accentMuted: '#545458', onAccent: '#1c1c1e' },
  light: { accent: '#2c2c2e', accentHover: '#48484a', accentMuted: '#dcdce0', onAccent: '#ffffff' },
};

const ON_ACCENT_INKS = ['#1c1c1e', '#ffffff'] as const;

function onAccentFor(fill: string): string {
  return contrastRatio(ON_ACCENT_INKS[0], fill) >= contrastRatio(ON_ACCENT_INKS[1], fill)
    ? ON_ACCENT_INKS[0]
    : ON_ACCENT_INKS[1];
}

/**
 * Derive the hover and muted accent tints for a theme. Hover lightens on dark
 * surfaces / deepens on light surfaces so it always reads as "brighter than
 * rest"; muted is a soft fill used for selection backgrounds and glows, so it
 * leans dark on the dark theme and pale on the light theme.
 *
 * Both derivations are contrast-clamped, so a preset *or* a hue from the custom
 * colour picker lands legible instead of decorative:
 *
 * - On the light theme the raw hue is simultaneously body text (`text-accent`)
 *   and a focus ring, and the untouched presets fail both (Amber measured
 *   1.93:1 as text and 2.71:1 as a ring against its own 3:1 comment). Darkening
 *   to the 4.5:1 text floor fixes both roles at once.
 * - On the dark theme the accent stays exactly as chosen so selection and focus
 *   keep the user's hue. Only the ring is floored (a no-op for all eight
 *   presets — the worst measures 5.58:1 — but it rescues near-black custom
 *   hues). Primary-action labels use the stable `--action` role instead.
 */
export function accentVarsFor(accent: string, theme: ThemeMode): AccentVars {
  const resolvedTheme = resolveThemeMode(theme);
  const base = normalizeAccent(accent) ?? DEFAULT_ACCENT;

  if (base === GRAPHITE_ACCENT) {
    return { ...GRAPHITE_ACCENT_VARS[resolvedTheme] };
  }

  if (resolvedTheme === 'light') {
    const surface = PANEL_SURFACE.light;
    const clamped = clampToContrast(base, surface, TEXT_CONTRAST_FLOOR, '#000000');

    return {
      accent: clamped,
      accentHover: clampToContrast(
        mixHex(clamped, '#000000', 0.16),
        surface,
        NON_TEXT_CONTRAST_FLOOR,
        '#000000',
      ),
      accentMuted: mixHex(clamped, '#ffffff', 0.82),
      onAccent: onAccentFor(clamped),
    };
  }

  return {
    accent: base,
    accentHover: clampToContrast(
      mixHex(base, '#ffffff', 0.3),
      PANEL_SURFACE.dark,
      NON_TEXT_CONTRAST_FLOOR,
      '#ffffff',
    ),
    accentMuted: mixHex(base, '#101010', 0.55),
    onAccent: onAccentFor(base),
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

    const normalized = normalizeLiveAppearance(state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: APPEARANCE_STORAGE_VERSION,
      theme: normalized.theme,
      accent: normalized.accent,
    }));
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

  // Live AppearanceState omits storage version; legacy `#0a84ff` migration happens in loadAppearance/normalizeAppearance.
  const normalized = normalizeLiveAppearance(state);
  const resolvedTheme = resolveThemeMode(normalized.theme);
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  root.dataset.themePreference = normalized.theme;
  // Native form controls, scrollbars, and the mobile/PWA browser chrome should
  // track the theme too — colorScheme drives UA widgets, theme-color the chrome.
  root.style.colorScheme = resolvedTheme;

  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  themeColorMeta?.setAttribute('content', resolvedTheme === 'light' ? '#e6e6e6' : '#1c1c1e');

  // Graphite leaves the stylesheet's own per-theme ink in charge; an inline copy would pin one theme's ink over both.
  if (normalized.accent === GRAPHITE_ACCENT) {
    for (const name of ['--accent', '--accent-hover', '--accent-muted', '--on-accent']) {
      root.style.removeProperty(name);
    }
    return;
  }

  const vars = accentVarsFor(normalized.accent, resolvedTheme);
  root.style.setProperty('--accent', vars.accent);
  root.style.setProperty('--accent-hover', vars.accentHover);
  root.style.setProperty('--accent-muted', vars.accentMuted);
  root.style.setProperty('--on-accent', vars.onAccent);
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
  const color = hexToRgba(resolveThemeMode(theme) === 'light' ? '#404040' : '#121212');
  return [color.r, color.g, color.b];
}
