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

export interface ColorSwatchSelectMeta {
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
  return target === 'foreground' ? '--gimpshop-foreground' : '--gimpshop-background';
}

export function colorCssTokenCopyLabel(target: ToolbarColorTarget, color: string): string {
  const targetLabel = TARGET_LABELS[target].toLowerCase();
  const hex = formatHexForDisplay(color);

  return 'Copy ' + targetLabel + ' CSS token' + (hex ? ' ' + colorTokenName(target) + ': ' + hex : '');
}

export function colorCssTokenText(target: ToolbarColorTarget, color: string): string | null {
  const hex = formatHexForDisplay(color);

  if (!hex) {
    return null;
  }

  return colorTokenName(target) + ': ' + hex + ';';
}

