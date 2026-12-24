import type { GradientFillSpec } from '@/engine/gl/gradientFill';
import { GRADIENT_FILL_MAX_STOPS, GRADIENT_FILL_SHAPE } from '@/engine/gl/gradientFillShape';
import { hexToRgba, linearToSrgbChannel, lumaSrgb, srgbToLinearChannel } from '@/lib/color/color';

import { normalizeGradientStops, type GradientLine, type GradientOptions } from './gradient';

/**
 * The shader form of one Gradient tool fill, or null when the ramp has more
 * stops than a draw carries. `line` is in the drawable's source pixels, as
 * `createGradientPixels` takes it. The two-colour modes are a two-stop ramp:
 * the stop rules reduce to the same mix at every ratio.
 */
export function gradientFillSpec(
  line: GradientLine,
  foreground: string,
  background: string,
  options: GradientOptions,
): GradientFillSpec | null {
  const fg = hexToRgba(foreground);
  const stops = options.colorMode === 'custom'
    ? normalizeGradientStops(options.stops).map((stop) => ({ ...hexToRgba(stop.color), a: stop.opacity, offset: stop.offset }))
    : [{ ...fg, offset: 0 }, { ...(options.colorMode === 'fg-transparent' ? { ...fg, a: 0 } : hexToRgba(background)), offset: 1 }];
  if (stops.length < 2 || stops.length > GRADIENT_FILL_MAX_STOPS) return null;
  const stopColors = new Float32Array(GRADIENT_FILL_MAX_STOPS * 4);
  const stopOffsets = new Float32Array(GRADIENT_FILL_MAX_STOPS);
  stops.forEach((stop, index) => {
    stopColors.set([stop.r, stop.g, stop.b, stop.a], index * 4);
    stopOffsets[index] = stop.offset;
  });
  const vx = line.end.x - line.start.x;
  const vy = line.end.y - line.start.y;
  const squared = Math.max(0.0001, vx * vx + vy * vy);
  return {
    shape: GRADIENT_FILL_SHAPE[options.shape],
    startX: line.start.x,
    startY: line.start.y,
    axisX: vx / squared,
    axisY: vy / squared,
    length: Math.max(0.0001, Math.hypot(vx, vy)),
    angle: Math.atan2(vy, vx),
    reverse: options.reverse,
    linearBlend: options.blendSpace === 'linear',
    dither: options.dither,
    maskInverted: options.maskInverted,
    stopCount: stops.length,
    stopColors,
    stopOffsets,
  };
}

/** The shader's dither value for source pixel (x, y), in -0.5..0.5 of one 8-bit sRGB step. */
export function gradientFillDither(x: number, y: number): number {
  let h = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 8) / 16777216 - 0.5;
}

/**
 * CPU mirror of the gradient shader's paint value at source pixel (x, y), before the
 * selection and opacity: linear-light RGB and straight alpha written into `out`.
 * It is the parity oracle for the shader; keep the two in step.
 */
export function gradientFillPaintAt(spec: GradientFillSpec, x: number, y: number, out: Float32Array | number[]): void {
  const rx = x + 0.5 - spec.startX;
  const ry = y + 0.5 - spec.startY;
  let ratio: number;
  if (spec.shape === GRADIENT_FILL_SHAPE.radial) {
    ratio = Math.hypot(rx, ry) / spec.length;
  } else if (spec.shape === GRADIENT_FILL_SHAPE.conical) {
    let angle = Math.atan2(ry, rx) - spec.angle;
    if (angle < 0) angle += Math.PI * 2;
    ratio = angle / (Math.PI * 2);
  } else {
    ratio = rx * spec.axisX + ry * spec.axisY;
    if (spec.shape === GRADIENT_FILL_SHAPE.reflected) ratio = Math.abs(ratio);
  }
  if (spec.reverse) ratio = 1 - ratio;
  const t = Math.min(1, Math.max(0, ratio));
  const colors = spec.stopColors;
  const offsets = spec.stopOffsets;
  let right = spec.stopCount - 1;
  let k = 1;
  if (t <= (offsets[0] ?? 0)) {
    right = 1;
    k = 0;
  } else if (t < (offsets[right] ?? 1)) {
    right = 1;
    while (right < spec.stopCount - 1 && t > (offsets[right] ?? 1)) right += 1;
    k = (t - (offsets[right - 1] ?? 0)) / Math.max(0.000001, (offsets[right] ?? 1) - (offsets[right - 1] ?? 0));
  }
  const a = (right - 1) * 4;
  const b = right * 4;
  const noise = spec.dither ? gradientFillDither(x, y) / 255 : 0;
  for (let channel = 0; channel < 3; channel += 1) {
    const from = colors[a + channel] ?? 0;
    const to = colors[b + channel] ?? 0;
    const linear = spec.linearBlend
      ? srgbToLinearChannel(from) + (srgbToLinearChannel(to) - srgbToLinearChannel(from)) * k
      : srgbToLinearChannel(from + (to - from) * k);
    out[channel] = spec.dither ? srgbToLinearChannel(linearToSrgbChannel(linear) + noise) : linear;
  }
  out[3] = Math.min(1, Math.max(0, (colors[a + 3] ?? 0) + ((colors[b + 3] ?? 0) - (colors[a + 3] ?? 0)) * k));
}

/**
 * CPU mirror of the coverage the gradient shader writes into a layer mask for a
 * `gradientFillPaintAt` value, before opacity: the luma of the sRGB-encoded colour,
 * as Brush and Fill write it, so `#808080` is 50 percent.
 */
export function gradientFillMaskValue(paint: ArrayLike<number>): number {
  return lumaSrgb({
    r: linearToSrgbChannel(paint[0] ?? 0),
    g: linearToSrgbChannel(paint[1] ?? 0),
    b: linearToSrgbChannel(paint[2] ?? 0),
    a: 1,
  });
}
