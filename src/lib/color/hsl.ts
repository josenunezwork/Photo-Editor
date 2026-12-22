import { clamp01, hsvToRgb, linearToSrgb, srgbToLinear } from './color';

/** Hue in degrees [0, 360), the rest in [0, 1]. */
export interface HsvTriple { h: number; s: number; v: number }

export type ColorValueFormat = 'hex' | 'rgb' | 'hsl' | 'lab';
export type NumericColorFormat = Exclude<ColorValueFormat, 'hex'>;
type Channels = [number, number, number];

/** The smallest and largest whole number each channel takes, in reading order. */
export const COLOR_CHANNEL_MIN: Readonly<Record<NumericColorFormat, Readonly<Channels>>> = {
  rgb: [0, 0, 0],
  hsl: [0, 0, 0],
  lab: [0, -128, -128],
};
export const COLOR_CHANNEL_MAX: Readonly<Record<NumericColorFormat, Readonly<Channels>>> = {
  rgb: [255, 255, 255],
  hsl: [359, 100, 100],
  lab: [100, 127, 127],
};

/** Lab against the D50 white, as Photoshop and CSS `lab()` give it. */
const D50 = [0.96422, 1, 0.82521] as const;
const LAB_EDGE = 216 / 24389;
const LAB_SLOPE = 24389 / 27;
const labCurve = (t: number) => (t > LAB_EDGE ? Math.cbrt(t) : (LAB_SLOPE * t + 16) / 116);
const labUncurve = (f: number) => (f ** 3 > LAB_EDGE ? f ** 3 : (116 * f - 16) / LAB_SLOPE);

function rgbToLab(red: number, green: number, blue: number): Channels {
  const r = srgbToLinear(red), g = srgbToLinear(green), b = srgbToLinear(blue);
  const x = labCurve((0.4360747 * r + 0.3850649 * g + 0.1430804 * b) / D50[0]);
  const y = labCurve((0.2225045 * r + 0.7168786 * g + 0.0606169 * b) / D50[1]);
  const z = labCurve((0.0139322 * r + 0.0971045 * g + 0.7141733 * b) / D50[2]);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** A Lab color outside sRGB is held at the edge, channel by channel. */
function labToRgb([l, a, b]: Channels): Channels {
  const fy = (l + 16) / 116;
  const x = labUncurve(fy + a / 500) * D50[0], y = labUncurve(fy), z = labUncurve(fy - b / 200) * D50[2];
  return [
    3.1338561 * x - 1.6168667 * y - 0.4906146 * z,
    -0.9787684 * x + 1.9161415 * y + 0.033454 * z,
    0.0719453 * x - 0.2289914 * y + 1.4052427 * z,
  ].map((channel) => clamp01(linearToSrgb(channel))) as Channels;
}

/** Exact (unrounded) channels, so changing one field leaves the other two where they were. */
export function colorChannels({ h, s, v }: HsvTriple, format: NumericColorFormat): Channels {
  if (format === 'rgb') {
    const { b, g, r } = hsvToRgb(h, s, v);
    return [r * 255, g * 255, b * 255];
  }
  if (format === 'lab') {
    const { b, g, r } = hsvToRgb(h, s, v);
    return rgbToLab(r, g, b);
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
  const [r, g, b] = format === 'lab' ? labToRgb(channels).map((channel) => Math.round(channel * 255) / 255) as Channels
    : channels.map((channel) => Math.round(channel) / 255) as Channels;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return { h: from.h, s: 0, v: max };
  const sector = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: sector * 60, s: d / max, v: max };
}
