import { MAX_PROJECT_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { applyHomography, invertHomography, quadSignedArea, type Homography } from '@/lib/homography';
import type { Size } from '@/lib/marketplace/types';
import { generalImageByteLength } from './pixels';
import { openaiEditAdmissible } from './wholePhotoScale';
import type { LayerFrameExpansion, PixelRect, ReframeSpec } from './layerProgramTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels, type GeneralImageSourceBinding } from './types';

export const GENERAL_IMAGE_FRAME_PROGRAM_PREFIX = 'frame-photo:';

export type GeneralImageFrameOperation =
  | Readonly<{ kind: 'product'; regionId: string; fill: number }>
  | Readonly<{ kind: 'crop'; centerX: number; centerY: number; zoom: number; rotation: number }>;

export interface ApprovedCropAnchor {
  /** The named output on which the placement and pixel scale were approved. */
  readonly reference: string;
  /** Fractional pixel-edge coordinates on the oriented original and on each export. */
  readonly sourceX: number;
  readonly sourceY: number;
  readonly outputX: number;
  readonly outputY: number;
  /** Output pixels per original source pixel at the reference size. */
  readonly scale: number;
  readonly allowPadding: boolean;
}

export function hasAspectVariants(sizes: readonly Size[]): boolean {
  const first = sizes[0];
  return first !== undefined && sizes.some(size => size.width * first.height !== size.height * first.width);
}

/** Inverse placement in pixel-edge coordinates. The source grid belongs to the admitted preview. */
export interface GeneralImageFrameTransform {
  readonly source: Size;
  readonly output: Size;
  readonly centerX: number;
  readonly centerY: number;
  readonly scale: number;
  readonly rotation: number;
  /** Maps unit output coordinates to normalized source coordinates. */
  readonly perspective?: Homography;
}

function bounded(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
}

function frameSize(value: unknown, native: boolean): Size | null {
  const size = readExactDataRecord(value, { required: ['width', 'height'] });
  if (!size || typeof size.width !== 'number' || typeof size.height !== 'number') return null;
  const { width, height } = size;
  const admissible = native ? generalImageFramePreviewSize({ width, height }) !== null
    : generalImageByteLength(width, height) !== null;
  return admissible ? { width, height } : null;
}

export function parseGeneralImageFrameOperation(program: string): GeneralImageFrameOperation | null {
  if (!program.startsWith(GENERAL_IMAGE_FRAME_PROGRAM_PREFIX) || program.length > 256) return null;
  let raw: unknown;
  try { raw = JSON.parse(program.slice(GENERAL_IMAGE_FRAME_PROGRAM_PREFIX.length)); } catch { return null; }
  const product = readExactDataRecord(raw, { required: ['kind', 'regionId', 'fill'] });
  if (product?.kind === 'product' && typeof product.regionId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(product.regionId)
    && bounded(product.fill, 0.3, 0.98)) return { kind: 'product', regionId: product.regionId, fill: product.fill };
  const crop = readExactDataRecord(raw, { required: ['kind', 'centerX', 'centerY', 'zoom', 'rotation'] });
  return crop?.kind === 'crop' && bounded(crop.centerX, 0, 1) && bounded(crop.centerY, 0, 1)
    && bounded(crop.zoom, 1, 4) && bounded(crop.rotation, -45, 45)
    ? { kind: 'crop', centerX: crop.centerX, centerY: crop.centerY, zoom: crop.zoom, rotation: crop.rotation } : null;
}

const UNIT_CORNERS = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as const;

function perspectiveCoversFullView(forward: Homography, output: Size): boolean {
  const corners = UNIT_CORNERS.map(corner => applyHomography(forward, corner));
  const [tl, tr, br, bl] = corners;
  if (!tl || !tr || !br || !bl || quadSignedArea([tl, tr, br, bl]) <= 0) return false;
  // The fitted rectangle may include up to one native pixel of outward rounding on each side.
  const slack = 1e-9;
  if (![tl, tr, br, bl].every(({ x, y }) => bounded(x, -slack, 1 + slack) && bounded(y, -slack, 1 + slack))) return false;
  const x = [tl.x, tr.x, br.x, bl.x], y = [tl.y, tr.y, br.y, bl.y];
  return Math.min(...x) <= 1 / output.width + slack && Math.max(...x) >= 1 - 1 / output.width - slack
    && Math.min(...y) <= 1 / output.height + slack && Math.max(...y) >= 1 - 1 / output.height - slack;
}

export function parseGeneralImageFrameTransform(value: unknown, native = false, allowPerspective: boolean | 'full-view' = false): GeneralImageFrameTransform | null {
  const v = readExactDataRecord(value, { required: ['source', 'output', 'centerX', 'centerY', 'scale', 'rotation'],
    optional: allowPerspective ? ['perspective'] : [] });
  const source = v && frameSize(v.source, native), output = v && frameSize(v.output, native);
  const matrix = v?.perspective === undefined ? undefined : readDenseDataArray(v.perspective, 9);
  if (matrix !== undefined && (!matrix || matrix.length !== 9 || !matrix.every(n => bounded(n, -4, 4)))) return null;
  const perspective = matrix ? Object.freeze([...matrix]) as unknown as Homography : undefined;
  if (perspective) {
    const forward = invertHomography(perspective);
    const cornersMapped = UNIT_CORNERS.map(corner => applyHomography(perspective, corner));
    if (!forward || !output || (allowPerspective === 'full-view'
      ? !cornersMapped.every(Boolean) || !perspectiveCoversFullView(forward, output)
      : !cornersMapped.every(point => point && bounded(point.x, 0, 1) && bounded(point.y, 0, 1)))) return null;
  } else if (allowPerspective === 'full-view') return null;
  return v && source && output && bounded(v.centerX, 0, source.width) && bounded(v.centerY, 0, source.height)
    && bounded(v.scale, 0.25 / Math.max(source.width, source.height), 4 * Math.max(output.width, output.height)) && bounded(v.rotation, -45, 45)
    ? Object.freeze({ source: Object.freeze(source), output: Object.freeze(output), centerX: v.centerX, centerY: v.centerY, scale: v.scale, rotation: v.rotation,
      ...(perspective ? { perspective } : {}) }) : null;
}

/** Fits the added strips while keeping the captured photo at unit scale whenever there is room. */
export function planGeneralImageExpansion(
  source: Size,
  native: Size,
  expand: LayerFrameExpansion,
  nativeKeep = false,
): GeneralImageFrameTransform | null {
  const fit = (extensionScale: number, scale = 1) => {
    const side = (pixels: number, ratio: number) =>
      pixels === 0 ? 0 : Math.max(1, Math.round(pixels * ratio * extensionScale * scale));
    const left = side(expand.left, source.width / native.width);
    const top = side(expand.top, source.height / native.height);
    const output = {
      width: Math.max(1, Math.ceil(source.width * scale - 0.5)) + left + side(expand.right, source.width / native.width),
      height: Math.max(1, Math.ceil(source.height * scale - 0.5)) + top + side(expand.bottom, source.height / native.height),
    };
    return { output, scale, centerX: (output.width / 2 - left) / scale, centerY: (output.height / 2 - top) / scale };
  };
  const needsOpenAiFit = openaiEditAdmissible(source.width, source.height);
  const fits = ({ output }: ReturnType<typeof fit>) => needsOpenAiFit
    ? openaiEditAdmissible(output.width, output.height)
    : generalImageByteLength(output.width, output.height) !== null;
  let placement = fit(1);
  if (!nativeKeep && !fits(placement)) {
    const keepPhotoScale = fits(fit(0));
    // If even the smallest strip cannot fit, reduce the whole preview and keep native replay at unit scale.
    const fitWithinBudget = keepPhotoScale ? (fraction: number) => fit(fraction)
      : (fraction: number) => fit(1, fraction);
    let low = keepPhotoScale ? 0 : 1 / Math.max(source.width, source.height);
    let high = 1;
    placement = fitWithinBudget(low);
    for (let i = 0; i < 16; i++) {
      const middle = (low + high) / 2;
      const candidate = fitWithinBudget(middle);
      if (fits(candidate)) {
        placement = candidate;
        low = middle;
      } else high = middle;
    }
  }
  return parseGeneralImageFrameTransform({
    source: { width: source.width, height: source.height }, ...placement, rotation: 0,
  }, nativeKeep);
}

export interface GeneralImageFramedServiceInput {
  readonly transform: GeneralImageFrameTransform;
  readonly padding: readonly [number, number, number] | null;
  readonly expandsCanvas: boolean;
  readonly permission: import('./types').GeneralImageAsset | null;
}

export interface GeneralImageRetainedFrame {
  readonly transform: GeneralImageFrameTransform;
  /** A mirrored frame flips its source before the frame renders; absent on every unmirrored frame. */
  readonly mirror?: GeneralImageFrameMirror;
  readonly subjectMask: (Size & { readonly alpha8Base64: string }) | null;
  readonly requestedSize: Size | null;
  /** Local Ask binds the padding choice through Keep without exposing it to the worker. */
  readonly perspectiveFullView?: true;
  /** The native grid for a full-frame resample, whose rounded axes can have different scales. */
  readonly resizeSource?: Size;
  readonly nativeExpansion?: import('./layerProgramTypes').LayerFrameExpansion;
  readonly crop?: Readonly<{
    transform: GeneralImageFrameTransform;
    padding: import('./layerProgramTypes').Rgb | null;
    backdrop?: Readonly<{
      subject: import('./layerProgramTypes').NormRect;
      marks: readonly import('./layerProgramTypes').NormRect[];
    }>;
  }>;
  readonly operationRaster?: import('./operationPlanRunner').GeneralImageRetainedOperationRaster;
  /** The issued LayerProgram receipt separates generative approval from the all-steps pixel-lock witness. */
  readonly generativeRegionScope?: Readonly<{ canonicalRegionKey: string; requiresWholePhotoGrant: boolean }>;
  readonly localRaster?: Readonly<{
    background: readonly [number, number, number] | 'transparent' | null;
    padding: readonly [number, number, number] | null;
    sourceAlphaCutout: boolean;
    refractiveTrimap: boolean;
    castShadow?: Size & { readonly alpha8Base64: string; readonly backdrop: readonly [number, number, number] };
  }>;
}

/**
 * Exact index flip applied to the frame's source before it renders. `keepReadable` boxes are pixel rects on
 * `transform.source`; each keeps its unflipped pixels, moved to its mirrored place, so text still reads.
 */
export interface GeneralImageFrameMirror {
  readonly axis: 'horizontal' | 'vertical';
  readonly keepReadable: readonly PixelRect[];
}

export const GENERAL_IMAGE_FRAME_MIRROR_MAX_BOXES = 8;

/** A mirror rides only on a plain or expanded frame whose boxes sit inside its source grid. */
export function validGeneralImageFrameMirror(frame: GeneralImageRetainedFrame): boolean {
  const { mirror } = frame;
  if (mirror === undefined) return true;
  const { source } = frame.transform;
  return (mirror.axis === 'horizontal' || mirror.axis === 'vertical') && Array.isArray(mirror.keepReadable)
    && mirror.keepReadable.length <= GENERAL_IMAGE_FRAME_MIRROR_MAX_BOXES
    && mirror.keepReadable.every(box => [box.x, box.y, box.width, box.height].every(Number.isSafeInteger)
      && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0
      && box.x + box.width <= source.width && box.y + box.height <= source.height)
    && !frame.transform.perspective && !frame.crop && !frame.resizeSource && !frame.perspectiveFullView
    && !frame.operationRaster;
}

/**
 * Destination-to-source pixel index map of a mirror on a raster of `size`. Boxes scale from `grid` (the frame's
 * `transform.source`) outward to whole pixels, so an integer-scaled native grid flips exactly as the preview did.
 */
export function generalImageFrameMirrorMap(size: Size, mirror: GeneralImageFrameMirror, grid: Size): Uint32Array {
  const { width, height } = size;
  const map = new Uint32Array(width * height);
  const horizontal = mirror.axis === 'horizontal';
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      map[y * width + x] = horizontal ? y * width + (width - 1 - x) : (height - 1 - y) * width + x;
    }
  }
  for (const box of mirror.keepReadable) {
    const x0 = Math.max(0, Math.floor(box.x * width / grid.width));
    const y0 = Math.max(0, Math.floor(box.y * height / grid.height));
    const x1 = Math.min(width, Math.ceil((box.x + box.width) * width / grid.width));
    const y1 = Math.min(height, Math.ceil((box.y + box.height) * height / grid.height));
    // The box moves to its mirrored place and keeps its own pixel order.
    const dx = horizontal ? width - x1 - x0 : 0, dy = horizontal ? 0 : height - y1 - y0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) map[(y + dy) * width + x + dx] = y * width + x;
    }
  }
  return map;
}

