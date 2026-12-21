import { hexToRgba, linearToSrgbChannel, lumaSrgb, srgbToLinearChannel } from '@/lib/color/color';
import { prepareSourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';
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

/**
 * What `createGradientPixels` writes: `layer` is linear-light RGBA bytes for a colour
 * layer; `mask` is the coverage a layer mask takes, the luma of the sRGB-encoded colour
 * in all three channels, as the shader's `gradientFillMaskValue` gives it.
 */
export type GradientPixelTarget = 'layer' | 'mask';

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
  target: GradientPixelTarget = 'layer',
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

  // Decode colours once. Stops live in flat arrays so the pixel loop never
  // sorts, parses hex or allocates.
  const table = options.colorMode === 'custom'
    ? decodeStopTable(customStops ?? [])
    : decodeEndpointTable(fg, bg);
  const stopCount = table.offsets.length;
  const isCustom = options.colorMode === 'custom';
  const linearBlend = options.blendSpace === 'linear';
  const shape = options.shape;
  const reverse = options.reverse;
  const dither = options.dither;
  const maskOutput = target === 'mask';
  const encoded = { r: 0, g: 0, b: 0, a: 1 };
  const { offsets, r: stopR, g: stopG, b: stopB, a: stopA, lr, lg, lb } = table;
  const lastIndex = stopCount - 1;
  const firstOffset = offsets[0] ?? 0;
  const lastOffset = offsets[lastIndex] ?? 0;
  const startX = line.start.x;
  const startY = line.start.y;
  const toDocument = selection ? prepareSourceToDocumentPoint(geometry) : null;
  const scratch = { x: 0, y: 0 };
  const selectionData = selection?.data ?? null;
  const selectionWidth = selection?.width ?? 0;
  const selectionHeight = selection?.height ?? 0;

  for (let y = 0; y < height; y += 1) {
    const py = y + 0.5;
    const ry = py - startY;
    const rowDot = ry * vy;
    const rowSin = y * 78.233;
    let offset = y * width * 4;

    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      let selectionValue = 1;

      if (toDocument && selectionData) {
        if (toDocument(px, py, scratch)) {
          const ix = Math.floor(scratch.x);
          const iy = Math.floor(scratch.y);
          selectionValue = ix < 0 || iy < 0 || ix >= selectionWidth || iy >= selectionHeight
            ? 0
            : selectionData[iy * selectionWidth + ix] ?? 0;
        } else {
          selectionValue = 0;
        }
      }

      const rx = px - startX;
      let ratio: number;

      if (shape === 'radial') {
        ratio = Math.hypot(rx, ry) / dist;
      } else if (shape === 'conical') {
        let angle = Math.atan2(ry, rx) - axis;

        while (angle < 0) {
          angle += Math.PI * 2;
        }

        ratio = angle / (Math.PI * 2);
      } else {
        const linear = (rx * vx + rowDot) / dist2;
        ratio = shape === 'reflected' ? Math.abs(linear) : linear;
      }

      if (reverse) {
        ratio = 1 - ratio;
      }

      // Gradient paint RGBA8 is stored as linear-light bytes; applyImageToDrawable samples it directly into layer storage.
      const t = Math.min(1, Math.max(0, ratio));
      let cr: number;
      let cg: number;
      let cb: number;
      let ca: number;

      if (isCustom && t <= firstOffset) {
        cr = lr[0]!;
        cg = lg[0]!;
        cb = lb[0]!;
        ca = stopA[0]!;
      } else if (isCustom && t >= lastOffset) {
        cr = lr[lastIndex]!;
        cg = lg[lastIndex]!;
        cb = lb[lastIndex]!;
        ca = stopA[lastIndex]!;
      } else {
        let index = 1;

        if (isCustom) {
          while (index < lastIndex && t > offsets[index]!) {
            index += 1;
          }
        }

        const left = index - 1;
        const span = isCustom ? Math.max(0.000001, offsets[index]! - offsets[left]!) : 1;
        const u = isCustom ? (t - offsets[left]!) / span : t;

        if (linearBlend) {
          cr = lr[left]! + (lr[index]! - lr[left]!) * u;
          cg = lg[left]! + (lg[index]! - lg[left]!) * u;
          cb = lb[left]! + (lb[index]! - lb[left]!) * u;
        } else {
          cr = srgbToLinearChannel(stopR[left]! + (stopR[index]! - stopR[left]!) * u);
          cg = srgbToLinearChannel(stopG[left]! + (stopG[index]! - stopG[left]!) * u);
          cb = srgbToLinearChannel(stopB[left]! + (stopB[index]! - stopB[left]!) * u);
        }

        ca = stopA[left]! + (stopA[index]! - stopA[left]!) * u;
      }

      let noise = 0;

      if (dither) {
        const hash = Math.sin(x * 12.9898 + rowSin) * 43758.5453;
        noise = (hash - Math.floor(hash) - 0.5) / 256;
      }

      if (maskOutput) {
        // Mask mode reads paint bytes as coverage, so encode before the luma; dither stays a half sRGB step.
        encoded.r = linearToSrgbChannel(cr);
        encoded.g = linearToSrgbChannel(cg);
        encoded.b = linearToSrgbChannel(cb);
        const coverage = toByte(lumaSrgb(encoded) + noise);
        pixels[offset] = coverage;
        pixels[offset + 1] = coverage;
        pixels[offset + 2] = coverage;
      } else {
        pixels[offset] = toByte(cr + noise);
        pixels[offset + 1] = toByte(cg + noise);
        pixels[offset + 2] = toByte(cb + noise);
      }
      pixels[offset + 3] = toByte(ca * selectionValue);
      offset += 4;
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

interface StopTable {
  offsets: Float64Array;
  r: Float64Array;
  g: Float64Array;
  b: Float64Array;
  a: Float64Array;
  lr: Float64Array;
  lg: Float64Array;
  lb: Float64Array;
}

function allocateStopTable(count: number): StopTable {
  return {
    offsets: new Float64Array(count),
    r: new Float64Array(count),
    g: new Float64Array(count),
    b: new Float64Array(count),
    a: new Float64Array(count),
    lr: new Float64Array(count),
    lg: new Float64Array(count),
    lb: new Float64Array(count),
  };
}

function setTableEntry(table: StopTable, index: number, offset: number, color: ReturnType<typeof hexToRgba>, alpha: number): void {
  table.offsets[index] = offset;
  table.r[index] = color.r;
  table.g[index] = color.g;
  table.b[index] = color.b;
  table.a[index] = alpha;
  table.lr[index] = srgbToLinearChannel(color.r);
  table.lg[index] = srgbToLinearChannel(color.g);
  table.lb[index] = srgbToLinearChannel(color.b);
}

/** Two-stop table for the fg-bg and fg-transparent modes (no endpoint special case, matching interpolate()). */
function decodeEndpointTable(fg: ReturnType<typeof hexToRgba>, bg: ReturnType<typeof hexToRgba>): StopTable {
  const table = allocateStopTable(2);
  setTableEntry(table, 0, 0, fg, fg.a);
  setTableEntry(table, 1, 1, bg, bg.a);
  return table;
}

/** Decode already-normalized stops once, with the same alpha rule as stopColor(). */
function decodeStopTable(stops: readonly GradientStop[]): StopTable {
  const table = allocateStopTable(stops.length);

  stops.forEach((stop, index) => {
    setTableEntry(table, index, stop.offset, hexToRgba(stop.color), clamp01(stop.opacity));
  });

  return table;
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

function toByte(linearValue: number): number {
  return Math.round(Math.min(1, Math.max(0, linearValue)) * 255);
}
