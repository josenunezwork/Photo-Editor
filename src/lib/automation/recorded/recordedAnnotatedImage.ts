/**
 * The one annotated image of a recording (draft ADR rec-automate, decision 13).
 *
 * When a picture is needed, the person's actions are drawn onto ONE copy of the
 * already-rendered photo instead of sending screen frames: crop to the union of
 * the worked regions + 10% margin (never under 35% of the photo's short edge),
 * downscale to long edge 512 px (768 only when the worked area is under 15% of
 * the photo and a 512 crop would put the smallest marked region under 24 px),
 * draw the overlays, encode JPEG q70 ≤ 60 KB (q60, q50, then `null` = text only).
 *
 * Everything runs on a CPU RGBA copy: the source raster is read, never written;
 * no canvas 2D (AGENTS.md rule 8); the JPEG encoder is the CPU `jpeg-js` encoder
 * the exporter already ships, loaded on first use. Overlays are 2 px with a 1 px
 * dark halo: selection/mask edge cyan dashed, brush stroke magenta polyline,
 * crop/canvas box yellow, moved-layer arrow white, text box green, plus a
 * numbered marker (5×7 digits) per step. The legend goes into the packet as text.
 */

import { sha256Bytes } from '@/lib/automation/core/digest';
import { RECORDED_DIGIT_HEIGHT, RECORDED_DIGIT_WIDTH, recordedDigitPixel } from './recordedDigitFont';
import type { RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedCanvasBoxV1 } from './recordedStepContext';

export const RECORDED_ANNOTATED_IMAGE_LIMITS = Object.freeze({
  longEdge: 512,
  largeLongEdge: 768,
  marginFraction: 0.1,
  minCropOfShortEdge: 0.35,
  smallWorkedArea: 0.15,
  minMarkedPx: 24,
  maxBytes: 60 * 1024,
  qualities: [70, 60, 50] as const,
  maxStrokePoints: 64,
  maxSourceEdge: 16_384,
});

/** An already-rendered sRGB 8-bit RGBA raster (the composited photo), read only. */
export interface RecordedRasterV1 {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** What a step touched, as canvas fractions (from the witness). */
export type RecordedTraceV1 =
  | Readonly<{ stepId: string; kind: 'selection'; box: RecordedCanvasBoxV1; mask?: Readonly<{ width: number; height: number; data: ArrayLike<number> }> }>
  | Readonly<{ stepId: string; kind: 'stroke'; box: RecordedCanvasBoxV1; points?: readonly (readonly [number, number])[] }>
  | Readonly<{ stepId: string; kind: 'crop'; box: RecordedCanvasBoxV1 }>
  | Readonly<{ stepId: string; kind: 'move'; from: RecordedCanvasBoxV1; to: RecordedCanvasBoxV1 }>
  | Readonly<{ stepId: string; kind: 'text'; box: RecordedCanvasBoxV1 }>
  | Readonly<{ stepId: string; kind: 'region'; box: RecordedCanvasBoxV1 }>;

export interface RecordedLegendEntryV1 {
  /** The marker number; the packet calls this step `s<marker>`. */
  readonly marker: number;
  readonly stepId: string;
  readonly kind: RecordedTraceV1['kind'];
  readonly box: RecordedCanvasBoxV1;
}

export interface RecordedAnnotatedPixelsV1 {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  /** The crop, as canvas fractions. */
  readonly crop: RecordedCanvasBoxV1;
  readonly legend: readonly RecordedLegendEntryV1[];
  readonly legendText: string;
}

export interface RecordedAnnotatedImageV1 {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly quality: number;
  /** sha256 of the annotated pixels (with their size): the dedupe key and the packet's `imageDigest`. */
  readonly pixelDigest: string;
  /** sha256 of `jpeg`: the packet's `imageBytesDigest`, checked by the turn before the bytes are sent. */
  readonly bytesDigest: string;
  readonly crop: RecordedCanvasBoxV1;
  readonly legend: readonly RecordedLegendEntryV1[];
  readonly legendText: string;
}

type Rgb = readonly [number, number, number];
const CYAN: Rgb = [0, 229, 255];
const MAGENTA: Rgb = [255, 0, 200];
const YELLOW: Rgb = [255, 221, 0];
const WHITE: Rgb = [255, 255, 255];
const GREEN: Rgb = [0, 230, 64];
const HALO: Rgb = [16, 16, 16];
const BLACK: Rgb = [0, 0, 0];

export const RECORDED_ANNOTATION_COLOUR_LEGEND_V1 =
  'cyan dashed = selection edge; magenta = brush stroke; yellow = crop or canvas box; white arrow = moved layer (old to new); green = text box; white numbered circle n = step sn';

const round3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function traceBoxes(trace: RecordedTraceV1): RecordedCanvasBoxV1[] {
  if (trace.kind === 'move') return [trace.from, trace.to];
  if (trace.kind === 'stroke' && trace.points && trace.points.length > 0) {
    const xs = trace.points.map((point) => point[0]);
    const ys = trace.points.map((point) => point[1]);
    return [trace.box, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }];
  }
  return [trace.box];
}

