import {
  applyHomography,
  homographyFromUnitSquare,
  invertHomography,
  type Homography,
} from '@/lib/homography';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import {
  adjustmentAreaFor, documentAdjustmentAreaRecords, knownAdjustmentArea, rememberAdjustmentArea, resolveAdjustmentArea,
  type AdjustmentArea, type AdjustmentAreaRecord,
} from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import {
  createSavedSelection,
  decodeSavedSelectionCoverage,
  validateSavedSelection,
  type SavedSelection,
} from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask, isKnownFullSelection, type Selection } from '@/model/Selection';

export const MISSING_AREA_REASON = 'missing-area';
/** Coverage all areas of one document may hold together: as much as one soft area over a 16,384 x 16,384 picture. */
export const MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES = 256 * 1024 * 1024;
export const ADJUSTMENT_AREA_LIMIT_MESSAGE =
  'The areas of this document’s adjustments would need more than 256 MB of memory. Choose Cover Whole Layer on an adjustment that has an area, or press Cmd+D, then try again.';

const RECORD_NAME = 'Area';

/** One record per live selection, so several adjustments under one marquee share it. `null` covers everything. */
const captured = new WeakMap<Selection, {
  readonly data: Float32Array;
  readonly record: AdjustmentAreaRecord | null;
}>();

function newAreaId(): string {
  return `area-${crypto.randomUUID()}`;
}

function withMap(area: AdjustmentArea, map: Homography): AdjustmentArea {
  const record = resolveAdjustmentArea(area);
  return record ? adjustmentAreaFor(record, map) : { id: area.id, map };
}

function coversEverything(record: AdjustmentAreaRecord): boolean {
  if (record.bounds.w !== record.width || record.bounds.h !== record.height) return false;
  const step = record.encoding === 'rle8' ? 2 : 1;
  for (let index = 0; index < record.data.length; index += step) {
    if (record.data[index] !== 255) return false;
  }
  return true;
}

export type CapturedAdjustmentArea =
  | { readonly kind: 'whole' }
  | { readonly kind: 'area'; readonly record: AdjustmentAreaRecord };

const WHOLE: CapturedAdjustmentArea = Object.freeze({ kind: 'whole' });

/**
 * The area a new adjustment takes from the selection. Nothing selected and Select All both mean the whole layer. No
 * selection is too large: its area is at most a quarter of the memory the selection itself already takes.
 */
export function captureSelectionArea(selection: Selection | null | undefined): CapturedAdjustmentArea {
  if (!selection?.bounds || isKnownFullSelection(selection)) return WHOLE;
  let entry = captured.get(selection);
  if (!entry || entry.data !== selection.data) {
    const record = createSavedSelection({ id: newAreaId(), name: RECORD_NAME, selection, maxBytes: Infinity });
    entry = { data: selection.data, record: !record || coversEverything(record) ? null : rememberAdjustmentArea(record) };
    captured.set(selection, entry);
  }
  return entry.record ? { kind: 'area', record: entry.record } : WHOLE;
}

/** Row-major product: the result applies `second` first, then `first`. Scaled so w stays positive over the unit square. */
export function composeHomography(first: Homography, second: Homography): Homography {
  const out = new Array<number>(9);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      out[row * 3 + column] = first[row * 3]! * second[column]!
        + first[row * 3 + 1]! * second[column + 3]!
        + first[row * 3 + 2]! * second[column + 6]!;
    }
  }
  const centre = out[6]! * 0.5 + out[7]! * 0.5 + out[8]!;
  const scale = Number.isFinite(centre) && centre !== 0 ? 1 / centre : 1;
  return out.map((value) => value * scale) as unknown as Homography;
}

/** From the unit square to a rectangle. */
export function unitRectMap(x: number, y: number, width: number, height: number): Homography {
  return [width, 0, x, 0, height, y, 0, 0, 1];
}

/**
 * From the unit square over a layer's own effect pixels to document pixels. A photo layer's effects run on its own
 * pixels before it is placed; a group's and an adjustment layer's run on the document.
 */
export function layerUnitMap(layer: Layer, documentWidth: number, documentHeight: number): Homography {
  if (layer.type !== 'raster') return unitRectMap(0, 0, documentWidth, documentHeight);
  const corners = layerDocumentCorners(layer);
  const [topLeft, topRight, , bottomLeft] = corners;
  return (layer.quad ? homographyFromUnitSquare(corners) : null) ?? [
    topRight.x - topLeft.x, bottomLeft.x - topLeft.x, topLeft.x,
    topRight.y - topLeft.y, bottomLeft.y - topLeft.y, topLeft.y,
    0, 0, 1,
  ];
}