/** Flips straight RGBA (alpha kept) through `generalImageFrameMirrorMap`. */
export function mirrorGeneralImageFrameRgba(
  raster: Size & { readonly data: Uint8Array }, mirror: GeneralImageFrameMirror, grid: Size,
): Uint8Array {
  const map = generalImageFrameMirrorMap(raster, mirror, grid);
  const out = new Uint8Array(raster.data.length);
  for (let i = 0; i < map.length; i += 1) {
    const from = map[i]! * 4, to = i * 4;
    out[to] = raster.data[from]!;
    out[to + 1] = raster.data[from + 1]!;
    out[to + 2] = raster.data[from + 2]!;
    out[to + 3] = raster.data[from + 3]!;
  }
  return out;
}

/** Moves a source-grid mask to where the mirrored frame puts its pixels. */
export function mirrorGeneralImageFrameMask(mask: Uint8Array, size: Size, mirror: GeneralImageFrameMirror, grid: Size): Uint8Array {
  const map = generalImageFrameMirrorMap(size, mirror, grid);
  return Uint8Array.from(map, from => mask[from]!);
}

/** Maps a mask on the mirrored grid back to the source pixels it came from (a union where boxes overlap). */
export function unmirrorGeneralImageFrameMask(mask: Uint8Array, size: Size, mirror: GeneralImageFrameMirror, grid: Size): Uint8Array {
  const map = generalImageFrameMirrorMap(size, mirror, grid);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < map.length; i += 1) out[map[i]!] = Math.max(out[map[i]!]!, mask[i]!);
  return out;
}

