import { normalizeHexColor } from '@/lib/color/color';

export const MAX_RECENT_COLORS = 12;

const RECENT_COLORS_KEY = 'gimpshop.recentColors.v1';

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
export function loadRecentColors(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_COLORS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    const colors = parsed.flatMap((entry) => (typeof entry === 'string' ? normalizeHexColor(entry) ?? [] : []));
    return [...new Set(colors)].slice(0, MAX_RECENT_COLORS);
  } catch {
    return [];
  }
}

/** Recents are a convenience: when storage refuses the write they still last until the tab closes. */
export function persistRecentColors(colors: readonly string[]): void {
  try {
    if (colors.length > 0) window.localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(colors));
    else window.localStorage.removeItem(RECENT_COLORS_KEY);
  } catch {
    // Kept in memory only.
  }
}

export interface RecentColorBridge {
  read: () => readonly string[];
  publish: (hex: string) => void;
  /** The Color panel's saved Palette, in its own order. */
  readPalette?: () => readonly string[];
}

let recentColorBridge: RecentColorBridge | null = null;

/** Connects picker popovers to the workspace slice without importing editorStore from UI primitives. */
export function registerRecentColorBridge(bridge: RecentColorBridge | null): void {
  recentColorBridge = bridge;
}

export function readBridgedRecentColors(): readonly string[] {
  return recentColorBridge?.read() ?? [];
}

export function readBridgedPalette(): readonly string[] {
  return recentColorBridge?.readPalette?.() ?? [];
}

export function publishBridgedRecentColor(hex: string): void {
  try {
    recentColorBridge?.publish(hex);
  } catch {
    // The workspace can refuse changes for a moment (an automation run holds it); a recent is not worth an error.
  }
}

export type RecentColorTarget = 'background' | 'foreground';

export interface RecentColorSwatchMeta {
  label: string;
  tooltip: string;
}

export type RecentColorsAction = 'clear' | 'copy' | 'css' | 'save';

export interface RecentColorsActionMeta {
  label: string;
  tooltip: string;
}

export interface RecentColorsCountMeta {
  label: string;
  tooltip: string;
}