/** The middle of a node's area on the canvas; null when it has none or its coverage is lost. */
export function adjustmentAreaCenter(document: Pick<Document, 'width' | 'height'>, layer: Layer, node: AdjustmentNode): { x: number; y: number } | null {
  const record = node.area ? resolveAdjustmentArea(node.area) : null;
  const unitFromRecord = record ? invertHomography(node.area!.map) : null;
  if (!record || !unitFromRecord) return null;
  const { x, y, w, h } = record.bounds;
  return applyHomography(composeHomography(layerUnitMap(layer, document.width, document.height), unitFromRecord), { x: x + w / 2, y: y + h / 2 });
}

/** Rewrites areas when pixels moved inside the layer. `oldFromNew` takes a new unit position to where it came from. */
export function remapAdjustmentAreas(effects: AdjustmentNode[], oldFromNew: Homography): AdjustmentNode[] {
  return effects.some((node) => node.area)
    ? effects.map((node) => node.area ? { ...node, area: withMap(node.area, composeHomography(node.area.map, oldFromNew)) } : node)
    : effects;
}

/**
 * Rewrites areas when the layer's pixel box changed while the picture stayed put. Both maps go from the unit square to
 * the same document pixels.
 */
export function rebaseAdjustmentAreas(effects: AdjustmentNode[], before: Homography, after: Homography): AdjustmentNode[] {
  if (!effects.some((node) => node.area)) return effects;
  const inverse = invertHomography(before);
  return inverse ? remapAdjustmentAreas(effects, composeHomography(inverse, after)) : effects;
}

/** Where a mirrored or turned pixel came from, in unit positions. */
export const UNIT_FLIP_HORIZONTAL: Homography = [-1, 0, 1, 0, 1, 0, 0, 0, 1];
export const UNIT_FLIP_VERTICAL: Homography = [1, 0, 0, 0, -1, 1, 0, 0, 1];
export const UNIT_TURN_CLOCKWISE: Homography = [0, 1, 0, -1, 0, 1, 0, 0, 1];
export const UNIT_TURN_COUNTERCLOCKWISE: Homography = [0, -1, 1, 1, 0, 0, 0, 0, 1];
export const UNIT_HALF_TURN: Homography = [-1, 0, 1, 0, -1, 1, 0, 0, 1];

/** True when `area` was made from exactly this selection. */
export function areaMadeFromSelection(area: AdjustmentArea, selection: Selection | null | undefined): boolean {
  const entry = selection ? captured.get(selection) : undefined;
  return entry !== undefined && entry.data === selection!.data && entry.record?.id === area.id;
}

