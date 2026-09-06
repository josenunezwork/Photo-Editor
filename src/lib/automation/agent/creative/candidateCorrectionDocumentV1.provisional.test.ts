import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeCorrectionDocumentInputV1, CreativeProvisionalInstrumentV1 } from './creativeSessionTypes';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1, buildCreativeCorrectionOracleDocumentV1 } from './candidateCorrectionDocumentV1';
import { buildCreativeInstrumentDocumentV1, creativeInstrumentCommitMatchesPreviewV1 } from './instrumentDerivationV1';

function input(): CreativeCorrectionDocumentInputV1 & { provisionalInstrument: CreativeProvisionalInstrumentV1 } {
  const source = createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'base' });
  const initial = buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm', intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
  if (!initial.ok) throw new Error('initial refused');
  const ownership = { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' };
  const stamp = { documentId: 'doc', revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'source' };
  return { currentDocument: source, referenceDocument: initial.document, ownership,
    intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', tint: 0, temperaturePermille: 70,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'light-preview', referenceCandidateId: 'reference' },
    region: { acceptanceId: 'region', referenceCandidateId: 'reference', source: stamp, width: 8, height: 4, maskDigest: 'a'.repeat(64), sourceGridMapping: 'identity-v1' },
    provisionalInstrument: { parentCandidate: { sessionId: 'session', candidateId: 'light-preview', parentCandidateId: 'reference',
      referenceCandidateId: 'reference', source: stamp, intentRevision: 2, sequence: 2 }, parentRecipeDigest: 'a'.repeat(64),
    intent: { kind: 'light-balance', target: 'both-regions', balanceMillistops: 500, liftMillistops: 100,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'reference', referenceCandidateId: 'reference' },
    temperaturePermille: 80, ownership, insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside', inheritedEffectIds: [] },
  };
}

describe('creative provisional instrument correction', () => {
  it('rebuilds three refinements from the unchanged real head and preserves both exposures', () => {
    const args = input(); const original = structuredClone(args); let parent = args.provisionalInstrument;
    for (const [index, temperaturePermille] of [70, 60, 50].entries()) {
      const request = { ...args, provisionalInstrument: parent, intent: { ...args.intent, parentCandidateId: parent.parentCandidate.candidateId, temperaturePermille } };
      const result = buildCreativeCorrectionDocumentV1(request);
      const fresh = buildCreativeInstrumentDocumentV1({ ...args, intent: parent.intent, temperaturePermille,
        insideExposureEffectId: parent.insideExposureEffectId, outsideExposureEffectId: parent.outsideExposureEffectId });
      if (!result.ok || !fresh.ok) throw new Error('refinement refused');
      expect(result.document).toEqual(fresh.document);
      expect(result.document.revision).toBe(original.currentDocument.revision);
      expect(result.document.layers.map(layer => layer.effects.length)).toEqual([2, 2]);
      expect(result.document.layers.map(layer => layer.effects[1]!.params.exposure)).toEqual([-.4, .6]);
      parent = { ...parent, temperaturePermille, parentRecipeDigest: `${index + 1}`.repeat(64),
        parentCandidate: { ...parent.parentCandidate, candidateId: `warm-${index}`, parentCandidateId: parent.parentCandidate.candidateId,
          sequence: parent.parentCandidate.sequence + 1, intentRevision: parent.parentCandidate.intentRevision + 1 } };
    }
    expect(args).toEqual(original);
  });
  it('rekeys only output slots at first Keep while preserving the attested parent descriptor', () => {
    const args = input(); const parentBefore = structuredClone(args.provisionalInstrument);
    const preview = buildCreativeCorrectionDocumentV1(args);
    const committedPair = { ...args.ownership, correctionLayerId: 'kept-top', correctionEffectId: 'kept-warm' };
    const outputEffects = { insideExposureEffectId: 'kept-inside', outsideExposureEffectId: 'outside' };
    const committed = buildCreativeCorrectionDocumentV1({ ...args, ownership: committedPair, provisionalInstrumentOutputEffects: outputEffects });
    if (!preview.ok || !committed.ok) throw new Error('refinement refused');
    expect(creativeInstrumentCommitMatchesPreviewV1(preview.document, committed.document, args.ownership, committedPair, args.provisionalInstrument, outputEffects)).toBe(true);
    expect(args.provisionalInstrument).toEqual(parentBefore);
    const outside = buildCreativeCorrectionOracleDocumentV1(args, 'outside');
    if (!outside.ok) throw new Error('oracle refused');
    expect(outside.document.layers[0]!.effects).toEqual(preview.document.layers[0]!.effects);
  });
  it('refuses mismatched parent/source/slots, virtual current documents and ambiguous retained mode', () => {
    const args = input();
    expect(buildCreativeCorrectionDocumentV1({ ...args, intent: { ...args.intent, parentCandidateId: 'other' } })).toEqual({ ok: false, code: 'stale-document' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, currentDocument: { ...args.currentDocument, revision: args.currentDocument.revision + 1 } })).toEqual({ ok: false, code: 'stale-document' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, ownership: { ...args.ownership, baseEffectId: 'foreign' } })).toEqual({ ok: false, code: 'ownership-changed' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, provisionalInstrumentOutputEffects: { insideExposureEffectId: 'new-inside', outsideExposureEffectId: 'changed-outside' } }))
      .toEqual({ ok: false, code: 'ownership-changed' });
    const virtual = buildCreativeCorrectionDocumentV1(args); if (!virtual.ok) throw new Error('preview refused');
    expect(buildCreativeCorrectionDocumentV1({ ...args, currentDocument: virtual.document })).toEqual({ ok: false, code: 'unsupported-target' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, retainedInstrument: { intent: args.provisionalInstrument.intent,
      insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' } })).toEqual({ ok: false, code: 'invalid-input' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, provisionalInstrument: undefined, provisionalInstrumentOutputEffects: { insideExposureEffectId: 'i', outsideExposureEffectId: 'o' } }))
      .toEqual({ ok: false, code: 'invalid-input' });
  });
});
