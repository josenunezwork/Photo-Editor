import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import {
  CREATIVE_INITIAL_TEMPLATE_V1,
  type CreativeDocumentBuildResultV1,
  type CreativeInitialDocumentInputV1,
} from './creativeSessionTypes';
import { mapCreativeTemperatureV1 } from './instrumentCorrectionMappingV1';

/** Structural eligibility only. Opaque source pixels require CC2/CC9's proof. */
export function creativePlainRasterSourceV1(document: Document, layer: Layer): boolean {
  return Number.isSafeInteger(document.width) && document.width > 0
    && Number.isSafeInteger(document.height) && document.height > 0
    && document.selection === null && layer.type === 'raster'
    && layer.visible && !layer.locked && layer.opacity === 1 && layer.blendMode === 'normal'
    && layer.parentId === null && !layer.clipToBelow
    && layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height
    && !layer.quad && !layer.hasMask && !layer.blendIf && !layer.smartObject
    && !layer.text && !layer.vector && layer.styles.length === 0;
}

/** Fixed CC-A whole-photo audition. This constructs model data, not resources. */
export function buildCreativeInitialDocumentV1(input: CreativeInitialDocumentInputV1): CreativeDocumentBuildResultV1 {
  const { sourceDocument, sourceLayerId, ownedEffectId, intent } = input;
  if (intent.kind !== 'initial' || intent.templateId !== CREATIVE_INITIAL_TEMPLATE_V1) {
    return { ok: false, code: 'unsupported-intent' };
  }
  const source = sourceDocument.layers[0];
  if (!ownedEffectId || !source || sourceDocument.layers.length !== 1
    || source.id !== sourceLayerId || sourceDocument.activeLayerId !== sourceLayerId
    || !creativePlainRasterSourceV1(sourceDocument, source) || source.effects.length !== 0) {
    return { ok: false, code: 'unsupported-target' };
  }
  const document = structuredClone(sourceDocument);
  const effect: AdjustmentNode = {
    id: ownedEffectId,
    type: 'color-temperature',
    params: { ...mapCreativeTemperatureV1(180)! },
    enabled: true,
    opacity: 1,
  };
  document.layers[0]!.effects = [effect];
  return {
    ok: true, document, sourceLayerId, correctionLayerId: null,
    affectedEffectNodeIds: Object.freeze([ownedEffectId]),
  };
}