export interface GeneralImageFrameKeep extends GeneralImageRetainedFrame {
  readonly binding: GeneralImageSourceBinding;
  readonly source: GeneralImagePixels;
  readonly pixels: GeneralImagePixels;
}

const issuedKeeps = new WeakSet<GeneralImageFrameKeep>();

export function issueGeneralImageFrameKeep(keep: GeneralImageFrameKeep): GeneralImageFrameKeep {
  const receipt = Object.freeze({ ...keep,
    source: Object.freeze({ width: keep.source.width, height: keep.source.height, rgbaBase64: keep.source.rgbaBase64 }),
    requestedSize: keep.requestedSize ? Object.freeze({ ...keep.requestedSize }) : null,
  });
  issuedKeeps.add(receipt);
  return receipt;
}

export function verifyGeneralImageFrameKeep(keep: GeneralImageFrameKeep, binding: GeneralImageSourceBinding, source: GeneralImagePixels, pixels: GeneralImagePixels): boolean {
  if (!issuedKeeps.has(keep) || keep.binding !== binding || keep.pixels !== pixels
    || keep.source.rgbaBase64 !== source.rgbaBase64
    || !sameFrameSize(source, keep.transform.source) || !sameFrameSize(pixels, keep.transform.output)) return false;
  // A mirror rides on the program's frame step; a frame that cannot carry one refuses the Keep.
  if (keep.mirror !== undefined || keep.operationRaster?.programSteps?.some(step => step.kind === 'frame'
    && !validGeneralImageFrameMirror(step.frame))) return false;
  const expansion = keep.operationRaster?.programSteps?.find(step => step.kind === 'frame')?.frame.nativeExpansion;
  const requested = keep.requestedSize;
  if (keep.perspectiveFullView) {
    const preview = requested && generalImagePerspectivePreviewSize(source, requested);
    return !!preview && sameFrameSize(pixels, preview) && !keep.subjectMask && !keep.operationRaster && !keep.resizeSource
      && !keep.crop && !keep.localRaster && !keep.nativeExpansion && !keep.generativeRegionScope
      && !!parseGeneralImageFrameTransform({ ...keep.transform, output: requested }, true, 'full-view');
  }
  if (keep.resizeSource) {
    if (!requested || requested.width > keep.resizeSource.width || requested.height > keep.resizeSource.height
      || sameFrameSize(requested, keep.resizeSource)) return false;
    const preview = generalImageResizePreviewSize(source, requested);
    return !!preview && sameFrameSize(pixels, preview) && !keep.subjectMask;
  }
  const expansionPreview = expansion && requested && planGeneralImageExpansion(source, {
    width: requested.width - expansion.left - expansion.right,
    height: requested.height - expansion.top - expansion.bottom,
  }, expansion);
  if (keep.transform.perspective) {
    const preview = requested && generalImagePerspectivePreviewSize(source, requested);
    return !!preview && sameFrameSize(pixels, preview) && !keep.subjectMask
      && !!parseGeneralImageFrameTransform(keep.transform, false, true);
  }
  return (expansion ? Boolean(expansionPreview && sameGeneralImageFrameTransform(keep.transform, expansionPreview))
      : !requested || sameFrameSize(pixels, generalImageFramePreviewSize(requested) ?? { width: 0, height: 0 })
        || keep.operationRaster !== undefined && sameFrameSize(keep.transform.source, keep.transform.output))
    && (!keep.subjectMask || sameFrameSize(source, keep.subjectMask));
}

