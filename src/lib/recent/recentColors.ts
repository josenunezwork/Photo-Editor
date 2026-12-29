import { normalizeHexColor } from '@/lib/color/color';
import { firstTexts, storedRows } from '@/lib/platform/storedList';

export const MAX_RECENT_COLORS = 12;

const RECENT_COLORS_KEY = 'gimpshop.recentColors.v1';

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
export const recentColorRow = storedRows<string>({
  key: RECENT_COLORS_KEY, tidy: firstTexts(MAX_RECENT_COLORS),
  row: entry => typeof entry === 'string' ? normalizeHexColor(entry) : null,
});

export const loadRecentColors = (): string[] => [...recentColorRow.read()];

/** Stores this window's colors in front of those another window picked meanwhile; none clears them all. */
export function persistRecentColors(colors: readonly string[]): void {
  if (colors.join() !== recentColorRow.read().join()) recentColorRow.change(stored => colors.length ? [...colors, ...stored] : []);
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

export type RecentColorsAction = 'clear' | 'copy' | 'css' | 'save';

export interface RecentColorsActionMeta {
  label: string;
  tooltip: string;
}

export interface RecentColorsCountMeta {
  label: string;
  tooltip: string;
}

