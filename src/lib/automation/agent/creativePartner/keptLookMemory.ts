import { splitOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, createRasterLayer, type Layer } from '@/model/Layer';
import type { CreativeAssignmentOperationV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { COLOR_RANGES } from './colorRanges';
import { scaleCreativeAssignmentNodeV1 } from './documentUnits';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

/** A look Ask kept in an earlier session, read back from the document. */
export interface CreativeAssignmentSavedLookV1 {
  readonly operation: CreativeAssignmentOperationV1;
  readonly effectId: string;
  /** The layer whose mask holds the look to the product. Null for a whole-photo look. */
  readonly maskedLayerId: string | null;
}

/**
 * Who made a look is told by the front of its id, which `remapImportedDocumentIds` keeps when a photo is opened. Whether
 * anyone has touched its layer since is told by `AdjustmentNode.asLeft`: every effect Ask keeps carries one fingerprint
 * of the whole layer as Ask left it, so an effect that is added, gone, moved or changed, and any other setting of the
 * layer, makes every one of them wrong. An id never changes for it. The id of a layer Ask held to the product by itself
 * carries the fingerprint of its mask, which is fixed when the layer is made.
 */
const ASK_EFFECT = /^cp-(?:global|effect|local)-(?:([0-9a-f]{16})-)?/u;
const ASK_LAYER = /^cp-(?:adjustment|ordered-adjustment|frame-effects|product-[0-9a-f]{16})-/u;
const ASK_PRODUCT = /^cp-product-([0-9a-f]{16})-/u;

const hex = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
function fingerprintOf(text: string): string {
  let first = 0x811c9dc5, second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    first = Math.imul(first ^ text.charCodeAt(index), 0x01000193);
    second = Math.imul(second ^ text.charCodeAt(index), 0x85ebca6b);
  }
  return hex(first) + hex(second);
}
/** The fingerprint an effect of Ask's carries. Projects saved before `asLeft` existed have it in the id. */
const leftIn = (effect: AdjustmentNode): string | undefined => {
  const ask = ASK_EFFECT.exec(effect.id);
  return ask ? effect.asLeft ?? ask[1] : undefined;
};
/** The two sums that end a mask digest (`a8:WxH:n:first:second`), as an id can hold them. */
const maskFingerprint = (digest: string) => digest.split(':').slice(-2).map(part => hex(Number(part))).join('');
/** The id of a layer whose mask Ask made to hold a look to the product. */
export const keptProductLayerIdV1 = (maskDigest: string): string => createId(`cp-product-${maskFingerprint(maskDigest)}`);
/** Whether the mask a product layer has now is, to the last level of every pixel, the one Ask gave it. */
export const keptProductMaskIsUntouchedV1 = (layerId: string, maskDigest: string): boolean =>
  ASK_PRODUCT.exec(layerId)?.[1] === maskFingerprint(maskDigest);

const pm = (value: unknown): number => Math.round(Number(value) * 1000) || 0;
type Read = (params: Readonly<Record<string, unknown>>, scale: number) => unknown;
/** Proposes the Ask values behind a stored effect. `readEffect` maps them forward again, so a wrong guess is never used. */
const READ: Readonly<Partial<Record<AdjustmentNode['type'], Read>>> = {
  exposure: p => ({ kind: 'exposure', exposureMilliEv: pm(p.exposure) }),
  curves: p => {
    const y = (p.curves as Readonly<{ value: readonly Readonly<{ y: number }>[] }>).value.map(point => pm(point.y));
    return { kind: 'curves', blackPermille: y[0], toePermille: y[1]! - 220, midPermille: y[2]! - 500, shoulderPermille: y[3]! - 780, whitePermille: y[4]! - 1000 };
  },
  'color-temperature': p => ({ kind: 'temperature', temperaturePermille: pm(p.temperature), tintPermille: pm(p.tint) }),
  'brightness-contrast': p => ({ kind: 'brightness-contrast', brightnessPermille: pm(p.brightness), contrastPermille: pm(p.contrast) }),
  vibrance: p => ({ kind: 'vibrance', vibrancePermille: pm(p.vibrance), saturationPermille: pm(p.saturation) }),
  clarity: (p, scale) => ({ kind: 'clarity', amountPermille: pm(p.amount), radiusPixels: Math.round(Number(p.radius) / scale) }),
  'gaussian-blur': (p, scale) => ({ kind: 'gaussian-blur', stdDevMilliPixels: pm(Number(p.stdDevX) / scale) }),
  sharpen: (p, scale) => ({ kind: 'sharpen', stdDevMilliPixels: pm(Number(p.stdDev) / scale), scalePermille: pm(p.scale), thresholdPermille: pm(p.threshold) }),
  vignette: p => ({ kind: 'vignette', vignettePermille: pm(p.amount), ...(p.roundness === 1 ? { centerXPermille: pm(p.centerX),
    centerYPermille: pm(p.centerY), radiusXPermille: pm(p.radiusX), radiusYPermille: pm(p.radiusY) } : {}) }),
  'film-grain': p => ({ kind: 'film-grain', grainPermille: pm(p.intensity) }),
  sepia: p => ({ kind: 'sepia', sepiaPermille: pm(p.amount) }),
  glow: p => ({ kind: 'glow', glowPermille: pm(p.strength) }),
  'shadows-highlights': p => ({ kind: 'shadows-highlights', shadowsPermille: pm(p.shadows), highlightsPermille: pm(p.highlights) }),
  'split-toning': p => ({ kind: 'split-tone', splitTonePermille: p.shadowColor === '#f0a050' ? -pm(p.amount) : pm(p.amount) }),
  'hue-saturation': p => ({ kind: 'color-range', ...Object.fromEntries(COLOR_RANGES.flatMap((range, index) => (['hue', 'saturation', 'lightness'] as const)
    .map(field => [`${range}${field[0]!.toUpperCase()}${field.slice(1)}Permille`, pm((p[field] as readonly number[])[index + 1])]))) }),
};