function union(boxes: readonly RecordedCanvasBoxV1[]): RecordedCanvasBoxV1 {
  return {
    x0: clamp(Math.min(...boxes.map((box) => Math.min(box.x0, box.x1))), 0, 1),
    y0: clamp(Math.min(...boxes.map((box) => Math.min(box.y0, box.y1))), 0, 1),
    x1: clamp(Math.max(...boxes.map((box) => Math.max(box.x0, box.x1))), 0, 1),
    y1: clamp(Math.max(...boxes.map((box) => Math.max(box.y0, box.y1))), 0, 1),
  };
}

interface PixelBox { x0: number; y0: number; x1: number; y1: number }

/** Grows one axis to at least `min` around its centre, kept inside [0, limit]. */
function grow(low: number, high: number, min: number, limit: number): [number, number] {
  const size = Math.min(limit, Math.max(high - low, min));
  const start = clamp((low + high) / 2 - size / 2, 0, limit - size);
  return [start, start + size];
}

/** Decision 13's crop: union + 10% margin, at least 35% of the short edge per side, inside the photo. */
export function recordedAnnotationCropV1(width: number, height: number, worked: RecordedCanvasBoxV1): PixelBox {
  const ux0 = worked.x0 * width, ux1 = worked.x1 * width, uy0 = worked.y0 * height, uy1 = worked.y1 * height;
  const mx = (ux1 - ux0) * RECORDED_ANNOTATED_IMAGE_LIMITS.marginFraction;
  const my = (uy1 - uy0) * RECORDED_ANNOTATED_IMAGE_LIMITS.marginFraction;
  const min = Math.min(width, height) * RECORDED_ANNOTATED_IMAGE_LIMITS.minCropOfShortEdge;
  const [x0, x1] = grow(Math.max(0, ux0 - mx), Math.min(width, ux1 + mx), min, width);
  const [y0, y1] = grow(Math.max(0, uy0 - my), Math.min(height, uy1 + my), min, height);
  return { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.max(Math.floor(x0) + 1, Math.ceil(x1)), y1: Math.max(Math.floor(y0) + 1, Math.ceil(y1)) };
}

/** Area-average downscale of a crop into a new buffer (never upscales). The source is only read. */
export function downscaleRecordedRasterV1(raster: RecordedRasterV1, crop: PixelBox, longEdge: number): { width: number; height: number; pixels: Uint8Array } {
  const cw = crop.x1 - crop.x0, ch = crop.y1 - crop.y0;
  const scale = Math.min(1, longEdge / Math.max(cw, ch));
  const width = Math.max(1, Math.round(cw * scale)), height = Math.max(1, Math.round(ch * scale));
  const out = new Uint8Array(width * height * 4);
  const src = raster.data;
  for (let oy = 0; oy < height; oy += 1) {
    const sy0 = crop.y0 + Math.floor((oy * ch) / height);
    const sy1 = Math.max(sy0 + 1, crop.y0 + Math.floor(((oy + 1) * ch) / height));
    for (let ox = 0; ox < width; ox += 1) {
      const sx0 = crop.x0 + Math.floor((ox * cw) / width);
      const sx1 = Math.max(sx0 + 1, crop.x0 + Math.floor(((ox + 1) * cw) / width));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        let index = (sy * raster.width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx += 1, index += 4) {
          r += src[index]!; g += src[index + 1]!; b += src[index + 2]!; n += 1;
        }
      }
      const at = (oy * width + ox) * 4;
      out[at] = Math.round(r / n); out[at + 1] = Math.round(g / n); out[at + 2] = Math.round(b / n); out[at + 3] = 255;
    }
  }
  return { width, height, pixels: out };
}

