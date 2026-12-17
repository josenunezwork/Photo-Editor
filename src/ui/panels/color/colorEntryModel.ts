import { hexToRgba, hsvToRgb, rgbToHsv, rgbaToHex, type HsvColor } from '@/lib/color/color';
import { COLOR_ENTRY_CHANNEL_NAMES, COLOR_ENTRY_COPY } from './colorEntryCopy';
import type { ColorChannelInput, ToolbarColorTarget } from '@/lib/shell/toolbarColors';

export type ColorEntryChannel = ColorChannelInput;
export type ColorEntryTarget = ToolbarColorTarget;
export const COLOR_ENTRY_TEXT_LIMIT = 32;
export interface ColorEntryHint extends HsvColor { expectedHex: string }
export type ColorEntryHints = Record<ColorEntryTarget, ColorEntryHint | null>;

export function colorEntryMaximum(channel: ColorEntryChannel): number {
  return channel === 'h' ? 360 : channel === 's' || channel === 'v' ? 100 : 255;
}

/** The typed number rounded but not yet clamped; null when the text is not a complete finite number. */
function roundedColorEntry(text: string): number | null {
  const trimmed = text.trim();
  if (text.length > COLOR_ENTRY_TEXT_LIMIT || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? Math.round(value) : null;
}

export function parseColorEntry(text: string, channel: ColorEntryChannel): number | null {
  const value = roundedColorEntry(text);
  return value === null ? null : Math.min(colorEntryMaximum(channel), Math.max(0, value));
}

/** A short line naming the channel's range when the typed number was pulled into it; null otherwise. */
export function colorEntryClampNotice(text: string, channel: ColorEntryChannel): string | null {
  const typed = roundedColorEntry(text);
  const value = parseColorEntry(text, channel);
  return typed === null || value === null || typed === value ? null
    : COLOR_ENTRY_COPY.clamped(COLOR_ENTRY_CHANNEL_NAMES[channel], colorEntryMaximum(channel), value);
}

export function effectiveColorEntryHsv(hex: string, hint: ColorEntryHint | null): HsvColor {
  if (hint?.expectedHex === hex) return { h: hint.h, s: hint.s, v: hint.v };
  const rgb = hexToRgba(hex);
  return rgbToHsv(rgb.r, rgb.g, rgb.b);
}

export function colorEntryValue(hex: string, hsv: HsvColor, channel: ColorEntryChannel): number {
  return channel === 'h' ? Math.round(hsv.h)
    : channel === 's' || channel === 'v' ? Math.round(hsv[channel] * 100)
      : Math.round(hexToRgba(hex)[channel] * 255);
}

export function colorEntryCandidate(hex: string, hsv: HsvColor, channel: ColorEntryChannel, value: number): { hex: string; hsv: HsvColor | null } {
  if (channel === 'h' || channel === 's' || channel === 'v') {
    const next = { ...hsv, [channel]: channel === 'h' ? value : value / 100 };
    return { hex: rgbaToHex(hsvToRgb(next.h, next.s, next.v)), hsv: next };
  }
  return { hex: rgbaToHex({ ...hexToRgba(hex), [channel]: value / 255 }), hsv: null };
}