export function sameFrameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

type PhotoReframe = Extract<ReframeSpec, { kind: 'frame' | 'straighten' }>;

/** Resolves the output size of subject framing and straightening against the original photo. */
export function layerPhotoReframeSize(reframe: PhotoReframe, source: Size): Size {
  const { width, height } = reframe;
  if (reframe.kind === 'straighten') return { width: width || source.width, height: height || source.height };
  if (width > 0 && height > 0) return { width, height };
  if (!reframe.square) return { width: source.width, height: source.height };
  const side = Math.max(source.width, source.height);
  return { width: side, height: side };
}

/** A fully implicit reframe can reuse the captured grid when it already has the desired shape. */
export function layerPhotoReframeUsesWorkingGrid(reframe: PhotoReframe, working: Size): boolean {
  return reframe.width === 0 && reframe.height === 0
    && (reframe.kind === 'straighten' || !reframe.square || working.width === working.height)
    && generalImageByteLength(working.width, working.height) !== null;
}

/** An enlargement grows the source and preserves its proportions to within pixel rounding. */
export function isProportionalEnlargement(source: Size, output: Size): boolean {
  return output.width >= source.width && output.height >= source.height && !sameFrameSize(source, output)
    && Math.abs(output.width * source.height - output.height * source.width) <= Math.max(source.width, source.height) / 2;
}