// --- CPU drawing on the copy ------------------------------------------------------------------------

class Painter {
  constructor(readonly width: number, readonly height: number, readonly pixels: Uint8Array) {}

  dot(x: number, y: number, size: number, colour: Rgb): void {
    const half = size / 2;
    const x0 = Math.max(0, Math.round(x - half)), x1 = Math.min(this.width, Math.round(x + half));
    const y0 = Math.max(0, Math.round(y - half)), y1 = Math.min(this.height, Math.round(y + half));
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        const at = (py * this.width + px) * 4;
        this.pixels[at] = colour[0]; this.pixels[at + 1] = colour[1]; this.pixels[at + 2] = colour[2];
      }
    }
  }

  /** A 2 px line with a 1 px dark halo; `dash` skips every other `dash`-px run. */
  line(x0: number, y0: number, x1: number, y1: number, colour: Rgb, dash = 0, offset = 0): number {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(length * 2));
    for (const [size, fill] of [[4, HALO], [2, colour]] as const) {
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        if (dash > 0 && Math.floor((offset + t * length) / dash) % 2 === 1) continue;
        this.dot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, size, fill);
      }
    }
    return offset + length;
  }

  rect(box: PixelBox, colour: Rgb, dash = 0): void {
    let offset = 0;
    offset = this.line(box.x0, box.y0, box.x1, box.y0, colour, dash, offset);
    offset = this.line(box.x1, box.y0, box.x1, box.y1, colour, dash, offset);
    offset = this.line(box.x1, box.y1, box.x0, box.y1, colour, dash, offset);
    this.line(box.x0, box.y1, box.x0, box.y0, colour, dash, offset);
  }

  arrow(x0: number, y0: number, x1: number, y1: number, colour: Rgb): void {
    this.line(x0, y0, x1, y1, colour);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    for (const turn of [Math.PI * 0.8, -Math.PI * 0.8]) {
      this.line(x1, y1, x1 + Math.cos(angle + turn) * 10, y1 + Math.sin(angle + turn) * 10, colour);
    }
  }

  /** A filled white circle with a dark ring and the number in 5×7 digits at 2× scale. */
  marker(cx: number, cy: number, value: number): void {
    const digits = String(value).split('').map(Number);
    const scale = 2;
    const textWidth = digits.length * (RECORDED_DIGIT_WIDTH + 1) * scale - scale;
    const radius = Math.max(10, textWidth / 2 + 4);
    const x = clamp(cx, radius + 1, this.width - radius - 1), y = clamp(cy, radius + 1, this.height - radius - 1);
    for (let py = Math.floor(y - radius - 1); py <= Math.ceil(y + radius + 1); py += 1) {
      for (let px = Math.floor(x - radius - 1); px <= Math.ceil(x + radius + 1); px += 1) {
        const distance = Math.hypot(px + 0.5 - x, py + 0.5 - y);
        if (distance <= radius - 1) this.dot(px + 0.5, py + 0.5, 1, WHITE);
        else if (distance <= radius + 1) this.dot(px + 0.5, py + 0.5, 1, HALO);
      }
    }
    const left = Math.round(x - textWidth / 2), top = Math.round(y - (RECORDED_DIGIT_HEIGHT * scale) / 2);
    digits.forEach((digit, index) => {
      for (let row = 0; row < RECORDED_DIGIT_HEIGHT; row += 1) {
        for (let column = 0; column < RECORDED_DIGIT_WIDTH; column += 1) {
          if (!recordedDigitPixel(digit, column, row)) continue;
          const gx = left + (index * (RECORDED_DIGIT_WIDTH + 1) + column) * scale, gy = top + row * scale;
          this.dot(gx + scale / 2, gy + scale / 2, scale, BLACK);
        }
      }
    });
  }
}

