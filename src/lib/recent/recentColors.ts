import { normalizeHexColor } from '@/lib/color/color';

export const MAX_RECENT_COLORS = 12;

export interface RecentColorBridge {
  read: () => readonly string[];
  publish: (hex: string) => void;
}

let recentColorBridge: RecentColorBridge | null = null;

/** Connects picker popovers to the workspace slice without importing editorStore from UI primitives. */
export function registerRecentColorBridge(bridge: RecentColorBridge | null): void {
  recentColorBridge = bridge;
}

export function readBridgedRecentColors(): readonly string[] | null {
  return recentColorBridge ? recentColorBridge.read() : null;
}

export function publishBridgedRecentColor(hex: string): boolean {
  if (!recentColorBridge) return false;
  try {
    recentColorBridge.publish(hex);
    return true;
  } catch {
    return false;
  }
}

export type RecentColorTarget = 'background' | 'foreground';

export interface RecentColorsEmptyState {
  body: string;
  previewColor: string;
  saveLabel: string;
  saveTooltip: string;
  title: string;
}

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

const TARGET_LABELS: Record<RecentColorTarget, string> = {
  background: 'background',
  foreground: 'foreground',
};

function formatHexForDisplay(color: string): string | null {
  return normalizeHexColor(color)?.toUpperCase() ?? null;
}

function recentPositionLabel(index: number): string {
  if (index <= 0) {
    return 'most recent color';
  }

  return 'recent color ' + (index + 1).toString();
}

/** A caller-supplied count as a whole, non-negative number; NaN and infinities count as zero. */
function wholeCount(count: number): number {
  return Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
}

function recentColorCountLabel(count: number): string {
  const boundedCount = wholeCount(count);

  return boundedCount.toString() + ' recent ' + (boundedCount === 1 ? 'color' : 'colors');
}

export function recentColorsCountMeta(colorCount: number): RecentColorsCountMeta {
  const count = Math.min(MAX_RECENT_COLORS, wholeCount(colorCount));
  const remaining = MAX_RECENT_COLORS - count;
  const label = count.toString() + '/' + MAX_RECENT_COLORS.toString();

  if (count <= 0) {
    return {
      label,
      tooltip: 'No recent colors yet this session. Recent colors keep the newest ' + MAX_RECENT_COLORS.toString() + ' colors.',
    };
  }

  if (remaining <= 0) {
    return {
      label,
      tooltip: 'Recent colors full; new picks replace the oldest session colors',
    };
  }

  return {
    label,
    tooltip: recentColorCountLabel(count) + ' available this session; ' + remaining.toString() + ' ' + (remaining === 1 ? 'slot' : 'slots') + ' remaining.',
  };
}

export function recentColorsEmptyState(activeColor: string, target: RecentColorTarget = 'foreground'): RecentColorsEmptyState {
  const previewColor = normalizeHexColor(activeColor) ?? '#000000';
  const targetLabel = TARGET_LABELS[target];
  const previewLabel = previewColor.toUpperCase();

  return {
    body: 'Pick, paste, or edit colors to build a quick-return history for this session.',
    previewColor,
    saveLabel: 'Save ' + targetLabel + ' ' + previewLabel,
    saveTooltip: 'Save current ' + targetLabel + ' color ' + previewLabel + ' to saved colors',
    title: 'No recent colors yet',
  };
}

export function recentColorSwatchMeta(color: string, index: number, target: RecentColorTarget): RecentColorSwatchMeta {
  const targetLabel = TARGET_LABELS[target];
  const position = recentPositionLabel(index);
  const hex = formatHexForDisplay(color);
  const colorLabel = hex ?? 'invalid color';

  return {
    label: 'Use ' + position + ' ' + colorLabel + ' for ' + targetLabel,
    tooltip: 'Apply ' + position + ' ' + colorLabel + ' to ' + targetLabel,
  };
}

export function recentColorsActionMeta(action: RecentColorsAction, colorCount: number): RecentColorsActionMeta {
  const count = wholeCount(colorCount);
  const countLabel = recentColorCountLabel(count);

  if (action === 'copy') {
    return count > 0
      ? {
          label: 'Copy ' + countLabel,
          tooltip: 'Copy ' + countLabel + ' as HEX values',
        }
      : {
          label: 'No recent colors to copy',
          tooltip: 'No recent colors to copy',
        };
  }

  if (action === 'save') {
    return count > 0
      ? {
          label: 'Save ' + countLabel,
          tooltip: 'Save ' + countLabel + ' to saved colors',
        }
      : {
          label: 'No recent colors to save',
          tooltip: 'No recent colors to save',
        };
  }

  if (action === 'css') {
    return count > 0
      ? {
          label: 'Copy ' + countLabel + ' as CSS tokens',
          tooltip: 'Copy ' + countLabel + ' as numbered CSS variables',
        }
      : {
          label: 'No recent colors for CSS tokens',
          tooltip: 'No recent colors for CSS tokens',
        };
  }

  return count > 0
    ? {
        label: 'Clear ' + countLabel,
        tooltip: 'Clear ' + countLabel + ' from this session',
      }
    : {
        label: 'No recent colors to clear',
        tooltip: 'No recent colors to clear',
      };
}