type FrameMargins = Readonly<{ margin: number | null; marginPixels: number | null }>;

export function explicitGeneralImageFramePixelMargin(margins: FrameMargins): number | null {
  // The planner uses zero as a placeholder beside a fractional margin.
  return margins.marginPixels === 0 && margins.margin !== null ? null : margins.marginPixels;
}

/** A frame's percentage margin is measured against the short edge. Pixel margins refer to the requested size. */
export function generalImageFrameMarginPixels(
  margins: FrameMargins,
  output: Size,
  requestedSize: Size = output,
): number | null {
  const pixels = explicitGeneralImageFramePixelMargin(margins);
  if (pixels !== null) {
    return pixels * Math.min(output.width / requestedSize.width, output.height / requestedSize.height);
  }
  return margins.margin === null ? null : margins.margin * Math.min(output.width, output.height);
}

/** True when the framing transform leaves coordinates on the same source pixel grid without scaling, rotation, or shift. */
export function isIdentityGeneralImageFrameTransform(transform: GeneralImageFrameTransform): boolean {
  return !transform.perspective && sameFrameSize(transform.source, transform.output)
    && Math.abs(transform.scale - 1) < 1e-6
    && Math.abs(transform.rotation) < 1e-6
    && Math.abs(transform.centerX - transform.source.width / 2) < 0.5
    && Math.abs(transform.centerY - transform.source.height / 2) < 0.5;
}

/** Large requested canvases have a bounded working image and retain their exact dimensions for Keep. */
export function generalImageFramePreviewSize(size: Size): Size | null {
  const { width, height } = size;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || Math.max(width, height) > MAX_PROJECT_DIMENSION || width * height * 4 > MAX_RGBA8_BUFFER_BYTES) return null;
  if (generalImageByteLength(width, height) !== null) return { width, height };
  const scale = Math.sqrt(GENERAL_IMAGE_LIMITS.maxPixels / (width * height));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** The working capture already covers the full original frame. Avoid enlarging it for a preview. */
export function generalImageResizePreviewSize(source: Size, requested: Size): Size | null {
  if (!generalImageFramePreviewSize(requested)) return null;
  const scale = Math.min(1, source.width / requested.width, source.height / requested.height);
  return { width: Math.max(1, Math.round(requested.width * scale)), height: Math.max(1, Math.round(requested.height * scale)) };
}

/** A perspective preview uses the same placement as Keep within the captured sampling grid. */
export function generalImagePerspectivePreviewSize(source: Size, requested: Size): Size | null {
  const limit = generalImageFramePreviewSize(requested);
  if (!limit) return null;
  const scale = Math.min(1, source.width / requested.width, source.height / requested.height,
    limit.width / requested.width, limit.height / requested.height);
  return { width: Math.max(1, Math.floor(requested.width * scale)), height: Math.max(1, Math.floor(requested.height * scale)) };
}

/** Node and the editor may use different implementations of the trigonometric functions. */
export function sameGeneralImageFrameTransform(a: GeneralImageFrameTransform, b: GeneralImageFrameTransform): boolean {
  return sameFrameSize(a.source, b.source) && sameFrameSize(a.output, b.output) && a.rotation === b.rotation
    && Math.abs(a.centerX - b.centerX) < 1e-7 && Math.abs(a.centerY - b.centerY) < 1e-7
    && Math.abs(a.scale - b.scale) < 1e-9
    && (a.perspective ? a.perspective.every((value, i) => value === b.perspective?.[i]) : !b.perspective);
}
