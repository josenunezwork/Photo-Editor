import type { Layer, LayerIntent, PartAtlas, PartRef, Raster, ResolvedMatte, Rgb } from './layerProgramTypes';
import { collectMatteRefs } from './matteExpr';
import { maskBoundingBox, normalizedBoxToPixelBox } from './sceneModelAnalysis';
import type { ProductReviewRegion } from './productReviewMeasurements';

export function recolorReviewTarget(source: Extract<Layer, { kind: 'patch' }>['source']): Rgb | null {
  if (!('op' in source) || source.op !== 'recolor-surface' || !source.params || typeof source.params !== 'object') return null;
  const params = source.params as Readonly<Record<string, unknown>>;
  const values = Array.isArray(params.targetRgb) ? params.targetRgb : [params.red, params.green, params.blue];
  if (values.length !== 3 || !values.every(value => typeof value === 'number' && Number.isFinite(value))) return null;
  return [Math.round(values[0]), Math.round(values[1]), Math.round(values[2])];
}

const landmarkKinds = new Set(['product-subpart', 'hardware', 'label', 'logo', 'glass-pane', 'vent']);
const nonGeometricOps = new Set(['recolor-surface', 'ground-composite', 'cutout-background', 'remove-mark']);

export function resolveProductReviewRegion(
  layer: Layer,
  atlas: PartAtlas,
  before: Raster,
  matte: ResolvedMatte,
  intents: readonly LayerIntent[],
): ProductReviewRegion | null {
  const source = layer.kind === 'patch' ? layer.source : null;
  const op = source && 'op' in source ? source.op : null;
  const composite = op === 'ground-composite';
  const target = source && recolorReviewTarget(source);
  const generative = source !== null && 'generative' in source;
  const preservesProduct = generative && intents.some(intent => intent.layerId === layer.id
    && /\b(?:preserv\w*|retain\w*|keep\w*|unchanged)\b/i.test(intent.say)
    && !/\b(?:move|resize|enlarge|shrink|rotate|reframe|reposition)\b/i.test(intent.say));
  const backgroundFill = source !== null && 'fill' in source
    && collectMatteRefs(layer.where).some(ref => atlas.getPartMeta?.(ref)?.kind === 'backdrop');
  const nonGeometric = (op !== null && nonGeometricOps.has(op))
    || backgroundFill || preservesProduct;
  if (!nonGeometric || (!matte.reliable && !preservesProduct) || atlas.workingSize.width !== before.width
    || atlas.workingSize.height !== before.height) return null;

  const size = before.width * before.height;
  const reliableMask = (ref: PartRef) => {
    if (!atlas.isReliable(ref)) return null;
    const mask = atlas.getMask(ref, 'working');
    return mask?.length === size ? mask : null;
  };
  const allParts = atlas.listPartMeta?.() ?? [];
  const referenced = [...collectMatteRefs(layer.where), ...(layer.protect ? collectMatteRefs(layer.protect) : [])];
  const subjectRef = referenced.find(ref => {
    const kind = atlas.getPartMeta?.(ref)?.kind;
    return kind === 'product' || (composite && (kind === 'custom' || kind === 'product-subpart'));
  });
  const product = (subjectRef && reliableMask(subjectRef)) || reliableMask({ part: 'product' });
  const bounds = product && maskBoundingBox(product, before.width, before.height, 128);
  const landmarks = bounds ? allParts.filter(part => part.reliable && landmarkKinds.has(part.kind)).map(part =>
    normalizedBoxToPixelBox(part.box, before),
  ).filter(part => part.width >= 5 && part.height >= 5 && part.width < bounds.width * 0.5
    && part.height < bounds.height * 0.5
    && product![(part.y + Math.floor(part.height / 2)) * before.width + part.x + Math.floor(part.width / 2)]! >= 128)
    .slice(0, 8) : [];

  let hardware: Uint8Array | null = null;
  if (target) {
    for (const part of allParts) {
      const hardwarePart = part.kind === 'hardware' || (part.kind === 'product-subpart'
        && /\b(?:handles?|locks?|latches?|hinges?|fasteners?|screws?|knobs?|metal trim)\b/i.test(part.label));
      if (!part.reliable || !hardwarePart) continue;
      const mask = reliableMask({ part: part.id });
      if (!mask) continue;
      if (hardware === null) hardware = mask.slice();
      else for (let i = 0; i < size; i += 1) hardware[i] = Math.max(hardware[i]!, mask[i]!);
    }
  }
  const floor = composite ? reliableMask({ part: 'floor' })
    ?? allParts.filter(part => part.kind === 'floor').map(part => reliableMask({ part: part.id })).find(mask => mask !== null)
    ?? null : null;
  const groundedPeers = floor ? allParts
    .filter(part => part.kind === 'person' || part.kind === 'occluder' || (part.kind === 'product' && part.id !== 'product'))
    .slice(0, 8).map(part => reliableMask({ part: part.id })).filter(mask => mask !== null) : [];
  if (!product && !target) return null;
  return {
    product, compareSilhouette: preservesProduct || backgroundFill || op === 'cutout-background',
    landmarks, paint: target ? matte : null, hardware, target, floor, groundedPeers,
  };
}
