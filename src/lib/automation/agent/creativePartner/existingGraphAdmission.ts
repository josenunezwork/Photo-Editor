import { splitOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { isExactDataRecord } from '@/lib/automation/guards';
import { isCanonicalAgentDocumentAfter } from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';

/** Existing native values use the editor's bounds, not CP's narrower authored-value bounds. */
export const CREATIVE_PARTNER_EXISTING_PARAMS_V1 = Object.freeze({
  exposure: Object.freeze({ blackLevel: Object.freeze([-0.25, 0.95]), exposure: Object.freeze([-8, 8]) }),
  'color-temperature': Object.freeze({ temperature: Object.freeze([-1, 1]), tint: Object.freeze([-1, 1]) }),
  'brightness-contrast': Object.freeze({ brightness: Object.freeze([-1, 1]), contrast: Object.freeze([-1, 1]) }),
  vibrance: Object.freeze({ vibrance: Object.freeze([-1, 1]), saturation: Object.freeze([-1, 1]) }),
} satisfies Partial<Record<AdjustmentNode['type'], Record<string, readonly number[]>>>);

export type CreativePartnerExistingGraphRefusalV1 = Readonly<{
  code: 'refused';
  reason: 'invalid-source' | 'selection' | 'layer-count' | 'layer-topology' | 'geometry'
    | 'base-coverage' | 'effect-count' | 'effect-type' | 'effect-parameters' | 'duplicate-id';
  layerId?: string;
}>;
export interface CreativePartnerExistingGraphTopologyV1 {
  readonly code: 'topology-supported';
  readonly tier: 'S2' | 'S3' | 'S4';
  readonly strategy: 'append-base-effects' | 'top-level-backdrop-adjustment';
  readonly baselineLayerIds: readonly string[];
  readonly requiredRasterLayerIds: readonly string[];
  /** Even disabled masks must remain owned and unchanged for subsequent manual editing. */
  readonly requiredMaskLayerIds: readonly string[];
  readonly opaqueRasterLayerIds: readonly string[];
  readonly scopes: readonly ('whole-photo' | 'region')[];
  readonly existingEffectCount: number;
}
export type CreativePartnerExistingGraphClassificationV1 =
  CreativePartnerExistingGraphTopologyV1 | CreativePartnerExistingGraphRefusalV1;

const unit = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;
const dimension = (value: number): boolean => Number.isSafeInteger(value) && value > 0;
const refused = (reason: CreativePartnerExistingGraphRefusalV1['reason'], layerId?: string): CreativePartnerExistingGraphRefusalV1 =>
  Object.freeze({ code: 'refused', reason, ...(layerId === undefined ? {} : { layerId }) });

function identityRaster(layer: Layer, document: Document): boolean {
  return layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0 && layer.quad === undefined
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height;
}

function effectRefusal(effect: AdjustmentNode): CreativePartnerExistingGraphRefusalV1['reason'] | null {
  if (!Object.prototype.hasOwnProperty.call(CREATIVE_PARTNER_EXISTING_PARAMS_V1, effect.type)) return 'effect-type';
  if (typeof effect.enabled !== 'boolean' || (effect.opacity !== undefined && !unit(effect.opacity))
    || effect.disabledReason !== undefined || !isExactDataRecord(effect.params)) return 'effect-parameters';
  const params: Readonly<Record<string, readonly number[]>> =
    CREATIVE_PARTNER_EXISTING_PARAMS_V1[effect.type as keyof typeof CREATIVE_PARTNER_EXISTING_PARAMS_V1];
  // Missing native parameters retain the renderer's existing defaults; never materialize or clamp them.
  // The hidden setting of a newer rule is the editor's own, and no reason to refuse the photo.
  for (const [name, value] of Object.entries(splitOpVersionedParams(effect.type, effect.params).settings)) {
    const range = params[name];
    if (!Object.prototype.hasOwnProperty.call(params, name) || typeof value !== 'number' || !Number.isFinite(value)
      || value < range[0] || value > range[1]) return 'effect-parameters';
  }
  return null;
}

/**
 * Trusted local Document metadata only. This does not admit pixels, prove opacity, reserve memory,
 * or qualify an operation/backend. CP02 must bind every listed native resource and exhaustively
 * prove required alpha; CP10/18 qualify size, rendering, publication and history separately.
 */
function classifyLegacyGraph(document: Document): CreativePartnerExistingGraphClassificationV1 {
  try {
    if (!document.id || !dimension(document.width) || !dimension(document.height)
      || !Number.isSafeInteger(document.revision) || document.revision < 0
      || !Array.isArray(document.layers) || Object.keys(document.lutAssets).length !== 0) return refused('invalid-source');
    if (document.selection !== null) return refused('selection');
    if (document.layers.length !== 1 && document.layers.length !== 2) return refused('layer-count');
    const ids = new Set<string>();
    let existingEffectCount = 0;
    for (const layer of document.layers) {
      if (!layer.id || ids.has(layer.id)) return refused('duplicate-id', layer.id);
      ids.add(layer.id);
      if (layer.type !== 'raster' || layer.parentId !== null || layer.clipToBelow
        || layer.adjustmentScope !== 'backdrop' || layer.blendMode !== 'normal' || !layer.visible
        || layer.smartObject !== undefined || layer.text !== undefined || layer.vector !== undefined
        || layer.styles.length !== 0 || !isDefaultBlendIf(layer.blendIf)
        || !unit(layer.opacity) || typeof layer.hasMask !== 'boolean'
        || typeof layer.maskEnabled !== 'boolean' || typeof layer.maskLinked !== 'boolean') return refused('layer-topology', layer.id);
      if (!identityRaster(layer, document)) return refused('geometry', layer.id);
      existingEffectCount += layer.effects.length;
      if (existingEffectCount > 8) return refused('effect-count', layer.id);
      for (const effect of layer.effects) {
        if (!effect.id || ids.has(effect.id)) return refused('duplicate-id', layer.id);
        ids.add(effect.id);
        const reason = effectRefusal(effect);
        if (reason) return refused(reason, layer.id);
      }
    }
    const base = document.layers[0];
    if (base.hasMask || base.opacity !== 1) return refused('base-coverage', base.id);
    const tier = document.layers.length === 1 ? 'S2' : 'S3';
    const baselineLayerIds = Object.freeze(document.layers.map((layer) => layer.id));
    return Object.freeze({
      code: 'topology-supported', tier,
      strategy: tier === 'S2' ? 'append-base-effects' : 'top-level-backdrop-adjustment',
      baselineLayerIds, requiredRasterLayerIds: baselineLayerIds,
      requiredMaskLayerIds: Object.freeze(document.layers.filter((layer) => layer.hasMask).map((layer) => layer.id)),
      opaqueRasterLayerIds: Object.freeze([base.id]),
      scopes: Object.freeze(tier === 'S2' ? ['whole-photo', 'region'] as const : ['whole-photo'] as const),
      existingEffectCount,
    });
  } catch { return refused('invalid-source'); }
}

/** S4 preserves the complete baseline; only the native composite can establish opacity. */
export function classifyCreativePartnerExistingGraphV1(document: Document): CreativePartnerExistingGraphClassificationV1 {
  const legacy = classifyLegacyGraph(document);
  if (legacy.code === 'topology-supported' || ['invalid-source', 'selection', 'duplicate-id', 'effect-parameters'].includes(legacy.reason)) return legacy;
  try {
    if (document.layers.length === 0 || document.layers.every(layer => layer.locked)
      || document.layers.every(layer => !layer.visible)) return legacy;
    const ids = new Set<string>();
    for (const layer of document.layers) {
      if (!layer.id || ids.has(layer.id)) return refused('duplicate-id', layer.id);
      ids.add(layer.id);
      if (!['raster', 'group', 'adjustment'].includes(layer.type) || !unit(layer.opacity)
        || typeof layer.locked !== 'boolean' || typeof layer.visible !== 'boolean') return refused('layer-topology', layer.id);
      for (const effect of layer.effects) {
        if (!effect.id || ids.has(effect.id)) return refused('duplicate-id', layer.id);
        ids.add(effect.id);
      }
    }
    if (!isCanonicalAgentDocumentAfter(document, document)) return legacy;
    return Object.freeze({ code: 'topology-supported', tier: 'S4', strategy: 'top-level-backdrop-adjustment',
      baselineLayerIds: Object.freeze(document.layers.map(layer => layer.id)),
      requiredRasterLayerIds: Object.freeze(document.layers.filter(layer => layer.type === 'raster').map(layer => layer.id)),
      requiredMaskLayerIds: Object.freeze(document.layers.filter(layer => layer.hasMask).map(layer => layer.id)),
      opaqueRasterLayerIds: Object.freeze([]), scopes: Object.freeze(['whole-photo'] as const),
      existingEffectCount: document.layers.reduce((count, layer) => count + layer.effects.length, 0) });
  } catch { return refused('invalid-source'); }
}