/** True while the area still covers the pixels it was made over: neither moved with its layer nor remapped inside it. */
export function areaStayedPut(document: Pick<Document, 'width' | 'height'>, layer: Layer, area: AdjustmentArea): boolean {
  const here = composeHomography(layerUnitMap(layer, document.width, document.height), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const made = composeHomography(area.map, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  return here.every((value, index) => Math.abs(value - made[index]!) < 1e-6 * Math.max(1, Math.abs(value)));
}

/** Ties a cloned document to its records, so they outlast the document it was cloned from. */
export function keepAdjustmentAreas<T extends Pick<Document, 'layers'>>(document: T): T {
  documentAdjustmentAreaRecords(document);
  return document;
}

export function documentHasAdjustmentAreas(document: Pick<Document, 'layers'>): boolean {
  return document.layers.some((layer) => layer.effects.some((node) => node.area));
}

export type AreaStampedNode =
  | { readonly ok: true; readonly node: AdjustmentNode }
  | { readonly ok: false; readonly message: string };

export function withoutAdjustmentArea(node: AdjustmentNode): AdjustmentNode {
  if (!node.area) return node;
  const { area: _area, ...rest } = node;
  return rest;
}

/** Gives a node the area selected right now on `layer`. With nothing selected it covers the whole layer. */
export function stampAdjustmentArea(
  document: Pick<Document, 'layers' | 'selection' | 'width' | 'height'>,
  layer: Layer,
  node: AdjustmentNode,
): AreaStampedNode {
  const area = captureSelectionArea(document.selection);
  if (area.kind === 'whole') return { ok: true, node: withoutAdjustmentArea(node) };
  const records = documentAdjustmentAreaRecords(document);
  // The first area always fits, however large the picture.
  if (records.length > 0 && !records.includes(area.record)) {
    const total = records.reduce((sum, record) => sum + record.data.byteLength, area.record.data.byteLength);
    if (total > MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES) return { ok: false, message: ADJUSTMENT_AREA_LIMIT_MESSAGE };
  }
  const { selection: _selection, ...rest } = node;
  return {
    ok: true,
    node: { ...rest, area: adjustmentAreaFor(area.record, layerUnitMap(layer, document.width, document.height)) },
  };
}

/** {@link stampAdjustmentArea} for several nodes at once; a refusal refuses them all. */
export function stampAdjustmentAreas(
  document: Pick<Document, 'layers' | 'selection' | 'width' | 'height'>,
  layer: Layer,
  nodes: readonly AdjustmentNode[],
): { readonly ok: true; readonly nodes: AdjustmentNode[] } | { readonly ok: false; readonly message: string } {
  const stamped: AdjustmentNode[] = [];
  for (const node of nodes) {
    const result = stampAdjustmentArea(document, layer, node);
    if (!result.ok) return result;
    stamped.push(result.node);
  }
  return { ok: true, nodes: stamped };
}

export type AdjustmentsAdded =
  | { readonly ok: true; readonly document: Document; readonly nodes: readonly AdjustmentNode[] }
  | { readonly ok: false; readonly message: string };

/**
 * Puts new adjustments on top of a layer's stack, in the area selected right now. Every way of adding one goes
 * through here, and so does its preview, so what was previewed is what is added.
 */
export function addAdjustments(document: Document, layerId: string, nodes: readonly AdjustmentNode[]): AdjustmentsAdded {
  const layer = document.layers.find((candidate) => candidate.id === layerId);
  if (!layer) return { ok: true, document, nodes };
  const stamped = stampAdjustmentAreas(document, layer, nodes);
  if (!stamped.ok) return stamped;
  return {
    ok: true,
    document: updateLayer(document, layerId, (current) => ({ ...current, effects: [...current.effects, ...stamped.nodes] })),
    nodes: stamped.nodes,
  };
}

/** Moves one existing adjustment to the current selection or to the whole layer. The only edit that changes an area. */
export function moveAdjustmentArea(
  document: Document,
  layerId: string,
  nodeId: string,
  to: 'selection' | 'whole',
): { readonly ok: true; readonly document: Document } | { readonly ok: false; readonly message: string } {
  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const node = layer?.effects.find((candidate) => candidate.id === nodeId);
  if (!layer || !node) return { ok: true, document };
  const { selection: _selection, ...rest } = withoutAdjustmentArea(node);
  if (rest.disabledReason === MISSING_AREA_REASON) {
    delete rest.disabledReason;
    rest.enabled = true;
  }
  // Without its old area, which this one replaces and so must not count against the limit.
  const others = updateLayer(document, layerId, (current) => ({ ...current, effects: current.effects.filter(({ id }) => id !== nodeId) }));
  const moved = to === 'whole' ? { ok: true as const, node: rest } : stampAdjustmentArea(others, layer, rest);
  if (!moved.ok) return moved;
  if (adjustmentAreaKey(moved.node.area) === adjustmentAreaKey(node.area) && moved.node.enabled === node.enabled) return { ok: true, document };
  return {
    ok: true,
    document: updateLayer(document, layerId, (current) => ({
      ...current,
      effects: current.effects.map((candidate) => candidate.id === nodeId ? moved.node : candidate),
    })),
  };
}

/** Always names an area, so that saving and opening the document again cannot turn the gap into the whole layer. */
function areaOff(node: AdjustmentNode): AdjustmentNode {
  return { ...node, enabled: false, disabledReason: MISSING_AREA_REASON, area: node.area ?? { id: '', map: [0, 0, 0, 0, 0, 0, 0, 0, 0] } };
}

/**
 * An older file kept no area with an adjustment: whatever was selected when it was saved clipped every unmarked one.
 * Giving those nodes that selection as their area opens the file looking as it did, and keeps it so after Deselect.
 * `lost` stands for a selection that could not be read.
 */
export function adoptLegacySelectionAreas<T extends Document>(
  document: T, area: CapturedAdjustmentArea | { readonly kind: 'lost' } = captureSelectionArea(document.selection),
): T {
  if (area.kind === 'whole') return document;
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.adjustmentSelection === 'ignore') return layer;
    if (!layer.effects.some((node) => !node.area && node.selection !== 'ignore')) return layer;
    changed = true;
    return {
      ...layer,
      effects: layer.effects.map((node) => {
        if (node.area || node.selection === 'ignore') return node;
        return area.kind === 'lost'
          ? areaOff(node)
          : { ...node, area: adjustmentAreaFor(area.record, layerUnitMap(layer, document.width, document.height)) };
      }),
    };
  });
  return changed ? { ...document, layers } : document;
}