function maskEdge(painter: Painter, mask: NonNullable<Extract<RecordedTraceV1, { kind: 'selection' }>['mask']>, toCanvas: (ox: number, oy: number) => [number, number]): void {
  const at = (ox: number, oy: number): boolean => {
    const [fx, fy] = toCanvas(ox + 0.5, oy + 0.5);
    if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) return false;
    return (mask.data[Math.floor(fy * mask.height) * mask.width + Math.floor(fx * mask.width)] ?? 0) > 0;
  };
  const edges: [number, number][] = [];
  for (let oy = 0; oy < painter.height; oy += 1) {
    for (let ox = 0; ox < painter.width; ox += 1) {
      const inside = at(ox, oy);
      if (inside !== at(ox + 1, oy) || inside !== at(ox, oy + 1)) edges.push([ox, oy]);
    }
  }
  const dashed = edges.filter(([ox, oy]) => ((ox + oy) >> 3) % 2 === 0);
  for (const [size, colour] of [[4, HALO], [2, CYAN]] as const) {
    for (const [ox, oy] of dashed) painter.dot(ox + 0.5, oy + 0.5, size, colour);
  }
}

function legendLine(entry: RecordedLegendEntryV1): string {
  const box = [entry.box.x0, entry.box.y0, entry.box.x1, entry.box.y1].map(round3).join(',');
  return `${entry.marker}=s${entry.marker} ${entry.kind} [${box}]`;
}

/**
 * Crops, downscales and draws the overlays on a new buffer. Null when no trace names a step in `steps`.
 * Marker n is the n-th step of `steps`, the packet's `sn`.
 */
export function annotateRecordedRasterV1(
  raster: RecordedRasterV1,
  steps: readonly RecordedStepV1[],
  traces: readonly RecordedTraceV1[],
): RecordedAnnotatedPixelsV1 | null {
  const { width: W, height: H } = raster;
  if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W < 1 || H < 1
    || W > RECORDED_ANNOTATED_IMAGE_LIMITS.maxSourceEdge || H > RECORDED_ANNOTATED_IMAGE_LIMITS.maxSourceEdge
    || raster.data.length !== W * H * 4) return null;
  const markerOf = new Map(steps.map((step, index) => [step.id, index + 1]));
  const kept = traces.filter((trace) => markerOf.has(trace.stepId));
  if (kept.length === 0) return null;

  const worked = union(kept.flatMap(traceBoxes));
  const crop = recordedAnnotationCropV1(W, H, worked);
  const cw = crop.x1 - crop.x0, ch = crop.y1 - crop.y0;
  const workedArea = (worked.x1 - worked.x0) * (worked.y1 - worked.y0);
  const smallest = Math.min(...kept.flatMap(traceBoxes).map((box) => Math.min(Math.abs(box.x1 - box.x0) * W, Math.abs(box.y1 - box.y0) * H)));
  const scale512 = Math.min(1, RECORDED_ANNOTATED_IMAGE_LIMITS.longEdge / Math.max(cw, ch));
  const longEdge = workedArea < RECORDED_ANNOTATED_IMAGE_LIMITS.smallWorkedArea && smallest * scale512 < RECORDED_ANNOTATED_IMAGE_LIMITS.minMarkedPx
    ? RECORDED_ANNOTATED_IMAGE_LIMITS.largeLongEdge
    : RECORDED_ANNOTATED_IMAGE_LIMITS.longEdge;
  const { width, height, pixels } = downscaleRecordedRasterV1(raster, crop, longEdge);
  const painter = new Painter(width, height, pixels);
  const sx = width / cw, sy = height / ch;
  const px = (fx: number): number => (fx * W - crop.x0) * sx;
  const py = (fy: number): number => (fy * H - crop.y0) * sy;
  const pbox = (box: RecordedCanvasBoxV1): PixelBox => ({ x0: px(box.x0), y0: py(box.y0), x1: px(box.x1), y1: py(box.y1) });
  const toCanvas = (ox: number, oy: number): [number, number] => [(ox / sx + crop.x0) / W, (oy / sy + crop.y0) / H];

  for (const trace of kept) {
    switch (trace.kind) {
      case 'selection':
        if (trace.mask && trace.mask.width > 0 && trace.mask.height > 0 && trace.mask.data.length === trace.mask.width * trace.mask.height) maskEdge(painter, trace.mask, toCanvas);
        else painter.rect(pbox(trace.box), CYAN, 6);
        break;
      case 'stroke': {
        const points = trace.points ?? [];
        if (points.length >= 2) {
          const stride = Math.ceil(points.length / RECORDED_ANNOTATED_IMAGE_LIMITS.maxStrokePoints);
          const sampled = points.filter((_, index) => index % stride === 0 || index === points.length - 1);
          for (let i = 1; i < sampled.length; i += 1) painter.line(px(sampled[i - 1]![0]), py(sampled[i - 1]![1]), px(sampled[i]![0]), py(sampled[i]![1]), MAGENTA);
        } else {
          painter.rect(pbox(trace.box), MAGENTA);
        }
        break;
      }
      case 'crop': painter.rect(pbox(trace.box), YELLOW); break;
      case 'text': painter.rect(pbox(trace.box), GREEN); break;
      case 'move':
        painter.arrow(px((trace.from.x0 + trace.from.x1) / 2), py((trace.from.y0 + trace.from.y1) / 2), px((trace.to.x0 + trace.to.x1) / 2), py((trace.to.y0 + trace.to.y1) / 2), WHITE);
        break;
      case 'region': break;
    }
  }

  const legend: RecordedLegendEntryV1[] = [];
  for (const trace of kept) {
    const marker = markerOf.get(trace.stepId)!;
    if (legend.some((entry) => entry.marker === marker)) continue;
    const box = trace.kind === 'move' ? trace.to : trace.box;
    legend.push({ marker, stepId: trace.stepId, kind: trace.kind, box: { x0: round3(box.x0), y0: round3(box.y0), x1: round3(box.x1), y1: round3(box.y1) } });
  }
  legend.sort((a, b) => a.marker - b.marker);
  for (const entry of legend) painter.marker(px(Math.min(entry.box.x0, entry.box.x1)), py(Math.min(entry.box.y0, entry.box.y1)), entry.marker);

  const cropBox = { x0: round3(crop.x0 / W), y0: round3(crop.y0 / H), x1: round3(crop.x1 / W), y1: round3(crop.y1 / H) };
  const legendText = [
    `picture: [${[cropBox.x0, cropBox.y0, cropBox.x1, cropBox.y1].join(',')}] of the canvas, ${width} by ${height} px`,
    RECORDED_ANNOTATION_COLOUR_LEGEND_V1,
    `markers: ${legend.map(legendLine).join('; ')}`,
  ].join('. ');
  return { width, height, pixels, crop: cropBox, legend, legendText };
}

