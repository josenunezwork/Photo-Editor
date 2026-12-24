import type { HistogramData } from '@/model/Histogram';
import {
  buildVectorscope,
  buildWaveform,
  chromaInk,
  inkTrace,
  SKIN_TONE_ANGLE,
  VECTORSCOPE_REACH,
  WAVEFORM_LEVELS,
  type Rgb,
  type ScopeChannel,
  type ScopeSource,
  type ScopeTrace,
} from '@/lib/shell/scopes';

/** The theme's data inks, read once per paint: a 2D context cannot read a CSS custom property. */
export interface ScopeInks {
  light: boolean;
  grid: string;
  guide: string;
  neutral: string;
  red: string;
  green: string;
  blue: string;
  warn: string;
}

export function readScopeInks(): ScopeInks {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    light: root.dataset.theme === 'light',
    grid: token('--hairline'),
    guide: token('--graph-guide'),
    neutral: token('--graph-neutral'),
    red: token('--graph-red'),
    green: token('--graph-green'),
    blue: token('--graph-blue'),
    warn: token('--warn'),
  };
}

/** Where a graph is drawn, in device pixels; `px` is one CSS pixel. */
export interface ScopeStage {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  px: number;
  inks: ScopeInks;
}

/** The share of a tone lost at an end before the graph marks it: a few specular pixels are not a fault. */
export const CLIPPING_MARK_SHARE = 0.005;
/** In a waveform the mark is per column, which holds far fewer pixels. */
const COLUMN_CLIPPING_SHARE = 0.04;
const COLOR_CHANNELS = ['red', 'green', 'blue'] as const;

export function paintHistogram(stage: ScopeStage, histogram: HistogramData): void {
  const { context, height, inks, px, width } = stage;
  verticals(stage, [0.25, 0.5, 0.75]);
  // A plain backdrop is one huge spike; the root keeps every other tone in view, and the end bins stay out of the scale.
  const smoothed = Object.fromEntries((['luminance', ...COLOR_CHANNELS] as const).map((key) => [key, smooth(histogram[key])]));
  let peak = histogram.max / 200;
  for (const bins of Object.values(smoothed)) for (let bin = 1; bin < bins.length - 1; bin += 1) peak = Math.max(peak, bins[bin]!);
  const trace = (bins: Float32Array) => {
    const path = new Path2D();
    bins.forEach((hits, bin) => {
      const y = height - Math.min(1, Math.sqrt(hits / peak)) * (height - 3 * px);
      path.lineTo((bin / (bins.length - 1)) * width, y);
    });
    return path;
  };
  const closed = (line: Path2D) => {
    const area = new Path2D(line);
    area.lineTo(width, height);
    area.lineTo(0, height);
    return area;
  };
  context.save();
  // Where all three meet the ink turns gray, so what stays coloured is the difference between the channels.
  context.globalCompositeOperation = inks.light ? 'multiply' : 'screen';
  for (const channel of COLOR_CHANNELS) {
    const line = trace(smoothed[channel]!);
    context.globalAlpha = inks.light ? 0.3 : 0.5;
    context.fillStyle = inks[channel];
    context.fill(closed(line));
  }
  context.restore();
  context.lineWidth = px;
  context.lineJoin = 'round';
  context.strokeStyle = inks.neutral;
  context.stroke(trace(smoothed.luminance!));
}

/** Tones lost at black and at white, as a bar on that end of a histogram. */
export function paintHistogramClipping({ context, height, inks, px, width }: ScopeStage, shadows: boolean, highlights: boolean): void {
  context.fillStyle = inks.warn;
  if (shadows) context.fillRect(0, 0, 2 * px, height);
  if (highlights) context.fillRect(width - 2 * px, 0, 2 * px, height);
}

export function paintWaveform(stage: ScopeStage, source: ScopeSource): void {
  horizontals(stage, [0.25, 0.5, 0.75]);
  waveform(stage, source, 'luma', stage.inks.neutral, 0, stage.width);
}

export function paintParade(stage: ScopeStage, source: ScopeSource): void {
  horizontals(stage, [0.25, 0.5, 0.75]);
  const gap = Math.round(4 * stage.px);
  const span = (stage.width - gap * 2) / 3;
  COLOR_CHANNELS.forEach((channel, index) => {
    waveform(stage, source, channel, stage.inks[channel], index * (span + gap), span);
  });
}

