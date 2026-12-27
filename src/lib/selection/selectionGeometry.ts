import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import { cropMapPoint } from '@/tools/cropOutput';
import {
  createSelectionFromNormalizedMask,
  type Selection,
} from '@/model/Selection';

/**
 * Canvas resizing and native-sized crops map output pixels by translation.
 * A crop can also scale the selected rectangle to a requested output size.
 */
export type SelectionGeometryOperation =
  | Readonly<{ kind: 'resize'; width: number; height: number; offset: Readonly<{ x: number; y: number }> }>
  | Readonly<{ kind: 'crop'; width: number; height: number; offset: Readonly<{ x: number; y: number }>; angle?: number; tip?: number; scale?: number }>
  | Readonly<{ kind: 'scale'; width: number; height: number; sampling?: 'bilinear' | 'nearest' }>
  | Readonly<{ kind: 'flip-horizontal' }>
  | Readonly<{ kind: 'flip-vertical' }>
  | Readonly<{ kind: 'rotate-90-cw' }>
  | Readonly<{ kind: 'rotate-90-ccw' }>
  | Readonly<{ kind: 'rotate-180' }>;

export interface SelectionGeometryPlan {
  /** Exact source reference retained by the caller's currentness fence. */
  readonly source: Selection;
  readonly operation: SelectionGeometryOperation;
  readonly width: number;
  readonly height: number;
  /** The new `Float32Array` allocation, excluding the already-retained source. */
  readonly outputBytes: number;
}

const FLOAT32_BYTES = Float32Array.BYTES_PER_ELEMENT;
const MAX_FLOAT32_ELEMENTS = 0xffff_ffff;

function validDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function canonicalOperation(input: SelectionGeometryOperation): SelectionGeometryOperation {
  switch (input.kind) {
    case 'resize':
    case 'crop': {
      const offset = input.offset;
      if (input.kind === 'crop' && input.angle !== undefined && !Number.isFinite(input.angle)) throw new Error('Selection crop angle must be finite.');
      if (input.kind === 'crop' && input.tip !== undefined && !Number.isFinite(input.tip)) throw new Error('Selection crop tip must be finite.');
      if (input.kind === 'crop' && input.scale !== undefined && (!Number.isFinite(input.scale) || input.scale <= 0)) throw new Error('Selection crop scale must be positive and finite.');
      return Object.freeze({ kind: input.kind, width: input.width, height: input.height, offset: Object.freeze({ x: offset.x, y: offset.y }),
        ...(input.kind === 'crop' && input.angle !== undefined ? { angle: input.angle } : {}),
        ...(input.kind === 'crop' && input.tip !== undefined ? { tip: input.tip } : {}),
        ...(input.kind === 'crop' && input.scale !== undefined ? { scale: input.scale } : {}) });
    }
    case 'scale': return Object.freeze({ kind: 'scale', width: input.width, height: input.height, ...(input.sampling === undefined ? {} : { sampling: input.sampling }) });
    case 'flip-horizontal': return Object.freeze({ kind: 'flip-horizontal' });
    case 'flip-vertical': return Object.freeze({ kind: 'flip-vertical' });
    case 'rotate-90-cw': return Object.freeze({ kind: 'rotate-90-cw' });
    case 'rotate-90-ccw': return Object.freeze({ kind: 'rotate-90-ccw' });
    case 'rotate-180': return Object.freeze({ kind: 'rotate-180' });
    default: throw new Error('Selection geometry operation is unsupported.');
  }
}

function outputByteLength(width: number, height: number): number {
  if (!validDimension(width) || !validDimension(height)) {
    throw new Error('Selection geometry dimensions must be positive safe integers.');
  }

  const elements = width * height;
  if (!Number.isSafeInteger(elements) || elements > MAX_FLOAT32_ELEMENTS) {
    throw new Error('Selection geometry dimensions exceed the Float32Array limit.');
  }

  const bytes = elements * FLOAT32_BYTES;
  if (!Number.isSafeInteger(bytes)) {
    throw new Error('Selection geometry byte length is unsafe.');
  }

  return bytes;
}

