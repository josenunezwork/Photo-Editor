import { hexToRgba, srgbToLinearChannel } from '@/lib/color/color';
import { sourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { selectionValueAt, type Selection } from '@/model/Selection';
import type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop } from '@/model/ToolValueTypes';

export type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop } from '@/model/ToolValueTypes';

export interface GradientPreset {
  id: string;
  label: string;
  stops: readonly Omit<GradientStop, 'id'>[];
}

export const DEFAULT_GRADIENT_STOPS: readonly GradientStop[] = [
  { id: 'gradient-stop-start', offset: 0, color: '#ff5e7a', opacity: 1 },
  { id: 'gradient-stop-middle', offset: 0.52, color: '#8b5cf6', opacity: 1 },
  { id: 'gradient-stop-end', offset: 1, color: '#38bdf8', opacity: 1 },
];

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: 'sunset',
    label: 'Sunset',
    stops: [
      { offset: 0, color: '#ff3d77', opacity: 1 },
      { offset: 0.48, color: '#ff8a3d', opacity: 1 },
      { offset: 1, color: '#ffd166', opacity: 1 },
    ],
  },
  {
    id: 'ocean',
    label: 'Ocean',
    stops: [
      { offset: 0, color: '#082f49', opacity: 1 },
      { offset: 0.55, color: '#0284c7', opacity: 1 },
      { offset: 1, color: '#67e8f9', opacity: 1 },
    ],
  },
  {
    id: 'spectrum',
    label: 'Spectrum',
    stops: [
      { offset: 0, color: '#ef4444', opacity: 1 },
      { offset: 0.2, color: '#f59e0b', opacity: 1 },
      { offset: 0.4, color: '#eab308', opacity: 1 },
      { offset: 0.6, color: '#22c55e', opacity: 1 },
      { offset: 0.8, color: '#3b82f6', opacity: 1 },
      { offset: 1, color: '#a855f7', opacity: 1 },
    ],
  },
  {
    id: 'fade',
    label: 'Soft fade',
    stops: [
      { offset: 0, color: '#ffffff', opacity: 0 },
      { offset: 0.35, color: '#ffffff', opacity: 0.7 },
      { offset: 1, color: '#ffffff', opacity: 1 },
    ],
  },
] as const;

export interface GradientOptions {
  shape: GradientShape;
  colorMode: GradientColorMode;
  blendSpace: GradientBlendSpace;
  reverse: boolean;
  dither: boolean;
  stops?: readonly GradientStop[];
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
  rotationOrGeometry: number | RasterLayerGeometry = 0,
): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const fg = hexToRgba(foreground);
  const bg = options.colorMode === 'fg-transparent' ? { ...fg, a: 0 } : hexToRgba(background);
  const customStops = options.colorMode === 'custom' ? normalizeGradientStops(options.stops) : null;
  const vx = line.end.x - line.start.x;
  const vy = line.end.y - line.start.y;
  const dist = Math.max(0.0001, Math.hypot(vx, vy));
  const dist2 = Math.max(0.0001, vx * vx + vy * vy);
  const axis = Math.atan2(vy, vx);
  const geometry: RasterLayerGeometry = typeof rotationOrGeometry === 'number'
    ? {
        offset: documentOffset,
        rotation: rotationOrGeometry,
        size: { w: width, h: height },
        sourceSize: { w: width, h: height },
      }
    : rotationOrGeometry;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const documentPoint = sourceToDocumentPoint(geometry, { x: x + 0.5, y: y + 0.5 });
      const docX = documentPoint.x;
      const docY = documentPoint.y;
      const selectionValue = selectionValueAt(selection, docX, docY);
      const rx = px - line.start.x;
      const ry = py - line.start.y;
      let ratio = shapeRatio(options.shape, rx, ry, vx, vy, dist, dist2, axis);

      if (options.reverse) {
        ratio = 1 - ratio;
      }

      // Gradient paint RGBA8 is stored as linear-light bytes; applyImageToDrawable samples it directly into layer storage.
      const clampedRatio = Math.min(1, Math.max(0, ratio));
      const color = customStops
        ? sampleGradientStops(customStops, clampedRatio, options.blendSpace)
        : interpolate(fg, bg, clampedRatio, options.blendSpace);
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

export function instantiateGradientPreset(preset: GradientPreset): GradientStop[] {
  return preset.stops.map((stop, index) => ({
    ...stop,
    id: `gradient-${preset.id}-${index.toString()}`,
  }));
}

export function normalizeGradientStops(stops: readonly GradientStop[] | undefined): GradientStop[] {
  const source = stops && stops.length >= 2 ? stops : DEFAULT_GRADIENT_STOPS;

  return source
    .map((stop, index) => ({
      id: stop.id || `gradient-stop-${index.toString()}`,
      offset: clamp01(stop.offset),
      color: stop.color,
      opacity: clamp01(stop.opacity),
    }))
    .sort((left, right) => left.offset - right.offset);
}

export function sampleGradientStops(
  stops: readonly GradientStop[],
  ratio: number,
  blendSpace: GradientBlendSpace,
): { r: number; g: number; b: number; a: number } {
  const normalized = normalizeGradientStops(stops);
  const t = clamp01(ratio);
  const first = normalized[0];
  const last = normalized[normalized.length - 1];

  if (!first || !last) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (t <= first.offset) {
    return linearStopColor(first);
  }

  if (t >= last.offset) {
    return linearStopColor(last);
  }

  for (let index = 1; index < normalized.length; index += 1) {
    const right = normalized[index];
    const left = normalized[index - 1];

    if (!left || !right || t > right.offset) {
      continue;
    }

    const span = Math.max(0.000001, right.offset - left.offset);
    return interpolate(stopColor(left), stopColor(right), (t - left.offset) / span, blendSpace);
  }

  return linearStopColor(last);
}

function stopColor(stop: GradientStop): ReturnType<typeof hexToRgba> {
  return { ...hexToRgba(stop.color), a: clamp01(stop.opacity) };
}

function linearStopColor(stop: GradientStop): ReturnType<typeof hexToRgba> {
  const encoded = stopColor(stop);
  // sampleGradientStops always returns linear-light RGB, including exact
  // endpoints. Callers write linear paint bytes or explicitly re-encode for
  // an sRGB LUT texture; never mix endpoint and interior spaces.
  return {
    r: srgbToLinearChannel(encoded.r),
    g: srgbToLinearChannel(encoded.g),
    b: srgbToLinearChannel(encoded.b),
    a: clamp01(stop.opacity),
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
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
