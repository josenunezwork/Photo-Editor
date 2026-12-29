import { estimateDocumentRetainedBytes } from './documentTabs';
import { mapLayerMaskOffset, reorientLayerMask, reorientPoint } from './documentReorientation';
import { moveAddedLight } from '@/model/AddedLight';
import { cropLayoutFrames, flipLayoutFrames, normalizeLayoutFrames, rotateLayoutFrames90, shiftLayoutFramesForCanvas } from '@/model/LayoutFrame';
import { composeHomography, remapAdjustmentAreas, unitRectMap, UNIT_FLIP_HORIZONTAL, UNIT_FLIP_VERTICAL, UNIT_HALF_TURN, UNIT_TURN_CLOCKWISE, UNIT_TURN_COUNTERCLOCKWISE } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import type { Layer, LayerQuad } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { homographyFromRect, invertHomography } from '@/lib/homography';
import { cropMapPoint, MAX_CROP_TIP } from '@/tools/cropOutput';
import { layerQuadFromCorners, quadTransform } from '@/lib/layer/layerQuad';
import { layerDocumentCorners, layerRotationCenter, rotatePointAround } from '@/lib/layer/layerTransform';
import { moveFloorShadow } from '@/lib/selection/floorShadowMap';
import { cropGuides, flipGuides, rotateGuides90, scaleGuides, shiftGuidesForCanvas } from '@/lib/shell/guides';
import { isSelectionMaskFinite, materializeSelectionGeometry, planSelectionGeometry, type SelectionGeometryOperation, type SelectionGeometryPlan } from '@/lib/selection/selectionGeometry';
import { moveSavedSelections } from '@/lib/selection/savedSelectionGeometry';
import type { PointMovePlan } from './canvasPointMoves';

export type DocumentGeometryOperation =
  | { readonly kind: 'resize-canvas'; readonly width: number; readonly height: number; readonly anchor: CanvasAnchor }
  | { readonly kind: 'crop'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly angle?: number; readonly tip?: number;
      /** The side of a square output; with `outputHeightPixels` the width of one in the frame's own shape. */ readonly outputSquarePixels?: number; readonly outputHeightPixels?: number;
      /** The frame may start outside the photo and turn by any angle, which grows the canvas; what lies past the old edges is see-through. */
      readonly pastEdges?: true }
  | { readonly kind: 'scale-image'; readonly width: number; readonly height: number; readonly sampling?: 'bilinear' | 'nearest' }
  | { readonly kind: 'flip-horizontal' }
  | { readonly kind: 'flip-vertical' }
  | { readonly kind: 'rotate-90-cw' }
  | { readonly kind: 'rotate-90-ccw' }
  | { readonly kind: 'rotate-180' };

export type CropOperation = Extract<DocumentGeometryOperation, { readonly kind: 'crop' }>;

export interface DocumentGeometryResourceEntry {
  readonly layerId: string;
  readonly source: { readonly from: Size; readonly to: Size } | null;
  /** Masks owned by groups/adjustments, and canvas-bound mask changes, use document coordinates. */
  readonly mask: { readonly from: Size; readonly to: Size; readonly documentGrid: boolean } | null;
  readonly operation: 'none' | DocumentGeometryOperation['kind'];
  /** The crop, or the canvas resize as a crop, as seen from a mask that was moved or turned from its place on the frame's grid: cutting with it puts the mask back in place. */
  readonly movedMaskCrop?: CropOperation;
}

export interface DocumentGeometryPlan {
  readonly kind: 'planned';
  readonly expectedDocument: Document;
  readonly expectedDocumentId: string;
  readonly expectedRevision: number;
  readonly operation: DocumentGeometryOperation;
  readonly outputSize: Size;
  /** Where a point of the photo is after the step. */
  readonly mapPoint: (point: Point) => Point;
  /** Revision-neutral successor. The host owns the single history/revision publication. */
  readonly after: Document;
  readonly selectionOperation: SelectionGeometryOperation;
  readonly selectionPlan: SelectionGeometryPlan | null;
  /** Travels with the plan because start-up code publishes the step and must not load this maths. */
  readonly moveSavedSelections: typeof moveSavedSelections;
  readonly resourceEntries: readonly DocumentGeometryResourceEntry[];
  readonly predictedRetainedBytes: number;
}

export type DocumentGeometryPlanResult =
  | { readonly kind: 'no-op' }
  | { readonly kind: 'refused'; readonly reason: 'invalid-operation' | 'invalid-document' | 'invalid-quad' | 'unrepresentable-quad' }
  | DocumentGeometryPlan;

