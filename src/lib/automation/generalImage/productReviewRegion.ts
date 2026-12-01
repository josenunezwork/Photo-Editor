import { srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import type { Layer, LayerIntent, PartAtlas, PartRef, Raster, ResolvedMatte, Rgb } from './layerProgramTypes';
import { collectMatteRefs } from './matteExpr';
import { maskBoundingBox, normalizedBoxToPixelBox } from './sceneModelAnalysis';
import { PRODUCT_REVIEW_MAX_PIXELS, type ProductReviewRegion } from './productReviewMeasurements';
import { requestedRecolorTarget, type RecolorTarget } from './targetColorResolver';

export function recolorReviewTarget(source: Extract<Layer, { kind: 'patch' }>['source'], requested: RecolorTarget | null): Rgb | null {
  if (!('op' in source) || source.op !== 'recolor-surface' || !source.params || typeof source.params !== 'object') return null;
  if (requested) return requested.rgb;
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
  goal = '',
  recolorTarget = requestedRecolorTarget(goal),
): ProductReviewRegion | null {
  const source = layer.kind === 'patch' ? layer.source : null;
  const op = source && 'op' in source ? source.op : null;
  const composite = op === 'ground-composite';
  const target = source && recolorReviewTarget(source, recolorTarget);
  const targetLab = target ? recolorTarget?.lab ?? srgb8ToLab(...target) : undefined;
  const generative = source !== null && 'generative' in source;
  const whereRefs = collectMatteRefs(layer.where);
  const request = [goal, ...intents.map(intent => intent.say)].join(' ');
  const geometryRequested = /\b(?:mov\w*|resiz\w*|scal\w*|cropp?\w*|enlarg\w*|shrink\w*|rotat\w*|refram\w*|reposition\w*|smaller|larger|wider|narrower|taller|shorter|padd?\w*|margins?|zoom\w*|fit\w*)\b/i.test(request);
  const preservesProduct = generative && !geometryRequested && intents.some(intent => intent.layerId === layer.id
    && /\b(?:preserv\w*|retain\w*|keep\w*|unchanged)\b/i.test(intent.say));
  const changesBackground = source !== null && (op === 'replace-background'
    || whereRefs.some(ref => atlas.getPartMeta?.(ref)?.kind === 'backdrop')
    || (generative && /\b(?:replace|swap|change|remove|recolou?r|set|make|turn)\s+(?:(?:the|a|its|existing|current|original)\s+){0,3}(?:background|backdrop|studio sweep)\b/i.test(request)));
  const nonGeometric = (op !== null && nonGeometricOps.has(op))
    || changesBackground || preservesProduct;
  if (!nonGeometric || (!matte.reliable && !preservesProduct) || atlas.workingSize.width !== before.width
    || atlas.workingSize.height !== before.height) return null;

  const size = before.width * before.height;
  const reliableMask = (ref: PartRef) => {
    if (!atlas.isReliable(ref)) return null;
    const mask = atlas.getMask(ref, 'working');
    return mask?.length === size ? mask : null;
  };
  const allParts = atlas.listPartMeta?.() ?? [];
  const referenced = [...whereRefs, ...(layer.protect ? collectMatteRefs(layer.protect) : [])];
  const params = source && 'op' in source && source.params && typeof source.params === 'object'
    ? source.params as Readonly<Record<string, unknown>> : {};
  const hardwareTargeted = params.protectHardware === false
    || /\b(?:recolou?r\w*|paint\w*|tint\w*|chang\w*)\b[^.]{0,50}\b(?:handles?|locks?|latches?|hinges?|fasteners?|screws?|knobs?|hardware|metal trim)\b/i.test(request)
    || whereRefs.some(ref => {
      const part = atlas.getPartMeta?.(ref);
      return part?.kind === 'hardware' || (part?.kind === 'product-subpart'
        && /\b(?:handles?|locks?|latches?|hinges?|fasteners?|screws?|knobs?|metal trim)\b/i.test(part.label));
    });
  const subjectRef = referenced.find(ref => {
    const kind = atlas.getPartMeta?.(ref)?.kind;
    return kind === 'product' || (composite && (kind === 'custom' || kind === 'product-subpart'));
  });
  const product = (subjectRef && reliableMask(subjectRef)) || reliableMask({ part: 'product' });
  const bounds = product && size <= PRODUCT_REVIEW_MAX_PIXELS && maskBoundingBox(product, before.width, before.height, 128);
  const landmarks = bounds && !geometryRequested && !hardwareTargeted ? allParts.filter(part => part.reliable && landmarkKinds.has(part.kind)).map(part =>
    normalizedBoxToPixelBox(part.box, before),
  ).filter(part => part.width >= 5 && part.height >= 5 && part.width < bounds.width * 0.5
    && part.height < bounds.height * 0.5
    && product![(part.y + Math.floor(part.height / 2)) * before.width + part.x + Math.floor(part.width / 2)]! >= 128)
    .slice(0, 8) : [];

  let hardware: Uint8Array | null = null;
  let hardwareCombined = false;
  let incompleteHardware = false;
  if (target && !hardwareTargeted) {
    for (const part of allParts) {
      const hardwarePart = part.kind === 'hardware' || (part.kind === 'product-subpart'
        && /\b(?:handles?|locks?|latches?|hinges?|fasteners?|screws?|knobs?|metal trim)\b/i.test(part.label));
      if (!part.reliable || !hardwarePart) continue;
      const mask = reliableMask({ part: part.id });
      if (!mask) continue;
      if (hardware === null) hardware = mask;
      else if (size > PRODUCT_REVIEW_MAX_PIXELS) incompleteHardware = true;
      else {
        if (!hardwareCombined) hardware = hardware.slice();
        hardwareCombined = true;
        for (let i = 0; i < size; i += 1) hardware[i] = Math.max(hardware[i]!, mask[i]!);
      }
    }
  }
  const noShadow = params.contact === 0 || /\b(?:no|without|remove|removing|eliminate|erase)\b[^.]{0,50}\bshadows?\b/i.test(request);
  const floor = composite && !noShadow ? reliableMask({ part: 'floor' })
    ?? allParts.filter(part => part.kind === 'floor').map(part => reliableMask({ part: part.id })).find(mask => mask !== null)
    ?? null : null;
  const groundedPeers = floor ? allParts
    .filter(part => part.kind === 'person' || part.kind === 'occluder' || (part.kind === 'product' && part.id !== 'product'))
    .slice(0, 8).map(part => reliableMask({ part: part.id })).filter(mask => mask !== null) : [];
  if (!product && !target) return null;
  return {
    product, compareSilhouette: !geometryRequested && !changesBackground && (preservesProduct || op === 'cutout-background'),
    compareEdges: !generative && !changesBackground && op !== 'remove-mark' && !noShadow,
    landmarks, paint: target && !incompleteHardware ? matte : null,
    hardware: incompleteHardware ? null : hardware, target, targetLab, floor, groundedPeers,
  };
}