type MaskValidity = Readonly<{ allFinite: boolean; allNormalized: boolean }>;

const ALL_NORMALIZED: MaskValidity = Object.freeze({ allFinite: true, allNormalized: true });
const NOT_FINITE: MaskValidity = Object.freeze({ allFinite: false, allNormalized: false });
const NOT_NORMALIZED: MaskValidity = Object.freeze({ allFinite: true, allNormalized: false });
// Selection.data is immutable after construction, so caching per buffer avoids
// re-scanning tens of millions of pixels across validDocument, plan, and materialize.
const MASK_VALIDITY = new WeakMap<Float32Array, MaskValidity>();

function inspectSelectionMask(data: Float32Array): MaskValidity {
  const cached = MASK_VALIDITY.get(data);
  if (cached !== undefined) return cached;

  let allNormalized = true;
  for (let index = 0, length = data.length; index < length; index += 1) {
    const value = data[index]!;
    if (!(value >= 0 && value <= 1)) {
      if (!Number.isFinite(value)) {
        MASK_VALIDITY.set(data, NOT_FINITE);
        return NOT_FINITE;
      }
      allNormalized = false;
    }
  }
  const result = allNormalized ? ALL_NORMALIZED : NOT_NORMALIZED;
  MASK_VALIDITY.set(data, result);
  return result;
}

export function isSelectionMaskFinite(data: Float32Array): boolean {
  return inspectSelectionMask(data).allFinite;
}

function requireNormalizedSelection(selection: Selection): void {
  if (!validDimension(selection.width) || !validDimension(selection.height)) {
    throw new Error('Selection dimensions must be positive safe integers.');
  }
  if (!(selection.data instanceof Float32Array) || selection.data.length !== selection.width * selection.height) {
    throw new Error('Selection mask size does not match its dimensions.');
  }

  if (!inspectSelectionMask(selection.data).allNormalized) {
    throw new Error('Selection mask values must be finite numbers from 0 to 1.');
  }
}

function translation(operation: SelectionGeometryOperation): { width: number; height: number; offsetX: number; offsetY: number } | null {
  if (operation.kind !== 'resize' && operation.kind !== 'crop') return null;
  const { width, height, offset } = operation;
  if (!offset || !Number.isSafeInteger(offset.x) || !Number.isSafeInteger(offset.y)) {
    throw new Error('Selection geometry translation offsets must be safe integers.');
  }
  return { width, height, offsetX: offset.x, offsetY: offset.y };
}

/** A crop that rotates or rescales resamples through the layer transform instead of translating. */
function isResamplingCrop(operation: SelectionGeometryOperation): operation is Extract<SelectionGeometryOperation, { kind: 'crop' }> {
  return operation.kind === 'crop' && (Boolean(operation.angle) || Boolean(operation.tip) || (operation.scale ?? 1) !== 1);
}

function outputShape(source: Selection, operation: SelectionGeometryOperation): { width: number; height: number; unchanged: boolean } {
  const shift = translation(operation);
  if (shift) {
    // Called for its throw: refuse an unallocatable size before any other work.
    outputByteLength(shift.width, shift.height);
    return {
      width: shift.width,
      height: shift.height,
      unchanged: !isResamplingCrop(operation)
        && shift.width === source.width && shift.height === source.height && shift.offsetX === 0 && shift.offsetY === 0,
    };
  }

  if (operation.kind === 'scale') {
    outputByteLength(operation.width, operation.height);
    if (operation.sampling !== undefined && operation.sampling !== 'bilinear' && operation.sampling !== 'nearest') {
      throw new Error('Selection scale sampling must be bilinear or nearest.');
    }
    return { width: operation.width, height: operation.height, unchanged: operation.width === source.width && operation.height === source.height };
  }

  if (operation.kind === 'rotate-180') return { width: source.width, height: source.height, unchanged: source.width === 1 && source.height === 1 };
  if (operation.kind === 'flip-horizontal') return { width: source.width, height: source.height, unchanged: source.width === 1 };
  if (operation.kind === 'flip-vertical') return { width: source.width, height: source.height, unchanged: source.height === 1 };
  return { width: source.height, height: source.width, unchanged: source.width === 1 && source.height === 1 };
}

