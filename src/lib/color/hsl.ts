import { hsvToRgb } from './color';

/** Hue in degrees [0, 360), the rest in [0, 1]. */
export interface HsvTriple { h: number; s: number; v: number }

export type ColorValueFormat = 'hex' | 'rgb' | 'hsl';
export type NumericColorFormat = Exclude<ColorValueFormat, 'hex'>;
type Channels = [number, number, number];

/** The largest whole number each channel takes, in reading order. */
export const COLOR_CHANNEL_MAX: Readonly<Record<NumericColorFormat, Readonly<Channels>>> = {
  rgb: [255, 255, 255],
  hsl: [359, 100, 100],
};

/** Exact (unrounded) channels, so changing one field leaves the other two where they were. */
export function colorChannels({ h, s, v }: HsvTriple, format: NumericColorFormat): Channels {
  if (format === 'rgb') {
    const { b, g, r } = hsvToRgb(h, s, v);
    return [r * 255, g * 255, b * 255];
  }
  const l = v * (1 - s / 2);
  const room = Math.min(l, 1 - l);
  return [h, room <= 0 ? 0 : ((v - l) / room) * 100, l * 100];
}

/** Hue is kept from `from` where the result has none (greys), so a picker's square does not jump to red. */
export function colorFromChannels(channels: Channels, format: NumericColorFormat, from: HsvTriple): HsvTriple {
  if (format === 'hsl') {
    const [h, s, l] = [channels[0], channels[1] / 100, channels[2] / 100];
    const v = l + s * Math.min(l, 1 - l);
    return { h, s: v === 0 ? 0 : 2 * (1 - l / v), v };
  }
  const [r, g, b] = channels.map((channel) => Math.round(channel) / 255) as Channels;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return { h: from.h, s: 0, v: max };
  const sector = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: sector * 60, s: d / max, v: max };
}
