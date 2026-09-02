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

const TARGET_LABELS: Record<ToolbarColorTarget, string> = {
  foreground: 'Foreground',
  background: 'Background',
};
const HEX_FORMAT_HELP = 'accepts #RGB or #RRGGBB. Enter applies; Esc reverts.';
const COLOR_CHANNEL_META: Record<ColorChannelInput, { label: string; name: string; range: string }> = {
  b: { label: 'B', name: 'blue channel', range: '0-255' },
  g: { label: 'G', name: 'green channel', range: '0-255' },
  h: { label: 'H', name: 'hue angle', range: '0-360 degrees' },
  r: { label: 'R', name: 'red channel', range: '0-255' },
  s: { label: 'S', name: 'saturation', range: '0-100%' },
  v: { label: 'V', name: 'value', range: '0-100%' },
};

function formatHexForDisplay(color: string): string | null {
  return normalizeHexColor(color)?.toUpperCase() ?? null;
}

export function toolbarColorAriaLabel(target: ToolbarColorTarget, color: string): string {
  const hex = formatHexForDisplay(color);
  return hex ? TARGET_LABELS[target] + ' color ' + hex : TARGET_LABELS[target] + ' color';
}

export function toolbarColorTooltip(target: ToolbarColorTarget, color: string): string {
  const hex = formatHexForDisplay(color);
  return hex ? TARGET_LABELS[target] + ' ' + hex + ' - click to edit' : TARGET_LABELS[target] + ' color - click to edit';
}

export function toolbarColorTargetAriaLabel(target: ToolbarColorTarget, color: string): string {
  const hex = formatHexForDisplay(color);
  return 'Select ' + TARGET_LABELS[target].toLowerCase() + ' color target' + (hex ? ' ' + hex : '');
}

export function toolbarColorTargetTooltip(target: ToolbarColorTarget, color: string, active: boolean): string {
  const hex = formatHexForDisplay(color);
  const targetLabel = TARGET_LABELS[target];
  const colorText = hex ?? 'invalid color';

  if (active) {
    return targetLabel + ' ' + colorText + ' is the active edit target';
  }

  return 'Select ' + targetLabel.toLowerCase() + ' ' + colorText + ' as the active edit target';
}

export function colorSwatchActionLabel(action: string, color: string): string {
  const hex = formatHexForDisplay(color);
  return hex ? action + ' ' + hex : action;
}

export function colorSwatchTooltip(label: string, color: string): string {
  const hex = formatHexForDisplay(color);
  return label + ' ' + (hex ?? 'invalid color');
}

export function colorSwatchSelectMeta(sourceLabel: string, color: string, target: ToolbarColorTarget): ColorSwatchSelectMeta {
  const hex = formatHexForDisplay(color);
  const colorText = hex ?? 'invalid color';
  const targetLabel = TARGET_LABELS[target].toLowerCase();

  return {
    label: 'Use ' + sourceLabel + ' ' + colorText + ' for ' + targetLabel,
    tooltip: 'Apply ' + sourceLabel + ' ' + colorText + ' to ' + targetLabel,
  };
}

export function colorChannelInputMeta(target: ToolbarColorTarget, channel: ColorChannelInput): ColorChannelInputMeta {
  const targetLabel = TARGET_LABELS[target];
  const meta = COLOR_CHANNEL_META[channel];
  const channelName = meta.name;

  return {
    ariaLabel: targetLabel + ' ' + channelName,
    label: meta.label,
    tooltip: targetLabel + ' ' + channelName + ' (' + meta.range + ')',
  };
}

export function colorHexInputMeta(target: ToolbarColorTarget, color: string): ColorHexInputMeta {
  const targetLabel = TARGET_LABELS[target];
  const hex = formatHexForDisplay(color);

  return {
    ariaLabel: targetLabel + ' HEX color' + (hex ? ' ' + hex : ''),
    error: 'Invalid ' + targetLabel.toLowerCase() + ' HEX. Use #RGB or #RRGGBB.',
    label: 'HEX',
    tooltip: targetLabel + ' HEX ' + (hex ?? 'color') + ' - ' + HEX_FORMAT_HELP,
  };
}

export function colorHexCopyLabel(target: ToolbarColorTarget, color: string): string {
  const targetLabel = TARGET_LABELS[target].toLowerCase();
  const hex = formatHexForDisplay(color);

  return 'Copy ' + targetLabel + ' HEX' + (hex ? ' ' + hex : ' color');
}

export function colorHexPasteLabel(target: ToolbarColorTarget): string {
  return 'Paste HEX/CSS color to ' + TARGET_LABELS[target].toLowerCase();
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

export function toolbarSwapColorsTooltip(foregroundColor: string, backgroundColor: string, shortcut: string): string {
  const foregroundHex = formatHexForDisplay(foregroundColor) ?? 'invalid';
  const backgroundHex = formatHexForDisplay(backgroundColor) ?? 'invalid';

  return 'Swap colors (' + shortcut + '): FG ' + foregroundHex + ' / BG ' + backgroundHex;
}

export function toolbarResetColorsTooltip(shortcut: string, foregroundColor: string, backgroundColor: string): string {
  const foregroundHex = formatHexForDisplay(foregroundColor) ?? 'invalid';
  const backgroundHex = formatHexForDisplay(backgroundColor) ?? 'invalid';

  return 'Reset colors (' + shortcut + '): FG ' + foregroundHex + ' / BG ' + backgroundHex;
}

export function toolbarSwapColorsAriaLabel(shortcut: string): string {
  return 'Swap foreground and background colors, shortcut ' + shortcut;
}

export function toolbarResetColorsAriaLabel(shortcut: string): string {
  return 'Reset foreground and background colors, shortcut ' + shortcut;
}