function waveform(stage: ScopeStage, source: ScopeSource, channel: ScopeChannel, ink: string, left: number, span: number): void {
  const { context, height, inks, px } = stage;
  const trace = buildWaveform(source, channel);
  drawTrace(context, trace, inkTrace(trace, traceFloor(inks), hexRgb(ink)), left, 0, span, height);
  context.fillStyle = inks.warn;
  const step = span / trace.width;
  for (let column = 0; column < trace.width; column += 1) {
    let total = 0;
    for (let row = 0; row < WAVEFORM_LEVELS; row += 1) total += trace.density[row * trace.width + column]!;
    if (total <= 0) continue;
    if (trace.density[column]! / total > COLUMN_CLIPPING_SHARE) context.fillRect(left + column * step, 0, step + 0.5, 2 * px);
    if (trace.density[(WAVEFORM_LEVELS - 1) * trace.width + column]! / total > COLUMN_CLIPPING_SHARE) {
      context.fillRect(left + column * step, height - 2 * px, step + 0.5, 2 * px);
    }
  }
}

/** Muted colours fill only the middle of the dial; at twice the size their cast is visible. */
export function vectorscopeReach(vivid: number): number {
  return vivid < 0.45 ? VECTORSCOPE_REACH / 2 : VECTORSCOPE_REACH;
}

export function paintVectorscope(stage: ScopeStage, source: ScopeSource, reach: number): void {
  const { context, inks, px } = stage;
  const size = Math.min(stage.width, stage.height);
  const center = size / 2;
  const rim = 3 * px;
  const radius = center - rim - px;
  const inkLuma = inks.light ? 0.42 : 0.64;

  context.save();
  context.strokeStyle = inks.grid;
  context.lineWidth = px;
  context.beginPath();
  context.arc(center, center, radius / 2, 0, Math.PI * 2);
  context.moveTo(center - radius, center);
  context.lineTo(center + radius, center);
  context.moveTo(center, center - radius);
  context.lineTo(center, center + radius);
  context.stroke();
  context.strokeStyle = inks.guide;
  context.setLineDash([2 * px, 2 * px]);
  context.beginPath();
  context.moveTo(center, center);
  context.lineTo(center + Math.cos(SKIN_TONE_ANGLE) * radius, center - Math.sin(SKIN_TONE_ANGLE) * radius);
  context.stroke();
  context.restore();

  // The rim is the key: a trace leans toward the colour it holds.
  const steps = 120;
  context.lineWidth = rim;
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    context.strokeStyle = `rgb(${chromaInk({ u: Math.cos(angle) * 0.3, v: Math.sin(angle) * 0.3 }, inkLuma).join(' ')})`;
    context.beginPath();
    context.arc(center, center, center - rim / 2, -angle - Math.PI / steps - 0.01, -angle + Math.PI / steps);
    context.stroke();
  }

  const cells = Math.min(200, Math.round(radius * 2));
  const trace = buildVectorscope(source, cells, reach);
  const middle = (cells - 1) / 2;
  const pixels = inkTrace(trace, traceFloor(inks), (x, y) => chromaInk({ u: ((x - middle) / middle) * reach, v: ((middle - y) / middle) * reach }, inkLuma));
  context.save();
  context.beginPath();
  context.arc(center, center, radius, 0, Math.PI * 2);
  context.clip();
  drawTrace(context, trace, pixels, center - radius, center - radius, radius * 2, radius * 2);
  context.restore();
}

/** Thin dark ink on white fades sooner than light ink on black. */
function traceFloor({ light }: ScopeInks): number {
  return light ? 0.42 : 0.18;
}

function drawTrace(context: CanvasRenderingContext2D, trace: ScopeTrace, pixels: Uint8ClampedArray, x: number, y: number, width: number, height: number): void {
  if (trace.width === 0 || trace.height === 0) return;
  const buffer = document.createElement('canvas');
  buffer.width = trace.width;
  buffer.height = trace.height;
  const target = buffer.getContext('2d');
  if (!target) return;
  const image = target.createImageData(trace.width, trace.height);
  image.data.set(pixels);
  target.putImageData(image, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(buffer, x, y, width, height);
}

function horizontals({ context, height, inks, px, width }: ScopeStage, levels: readonly number[]): void {
  context.fillStyle = inks.grid;
  for (const level of levels) context.fillRect(0, Math.round((1 - level) * height - px / 2), width, px);
}

function verticals({ context, height, inks, px, width }: ScopeStage, levels: readonly number[]): void {
  context.fillStyle = inks.grid;
  for (const level of levels) context.fillRect(Math.round(level * width - px / 2), 0, px, height);
}

/** The ends stay as they are: they are what clipping piles up in. */
function smooth(bins: Uint32Array): Float32Array {
  return Float32Array.from(bins, (hits, bin) => (
    bin === 0 || bin === bins.length - 1 ? hits : (bins[bin - 1]! * (bin === 1 ? 0 : 1) + hits * 2 + bins[bin + 1]! * (bin === bins.length - 2 ? 0 : 1)) / 4
  ));
}

function hexRgb(hex: string): Rgb {
  const value = /^#[0-9a-f]{6}$/iu.test(hex) ? Number.parseInt(hex.slice(1), 16) : 0x8e8e93;
  return [value >> 16, (value >> 8) & 255, value & 255];
}
