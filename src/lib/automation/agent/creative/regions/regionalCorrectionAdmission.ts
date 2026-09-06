import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { CreativeCorrectionDocumentInputV1, CreativeRefusalCodeV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import { buildCreativeCorrectionDocumentV1 } from '@/lib/automation/agent/creative/candidateCorrectionDocumentV1';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from './regionalPreservationBudget';
import { creativeSourcePixelsAreOpaqueV1 } from './regionalCandidateAdmission';

function eligibleGrid(document: Document): boolean {
  return [document.width, document.height].every(value => Number.isSafeInteger(value) && value > 0)
    && document.width * document.height <= CREATIVE_MAX_SOURCE_PIXELS_V1 && document.selection === null;
}

function eligibleRaster(layer: Layer, document: Document, masked: boolean): boolean {
  return layer.type === 'raster' && layer.visible && !layer.locked && layer.opacity === 1 && layer.blendMode === 'normal'
    && layer.parentId === null && !layer.clipToBelow && !layer.quad && !layer.smartObject && isDefaultBlendIf(layer.blendIf)
    && layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height
    && layer.styles.length === 0 && layer.hasMask === masked && (!masked || (layer.maskEnabled && layer.maskLinked));
}

function ownedTemperature(layer: Layer, id: string): boolean {
  const node = layer.effects[0];
  return layer.effects.length === 1 && Boolean(node) && node!.id === id && node!.type === 'color-temperature' && node!.enabled && (node!.opacity === undefined || node!.opacity === 1) && node!.disabledReason === undefined
    && Object.keys(node!.params).length === 2 && Object.prototype.hasOwnProperty.call(node!.params, 'temperature') && Object.prototype.hasOwnProperty.call(node!.params, 'tint')
    && typeof node!.params.temperature === 'number' && Number.isFinite(node!.params.temperature)
    && node!.params.temperature >= -1 && node!.params.temperature <= 1 && node!.params.tint === 0;
}

/** Cheap shape refusal BEFORE the host allocates its native alpha readback. */
export function creativeInitialSourceShapeIsEligibleV1(document: Document): boolean {
  try {
    return eligibleGrid(document) && document.layers.length === 1
      && eligibleRaster(document.layers[0]!, document, false) && document.layers[0]!.effects.length === 0;
  } catch { return false; }
}

export function admitCreativeInitialSourceV1(document: Document, sourcePixels: RawTextureSnapshot | null): CreativeRefusalCodeV1 | null {
  if (!creativeInitialSourceShapeIsEligibleV1(document)) return 'unsupported-target';
  if (!sourcePixels) return 'preservation-unverifiable';
  return sourcePixels.width === document.width && sourcePixels.height === document.height && creativeSourcePixelsAreOpaqueV1(sourcePixels) ? null : 'unsupported-target';
}

/** Structural gate only: CC9 must additionally prove private ownership and resident resources. */
export function creativeRegionalCorrectionShapeIsEligibleV1(input: CreativeCorrectionDocumentInputV1): boolean {
  try {
    const { referenceDocument: reference, currentDocument: current, ownership, region } = input;
    if (!eligibleGrid(reference) || !eligibleGrid(current) || reference.id !== current.id || reference.width !== current.width || reference.height !== current.height) return false;
    if (reference.layers.length !== 1 || current.layers.length < 1 || current.layers.length > 2) return false;
    if (region.width !== reference.width || region.height !== reference.height || region.source.documentId !== reference.id || region.sourceGridMapping !== 'identity-v1') return false;
    if (region.referenceCandidateId !== input.intent.referenceCandidateId || region.acceptanceId !== input.intent.regionAcceptanceId) return false;
    const base = reference.layers[0]!;
    const catalog = input.referenceTreatment !== undefined || input.referenceOwnedEffectIds !== undefined || input.correctionInheritedEffectIds !== undefined;
    if (catalog) {
      const treatment = parseCreativeTypedCandidateV1(input.referenceTreatment);
      if (!treatment || treatment.templateId === 'light-balance-v1'
        || !input.referenceOwnedEffectIds || !input.correctionInheritedEffectIds) return false;
      // Reuse the sole closed catalog/ownership derivation. It validates every
      // mapped reference field, inherited effect ID/value and continuing pair;
      // this creates only model data, never native pixels or resources.
      if (!eligibleRaster(base, reference, false) || !eligibleRaster(current.layers[0]!, current, false)
        || (current.layers.length === 2 && !eligibleRaster(current.layers[1]!, current, true))) return false;
      return buildCreativeCorrectionDocumentV1(input).ok;
    }
    if (base.id !== ownership.baseLayerId || !eligibleRaster(base, reference, false) || !ownedTemperature(base, ownership.baseEffectId)) return false;
    const currentBase = current.layers[0]!;
    if (currentBase.id !== base.id || !eligibleRaster(currentBase, current, false)) return false;
    if (current.layers.length === 1) {
      // First candidate is an uncommitted whole-photo audition over the pristine source.
      return currentBase.effects.length === 0 || (ownedTemperature(currentBase, ownership.baseEffectId)
        && currentBase.effects[0]!.params.temperature === base.effects[0]!.params.temperature);
    }
    if (!ownedTemperature(currentBase, ownership.baseEffectId) || currentBase.effects[0]!.params.temperature !== base.effects[0]!.params.temperature) return false;
    const correction = current.layers[1]!;
    return ownership.correctionLayerId !== base.id && ownership.correctionEffectId !== ownership.baseEffectId
      && correction.id === ownership.correctionLayerId && eligibleRaster(correction, current, true)
      && ownedTemperature(correction, ownership.correctionEffectId);
  } catch { return false; }
}

export function admitCreativeRegionalCorrectionV1(input: CreativeCorrectionDocumentInputV1, sourcePixels: RawTextureSnapshot | null): CreativeRefusalCodeV1 | null {
  if (!creativeRegionalCorrectionShapeIsEligibleV1(input)) return 'unsupported-target';
  if (!sourcePixels) return 'preservation-unverifiable';
  return sourcePixels.width === input.referenceDocument.width && sourcePixels.height === input.referenceDocument.height && creativeSourcePixelsAreOpaqueV1(sourcePixels) ? null : 'unsupported-target';
}
