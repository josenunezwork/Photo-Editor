import { hexToRgba, linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color';
import { selectionValueAt, type Selection } from '@/model/Selection';

export type GradientShape = 'linear' | 'radial' | 'conical' | 'reflected';
export type GradientColorMode = 'fg-bg' | 'fg-transparent';
export type GradientBlendSpace = 'perceptual' | 'linear';

export interface GradientOptions {
  shape: GradientShape;
  colorMode: GradientColorMode;
  blendSpace: GradientBlendSpace;
  reverse: boolean;
  dither: boolean;
}

export interface GradientLine {
  start: {
    x: number;
    y: number;
  };
  end: {
    x: number;
    y: number;
  };
}

export function createGradientPixels(
  width: number,
  height: number,
  documentOffset: { x: number; y: number },
  line: GradientLine,
  foreground: string,
  background: string,
  options: GradientOptions,
  selection: Selection | null,
): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const fg = hexToRgba(foreground);
  const bg = options.colorMode === 'fg-transparent' ? { ...fg, a: 0 } : hexToRgba(background);
  const vx = line.end.x - line.start.x;
  const vy = line.end.y - line.start.y;
  const dist = Math.max(0.0001, Math.hypot(vx, vy));
  const dist2 = Math.max(0.0001, vx * vx + vy * vy);
  const axis = Math.atan2(vy, vx);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const docX = documentOffset.x + x;
      const docY = documentOffset.y + y;
      const selectionValue = selectionValueAt(selection, docX, docY);
      const rx = px - line.start.x;
      const ry = py - line.start.y;
      let ratio = shapeRatio(options.shape, rx, ry, vx, vy, dist, dist2, axis);

      if (options.reverse) {
        ratio = 1 - ratio;
      }

      // Gradient paint RGBA8 is stored as linear-light bytes; applyImageToDrawable samples it directly into layer storage.
      const color = interpolate(fg, bg, Math.min(1, Math.max(0, ratio)), options.blendSpace);
      const noise = options.dither ? ditherNoise(x, y) : 0;
      const offset = (y * width + x) * 4;

      pixels[offset] = toByte(color.r + noise);
      pixels[offset + 1] = toByte(color.g + noise);
      pixels[offset + 2] = toByte(color.b + noise);
      pixels[offset + 3] = toByte(color.a * selectionValue);
    }
  }

  return pixels;
}

function shapeRatio(
  shape: GradientShape,
  rx: number,
  ry: number,
  vx: number,
  vy: number,
  dist: number,
  dist2: number,
  axis: number,
): number {
  if (shape === 'radial') {
    return Math.hypot(rx, ry) / dist;
  }

  if (shape === 'conical') {
    let angle = Math.atan2(ry, rx) - axis;

    while (angle < 0) {
      angle += Math.PI * 2;
    }

    return angle / (Math.PI * 2);
  }

  const linear = (rx * vx + ry * vy) / dist2;

  if (shape === 'reflected') {
    return Math.abs(linear);
  }

  return linear;
}

function interpolate(
  a: ReturnType<typeof hexToRgba>,
  b: ReturnType<typeof hexToRgba>,
  t: number,
  blendSpace: GradientBlendSpace,
): { r: number; g: number; b: number; a: number } {
  const mix = (x: number, y: number) => x + (y - x) * t;
  const alpha = mix(a.a, b.a);

  if (blendSpace === 'linear') {
    return {
      r: mix(srgbToLinearChannel(a.r), srgbToLinearChannel(b.r)),
      g: mix(srgbToLinearChannel(a.g), srgbToLinearChannel(b.g)),
      b: mix(srgbToLinearChannel(a.b), srgbToLinearChannel(b.b)),
      a: alpha,
    };
  }

  return {
    r: srgbToLinearChannel(mix(a.r, b.r)),
    g: srgbToLinearChannel(mix(a.g, b.g)),
    b: srgbToLinearChannel(mix(a.b, b.b)),
    a: alpha,
  };
}

function ditherNoise(x: number, y: number): number {
  const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  const random = hash - Math.floor(hash);
  return (random - 0.5) / 256;
}

function toByte(linearValue: number): number {
  return Math.round(Math.min(1, Math.max(0, linearValue)) * 255);
}

export function linearByteToSrgb(byte: number): number {
  return Math.round(linearToSrgbChannel(byte / 255) * 255);
}
