import { APP_SLUG } from '@/lib/brand';
import { normalizeHexColor } from '@/lib/color/color';

export type ToolbarColorTarget = 'foreground' | 'background';
export type ColorChannelInput = 'b' | 'g' | 'h' | 'r' | 's' | 'v';

export interface ColorChannelInputMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface ColorHexInputMeta {
  ariaLabel: string;
  error: string;
  label: string;
  tooltip: string;
}

export const TARGET_LABELS: Record<ToolbarColorTarget, string> = {
  foreground: 'Foreground',
  background: 'Background',
};

export function formatHexForDisplay(color: string): string | null {
  return normalizeHexColor(color)?.toUpperCase() ?? null;
}

function colorTokenName(target: ToolbarColorTarget): string {
  return `--${APP_SLUG}-${target}`;
}

export function colorCssTokenText(target: ToolbarColorTarget, color: string): string | null {
  const hex = formatHexForDisplay(color);

  if (!hex) {
    return null;
  }

  return colorTokenName(target) + ': ' + hex + ';';
}