const ANCHOR_FACTORS: Record<CanvasAnchor, readonly [number, number]> = {
  'top-left': [0, 0], top: [0.5, 0], 'top-right': [1, 0], left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5],
  'bottom-left': [0, 1], bottom: [0.5, 1], 'bottom-right': [1, 1],
};

type DocumentPointMap = (point: Point) => Point;

function scaleGeometryLayoutFrames(frames: Document['layoutFrames'], from: Size, to: Size): Document['layoutFrames'] {
  const sx = to.w / from.w;
  const sy = to.h / from.h;
  const scaleInsets = (insets: { top: number; right: number; bottom: number; left: number }) => ({
    top: insets.top * sy, right: insets.right * sx, bottom: insets.bottom * sy, left: insets.left * sx,
  });
  return normalizeLayoutFrames(frames.map(frame => ({
    ...frame, x: frame.x * sx, y: frame.y * sy, width: frame.width * sx, height: frame.height * sy,
    gutter: frame.gutter * sx, margin: scaleInsets(frame.margin), safeArea: scaleInsets(frame.safeArea),
  })), to);
}

type DocumentGeometryKind = DocumentGeometryOperation['kind'];

function isFlip(kind: DocumentGeometryKind): boolean {
  return kind === 'flip-horizontal' || kind === 'flip-vertical';
}

function isQuarterTurn(kind: DocumentGeometryKind): boolean {
  return kind === 'rotate-90-cw' || kind === 'rotate-90-ccw';
}

function isRotation(kind: DocumentGeometryKind): boolean {
  return isQuarterTurn(kind) || kind === 'rotate-180';
}

/** Where a pixel of a rewritten photo layer came from, as unit positions; null when its own grid was only resampled. */
const PIXEL_ORIGIN = {
  'resize-canvas': null, 'crop': null, 'scale-image': null,
  'flip-horizontal': UNIT_FLIP_HORIZONTAL, 'flip-vertical': UNIT_FLIP_VERTICAL, 'rotate-180': UNIT_HALF_TURN,
  'rotate-90-cw': UNIT_TURN_CLOCKWISE, 'rotate-90-ccw': UNIT_TURN_COUNTERCLOCKWISE,
} as const satisfies Record<DocumentGeometryKind, unknown>;

/** The pose angle a whole-document rotation adds to an affine layer. */
function rotationRadians(kind: DocumentGeometryKind): number {
  return kind === 'rotate-180' ? Math.PI : kind === 'rotate-90-cw' ? Math.PI / 2 : -Math.PI / 2;
}

function validDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function validComputedLayerGeometry(layer: Layer): boolean {
  return validDimension(layer.sourceSize.w) && validDimension(layer.sourceSize.h)
    && Number.isFinite(layer.size.w) && Number.isFinite(layer.size.h)
    && layer.size.w >= 0 && layer.size.h >= 0
    && Number.isFinite(layer.offset.x) && Number.isFinite(layer.offset.y)
    && Number.isFinite(layer.rotation);
}

function canonicalOperation(input: DocumentGeometryOperation): DocumentGeometryOperation | null {
  switch (input?.kind) {
    case 'resize-canvas': return Object.freeze({ kind: 'resize-canvas', width: input.width, height: input.height, anchor: input.anchor });
    case 'crop': return Object.freeze({ kind: 'crop', x: input.x, y: input.y, width: input.width, height: input.height,
      ...(input.angle === undefined ? {} : { angle: input.angle }),
      ...(input.tip === undefined ? {} : { tip: input.tip }),
      ...(input.outputSquarePixels === undefined ? {} : { outputSquarePixels: input.outputSquarePixels }),
      ...(input.outputHeightPixels === undefined ? {} : { outputHeightPixels: input.outputHeightPixels }),
      ...(input.pastEdges === true ? { pastEdges: true } : {}) });
    case 'scale-image': return Object.freeze({ kind: 'scale-image', width: input.width, height: input.height, ...(input.sampling === undefined ? {} : { sampling: input.sampling }) });
    case 'flip-horizontal': return Object.freeze({ kind: 'flip-horizontal' });
    case 'flip-vertical': return Object.freeze({ kind: 'flip-vertical' });
    case 'rotate-90-cw': return Object.freeze({ kind: 'rotate-90-cw' });
    case 'rotate-90-ccw': return Object.freeze({ kind: 'rotate-90-ccw' });
    case 'rotate-180': return Object.freeze({ kind: 'rotate-180' });
    default: return null;
  }
}

