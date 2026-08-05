import { hexToRgba, normalizeHexColor, rgbaToHex, srgbToLinearChannel } from './color';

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

/**
 * The panel surface every derived accent value is measured against. `--bg-panel`
 * is the surface accent text and focus rings sit on most often, and it is the
 * lightest common backdrop on the dark theme / darkest common backdrop on the
 * light one — so clearing a floor here clears it on the app chrome and raised
 * panels too. Kept in sync with `tokens.css` by `appearance.contrast.test.ts`.
 */
const PANEL_SURFACE: Readonly<Record<ResolvedThemeMode, string>> = {
  dark: '#26262b',
  light: '#f2f3f5',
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
 *
 * Both derivations are contrast-clamped, so a preset *or* a hue from the custom
 * colour picker lands legible instead of decorative:
 *
 * - On the light theme the raw hue is simultaneously body text (`text-accent`),
 *   a focus ring, and the fill under white button labels — and the untouched
 *   presets fail all three (Amber measured 1.93:1 as text, 2.71:1 as a ring
 *   against its own 3:1 comment, 2.15:1 under white). Darkening to the 4.5:1
 *   text floor fixes every one of them at once, because a colour dark enough to
 *   read on `--bg-panel` is by construction dark enough to carry white text.
 * - On the dark theme the accent stays exactly as chosen: it is the fill under
 *   white labels there, so lightening it to a text floor would trade one AA
 *   failure for a worse one. Only the ring is floored (a no-op for all eight
 *   presets — the worst measures 5.58:1 — but it rescues near-black custom hues).
 */
export function accentVarsFor(accent: string, theme: ThemeMode): AccentVars {
  const base = normalizeHexColor(accent) ?? DEFAULT_ACCENT;
  const resolvedTheme = resolveThemeMode(theme);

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
    accentMuted: mixHex(base, '#101015', 0.55),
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