/**
 * Validates source coverage and estimates the destination allocation without
 * allocating a destination mask. A null selection and a true identity both
 * return null, so callers can retain the current selection reference.
 */
export function planSelectionGeometry(selection: Selection | null, operation: SelectionGeometryOperation): SelectionGeometryPlan | null {
  if (selection === null) return null;
  requireNormalizedSelection(selection);
  const canonical = canonicalOperation(operation);
  const shape = outputShape(selection, canonical);
  if (shape.unchanged) return null;

  return Object.freeze({
    source: selection,
    operation: canonical,
    width: shape.width,
    height: shape.height,
    outputBytes: outputByteLength(shape.width, shape.height),
  });
}

function sampleBilinear(source: Float32Array, width: number, height: number, x: number, y: number): number {
  // Pixel-center scaling uses edge replication. Coordinates outside the source
  // by half a pixel therefore retain edge coverage instead of fading it to 0.
  const clampedX = Math.max(0, Math.min(width - 1, x));
  const clampedY = Math.max(0, Math.min(height - 1, y));
  const left = Math.floor(clampedX);
  const top = Math.floor(clampedY);
  const right = Math.min(width - 1, left + 1);
  const bottom = Math.min(height - 1, top + 1);
  const tx = clampedX - left;
  const ty = clampedY - top;
  const topValue = (source[top * width + left] ?? 0) * (1 - tx) + (source[top * width + right] ?? 0) * tx;
  const bottomValue = (source[bottom * width + left] ?? 0) * (1 - tx) + (source[bottom * width + right] ?? 0) * tx;
  return topValue * (1 - ty) + bottomValue * ty;
}

function materializeTranslation(plan: SelectionGeometryPlan, offsetX: number, offsetY: number): Float32Array {
  const { source, width, height } = plan;
  const output = new Float32Array(width * height);
  // The columns both grids share are one run per row, copied whole.
  const firstX = Math.max(0, offsetX);
  const endX = Math.min(width, offsetX + source.width);
  if (endX <= firstX) return output;
  for (let y = Math.max(0, offsetY); y < Math.min(height, offsetY + source.height); y += 1) {
    const sourceStart = (y - offsetY) * source.width + firstX - offsetX;
    output.set(source.data.subarray(sourceStart, sourceStart + endX - firstX), y * width + firstX);
  }
  return output;
}

function materializeScale(plan: SelectionGeometryPlan, sampling: 'bilinear' | 'nearest'): Float32Array {
  const { source, width, height } = plan;
  const output = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sourceY = (y + 0.5) * source.height / height - 0.5;
    const outputRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x + 0.5) * source.width / width - 0.5;
      if (sampling === 'nearest') {
        const nearestX = Math.max(0, Math.min(source.width - 1, Math.floor(sourceX + 0.5)));
        const nearestY = Math.max(0, Math.min(source.height - 1, Math.floor(sourceY + 0.5)));
        output[outputRow + x] = source.data[nearestY * source.width + nearestX] ?? 0;
      } else {
        output[outputRow + x] = sampleBilinear(source.data, source.width, source.height, sourceX, sourceY);
      }
    }
  }
  return output;
}

const PERMUTATION_BLOCK = 64;