/** True when an older reader, which clips every unmarked adjustment by the file's selection, would draw it wrongly. */
export function hasWholeLayerNodesUnderSelection(document: Pick<Document, 'layers' | 'selection'>): boolean {
  return Boolean(document.selection) && document.layers.some((layer) => layer.adjustmentSelection !== 'ignore'
    && layer.effects.some((node) => !node.area && node.selection !== 'ignore'));
}

/** For an older file whose selection could not be read: what it clipped is switched off, not spread over the layer. */
export function switchOffLegacySelectionNodes<T extends Document>(document: T): T {
  return adoptLegacySelectionAreas(document, { kind: 'lost' });
}

function sameRecord(left: AdjustmentAreaRecord, right: AdjustmentAreaRecord): boolean {
  return left.width === right.width && left.height === right.height && left.encoding === right.encoding
    && left.bounds.x === right.bounds.x && left.bounds.y === right.bounds.y
    && left.bounds.w === right.bounds.w && left.bounds.h === right.bounds.h
    && left.data.length === right.data.length && left.data.every((value, index) => value === right.data[index]);
}

/** Registers a stored record. An id already in use for other coverage gets a new one, so neither changes the other. */
function admitRecord(record: AdjustmentAreaRecord): AdjustmentAreaRecord {
  const existing = knownAdjustmentArea(record.id);
  if (!existing) return rememberAdjustmentArea(record);
  return sameRecord(existing, record) ? existing : rememberAdjustmentArea({ ...record, id: newAreaId() });
}

export interface StoredAdjustmentArea {
  readonly id: unknown;
  readonly width: unknown;
  readonly height: unknown;
  readonly bounds: unknown;
  readonly encoding: unknown;
  readonly data: Uint8Array | null | undefined;
}

export function readStoredAdjustmentArea(stored: StoredAdjustmentArea): AdjustmentAreaRecord | null {
  const bounds = stored.bounds as SavedSelection['bounds'] | null;
  if (!(stored.data instanceof Uint8Array) || !bounds || typeof bounds !== 'object') return null;
  return validateSavedSelection({ ...stored, bounds, data: stored.data, feather: 0, name: RECORD_NAME }, Infinity);
}

/**
 * Joins a stored document to its stored records. An adjustment whose record is missing or damaged is kept, switched
 * off and marked, so the gap never spreads it over the whole layer.
 */
export function adoptStoredAdjustmentAreas<T extends Pick<Document, 'layers'>>(
  document: T,
  stored: readonly (AdjustmentAreaRecord | null)[],
): T {
  if (!documentHasAdjustmentAreas(document)) return document;
  const records = new Map<string, AdjustmentAreaRecord>();
  for (const record of stored) if (record) records.set(record.id, admitRecord(record));
  const layers = document.layers.map((layer) => !layer.effects.some((node) => node.area) ? layer : {
    ...layer,
    effects: layer.effects.map((node) => {
      if (!node.area) return node;
      const record = records.get(node.area.id);
      if (!record || !isAreaMap(node.area.map)) return areaOff(node);
      const { disabledReason, ...rest } = node;
      return {
        ...rest,
        ...(disabledReason && disabledReason !== MISSING_AREA_REASON ? { disabledReason } : {}),
        area: adjustmentAreaFor(record, node.area.map),
      };
    }),
  });
  return { ...document, layers };
}

/** What a structured-cloned copy of a document (crash recovery, project versions) keeps beside its nodes. */
export interface StoredAdjustmentAreas {
  /** Present, even when empty, on a copy whose nodes already say where they apply. Absent on an older one. */
  readonly adjustmentAreas?: readonly AdjustmentAreaRecord[];
}