function validDocument(document: Document): boolean {
  if (!(validDimension(document.width) && validDimension(document.height)
    && typeof document.id === 'string' && document.id.length > 0
    && Number.isSafeInteger(document.revision) && document.revision >= 0
    && document.layers.every((layer) => Number.isFinite(layer.offset.x) && Number.isFinite(layer.offset.y)
      && Number.isFinite(layer.rotation) && layer.size.w >= 0 && layer.size.h >= 0
      && Number.isFinite(layer.size.w) && Number.isFinite(layer.size.h)
      && validDimension(layer.sourceSize.w) && validDimension(layer.sourceSize.h)))) return false;
  const selection = document.selection;
  return selection === null || (selection.width === document.width && selection.height === document.height
    && selection.data.length === selection.width * selection.height
    && isSelectionMaskFinite(selection.data));
}

function sameSize(left: Size, right: Size): boolean {
  return left.w === right.w && left.h === right.h;
}

function mapCorners(layer: Layer, map: DocumentPointMap): readonly Point[] {
  return layerDocumentCorners(layer).map(map);
}

function quadForMappedCorners(layer: Layer, map: DocumentPointMap): LayerQuad | null {
  const quad = layerQuadFromCorners(mapCorners(layer, map));
  return quad && quadTransform({ size: layer.size, quad }) ? quad : null;
}

function permuteQuad(corners: readonly Point[], operation: DocumentGeometryOperation['kind']): readonly Point[] {
  const order = operation === 'flip-horizontal' ? [1, 0, 3, 2]
    : operation === 'flip-vertical' ? [3, 2, 1, 0]
      : operation === 'rotate-90-cw' ? [3, 0, 1, 2]
        : operation === 'rotate-90-ccw' ? [1, 2, 3, 0] : operation === 'rotate-180' ? [2, 3, 0, 1] : [0, 1, 2, 3];
  return order.map((index) => corners[index] as Point);
}

function mapRasterQuad(layer: Layer, map: DocumentPointMap, operation: DocumentGeometryOperation['kind']): LayerQuad | null {
  return layerQuadFromCorners(permuteQuad(mapCorners(layer, map), operation));
}

function affineFromMappedCenter(layer: Layer, map: DocumentPointMap, rotation: number): Pick<Layer, 'offset' | 'rotation'> {
  return affineAtMappedCenter(map(layerRotationCenter(layer)), layer.size, rotation);
}

function affineAtMappedCenter(mappedCenter: Point, size: Size, rotation: number): Pick<Layer, 'offset' | 'rotation'> {
  // Layer's affine rotation is around offset + size / 2. Its origin is not
  // itself rotated, so placing the mapped center is simply offset = center-half.
  return { offset: { x: mappedCenter.x - size.w / 2, y: mappedCenter.y - size.h / 2 }, rotation };
}

function editableLayer(layer: Layer): boolean {
  return layer.type === 'raster' && (layer.text !== undefined || layer.vector !== undefined);
}

function movedMaskCrop(layer: Layer, crop: CropOperation): CropOperation | null {
  const apart = layer.maskProperties?.offset;
  const moved = { x: layer.offset.x + (apart?.x ?? 0), y: layer.offset.y + (apart?.y ?? 0) };
  if (!layer.hasMask || moved.x === 0 && moved.y === 0 && layer.rotation === 0) return null;
  const turned = rotatePointAround(moved, { x: 0, y: 0 }, crop.angle ?? 0);
  return Object.freeze({ ...crop, x: crop.x - turned.x, y: crop.y - turned.y, angle: (crop.angle ?? 0) + layer.rotation });
}

function resourceEntry(
  layer: Layer,
  operation: DocumentGeometryOperation,
  source: { readonly from: Size; readonly to: Size } | null,
  mask: { readonly from: Size; readonly to: Size; readonly documentGrid: boolean } | null,
): DocumentGeometryResourceEntry {
  return { layerId: layer.id, source, mask, operation: source || mask ? operation.kind : 'none' };
}

const STYLE_PIXEL_PARAMS = ['distance', 'size', 'width'] as const;