function materializePermutation(plan: SelectionGeometryPlan): Float32Array {
  const { source, width, height, operation } = plan;
  const src = source.data;
  const sw = source.width;
  const sh = source.height;
  const output = new Float32Array(width * height);

  if (operation.kind === 'flip-vertical') {
    for (let y = 0; y < height; y += 1) {
      const srcStart = (sh - 1 - y) * sw;
      output.set(src.subarray(srcStart, srcStart + sw), y * width);
    }
    return output;
  }

  if (operation.kind === 'flip-horizontal') {
    for (let y = 0; y < height; y += 1) {
      const outputRow = y * width;
      const srcRowEnd = y * sw + (sw - 1);
      for (let x = 0; x < width; x += 1) {
        output[outputRow + x] = src[srcRowEnd - x]!;
      }
    }
    return output;
  }

  if (operation.kind === 'rotate-180') {
    const last = src.length - 1;
    for (let index = 0; index < output.length; index += 1) {
      output[index] = src[last - index]!;
    }
    return output;
  }

  if (operation.kind === 'rotate-90-cw' || operation.kind === 'rotate-90-ccw') {
    const clockwise = operation.kind === 'rotate-90-cw';
    const srcStep = clockwise ? -sw : sw;
    for (let by = 0; by < height; by += PERMUTATION_BLOCK) {
      const yEnd = Math.min(by + PERMUTATION_BLOCK, height);
      for (let bx = 0; bx < width; bx += PERMUTATION_BLOCK) {
        const xEnd = Math.min(bx + PERMUTATION_BLOCK, width);
        const baseSrcRow = (clockwise ? sh - 1 - bx : bx) * sw;
        for (let y = by; y < yEnd; y += 1) {
          const outputRow = y * width;
          let srcIndex = baseSrcRow + (clockwise ? y : sw - 1 - y);
          for (let x = bx; x < xEnd; x += 1) {
            output[outputRow + x] = src[srcIndex]!;
            srcIndex += srcStep;
          }
        }
      }
    }
    return output;
  }

  throw new Error('Selection geometry operation is unsupported.');
}

/**
 * Allocates exactly one destination mask after the host has admitted
 * `plan.outputBytes`. The plan retains the source reference for caller-owned
 * history accounting; no backing-buffer or content-identity claim is made.
 */
export function materializeSelectionGeometry(plan: SelectionGeometryPlan): Selection {
  requireNormalizedSelection(plan.source);
  const operation = canonicalOperation(plan.operation);
  const shape = outputShape(plan.source, operation);
  if (shape.width !== plan.width || shape.height !== plan.height) {
    throw new Error('Selection geometry plan dimensions do not match its operation.');
  }
  const expectedBytes = outputByteLength(plan.width, plan.height);
  if (expectedBytes !== plan.outputBytes) throw new Error('Selection geometry plan byte length is inconsistent.');

  if (isResamplingCrop(operation)) {
    const scale = operation.scale ?? 1;
    const sourceSize = { w: plan.source.width, h: plan.source.height };
    const size = { w: sourceSize.w * scale, h: sourceSize.h * scale };
    const { angle = 0, offset: rawOffset, tip = 0 } = operation;
    const offset = { x: rawOffset.x * scale, y: rawOffset.y * scale };
    if (tip) {
      const map = (x: number, y: number) => {
        const mapped = cropMapPoint({ x, y }, plan.source, angle, tip);
        return { x: (mapped.x + rawOffset.x) * scale, y: (mapped.y + rawOffset.y) * scale };
      };
      const quad = layerQuadFromCorners([map(0, 0), map(sourceSize.w, 0), map(sourceSize.w, sourceSize.h), map(0, sourceSize.h)]);
      return sourceSelectionToDocument(plan.source, { size, sourceSize, offset: { x: 0, y: 0 }, rotation: 0, ...(quad ? { quad } : {}) }, plan);
    }
    return sourceSelectionToDocument(plan.source, { size, sourceSize, offset, rotation: angle }, plan);
  }
  const shift = translation(operation);
  const output = shift
    ? materializeTranslation(plan, shift.offsetX, shift.offsetY)
    : operation.kind === 'scale'
      ? materializeScale(plan, operation.sampling ?? 'bilinear')
      : materializePermutation(plan);
  if (operation.kind !== 'scale' || operation.sampling === 'nearest') {
    MASK_VALIDITY.set(output, ALL_NORMALIZED);
  }

  return createSelectionFromNormalizedMask(plan.width, plan.height, output, plan.source.feather);
}
