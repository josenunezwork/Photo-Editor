import { withNewOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, type Layer } from '@/model/Layer';
import type { CreativeAssignmentOperationV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { COLOR_RANGES } from './colorTreatments';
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
 * Who made a look, and whether anyone has touched it since, is told by its ids: the format has no field for it.
 * An effect's id carries a fingerprint of the values Ask set, and the id of a layer Ask held to the product by itself
 * carries that of its mask. `remapImportedDocumentIds` keeps these fronts when a photo is opened. A look whose values
 * or mask no longer match its fingerprint is the person's now.
 */
const ASK_EFFECT = /^cp-(?:global|effect|local)-([0-9a-f]{16})-/u;
const ASK_LAYER = /^cp-(?:adjustment|ordered-adjustment|frame-effects|product-[0-9a-f]{16})-/u;
const ASK_PRODUCT = /^cp-product-([0-9a-f]{16})-/u;

const hex = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
/** The fingerprint of the values Ask set, whatever order they are listed in. */
export function keptLookFingerprintV1(operation: CreativeAssignmentOperationV1 | CreativeAssignmentOperationValueV1): string {
  const { instanceId: _instance, scope: _scope, ...value } = operation as CreativeAssignmentOperationV1;
  const text = JSON.stringify(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1));
  let first = 0x811c9dc5, second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    first = Math.imul(first ^ text.charCodeAt(index), 0x01000193);
    second = Math.imul(second ^ text.charCodeAt(index), 0x85ebca6b);
  }
  return hex(first) + hex(second);
}
/** `prior` when it still says what `operation` sets, else a new id that does. */
export function keptLookEffectIdV1(kind: 'global' | 'effect' | 'local', operation: CreativeAssignmentOperationV1, prior?: string): string {
  const fingerprint = keptLookFingerprintV1(operation);
  return prior && ASK_EFFECT.exec(prior)?.[1] === fingerprint ? prior : createId(`cp-${kind}-${fingerprint}`);
}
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

function readEffect(effect: AdjustmentNode, longEdge: number): CreativeAssignmentOperationValueV1 | null {
  const read = ASK_EFFECT.test(effect.id) && (effect.opacity ?? 1) === 1 && effect.disabledReason === undefined ? READ[effect.type] : undefined;
  if (!read) return null;
  try {
    const scale = longEdge / 1500;
    const value = parseCreativeAssignmentOperationValueV1(read(effect.params, scale));
    const node = value && mapCreativeAssignmentTreatmentV1(value, effect.id);
    if (!value || !node || node.type !== effect.type) return null;
    scaleCreativeAssignmentNodeV1(node, scale);
    const { subjectSafeMask, ...params } = effect.params as Readonly<Record<string, unknown>>;
    if (subjectSafeMask !== undefined && (subjectSafeMask !== true || effect.type !== 'gaussian-blur')) return null;
    return sameValue(withNewOpVersionedParams(node.type, node.params), params) ? value : null;
  } catch { return null; }
}

/** Fields in the order a graph lists them: a look the request left alone is told by comparing the two as text. */
const inGraphOrder = (operation: object) => Object.fromEntries(Object.entries(operation).sort(([a], [b]) => a < b ? -1 : 1)) as unknown as CreativeAssignmentOperationV1;

function maskAsMade(properties: Layer['maskProperties']): boolean {
  return !properties || !properties.inverted && !properties.feather && (properties.density ?? 1) === 1 && !properties.offset?.x && !properties.offset?.y;
}

/** Whether every setting of an adjustment layer is still the one it was made with. */
function layerAsMade(layer: Layer, document: Document): boolean {
  if (!ASK_LAYER.test(layer.id) || layer.hasMask !== ASK_PRODUCT.test(layer.id) || !maskAsMade(layer.maskProperties)) return false;
  const { effects: _effects, hasMask: _hasMask, maskProperties: _maskProperties, collapsed: _collapsed, ...settings } = layer;
  const { effects: _madeEffects, hasMask: _madeMask, collapsed: _madeCollapsed, ...made } = createAdjustmentLayer({
    id: layer.id, name: document.name, width: document.width, height: document.height, effects: [], adjustmentSelection: 'ignore' });
  const present = Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined));
  return sameValue(present, made);
}

/**
 * The looks a request can still change after the photo is reopened, oldest first. Only looks with nothing but Ask's own
 * looks above them: a changed look is laid on top again, and must not move over something the person put there.
 * Whatever the person changed by hand ends the search, so the next look goes beside it. A masked layer is offered with
 * its mask unread; `keptProductMaskIsUntouchedV1` settles that.
 */
export function readSavedLooksV1(document: Document): readonly CreativeAssignmentSavedLookV1[] {
  const looks: CreativeAssignmentSavedLookV1[] = [];
  const longEdge = Math.max(document.width, document.height);
  for (let index = document.layers.length - 1; index >= 0; index--) {
    const layer = document.layers[index]!, photo = index === 0 && layer.type === 'raster';
    if (photo ? !layer.visible || layer.opacity !== 1 || layer.blendMode !== 'normal' : !layerAsMade(layer, document)) break;
    const maskedLayerId = !photo && layer.hasMask ? layer.id : null, own: CreativeAssignmentSavedLookV1[] = [];
    let whole = true;
    for (const effect of [...layer.effects].reverse()) {
      const value = readEffect(effect, longEdge);
      // On the photo itself, a look that is not marked for all of it follows whatever is selected.
      whole = value !== null && ASK_EFFECT.exec(effect.id)?.[1] === keptLookFingerprintV1(value) && (!photo || effect.selection === 'ignore');
      if (!whole || !value) break;
      const amounts = value as unknown as Readonly<Record<string, number>>;
      // At nothing it changes no pixel and there is nothing to adjust.
      if (!CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[value.kind].some(field => amounts[field])) continue;
      whole = effect.enabled;
      if (!whole) break;
      own.push(Object.freeze({ effectId: effect.id, maskedLayerId, operation: inGraphOrder({ ...value, instanceId: effect.id,
        scope: maskedLayerId === null ? { kind: 'whole-photo' } : { kind: 'region', regionId: maskedLayerId } }) }));
    }
    // A layer changed in part is the person's as a whole; on the photo, only what lies under their change is.
    if (whole || photo) looks.push(...own);
    if (!whole) break;
  }
  return Object.freeze(looks.reverse());
}
