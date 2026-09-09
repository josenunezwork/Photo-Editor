import {
  agentDocumentGeometryResourceBundleByteLength,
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
import type { DocumentGeometryOperation, DocumentGeometryPlan, DocumentGeometryResourceEntry } from '@/lib/document/documentGeometry';

/**
 * UI-neutral resource work for a manually initiated whole-document geometry
 * command. It deliberately reuses the checked ResourceManager bundle shape:
 * this module chooses no authority and never talks to a live renderer.
 */
export interface DocumentGeometryResourceWork {
  readonly beforePlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  readonly afterPlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  readonly operation: DocumentGeometryOperation;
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

function float32ToHalfBits(value: number): number {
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

function scaleSnapshot(snapshot: RawTextureSnapshot, width: number, height: number, sampling: 'bilinear' | 'nearest'): RawTextureSnapshot {
  const output = outputData(snapshot, width, height);
  const float = output instanceof Float32Array;
  for (let y = 0; y < height; y += 1) {
    const sourceY = (y + .5) * snapshot.height / height - .5;
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x + .5) * snapshot.width / width - .5;
      const outputIndex = (y * width + x) * 4;
      if (sampling === 'nearest') {
        const nearestX = Math.max(0, Math.min(snapshot.width - 1, Math.floor(sourceX + .5)));
        const nearestY = Math.max(0, Math.min(snapshot.height - 1, Math.floor(sourceY + .5)));
        for (let channel = 0; channel < 4; channel += 1) writeSample(output, outputIndex + channel, sample(snapshot, nearestX, nearestY, channel), float);
        continue;
      }
      const left = Math.floor(Math.max(0, Math.min(snapshot.width - 1, sourceX)));
      const top = Math.floor(Math.max(0, Math.min(snapshot.height - 1, sourceY)));
      const right = Math.min(snapshot.width - 1, left + 1);
      const bottom = Math.min(snapshot.height - 1, top + 1);
      const tx = Math.max(0, Math.min(snapshot.width - 1, sourceX)) - left;
      const ty = Math.max(0, Math.min(snapshot.height - 1, sourceY)) - top;
      for (let channel = 0; channel < 4; channel += 1) {
        const topValue = sample(snapshot, left, top, channel) * (1 - tx) + sample(snapshot, right, top, channel) * tx;
        const bottomValue = sample(snapshot, left, bottom, channel) * (1 - tx) + sample(snapshot, right, bottom, channel) * tx;
        writeSample(output, outputIndex + channel, topValue * (1 - ty) + bottomValue * ty, float);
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

function permutedSnapshot(snapshot: RawTextureSnapshot, kind: Extract<DocumentGeometryOperation, { readonly kind: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw' }>['kind']): RawTextureSnapshot {
  const rotated = kind === 'rotate-90-cw' || kind === 'rotate-90-ccw';
  const width = rotated ? snapshot.height : snapshot.width;
  const height = rotated ? snapshot.width : snapshot.height;
  const output = outputData(snapshot, width, height);
  const source = rgbaData(snapshot);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = kind === 'flip-horizontal' ? snapshot.width - 1 - x
        : kind === 'flip-vertical' ? x
          : kind === 'rotate-90-cw' ? snapshot.width - 1 - y : y;
      const sourceY = kind === 'flip-horizontal' ? y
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
  if (operation.kind === 'crop') return translatedSnapshot(snapshot, width, height, -operation.x, -operation.y);
  if (operation.kind === 'resize-canvas') {
    const offset = resizeOffset(operation, snapshot.width, snapshot.height);
    return translatedSnapshot(snapshot, width, height, offset.x, offset.y);
  }
  return permutedSnapshot(snapshot, operation.kind);
}

function transformedEntry(
  entry: ResourceSnapshotEntry,
  operation: DocumentGeometryOperation,
  after: AgentDocumentGeometryResourcePlanEntry,
  transform: (snapshot: RawTextureSnapshot, operation: DocumentGeometryOperation, width: number, height: number) => RawTextureSnapshot,
): ResourceSnapshotEntry {
  let source: RawTextureSnapshot | null = null;
  let mask: RawTextureSnapshot | null = null;
  try {
    source = entry.source ? transform(entry.source, operation, after.width, after.height) : null;
    mask = entry.mask ? transform(entry.mask, operation, after.width, after.height) : null;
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
      entries.push(transformedEntry(before.entries[index]!, work.operation, work.afterPlan[index]!, transformSnapshot));
    }
    return normalizeAgentDocumentGeometryResourceBundle(work.afterPlan, { entries, byteLength: expectedAfterBytes }, limit);
  } catch (error) {
    for (const entry of entries) { entry.source?.data.fill(0); entry.mask?.data.fill(0); }
    throw error;
  }
}

function gpuBytes(snapshot: RawTextureSnapshot): number {
  const values = snapshot.width * snapshot.height * 4;
  const bytesPerValue = snapshot.storage === 'rgba16f-float32' ? 2 : 1;
  const bytes = values * bytesPerValue;
  if (!Number.isSafeInteger(bytes)) throw new Error('Document geometry staged texture bytes are unsafe.');
  return bytes;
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

/** Postcondition accounting from exact captured bundles; compare it with metadata admission. */
export function documentGeometryResourceByteAccounting(
  work: DocumentGeometryResourceWork,
  beforeInput: AgentDocumentGeometryResourceBundle,
  afterInput: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): DocumentGeometryResourceByteAccounting {
  const before = normalizeAgentDocumentGeometryResourceBundle(work.beforePlan, beforeInput, maxBytes);
  const after = normalizeAgentDocumentGeometryResourceBundle(work.afterPlan, afterInput, maxBytes);
  const beforeBytes = agentDocumentGeometryResourceBundleByteLength(work.beforePlan, before, maxBytes);
  const afterBytes = agentDocumentGeometryResourceBundleByteLength(work.afterPlan, after, maxBytes);
  const stagedGpuBytes = after.entries.reduce((total, entry) => total + (entry.source ? gpuBytes(entry.source) : 0) + (entry.mask ? gpuBytes(entry.mask) : 0), 0);
  const predecessorGpuBytes = before.entries.reduce((total, entry) => total + (entry.source ? gpuBytes(entry.source) : 0) + (entry.mask ? gpuBytes(entry.mask) : 0), 0);
  const verificationReadbackBytes = after.entries.reduce((largest, entry) => Math.max(largest, entry.source?.data.byteLength ?? 0, entry.mask?.data.byteLength ?? 0), 0);
  const incrementalPeakBytes = checkedBytes(beforeBytes + afterBytes + stagedGpuBytes + verificationReadbackBytes, 'Document geometry incremental peak bytes');
  const retainedCpuBytes = checkedBytes(beforeBytes + afterBytes, 'Document geometry retained CPU bytes');
  return Object.freeze({ retainedCpuBytes, incrementalPeakBytes, predecessorGpuBytes, stagedGpuBytes, verificationReadbackBytes, affectedResourcePeakBytes: checkedBytes(incrementalPeakBytes + predecessorGpuBytes, 'Document geometry affected resource peak bytes') });
}