/** Equal as stored: a saved project may order fields differently, and scaling a radius can move its last digit. */
function sameValue(left: unknown, right: unknown): boolean {
  if (typeof left === 'number' && typeof right === 'number') return Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left));
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return left === right;
  const a = left as Readonly<Record<string, unknown>>, b = right as Readonly<Record<string, unknown>>, keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

/** The value Ask kept in `effect`, or null when anything at all about it is not as Ask writes it. */
function readEffect(effect: AdjustmentNode, longEdge: number, onPhoto: boolean): CreativeAssignmentOperationValueV1 | null {
  const read = ASK_EFFECT.test(effect.id) ? READ[effect.type] : undefined;
  if (!read) return null;
  try {
    const scale = longEdge / 1500;
    const value = parseCreativeAssignmentOperationValueV1(read(effect.params, scale));
    const node = value && mapCreativeAssignmentTreatmentV1(value, effect.id);
    if (!value || !node) return null;
    scaleCreativeAssignmentNodeV1(node, scale);
    const { asLeft: _asLeft, ...stored } = effect;
    const { subjectSafeMask, ...params } = effect.params as Readonly<Record<string, unknown>>;
    if (subjectSafeMask !== undefined && (subjectSafeMask !== true || effect.type !== 'gaussian-blur')) return null;
    // On the photo itself, a look that is not marked for all of it follows whatever is selected.
    const made = { id: effect.id, type: node.type, enabled: true, opacity: 1, params: node.params, ...(onPhoto ? { selection: 'ignore' } : {}) };
    // A look kept before its effect had a newer rule lacks that hidden setting, and is Ask's all the same.
    return sameValue(present({ opacity: 1, ...stored, params: splitOpVersionedParams(node.type, params).settings }), made) ? value : null;
  } catch { return null; }
}

/** Fields in the order a graph lists them: a look the request left alone is told by comparing the two as text. */
const inGraphOrder = (operation: object) => Object.fromEntries(Object.entries(operation).sort(([a], [b]) => a < b ? -1 : 1)) as unknown as CreativeAssignmentOperationV1;
const present = (value: object) => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined));

/**
 * All that may differ in a layer Ask left: whether its row is folded, and for the photo its name and where it came
 * from. Every other property, one added to layers later included, makes a layer the person's as soon as it differs.
 */
function compared({ aiMade, collapsed: _collapsed, name, sourceProvenance, ...rest }: Layer, photo: boolean): object {
  return present(photo ? rest : { ...rest, aiMade, name, sourceProvenance });
}
const sameLayer = (layer: Layer, asLeft: Layer, photo: boolean) => sameValue(compared(layer, photo), compared(asLeft, photo));

