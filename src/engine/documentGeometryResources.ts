import {
  normalizeAgentDocumentGeometryResourceBundle,
  normalizeAgentDocumentGeometryResourcePlan,
  type AgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourcePlanEntry,
} from './agentDocumentGeometryResources';
import {
  checkedRawTextureSnapshotByteLength,
  validateRawSnapshotByteLimit,
  type RawTextureSnapshot,
} from './gl/rawTextureSnapshot';
import { resampleWeights } from '@/lib/export/resampleWeights';
import type { CropOperation, DocumentGeometryOperation, DocumentGeometryPlan, DocumentGeometryResourceEntry } from '@/lib/document/documentGeometry';

/**
 * UI-neutral resource work for a manually initiated whole-document geometry
 * command. It deliberately reuses the checked ResourceManager bundle shape:
 * this module chooses no authority and never talks to a live renderer.
 */
export interface DocumentGeometryResourceWork {
  readonly beforePlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  readonly afterPlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  readonly operation: DocumentGeometryOperation;
  /** For the moved masks that a crop or a canvas resize cuts, by layer: the crop that cuts them instead of `operation`. */
  readonly movedMaskCrops?: ReadonlyMap<string, CropOperation>;
}

export type InvertibleDocumentGeometryOperation = Extract<
  DocumentGeometryOperation,
  { readonly kind: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw' | 'rotate-180' }
>;

/** Pure pixel permutations invert without checkpoints; resampling and canvas clipping cannot. */
export function inverseDocumentGeometryOperation(
  operation: DocumentGeometryOperation,
): InvertibleDocumentGeometryOperation | null {
  switch (operation.kind) {
    case 'flip-horizontal': return Object.freeze({ kind: 'flip-horizontal' });
    case 'flip-vertical': return Object.freeze({ kind: 'flip-vertical' });
    case 'rotate-90-cw': return Object.freeze({ kind: 'rotate-90-ccw' });
    case 'rotate-90-ccw': return Object.freeze({ kind: 'rotate-90-cw' });
    case 'rotate-180': return Object.freeze({ kind: 'rotate-180' });
    case 'scale-image':
    case 'crop':
    case 'resize-canvas':
      return null;
  }
}

export function inverseDocumentGeometryResourceWork(
  work: DocumentGeometryResourceWork,
): DocumentGeometryResourceWork | null {
  const inverse = inverseDocumentGeometryOperation(work.operation);
  if (!inverse) return null;
  return Object.freeze({
    beforePlan: work.afterPlan,
    afterPlan: work.beforePlan,
    operation: inverse,
  });
}

export function sliceDocumentGeometryResourceWork(
  work: DocumentGeometryResourceWork,
  start: number,
  end: number,
): DocumentGeometryResourceWork {
  return Object.freeze({
    beforePlan: work.beforePlan.slice(start, end),
    afterPlan: work.afterPlan.slice(start, end),
    operation: work.operation,
    movedMaskCrops: work.movedMaskCrops,
  });
}

export interface DocumentGeometryResourceByteAccounting {
  /** Both history checkpoints retained by one reversible command. */
  readonly retainedCpuBytes: number;
  /** Additional peak over the current document/session's already-live resources. */
  readonly incrementalPeakBytes: number;
  /** Existing live textures which stay resident until the checked swap completes. */
  readonly predecessorGpuBytes: number;
  /** New GPU textures allocated by the checked staged restore. */
  readonly stagedGpuBytes: number;
  /** Largest one-component raw readback held during ResourceManager staged verification. */
  readonly verificationReadbackBytes: number;
  /** Full affected-resource working set, useful for diagnostics but not session addition. */
  readonly affectedResourcePeakBytes: number;
}

export type DocumentGeometryResourcePrecision = 'float16' | 'uint8';

type ResourceSnapshotEntry = AgentDocumentGeometryResourceBundle['entries'][number];

function resourcePlanEntry(entry: DocumentGeometryResourceEntry, phase: 'before' | 'after'): AgentDocumentGeometryResourcePlanEntry | null {
  const source = entry.source;
  const mask = entry.mask;
  if (!source && !mask) return null;
  const sourceSize = source?.[phase === 'before' ? 'from' : 'to'];
  const maskSize = mask?.[phase === 'before' ? 'from' : 'to'];
  const size = sourceSize ?? maskSize;
  if (!size || (sourceSize && maskSize && (sourceSize.w !== maskSize.w || sourceSize.h !== maskSize.h))) {
    throw new Error('Document geometry resource components must share one texture shape.');
  }
  return { layerId: entry.layerId, source: source !== null, mask: mask !== null, width: size.w, height: size.h };
}

/** Maps only the resource entries that a document plan says will change. */
export function planDocumentGeometryResources(plan: DocumentGeometryPlan): DocumentGeometryResourceWork {
  const beforePlan = plan.resourceEntries.flatMap((entry) => {
    const mapped = resourcePlanEntry(entry, 'before');
    return mapped ? [mapped] : [];
  });
  const afterPlan = plan.resourceEntries.flatMap((entry) => {
    const mapped = resourcePlanEntry(entry, 'after');
    return mapped ? [mapped] : [];
  });
  if (beforePlan.length !== afterPlan.length || beforePlan.some((entry, index) => entry.layerId !== afterPlan[index]?.layerId
    || entry.source !== afterPlan[index]?.source || entry.mask !== afterPlan[index]?.mask)) {
    throw new Error('Document geometry resource membership must remain stable.');
  }
  return Object.freeze({
    beforePlan: normalizeAgentDocumentGeometryResourcePlan(beforePlan),
    afterPlan: normalizeAgentDocumentGeometryResourcePlan(afterPlan),
    operation: plan.operation,
    movedMaskCrops: new Map(plan.resourceEntries.flatMap(entry => entry.movedMaskCrop ? [[entry.layerId, entry.movedMaskCrop] as const] : [])),
  });
}

function copyMetadata(snapshot: RawTextureSnapshot, width: number, height: number, data: Float32Array | Uint8Array): RawTextureSnapshot {
  if (snapshot.storage === 'rgba16f-float32') {
    if (!(data instanceof Float32Array)) throw new Error('Float geometry resource output must use Float32Array.');
    return { ...snapshot, width, height, data };
  }
  if (snapshot.storage !== 'rgba8' || !(data instanceof Uint8Array)) throw new Error('Geometry resource output storage is unsupported.');
  return { ...snapshot, width, height, data };
}

function outputData(snapshot: RawTextureSnapshot, width: number, height: number): Float32Array | Uint8Array {
  const values = width * height * 4;
  if (!Number.isSafeInteger(values)) throw new Error('Document geometry resource dimensions are unsafe.');
  return snapshot.storage === 'rgba16f-float32' ? new Float32Array(values) : new Uint8Array(values);
}

function rgbaData(snapshot: RawTextureSnapshot): Float32Array | Uint8Array {
  if (snapshot.storage === 'rgba16f-float32' || snapshot.storage === 'rgba8') return snapshot.data;
  throw new Error('Document geometry resource snapshots must use RGBA storage.');
}

function copyPixel(source: Float32Array | Uint8Array, sourceWidth: number, sourceX: number, sourceY: number, target: Float32Array | Uint8Array, targetWidth: number, targetX: number, targetY: number): void {
  const from = (sourceY * sourceWidth + sourceX) * 4;
  const to = (targetY * targetWidth + targetX) * 4;
  target[to] = source[from] ?? 0;
  target[to + 1] = source[from + 1] ?? 0;
  target[to + 2] = source[from + 2] ?? 0;
  target[to + 3] = source[from + 3] ?? 0;
}

const HALF_BITS_BUFFER = new ArrayBuffer(4);
const HALF_BITS_FLOAT = new Float32Array(HALF_BITS_BUFFER);
const HALF_BITS_UINT = new Uint32Array(HALF_BITS_BUFFER);

function roundShiftRightToEven(value: number, shift: number): number {
  const truncated = value >>> shift;
  const remainder = value & ((1 << shift) - 1);
  const halfway = 1 << (shift - 1);
  return truncated + Number(remainder > halfway || (remainder === halfway && (truncated & 1) === 1));
}

export function float32ToHalfBits(value: number): number {
  HALF_BITS_FLOAT[0] = Math.fround(value);
  const bits = HALF_BITS_UINT[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  const mantissa = bits & 0x7f_ffff;
  if (exponent === 0xff) return sign | (mantissa === 0 ? 0x7c00 : 0x7e00);
  const unbiasedExponent = exponent - 127;
  if (unbiasedExponent > 15) return sign | 0x7c00;
  if (unbiasedExponent < -25) return sign;
  if (unbiasedExponent < -14) {
    return sign | roundShiftRightToEven(mantissa | 0x80_0000, -unbiasedExponent - 1);
  }
  let halfExponent = unbiasedExponent + 15;
  const roundedMantissa = roundShiftRightToEven(mantissa, 13);
  if (roundedMantissa === 0x400) halfExponent += 1;
  if (halfExponent >= 0x1f) return sign | 0x7c00;
  return sign | (halfExponent << 10) | (roundedMantissa & 0x3ff);
}

function halfBitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return mantissa === 0 ? (sign < 0 ? -0 : 0) : sign * mantissa * 2 ** -24;
  if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/** Exact float32 → binary16 RNE → float32 storage round-trip for RGBA16F candidates. */
export function quantizeDocumentGeometryHalf(value: number): number {
  return halfBitsToFloat32(float32ToHalfBits(value));
}

function sample(snapshot: RawTextureSnapshot, x: number, y: number, channel: number): number {
  const clampedX = Math.max(0, Math.min(snapshot.width - 1, x));
  const clampedY = Math.max(0, Math.min(snapshot.height - 1, y));
  return snapshot.data[(clampedY * snapshot.width + clampedX) * 4 + channel] ?? 0;
}

function writeSample(target: Float32Array | Uint8Array, index: number, value: number, float: boolean): void {
  target[index] = float ? quantizeDocumentGeometryHalf(value) : Math.max(0, Math.min(255, Math.round(value)));
}

/**
 * Resizes as the export does: Lanczos over every source pixel when shrinking, with ringing held to the range under
 * the pixel, and interpolation when enlarging. Photo colour counts by its alpha, so a cut-out edge takes nothing from
 * the hidden colour beyond it; a mask's channels are filtered as they are. `gl/separableResample.ts` is the GPU twin.
 */
function resampleSnapshot(snapshot: RawTextureSnapshot, width: number, height: number, frame: SnapshotFrame): RawTextureSnapshot {
  const output = outputData(snapshot, width, height);
  const float = output instanceof Float32Array;
  const coverage = snapshot.role !== 'resource-mask';
  const unit = float ? 1 : 255;
  const columns = resampleWeights(frame.width, width), rows = resampleWeights(frame.height, height);
  const limitRows = height < frame.height, limitColumns = width < frame.width;
  const row = new Float64Array(frame.width * 4);
  const low = new Float64Array(row.length), high = new Float64Array(row.length);
  const lowColour = new Float64Array(row.length), highColour = new Float64Array(row.length);
  const value = new Float64Array(4), min = new Float64Array(4), max = new Float64Array(4);
  const minColour = new Float64Array(3), maxColour = new Float64Array(3);
  const clamp = (sample: number, from: number, to: number) => Math.min(to, Math.max(from, sample));
  for (let y = 0; y < height; y += 1) {
    const vertical = rows[y]!;
    row.fill(0);
    if (limitRows) { low.fill(Infinity); high.fill(-Infinity); lowColour.fill(Infinity); highColour.fill(-Infinity); }
    for (let k = 0; k < vertical.values.length; k += 1) {
      const sourceY = vertical.start + k, weight = vertical.values[k]!;
      const core = limitRows && sourceY >= vertical.coreStart && sourceY < vertical.coreEnd;
      let at = ((frame.y + sourceY) * snapshot.width + frame.x) * 4;
      for (let p = 0; p < row.length; p += 4, at += 4) {
        const alpha = snapshot.data[at + 3]!;
        const scale = coverage ? alpha / unit : 1;
        for (let channel = 0; channel < 4; channel += 1) {
          const raw = snapshot.data[at + channel]!;
          const part = channel < 3 ? raw * scale : raw;
          row[p + channel]! += part * weight;
          if (!core) continue;
          if (part < low[p + channel]!) low[p + channel] = part;
          if (part > high[p + channel]!) high[p + channel] = part;
          if (channel < 3 && alpha > 0) {
            if (raw < lowColour[p + channel]!) lowColour[p + channel] = raw;
            if (raw > highColour[p + channel]!) highColour[p + channel] = raw;
          }
        }
      }
    }
    if (limitRows) for (let p = 0; p < row.length; p += 4) {
      for (let channel = 3; channel >= 0; channel -= 1) row[p + channel] = clamp(row[p + channel]!, low[p + channel]!, high[p + channel]!);
      const alpha = row[p + 3]! / unit;
      if (coverage && alpha > 0) for (let channel = 0; channel < 3; channel += 1) {
        row[p + channel] = clamp(row[p + channel]!, lowColour[p + channel]! * alpha, highColour[p + channel]! * alpha);
      }
    }
    for (let x = 0; x < width; x += 1) {
      const horizontal = columns[x]!;
      value.fill(0); min.fill(Infinity); max.fill(-Infinity); minColour.fill(Infinity); maxColour.fill(-Infinity);
      for (let k = 0; k < horizontal.values.length; k += 1) {
        const sourceX = horizontal.start + k, weight = horizontal.values[k]!, at = sourceX * 4;
        const core = limitColumns && sourceX >= horizontal.coreStart && sourceX < horizontal.coreEnd;
        const alpha = row[at + 3]! / unit;
        for (let channel = 0; channel < 4; channel += 1) {
          const part = row[at + channel]!;
          value[channel]! += part * weight;
          if (!core) continue;
          if (part < min[channel]!) min[channel] = part;
          if (part > max[channel]!) max[channel] = part;
          if (coverage && channel < 3 && alpha > 0) {
            minColour[channel] = Math.min(minColour[channel]!, part / alpha);
            maxColour[channel] = Math.max(maxColour[channel]!, part / alpha);
          }
        }
      }
      if (limitColumns) for (let channel = 0; channel < 4; channel += 1) value[channel] = clamp(value[channel]!, min[channel]!, max[channel]!);
      const at = (y * width + x) * 4;
      if (coverage) {
        const alpha = value[3]! / unit;
        const hidden = ((frame.y + Math.floor((y + .5) * frame.height / height)) * snapshot.width + frame.x + Math.floor((x + .5) * frame.width / width)) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          // A clear pixel keeps the colour beneath it for tools that bring it back.
          if (!(alpha > 0)) value[channel] = snapshot.data[hidden + channel]!;
          else {
            value[channel]! /= alpha;
            if (limitColumns) value[channel] = clamp(value[channel]!, minColour[channel]!, maxColour[channel]!);
          }
        }
      }
      for (let channel = 0; channel < 4; channel += 1) writeSample(output, at + channel, value[channel]!, float);
    }
  }
  return copyMetadata(snapshot, width, height, output);
}

interface SnapshotFrame { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

function scaleSnapshot(snapshot: RawTextureSnapshot, width: number, height: number, sampling: 'bilinear' | 'nearest',
  frame: SnapshotFrame = { x: 0, y: 0, width: snapshot.width, height: snapshot.height }): RawTextureSnapshot {
  if (sampling !== 'nearest') return resampleSnapshot(snapshot, width, height, frame);
  const output = outputData(snapshot, width, height);
  const float = output instanceof Float32Array;
  for (let y = 0; y < height; y += 1) {
    const nearestY = frame.y + Math.floor(Math.max(0, Math.min(frame.height - 1, (y + .5) * frame.height / height - .5)) + .5);
    for (let x = 0; x < width; x += 1) {
      const nearestX = frame.x + Math.floor(Math.max(0, Math.min(frame.width - 1, (x + .5) * frame.width / width - .5)) + .5);
      for (let channel = 0; channel < 4; channel += 1) writeSample(output, (y * width + x) * 4 + channel, sample(snapshot, nearestX, nearestY, channel), float);
    }
  }
  return copyMetadata(snapshot, width, height, output);
}

/** Whether a crop reads between pixels or past the edges, which a copy or a scaled copy of whole pixels cannot do. */
export function cropResamples(crop: CropOperation, before: { readonly width: number; readonly height: number }): boolean {
  const scaled = crop.outputSquarePixels !== undefined && crop.outputSquarePixels !== crop.width;
  return Boolean(crop.angle) || !Number.isInteger(crop.x) || !Number.isInteger(crop.y)
    || scaled && (crop.x < 0 || crop.y < 0 || crop.x + crop.width > before.width || crop.y + crop.height > before.height);
}

/** Turns the snapshot about its middle and crops it. Between pixels and outside the old edges it reads as a photo layer's own mask does when drawn. */
function turnedCropSnapshot(snapshot: RawTextureSnapshot, width: number, height: number, crop: CropOperation): RawTextureSnapshot {
  const output = outputData(snapshot, width, height);
  const float = output instanceof Float32Array;
  const cosine = Math.cos(crop.angle ?? 0), sine = Math.sin(crop.angle ?? 0);
  const centerX = snapshot.width / 2, centerY = snapshot.height / 2;
  for (let y = 0; y < height; y += 1) {
    const fromCenterY = (height - y - .5) * crop.height / height + crop.y - centerY;
    for (let x = 0; x < width; x += 1) {
      const fromCenterX = (x + .5) * crop.width / width + crop.x - centerX;
      const sourceX = centerX + cosine * fromCenterX + sine * fromCenterY;
      const sourceY = centerY - sine * fromCenterX + cosine * fromCenterY;
      if (sourceX < 0 || sourceY < 0 || sourceX >= snapshot.width || sourceY >= snapshot.height) continue;
      const left = Math.floor(sourceX - .5), bottom = Math.floor(snapshot.height - sourceY - .5);
      const tx = sourceX - .5 - left, ty = snapshot.height - sourceY - .5 - bottom;
      for (let channel = 0; channel < 4; channel += 1) {
        const low = sample(snapshot, left, bottom, channel) * (1 - tx) + sample(snapshot, left + 1, bottom, channel) * tx;
        const high = sample(snapshot, left, bottom + 1, channel) * (1 - tx) + sample(snapshot, left + 1, bottom + 1, channel) * tx;
        writeSample(output, (y * width + x) * 4 + channel, low * (1 - ty) + high * ty, float);
      }
    }
  }
  return copyMetadata(snapshot, width, height, output);
}

function translatedSnapshot(snapshot: RawTextureSnapshot, width: number, height: number, offsetX: number, offsetY: number): RawTextureSnapshot {
  const output = outputData(snapshot, width, height);
  const source = rgbaData(snapshot);
  for (let y = 0; y < height; y += 1) {
    // Resource snapshots start at WebGL's lower-left. Geometry offsets use
    // document top-left coordinates, so translate the destination row first.
    const sourceY = snapshot.height - height + y + offsetY;
    if (sourceY < 0 || sourceY >= snapshot.height) continue;
    for (let x = 0; x < width; x += 1) {
      const sourceX = x - offsetX;
      if (sourceX >= 0 && sourceX < snapshot.width) copyPixel(source, snapshot.width, sourceX, sourceY, output, width, x, y);
    }
  }
  return copyMetadata(snapshot, width, height, output);
}

function permutedSnapshot(snapshot: RawTextureSnapshot, kind: Extract<DocumentGeometryOperation, { readonly kind: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw' | 'rotate-180' }>['kind']): RawTextureSnapshot {
  const rotated = kind === 'rotate-90-cw' || kind === 'rotate-90-ccw';
  const width = rotated ? snapshot.height : snapshot.width;
  const height = rotated ? snapshot.width : snapshot.height;
  const output = outputData(snapshot, width, height);
  const source = rgbaData(snapshot);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = kind === 'rotate-180' ? snapshot.width - 1 - x : kind === 'flip-horizontal' ? snapshot.width - 1 - x
        : kind === 'flip-vertical' ? x
          : kind === 'rotate-90-cw' ? snapshot.width - 1 - y : y;
      const sourceY = kind === 'rotate-180' ? snapshot.height - 1 - y : kind === 'flip-horizontal' ? y
        : kind === 'flip-vertical' ? snapshot.height - 1 - y
          : kind === 'rotate-90-cw' ? x : snapshot.height - 1 - x;
      copyPixel(source, snapshot.width, sourceX, sourceY, output, width, x, y);
    }
  }
  return copyMetadata(snapshot, width, height, output);
}

function resizeOffset(operation: Extract<DocumentGeometryOperation, { readonly kind: 'resize-canvas' }>, beforeWidth: number, beforeHeight: number): { x: number; y: number } {
  const factors: Record<typeof operation.anchor, readonly [number, number]> = {
    'top-left': [0, 0], top: [.5, 0], 'top-right': [1, 0], left: [0, .5], center: [.5, .5], right: [1, .5],
    'bottom-left': [0, 1], bottom: [.5, 1], 'bottom-right': [1, 1],
  };
  const factor = factors[operation.anchor];
  return { x: Math.round((operation.width - beforeWidth) * factor[0]), y: Math.round((operation.height - beforeHeight) * factor[1]) };
}

function transformSnapshot(snapshot: RawTextureSnapshot, operation: DocumentGeometryOperation, width: number, height: number): RawTextureSnapshot {
  if (operation.kind === 'scale-image') return scaleSnapshot(snapshot, width, height, operation.sampling ?? 'bilinear');
  if (operation.kind === 'crop') {
    if (cropResamples(operation, snapshot)) return turnedCropSnapshot(snapshot, width, height, operation);
    if (operation.outputSquarePixels === undefined || operation.outputSquarePixels === operation.width) {
      return translatedSnapshot(snapshot, width, height, -operation.x, -operation.y);
    }
    return scaleSnapshot(snapshot, width, height, 'bilinear', {
      x: operation.x, y: snapshot.height - operation.y - operation.height, width: operation.width, height: operation.height,
    });
  }
  if (operation.kind === 'resize-canvas') {
    const offset = resizeOffset(operation, snapshot.width, snapshot.height);
    return translatedSnapshot(snapshot, width, height, offset.x, offset.y);
  }
  return permutedSnapshot(snapshot, operation.kind);
}

function transformedEntry(
  entry: ResourceSnapshotEntry,
  operation: DocumentGeometryOperation,
  maskOperation: DocumentGeometryOperation,
  after: AgentDocumentGeometryResourcePlanEntry,
  transform: (snapshot: RawTextureSnapshot, operation: DocumentGeometryOperation, width: number, height: number) => RawTextureSnapshot,
): ResourceSnapshotEntry {
  let source: RawTextureSnapshot | null = null;
  let mask: RawTextureSnapshot | null = null;
  try {
    source = entry.source ? transform(entry.source, operation, after.width, after.height) : null;
    mask = entry.mask ? transform(entry.mask, maskOperation, after.width, after.height) : null;
    return Object.freeze({ layerId: entry.layerId, source, mask });
  } catch (error) {
    source?.data.fill(0);
    mask?.data.fill(0);
    throw error;
  }
}

/**
 * Builds all CPU candidate snapshots before the host asks ResourceManager to
 * stage and atomically swap any live texture pointer.
 */
export function transformDocumentGeometryResourceBundle(
  work: DocumentGeometryResourceWork,
  beforeInput: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  const limit = validateRawSnapshotByteLimit(maxBytes);
  const before = normalizeAgentDocumentGeometryResourceBundle(work.beforePlan, beforeInput, limit);
  const expectedAfterBytes = before.entries.reduce((total, entry, index) => {
    const target = work.afterPlan[index]!;
    const sourceBytes = entry.source
      ? checkedRawTextureSnapshotByteLength(target.width, target.height, entry.source.storage, limit)
      : 0;
    const maskBytes = entry.mask
      ? checkedRawTextureSnapshotByteLength(target.width, target.height, entry.mask.storage, limit)
      : 0;
    const next = total + sourceBytes + maskBytes;
    if (!Number.isSafeInteger(next) || next > limit) throw new Error('Document geometry candidate bundle exceeds its byte limit.');
    return next;
  }, 0);
  const entries: ResourceSnapshotEntry[] = [];
  try {
    for (let index = 0; index < before.entries.length; index += 1) {
      entries.push(transformedEntry(before.entries[index]!, work.operation, work.movedMaskCrops?.get(before.entries[index]!.layerId) ?? work.operation, work.afterPlan[index]!, transformSnapshot));
    }
    return normalizeAgentDocumentGeometryResourceBundle(work.afterPlan, { entries, byteLength: expectedAfterBytes }, limit);
  } catch (error) {
    for (const entry of entries) { entry.source?.data.fill(0); entry.mask?.data.fill(0); }
    throw error;
  }
}

function checkedBytes(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(label + ' is unsafe.');
  return value;
}

function estimatedPlanBytes(plan: readonly AgentDocumentGeometryResourcePlanEntry[], precision: DocumentGeometryResourcePrecision, gpu: boolean, maxBytes: number): number {
  const colorBytes = gpu ? (precision === 'float16' ? 8 : 4) : (precision === 'float16' ? 16 : 4);
  let total = 0;
  for (const entry of plan) {
    const pixels = checkedBytes(entry.width * entry.height, 'Document geometry resource pixels');
    const components = Number(entry.source) * colorBytes + Number(entry.mask) * 4;
    total = checkedBytes(total + checkedBytes(pixels * components, 'Document geometry resource component bytes'), 'Document geometry resource bundle bytes');
  }
  if (total > maxBytes) throw new Error('Document geometry resource bundle exceeds its byte limit.');
  return total;
}

function estimatedLargestVerificationReadback(plan: readonly AgentDocumentGeometryResourcePlanEntry[], precision: DocumentGeometryResourcePrecision): number {
  const colorBytes = precision === 'float16' ? 16 : 4;
  let largest = 0;
  for (const entry of plan) {
    const pixels = checkedBytes(entry.width * entry.height, 'Document geometry resource pixels');
    if (entry.source) largest = Math.max(largest, checkedBytes(pixels * colorBytes, 'Document geometry verification readback bytes'));
    if (entry.mask) largest = Math.max(largest, checkedBytes(pixels * 4, 'Document geometry verification readback bytes'));
  }
  return largest;
}

/**
 * Computes admission costs from plans only, before capture or candidate-array
 * allocation. `totalPeakBytes` includes already-live predecessor textures;
 * callers use it for full working-set admission, not as an incremental delta.
 */
export function estimateDocumentGeometryResourceByteAccounting(
  work: DocumentGeometryResourceWork,
  precision: DocumentGeometryResourcePrecision,
  maxBytes: number,
): DocumentGeometryResourceByteAccounting {
  if (precision !== 'float16' && precision !== 'uint8') throw new Error('Document geometry resource precision is unsupported.');
  const limit = validateRawSnapshotByteLimit(maxBytes);
  const beforeBytes = estimatedPlanBytes(work.beforePlan, precision, false, limit);
  const afterBytes = estimatedPlanBytes(work.afterPlan, precision, false, limit);
  const predecessorGpuBytes = estimatedPlanBytes(work.beforePlan, precision, true, Number.MAX_SAFE_INTEGER);
  const stagedGpuBytes = estimatedPlanBytes(work.afterPlan, precision, true, Number.MAX_SAFE_INTEGER);
  const verificationReadbackBytes = estimatedLargestVerificationReadback(work.afterPlan, precision);
  const retainedCpuBytes = checkedBytes(beforeBytes + afterBytes, 'Document geometry retained CPU bytes');
  const incrementalPeakBytes = checkedBytes(beforeBytes + afterBytes + stagedGpuBytes + verificationReadbackBytes, 'Document geometry incremental peak bytes');
  return Object.freeze({
    retainedCpuBytes,
    incrementalPeakBytes,
    predecessorGpuBytes,
    stagedGpuBytes,
    verificationReadbackBytes,
    affectedResourcePeakBytes: checkedBytes(incrementalPeakBytes + predecessorGpuBytes, 'Document geometry affected resource peak bytes'),
  });
}
