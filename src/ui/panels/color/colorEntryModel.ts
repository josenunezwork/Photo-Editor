import { hexToRgba, hsvToRgb, rgbToHsv, rgbaToHex, type HsvColor } from '@/lib/color/color';
import type { ColorChannelInput, ToolbarColorTarget } from '@/lib/shell/toolbarColors';

export type ColorEntryChannel = ColorChannelInput;
export type ColorEntryTarget = ToolbarColorTarget;
export const COLOR_ENTRY_TEXT_LIMIT = 32;
export interface ColorEntryHint extends HsvColor { expectedHex: string }
export type ColorEntryHints = Record<ColorEntryTarget, ColorEntryHint | null>;

export function colorEntryMaximum(channel: ColorEntryChannel): number {
  return channel === 'h' ? 360 : channel === 's' || channel === 'v' ? 100 : 255;
}

export function parseColorEntry(text: string, channel: ColorEntryChannel): number | null {
  const trimmed = text.trim();
  if (text.length > COLOR_ENTRY_TEXT_LIMIT || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? Math.min(colorEntryMaximum(channel), Math.max(0, Math.round(value))) : null;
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
