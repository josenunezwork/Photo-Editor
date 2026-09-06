import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/ghost/agentSpeculativeRenderLimits';
import { CREATIVE_MAX_CANDIDATES_V1, type CreativeRetainedDirectionV1, type CreativeDirectionDocumentInputV1, type CreativeDocumentBuildResultV1, type CreativeTypedCandidateDocumentInputV1 } from './creativeSessionTypes';
import { creativePlainRasterSourceV1 } from './candidateInitialDocumentV1';
import { mapCreativeTypedCandidateV1 } from './instrumentCatalogV1';

/**
 * Whole-photo alternatives begin on an eligible original source, never on a
 * previously feathered pair. A host must explicitly start a new reference/session.
 */
export function buildCreativeTypedCandidateDocumentV1(input: CreativeTypedCandidateDocumentInputV1): CreativeDocumentBuildResultV1 {
  if (input.treatment.templateId === 'light-balance-v1') return { ok: false, code: 'unsupported-target' };
  const effects = mapCreativeTypedCandidateV1(input.treatment, input.ownedEffectIds);
  if (!effects) return { ok: false, code: 'invalid-input' };
  const { sourceDocument: source, sourceLayerId } = input;
  const layer = source.layers[0];
  if (source.layers.length !== 1 || !layer || layer.id !== sourceLayerId || source.activeLayerId !== sourceLayerId
    || !creativePlainRasterSourceV1(source, layer) || layer.effects.length !== 0) return { ok: false, code: 'unsupported-target' };
  const document = structuredClone(source);
  document.layers[0]!.effects = structuredClone([...effects]);
  return { ok: true, document, sourceLayerId, correctionLayerId: null,
    affectedEffectNodeIds: Object.freeze(effects.map(effect => effect.id)) };
}

export function buildCreativeDirectionDocumentV1(input: CreativeDirectionDocumentInputV1): CreativeDocumentBuildResultV1 {
  return buildCreativeTypedCandidateDocumentV1({ sourceDocument: input.sourceDocument,
    sourceLayerId: input.sourceLayerId, treatment: { templateId: input.directionId }, ownedEffectIds: [input.ownedEffectId] });
}

/**
 * Root-frozen engineering nonduplicate guard, not a creative-quality judgment:
 * >=1% of jointly opaque pixels differ by >=2 encoded RGB levels. Callers pass
 * actual full-preview compositor readbacks, never source bytes or thumbnails.
 */
export function creativeDirectionFramesDetectablyDifferV1(left: ReadbackPixels, right: ReadbackPixels): boolean {
  if (!left || !right || !Number.isSafeInteger(left.width) || !Number.isSafeInteger(left.height)
    || left.width <= 0 || left.height <= 0 || left.width !== right.width || left.height !== right.height
    || left.width * left.height > AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1
    || !(left.data instanceof Uint8Array) || !(right.data instanceof Uint8Array)
    || left.data.length !== left.width * left.height * 4 || right.data.length !== left.data.length) return false;
  let opaque = 0; let changed = 0;
  for (let i = 0; i < left.data.length; i += 4) {
    if (left.data[i + 3] !== 255 || right.data[i + 3] !== 255) continue;
    opaque += 1;
    if (Math.abs(left.data[i]! - right.data[i]!) >= 2 || Math.abs(left.data[i + 1]! - right.data[i + 1]!) >= 2
      || Math.abs(left.data[i + 2]! - right.data[i + 2]!) >= 2) changed += 1;
  }
  return changed > 0 && changed * 100 >= opaque;
}

/** Retain input order; never fill missing/indistinguishable choices with a preset. */
export function selectCreativeDistinctDirectionsV1(
  referenceCandidateId: string,
  referenceFrame: ReadbackPixels,
  offers: readonly CreativeRetainedDirectionV1[],
  renderedFrames: ReadonlyMap<string, ReadbackPixels>,
): readonly CreativeRetainedDirectionV1[] {
  if (offers.length > CREATIVE_MAX_CANDIDATES_V1) return Object.freeze([]);
  const selected: CreativeRetainedDirectionV1[] = [];
  for (const offer of offers) {
    if (offer.referenceCandidateId !== referenceCandidateId || offer.candidateId === referenceCandidateId
      || selected.some(other => other.candidateId === offer.candidateId || other.directionId === offer.directionId)) continue;
    const frame = renderedFrames.get(offer.candidateId);
    if (!frame || !creativeDirectionFramesDetectablyDifferV1(referenceFrame, frame)
      || selected.some(other => !creativeDirectionFramesDetectablyDifferV1(renderedFrames.get(other.candidateId)!, frame))) continue;
    selected.push(offer);
  }
  return Object.freeze(selected);
}