const sorted = (_key: string, value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value;
/** One fingerprint of the whole layer: its settings, whose mask it has, and its effects in their order, less their ids and marks. */
function layerFingerprint(layer: Layer, photo: boolean): string {
  return fingerprintOf(JSON.stringify({ ...compared(layer, photo), id: ASK_LAYER.exec(layer.id)?.[0] ?? '',
    effects: layer.effects.map(({ id: _id, asLeft: _asLeft, ...effect }) => ({ opacity: 1, ...present(effect) })) }, sorted));
}
/** `layer` with its fingerprint in the effects that are `mine`. The person's edits keep the others from matching. */
export function withLayerFingerprintV1(layer: Layer, photo: boolean, mine: (effectId: string) => boolean): Layer {
  const fingerprint = layerFingerprint(layer, photo);
  return { ...layer, effects: layer.effects.map(effect => ASK_EFFECT.test(effect.id) && mine(effect.id)
    ? { ...effect, asLeft: fingerprint } : effect) };
}
/**
 * `layer` when Ask itself takes a Keep off it: the effects in `off` go, those in `back` get their earlier settings.
 * What stays in a layer that was as Ask left it is marked again, so Ask still knows its looks there.
 */
export function layerWithoutKeepV1(layer: Layer, photo: boolean, off: ReadonlySet<string>, back: ReadonlyMap<string, AdjustmentNode['params']>): Layer {
  const fingerprint = layerFingerprint(layer, photo), whole = layer.effects.every(effect => leftIn(effect) === fingerprint);
  const next = { ...layer, effects: layer.effects.flatMap(effect => off.has(effect.id) ? [] : [back.has(effect.id) ? { ...effect, params: back.get(effect.id)! } : effect]) };
  return whole ? withLayerFingerprintV1(next, photo, () => true) : next;
}

/** The layer as Ask would have made it, whatever effects of its own it holds. */
function asMade(layer: Layer, document: Document, photo: boolean): Layer | null {
  const { width, height } = document;
  if (photo) return { ...createRasterLayer({ id: layer.id, name: layer.name, width, height }), effects: layer.effects };
  return ASK_LAYER.test(layer.id) ? { ...createAdjustmentLayer({ id: layer.id, name: document.name, width, height, effects: layer.effects,
    adjustmentSelection: 'ignore' }), hasMask: ASK_PRODUCT.test(layer.id) } : null;
}

/** A layer with Ask's settings holds what Ask left in it: its own effects, all of them and no others, and its own mask. */
function isAsMade(layer: Layer, longEdge: number, photo: boolean, maskIsAsks: (layerId: string) => boolean): boolean {
  // A layer of Ask's is never without a look; a photo without effects has nothing in it to change.
  if (!layer.effects.length) return photo;
  const fingerprint = layerFingerprint(layer, photo);
  return layer.effects.every(effect => leftIn(effect) === fingerprint && readEffect(effect, longEdge, photo))
    && (!layer.hasMask || maskIsAsks(layer.id));
}

/**
 * The one rule for what Ask may change: a layer that is in every property as Ask left it, with a mask Ask alone made,
 * under nothing but layers like it. The photo counts while it is unlocked and otherwise plain. Anything else, and all
 * that lies under it, is the person's. `left` holds layers this session's own Keep wrote; the rest are judged by what
 * their effects say of them. `maskIsAsks` reads the mask of a layer whose id carries its fingerprint.
 */
export function layersAskMayChangeV1(document: Document, left: ReadonlyMap<string, Layer>, maskIsAsks: (layerId: string) => boolean): ReadonlySet<string> {
  const free = new Set<string>();
  const longEdge = Math.max(document.width, document.height);
  for (let index = document.layers.length - 1; index >= 0; index--) {
    const layer = document.layers[index]!, photo = index === 0 && layer.type === 'raster';
    if (!photo && layer.type !== 'adjustment') break;
    const known = left.get(layer.id), asLeft = known ?? asMade(layer, document, photo);
    if (!asLeft || !sameLayer(layer, asLeft, photo)
      || !known && !isAsMade(layer, longEdge, photo, maskIsAsks)) break;
    free.add(layer.id);
  }
  return free;
}

/** The looks an earlier session kept in layers Ask may change (`layersAskMayChangeV1`), oldest first. */
export function readSavedLooksV1(document: Document, free: ReadonlySet<string>): readonly CreativeAssignmentSavedLookV1[] {
  const longEdge = Math.max(document.width, document.height);
  return Object.freeze(document.layers.flatMap((layer, index) => !free.has(layer.id) ? [] : layer.effects.flatMap(effect => {
    const value = readEffect(effect, longEdge, index === 0 && layer.type === 'raster');
    const amounts = value as unknown as Readonly<Record<string, number>> | null;
    // At nothing it changes no pixel and there is nothing to adjust.
    if (!value || !CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[value.kind].some(field => amounts![field])) return [];
    const maskedLayerId = layer.hasMask ? layer.id : null;
    return [Object.freeze({ effectId: effect.id, maskedLayerId, operation: inGraphOrder({ ...value, instanceId: effect.id,
      scope: maskedLayerId === null ? { kind: 'whole-photo' } : { kind: 'region', regionId: maskedLayerId } }) })];
  })));
}