export type RecordedJpegEncoderV1 = (image: { width: number; height: number; data: Uint8Array }, quality: number) => { data: Uint8Array };

async function cpuJpegEncoder(): Promise<RecordedJpegEncoderV1> {
  const { default: encode } = await import('jpeg-js/lib/encoder.js');
  return encode;
}

/** sha256 over the size (8 bytes, big-endian) and the RGBA pixels. */
export function recordedPixelDigestV1(width: number, height: number, pixels: Uint8Array | Uint8ClampedArray): Promise<string> {
  const bytes = new Uint8Array(8 + pixels.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  bytes.set(pixels, 8);
  return sha256Bytes(bytes);
}

/**
 * The one image of decision 13, or null (text only) when nothing is marked or even q50 exceeds 60 KB.
 * `encoder` is for tests and measurement; the app uses the CPU `jpeg-js` encoder.
 */
export async function renderRecordedAnnotatedImageV1(
  raster: RecordedRasterV1,
  steps: readonly RecordedStepV1[],
  traces: readonly RecordedTraceV1[],
  options: Readonly<{ encoder?: RecordedJpegEncoderV1; maxBytes?: number }> = {},
): Promise<RecordedAnnotatedImageV1 | null> {
  const annotated = annotateRecordedRasterV1(raster, steps, traces);
  if (!annotated) return null;
  const encode = options.encoder ?? await cpuJpegEncoder();
  const maxBytes = Math.min(options.maxBytes ?? RECORDED_ANNOTATED_IMAGE_LIMITS.maxBytes, RECORDED_ANNOTATED_IMAGE_LIMITS.maxBytes);
  for (const quality of RECORDED_ANNOTATED_IMAGE_LIMITS.qualities) {
    const { data } = encode({ width: annotated.width, height: annotated.height, data: annotated.pixels }, quality);
    if (data.length > maxBytes) continue;
    const jpeg = Uint8Array.from(data);
    return Object.freeze({
      jpeg,
      bytesDigest: await sha256Bytes(jpeg),
      width: annotated.width,
      height: annotated.height,
      quality,
      pixelDigest: await recordedPixelDigestV1(annotated.width, annotated.height, annotated.pixels),
      crop: annotated.crop,
      legend: annotated.legend,
      legendText: annotated.legendText,
    });
  }
  return null;
}