/** Angle in (-180, 180], the range the style panel's slider shows. */
function normalizedStyleAngle(degrees: number): number {
  const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * Turns a style angle with the picture. Layer textures are bottom-up, so shadows
 * and bevel light point along (cos, sin) in y-down document space while the
 * gradient overlay points along (cos, -sin): a quarter turn moves them opposite ways.
 */
function reorientedStyleAngle(angle: number, type: Layer['styles'][number]['type'], kind: DocumentGeometryKind): number {
  const quarter = type === 'gradient-overlay' ? -90 : 90;
  const turned = kind === 'flip-horizontal' ? 180 - angle
    : kind === 'flip-vertical' ? -angle
      : kind === 'rotate-90-cw' ? angle + quarter
        : kind === 'rotate-90-ccw' ? angle - quarter
          : kind === 'rotate-180' ? angle + 180 : angle;
  return normalizedStyleAngle(turned);
}

/** Shadows, glows and outlines at the size of a picture drawn larger or smaller. */
export const scaledStyles = (styles: Layer['styles'], scale: number): Layer['styles'] => transformLayerStyles(styles, 'scale-image', scale, 0);

/** Pixel sizes follow the picture's scale; directions follow its turn or flip, `turn` being a free turn in degrees. Never mutates. */
function transformLayerStyles(styles: Layer['styles'], kind: DocumentGeometryKind, scale: number, turn: number): Layer['styles'] {
  const reorients = isFlip(kind) || isRotation(kind) || turn !== 0;
  if (styles.length === 0 || (scale === 1 && !reorients)) return styles;
  return styles.map((style) => {
    const params = { ...style.params };
    if (scale !== 1) {
      for (const name of STYLE_PIXEL_PARAMS) {
        const value = params[name];
        if (typeof value === 'number' && Number.isFinite(value)) params[name] = Math.round(value * scale * 100) / 100;
      }
    }
    if (reorients && typeof params.angle === 'number' && Number.isFinite(params.angle)) {
      params.angle = turn === 0 ? reorientedStyleAngle(params.angle, style.type, kind)
        : Math.round(normalizedStyleAngle(params.angle + (style.type === 'gradient-overlay' ? -turn : turn)) * 100) / 100;
    }
    return { ...style, params };
  });
}

function mappedAnnotations(document: Document, map: DocumentPointMap, output: Size, clip: boolean): Document['annotations'] {
  return document.annotations.flatMap((annotation) => {
    const point = map(annotation);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return [];
    if (clip && (point.x < 0 || point.y < 0 || point.x > output.w || point.y > output.h)) return [];
    return [{ ...annotation, x: point.x, y: point.y }];
  });
}

/**
 * Builds only metadata and symbolic resource work. It never allocates a selection
 * buffer. Callers must admit `predictedRetainedBytes`, then materialize at their
 * currentness fence with {@link materializeDocumentGeometryPlan}.
 */
export function planDocumentGeometry(before: Document, input: DocumentGeometryOperation): DocumentGeometryPlanResult {
  if (!validDocument(before)) return { kind: 'refused', reason: 'invalid-document' };
  const operation = canonicalOperation(input);
  if (!operation) return { kind: 'refused', reason: 'invalid-operation' };
  for (const layer of before.layers) {
    if (layer.quad && (layer.type !== 'raster' || layerQuadFromCorners(layer.quad.corners) === null || quadTransform(layer) === null)) return { kind: 'refused', reason: 'invalid-quad' };
  }

  let output: Size;
  let map: DocumentPointMap;
  let placeMask = (_before: Layer, after: Layer) => after;
  let selectionOperation: SelectionGeometryOperation;
  let guides = before.guides;
  let layoutFrames = before.layoutFrames;
  let annotations = before.annotations;
  let isIdentity = false;
  let cropScale = 1;
  /** The operation as a crop, when it cuts a moved mask back into place. */
  let maskCrop = null as CropOperation | null;
  if (operation.kind === 'resize-canvas') {
    if (!validDimension(operation.width) || !validDimension(operation.height) || !Object.prototype.hasOwnProperty.call(ANCHOR_FACTORS, operation.anchor)) return { kind: 'refused', reason: 'invalid-operation' };
    output = { w: operation.width, h: operation.height };
    isIdentity = sameSize(output, { w: before.width, h: before.height });
    const factor = ANCHOR_FACTORS[operation.anchor];
    const delta = { x: Math.round((output.w - before.width) * factor[0]), y: Math.round((output.h - before.height) * factor[1]) };
    map = (point) => ({ x: point.x + delta.x, y: point.y + delta.y });
    guides = shiftGuidesForCanvas(before.guides, delta, { width: output.w, height: output.h });
    layoutFrames = shiftLayoutFramesForCanvas(before.layoutFrames, delta, output);
    maskCrop = { kind: 'crop', x: -delta.x, y: -delta.y, width: output.w, height: output.h };
    selectionOperation = { kind: 'resize', width: output.w, height: output.h, offset: delta };
    annotations = mappedAnnotations(before, map, output, true);
  } else if (operation.kind === 'crop') {
    if (!validDimension(operation.width) || !validDimension(operation.height) || !Number.isSafeInteger(operation.x) || !Number.isSafeInteger(operation.y)
      || (operation.angle !== undefined && (!Number.isFinite(operation.angle) || (!operation.pastEdges && Math.abs(operation.angle) > Math.PI / 4)))
      || (operation.tip !== undefined && (!Number.isFinite(operation.tip) || Math.abs(operation.tip) > MAX_CROP_TIP))
      || !operation.pastEdges && (operation.x < 0 || operation.y < 0 || operation.x + operation.width > before.width || operation.y + operation.height > before.height)) return { kind: 'refused', reason: 'invalid-operation' };
    maskCrop = operation;
    const frame = { w: operation.width, h: operation.height };
    const { outputSquarePixels: width, outputHeightPixels: height } = operation;
    // Another shape than the frame's would stretch the photo; a side rounded to whole pixels may be one off.
    if (width === undefined ? height !== undefined : !validDimension(width) || (height === undefined ? frame.w !== frame.h
      : !validDimension(height) || Math.abs(width * frame.h - height * frame.w) > Math.max(frame.w, frame.h))) return { kind: 'refused', reason: 'invalid-operation' };
    output = width === undefined ? frame : { w: width, h: height ?? width };
    cropScale = output.w / frame.w;
    isIdentity = !operation.angle && !operation.tip && cropScale === 1 && operation.x === 0 && operation.y === 0 && sameSize(frame, { w: before.width, h: before.height });
    map = (point) => {
      const mapped = cropMapPoint(point, before, operation.angle ?? 0, operation.tip ?? 0);
      return { x: (mapped.x - operation.x) * cropScale, y: (mapped.y - operation.y) * cropScale };
    };
    if (operation.angle || cropScale !== 1) {
      placeMask = (_, layer) => mapLayerMaskOffset(layer, (offset) => {
        const rotated = rotatePointAround(offset, { x: 0, y: 0 }, operation.angle ?? 0);
        return { x: rotated.x * cropScale, y: rotated.y * cropScale };
      });
    }
    const crop = { x: operation.x, y: operation.y, ...frame };
    guides = cropGuides(before.guides, crop);
    layoutFrames = cropLayoutFrames(before.layoutFrames, crop);
    if (cropScale !== 1) {
      guides = scaleGuides(guides, { width: frame.w, height: frame.h }, { width: output.w, height: output.h });
      layoutFrames = scaleGeometryLayoutFrames(layoutFrames, frame, output);
    }
    // SelectionGeometry's destination sampler reads source at destination minus
    // offset, so crop's source origin is represented by the negative shift.
    selectionOperation = { kind: 'crop', width: output.w, height: output.h, offset: { x: -operation.x, y: -operation.y },
      ...(operation.angle ? { angle: operation.angle } : {}), ...(operation.tip ? { tip: operation.tip } : {}), ...(cropScale !== 1 ? { scale: cropScale } : {}) };
    annotations = mappedAnnotations(before, map, output, true);
  } else if (operation.kind === 'scale-image') {
    if (!validDimension(operation.width) || !validDimension(operation.height) || (operation.sampling !== undefined && operation.sampling !== 'bilinear' && operation.sampling !== 'nearest')) return { kind: 'refused', reason: 'invalid-operation' };
    output = { w: operation.width, h: operation.height };
    isIdentity = sameSize(output, { w: before.width, h: before.height });
    const sx = output.w / before.width;
    const sy = output.h / before.height;
    map = (point) => ({ x: point.x * sx, y: point.y * sy });
    placeMask = (layer, next) => {
      const positioned = layer.type !== 'raster' && layer.hasMask && (layer.offset.x !== 0 || layer.offset.y !== 0)
        ? { ...next, offset: map(layer.offset) } : next;
      return mapLayerMaskOffset(positioned, map);
    };
    guides = scaleGuides(before.guides, { width: before.width, height: before.height }, { width: output.w, height: output.h });
    layoutFrames = scaleGeometryLayoutFrames(before.layoutFrames, { w: before.width, h: before.height }, output);
    selectionOperation = { kind: 'scale', width: output.w, height: output.h, sampling: operation.sampling };
    annotations = mappedAnnotations(before, map, output, false);
  } else {
    output = isQuarterTurn(operation.kind) ? { w: before.height, h: before.width } : { w: before.width, h: before.height };
    const horizontal = operation.kind === 'flip-horizontal';
    const clockwise = operation.kind === 'rotate-90-cw';
    map = (point) => reorientPoint(point, operation.kind, before.width, before.height);
    placeMask = (layer, next) => reorientLayerMask(layer, next, operation.kind);
    guides = isFlip(operation.kind)
      ? flipGuides(before.guides, horizontal ? 'horizontal' : 'vertical', { width: before.width, height: before.height })
      : rotateGuides90(before.guides, clockwise, { width: before.width, height: before.height });
    layoutFrames = isFlip(operation.kind)
      ? flipLayoutFrames(before.layoutFrames, horizontal ? 'horizontal' : 'vertical', { w: before.width, h: before.height })
      : rotateLayoutFrames90(before.layoutFrames, clockwise, { w: before.width, h: before.height });
    if (operation.kind === 'rotate-180') {
      guides = flipGuides(flipGuides(before.guides, 'horizontal', { width: before.width, height: before.height }), 'vertical', { width: before.width, height: before.height });
      layoutFrames = flipLayoutFrames(flipLayoutFrames(before.layoutFrames, 'horizontal', output), 'vertical', output);
    }
    selectionOperation = { kind: operation.kind };
    annotations = mappedAnnotations(before, map, output, false);
  }
  if (isIdentity) return { kind: 'no-op' };

  const scaleX = output.w / before.width;
  const scaleY = output.h / before.height;
  const flip = isFlip(operation.kind);
  const quarterTurn = isQuarterTurn(operation.kind);
  const rotation = isRotation(operation.kind);
  const resourceEntries: DocumentGeometryResourceEntry[] = [];
  const styleScale = operation.kind === 'scale-image' ? Math.sqrt(scaleX * scaleY) : operation.kind === 'crop' ? cropScale : 1;
  // Straighten levels the photo under its light; turning the whole image carries the light along, as a quarter turn does.
  const styleTurn = operation.kind === 'crop' && operation.pastEdges ? (operation.angle ?? 0) * 180 / Math.PI : 0;
  const withStyles = (layer: Layer): Layer => {
    const styles = transformLayerStyles(layer.styles, operation.kind, styleScale, styleTurn);
    return styles === layer.styles ? layer : { ...layer, styles };
  };
  // A group's and an adjustment layer's areas lie on the canvas, so they follow the picture as it moves under it.
  const documentAreas = (effects: AdjustmentNode[]): AdjustmentNode[] => {
    if (operation.kind === 'scale-image') return effects;
    const forward = operation.kind === 'crop' && operation.tip
      ? homographyFromRect(1, 1, [map({ x: 0, y: 0 }), map({ x: before.width, y: 0 }), map({ x: before.width, y: before.height }), map({ x: 0, y: before.height })])
      : (() => {
          const [origin, right, down] = [map({ x: 0, y: 0 }), map({ x: before.width, y: 0 }), map({ x: 0, y: before.height })];
          return [right.x - origin.x, down.x - origin.x, origin.x, right.y - origin.y, down.y - origin.y, origin.y, 0, 0, 1] as const;
        })();
    const newFromOld = forward && invertHomography(forward);
    return newFromOld ? remapAdjustmentAreas(effects, composeHomography(newFromOld, unitRectMap(0, 0, output.w, output.h))) : effects;
  };
  const layers: Layer[] = [];
  for (const layer of before.layers) {
    if (layer.type !== 'raster') {
      const size = { w: output.w, h: output.h };
      const from = { w: before.width, h: before.height };
      const placed = { ...layer, sourceSize: { ...size }, size: { ...size }, ...(layer.addedLight ? { addedLight: moveAddedLight(layer.addedLight, map, from, output) } : {}) };
      const next = layer.type === 'group' ? { ...placed, effects: documentAreas(layer.effects) }
        : { ...placed, offset: layer.hasMask ? layer.offset : { x: 0, y: 0 }, effects: moveFloorShadow(documentAreas(layer.effects), map, from, output) };
      // A canvas that only grows cuts nothing off, so a mask moved apart from its look keeps the move and the part of it outside the photo.
      const cuts = operation.kind === 'crop' || output.w < before.width || output.h < before.height || layer.rotation !== 0;
      const movedCrop = maskCrop && cuts ? movedMaskCrop(layer, maskCrop) : null;
      // The cut mask lies in place again, so nothing is left of the move.
      layers.push(withStyles(movedCrop || operation.kind === 'crop' && layer.hasMask ? { ...next, offset: { x: 0, y: 0 }, rotation: 0,
        ...(next.maskProperties?.offset ? { maskProperties: { ...next.maskProperties, offset: undefined } } : {}) } : placeMask(layer, next)));
      // A layer without pixels has its mask to change and nothing else.
      resourceEntries.push({ ...resourceEntry(layer, operation, null, layer.hasMask
        ? { from: { w: before.width, h: before.height }, to: output, documentGrid: true }
        : null), ...(movedCrop ? { movedMaskCrop: movedCrop } : {}) });
      continue;
    }
    const editable = editableLayer(layer);
    const physical = !editable && (operation.kind === 'scale-image' || flip || rotation);
    const nextSource = physical && operation.kind === 'scale-image'
      ? { w: Math.max(1, Math.round(layer.sourceSize.w * scaleX)), h: Math.max(1, Math.round(layer.sourceSize.h * scaleY)) }
      : physical && quarterTurn ? { w: layer.sourceSize.h, h: layer.sourceSize.w } : layer.sourceSize;
    const nextSize = physical && operation.kind === 'scale-image'
      ? { w: layer.size.w * scaleX, h: layer.size.h * scaleY }
      : physical && quarterTurn ? { w: layer.size.h, h: layer.size.w } : layer.size;
    let next: Layer;
    if (operation.kind === 'crop' && operation.tip) {
      const quad = quadForMappedCorners(layer, map);
      if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
      next = { ...layer, quad };
    } else if (operation.kind === 'crop' && cropScale !== 1) {
      // Scale the placed photo with the crop instead of replacing the source texture.
      if (layer.quad) {
        const quad = quadForMappedCorners(layer, map);
        if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
        next = { ...layer, quad };
      } else {
        const size = { w: layer.size.w * cropScale, h: layer.size.h * cropScale };
        next = { ...layer, ...affineAtMappedCenter(map(layerRotationCenter(layer)), size, layer.rotation + (operation.angle ?? 0)), size };
      }
    } else if (editable) {
      const needsQuad = Boolean(layer.quad) || flip
        || (operation.kind === 'scale-image' && scaleX !== scaleY && Math.abs(layer.rotation) > 1e-12);
      if (needsQuad) {
        const quad = quadForMappedCorners(layer, map);
        if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
        next = { ...layer, quad };
      } else if (rotation) {
        next = { ...layer, ...affineFromMappedCenter(layer, map, layer.rotation + rotationRadians(operation.kind)) };
      } else if (operation.kind === 'scale-image') {
        const size = { w: layer.size.w * scaleX, h: layer.size.h * scaleY };
        next = { ...layer, ...affineAtMappedCenter(map(layerRotationCenter(layer)), size, layer.rotation), size };
      } else {
        next = { ...layer, ...affineFromMappedCenter(layer, map, layer.rotation + (operation.kind === 'crop' ? operation.angle ?? 0 : 0)) };
      }
    } else if (physical && flip && layer.quad) {
      // The source bytes have moved. Keep the four source-corner correspondences
      // explicit instead of pretending a positive-size affine can encode a reflection.
      const quad = mapRasterQuad(layer, map, operation.kind);
      if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
      next = { ...layer, sourceSize: nextSource, size: nextSize, quad };
    } else if (physical && flip) {
      // The physical source reflection cancels the document reflection. Their
      // conjugation reverses only the residual affine rotation, so no quad is needed.
      next = { ...layer, ...affineAtMappedCenter(map(layerRotationCenter(layer)), nextSize, layer.rotation === 0 ? 0 : -layer.rotation) };
    } else if (physical && rotation && layer.quad) {
      const quad = mapRasterQuad(layer, map, operation.kind);
      if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
      next = { ...layer, sourceSize: nextSource, size: nextSize, quad };
    } else if (physical && rotation) {
      // Reoriented bytes carry the quarter turn. The layer's residual rotation
      // therefore remains untouched while its old center follows the document map.
      const center = map(layerRotationCenter(layer));
      next = { ...layer, sourceSize: nextSource, size: nextSize, offset: { x: center.x - nextSize.w / 2, y: center.y - nextSize.h / 2 } };
    } else if (layer.quad) {
      const quad = physical ? mapRasterQuad(layer, map, operation.kind) : quadForMappedCorners(layer, map);
      if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
      next = { ...layer, sourceSize: nextSource, size: nextSize, quad };
    } else if (rotation) {
      next = { ...layer, sourceSize: nextSource, size: nextSize, ...affineFromMappedCenter({ ...layer, size: nextSize }, map, layer.rotation + rotationRadians(operation.kind)) };
    } else if (operation.kind === 'scale-image') {
      if (Math.abs(layer.rotation) > 1e-12 && scaleX !== scaleY) {
        const quad = quadForMappedCorners(layer, map);
        if (!quad) return { kind: 'refused', reason: 'unrepresentable-quad' };
        next = { ...layer, sourceSize: nextSource, size: nextSize, quad };
      } else {
        next = { ...layer, sourceSize: nextSource, size: nextSize, ...affineAtMappedCenter(map(layerRotationCenter(layer)), nextSize, layer.rotation) };
      }
    } else {
      next = { ...layer, ...affineFromMappedCenter(layer, map, layer.rotation + (operation.kind === 'crop' ? operation.angle ?? 0 : 0)) };
    }
    const pixelOrigin = physical ? PIXEL_ORIGIN[operation.kind] : null;
    if (pixelOrigin) next = { ...next, effects: remapAdjustmentAreas(next.effects, pixelOrigin) };
    if (!validComputedLayerGeometry(next)) return { kind: 'refused', reason: 'invalid-document' };
    layers.push(withStyles(placeMask(layer, next)));
    resourceEntries.push(resourceEntry(layer, operation,
      physical ? { from: layer.sourceSize, to: nextSource } : null,
      layer.hasMask && physical
        ? { from: layer.sourceSize, to: nextSource, documentGrid: false }
        : null));
  }

  const after: Document = { ...before, width: output.w, height: output.h, guides, annotations, layoutFrames, layers };
  let selectionPlan: SelectionGeometryPlan | null;
  try {
    selectionPlan = planSelectionGeometry(before.selection, selectionOperation);
  } catch {
    return { kind: 'refused', reason: 'invalid-document' };
  }
  // `after` still holds the source selection. Swap exactly what the estimator billed for it (its
  // view length) for the planned output: subtracting the backing allocation instead under-predicts,
  // or refuses, a selection that views a larger buffer. An unchanged selection stays as billed.
  const billedSourceSelectionBytes = after.selection?.data.byteLength ?? 0;
  const nextSelectionBytes = selectionPlan?.outputBytes ?? billedSourceSelectionBytes;
  const retained = estimateDocumentRetainedBytes(after) - billedSourceSelectionBytes + nextSelectionBytes;
  if (!Number.isSafeInteger(retained) || retained < 0) return { kind: 'refused', reason: 'invalid-document' };
  return { kind: 'planned', expectedDocument: before, expectedDocumentId: before.id, expectedRevision: before.revision, operation, outputSize: output, mapPoint: map, after, selectionOperation, selectionPlan, moveSavedSelections, resourceEntries, predictedRetainedBytes: retained };
}

/**
 * The move of a step that draws the photo anew inside a frame: `center` of the photo lies in the middle of `output`, at
 * `scale` and turned by `angle` (radians). Null when the picture stays where it was.
 */
export function planPhotoPlacement(before: Document, { angle = 0, center, output, scale }: {
  readonly angle?: number; readonly center: Point; readonly output: Size; readonly scale: number;
}): PointMovePlan | null {
  const middle = { x: before.width / 2, y: before.height / 2 };
  const turned = rotatePointAround(center, middle, angle);
  // Coverage is sampled from whole pixels of the photo, so the frame starts on one.
  const x = Math.round(turned.x - output.w / 2 / scale), y = Math.round(turned.y - output.h / 2 / scale);
  if (!angle && scale === 1 && x === 0 && y === 0 && output.w === before.width && output.h === before.height) return null;
  return {
    expectedDocument: before,
    outputSize: output,
    operation: { kind: 'crop', x, y, width: Math.round(output.w / scale), height: Math.round(output.h / scale), ...(angle ? { angle } : {}), pastEdges: true },
    mapPoint: (point) => {
      const at = rotatePointAround(point, center, angle);
      return { x: output.w / 2 + (at.x - center.x) * scale, y: output.h / 2 + (at.y - center.y) * scale };
    },
    selectionOperation: { kind: 'crop', width: output.w, height: output.h, offset: { x: -x, y: -y }, ...(angle ? { angle } : {}), ...(scale !== 1 ? { scale } : {}) },
    moveSavedSelections,
    resourceEntries: [],
  };
}

/** Applies an already-admitted selection result only while the exact plan source is current. */
export function materializeDocumentGeometryPlan(
  plan: DocumentGeometryPlan,
  current: Document,
): Document | null {
  if (current !== plan.expectedDocument || current.id !== plan.expectedDocumentId || current.revision !== plan.expectedRevision) return null;
  const nextSelection = plan.selectionPlan ? materializeSelectionGeometry(plan.selectionPlan) : current.selection;
  return { ...plan.after, selection: nextSelection?.bounds ? nextSelection : null };
}