export function storedAdjustmentAreas(document: Pick<Document, 'layers' | 'selection'>): StoredAdjustmentAreas {
  return documentHasAdjustmentAreas(document) || hasWholeLayerNodesUnderSelection(document)
    ? { adjustmentAreas: documentAdjustmentAreaRecords(document) } : {};
}

/** Undoes {@link storedAdjustmentAreas} once the copy's selection is back on it. */
export function restoreStoredAdjustmentAreas(stored: Document & StoredAdjustmentAreas): Document {
  const { adjustmentAreas, ...document } = stored;
  if (adjustmentAreas === undefined) return adoptLegacySelectionAreas(document);
  return adoptStoredAdjustmentAreas(document, Array.isArray(adjustmentAreas) ? adjustmentAreas.map(readStoredAdjustmentArea) : []);
}

/** What to say when a document opened with adjustments switched off for want of their area; null when all is well. */
export function missingAreaMessage(document: Pick<Document, 'layers'>): string | null {
  const missing = document.layers.flatMap((layer) => layer.effects).filter((node) => node.disabledReason === MISSING_AREA_REASON).length;
  if (missing === 0) return null;
  return missing === 1
    ? 'The area of one adjustment could not be read, so that adjustment is switched off.'
    : `The areas of ${missing.toString()} adjustments could not be read, so those adjustments are switched off.`;
}

export function isAreaMap(value: unknown): value is Homography {
  return Array.isArray(value) && value.length === 9 && value.every((entry) => typeof entry === 'number' && Number.isFinite(entry));
}

/** Untrusted `area` field of a stored node. A malformed one comes back unresolvable rather than absent. */
export function parseAdjustmentArea(value: unknown): AdjustmentArea | undefined {
  if (value === undefined || value === null) return undefined;
  const { id, map } = (typeof value === 'object' ? value : {}) as { id?: unknown; map?: unknown };
  return {
    id: typeof id === 'string' ? id : '',
    map: isAreaMap(map) ? map : [0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Coverage bytes, row by row from the record's top-left corner. */
export function adjustmentAreaBytes(record: AdjustmentAreaRecord): Uint8Array {
  if (record.encoding === 'raw8') return record.data;
  const bytes = new Uint8Array(record.bounds.w * record.bounds.h);
  let cursor = 0;
  for (let pair = 0; pair < record.data.length; pair += 2) {
    const end = cursor + record.data[pair + 1]!;
    bytes.fill(record.data[pair]!, cursor, end);
    cursor = end;
  }
  return bytes;
}

/** The part of the picture an adjustment changes, as a selection. Null when it covers the whole layer or lies outside. */
export function adjustmentAreaSelection(
  document: Pick<Document, 'width' | 'height'>,
  layer: Layer,
  node: AdjustmentNode,
): Selection | null {
  const record = node.area ? resolveAdjustmentArea(node.area) : null;
  const coverage = record ? decodeSavedSelectionCoverage(record) : null;
  const unitFromDocument = invertHomography(layerUnitMap(layer, document.width, document.height));
  if (!node.area || !record || !coverage || !unitFromDocument) return null;
  const areaFromDocument = composeHomography(node.area.map, unitFromDocument);
  const { x: left, y: top, w, h } = record.bounds;
  const data = new Float32Array(document.width * document.height);
  for (let y = 0; y < document.height; y += 1) {
    for (let x = 0; x < document.width; x += 1) {
      const unit = applyHomography(unitFromDocument, { x: x + 0.5, y: y + 0.5 });
      if (!unit || unit.x < 0 || unit.y < 0 || unit.x > 1 || unit.y > 1) continue;
      const point = applyHomography(areaFromDocument, { x: x + 0.5, y: y + 0.5 });
      if (!point) continue;
      const column = Math.floor(point.x) - left;
      const row = Math.floor(point.y) - top;
      if (column >= 0 && row >= 0 && column < w && row < h) data[y * document.width + x] = coverage[row * w + column]!;
    }
  }
  const selection = createSelectionFromNormalizedMask(document.width, document.height, data, record.feather);
  return selection.bounds ? selection : null;
}

/** Cache identity of a node's area; empty for a node that covers its whole layer. */
export function adjustmentAreaKey(area: AdjustmentArea | undefined): string {
  return area ? `${area.id}@${area.map.join(',')}` : '';
}
