import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeCorrectionDocumentInputV1, CreativeWholePhotoTreatmentV1 } from './creativeSessionTypes';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1, buildCreativeCorrectionOracleDocumentV1, creativeCorrectionCommitMatchesPreviewV1 } from './candidateCorrectionDocumentV1';

function input(): CreativeCorrectionDocumentInputV1 {
  const source = createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'base' });
  const initial = buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm',
    intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
  if (!initial.ok) throw new Error('initial refused');
  return {
    currentDocument: source, referenceDocument: initial.document,
    ownership: { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' },
    intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', temperaturePermille: 80, tint: 0,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'initial', referenceCandidateId: 'initial' },
    region: { acceptanceId: 'region', referenceCandidateId: 'initial', width: 8, height: 4,
      maskDigest: 'a'.repeat(64), sourceGridMapping: 'identity-v1',
      source: { documentId: 'doc', revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' } },
  };
}

describe('creative correction document', () => {
  it('preserves every closed whole-photo stack through two corrections and remaps inherited IDs exactly', () => {
    const treatments: CreativeWholePhotoTreatmentV1[] = [{ templateId: 'temperature-v1', temperaturePermille: -120 },
      { templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: 70 },
      { templateId: 'exposure-v1', exposureMilliEv: -150 }, { templateId: 'tonal-contrast' }, { templateId: 'soft-detail' }];
    for (const treatment of treatments) {
      const args = input();
      const ids = treatment.templateId === 'exposure-temperature-v1' ? ['warm', 'reference-temperature'] : ['warm'];
      const reference = buildCreativeTypedCandidateDocumentV1({ sourceDocument: args.currentDocument, sourceLayerId: 'base', treatment, ownedEffectIds: ids });
      if (!reference.ok) throw new Error('reference refused');
      const inherited = reference.document.layers[0]!.effects.filter(effect => effect.type !== 'color-temperature').map((_, index) => `inherited-${index}`);
      const extended = { ...args, referenceDocument: reference.document, currentDocument: reference.document,
        referenceTreatment: treatment, referenceOwnedEffectIds: ids, correctionInheritedEffectIds: inherited };
      const first = buildCreativeCorrectionDocumentV1(extended);
      if (!first.ok) throw new Error(`correction refused: ${first.code}`);
      expect(first.document.layers[0]!.effects).toEqual(reference.document.layers[0]!.effects);
      expect(first.document.layers[1]!.effects.filter(effect => effect.type !== 'color-temperature').map(effect => effect.params))
        .toEqual(reference.document.layers[0]!.effects.filter(effect => effect.type !== 'color-temperature').map(effect => effect.params));
      const second = buildCreativeCorrectionDocumentV1({ ...extended, currentDocument: first.document, intent: { ...args.intent, temperaturePermille: -60 } });
      if (!second.ok) throw new Error('second refused');
      expect(second.document.layers.map(layer => layer.effects.length)).toEqual(first.document.layers.map(layer => layer.effects.length));
      const committedPair = { ...args.ownership, correctionLayerId: 'kept-top', correctionEffectId: 'kept-temperature' };
      const committedIds = inherited.map(id => `kept-${id}`);
      const committed = buildCreativeCorrectionDocumentV1({ ...extended, ownership: committedPair, correctionInheritedEffectIds: committedIds });
      if (!committed.ok) throw new Error('committed refused');
      expect(creativeCorrectionCommitMatchesPreviewV1(first.document, committed.document, args.ownership, committedPair, inherited, committedIds)).toBe(true);
      if (inherited.length) {
        const changed = structuredClone(first.document); changed.layers[1]!.effects[0]!.enabled = false;
        expect(buildCreativeCorrectionDocumentV1({ ...extended, currentDocument: changed })).toEqual({ ok: false, code: 'ownership-changed' });
      }
    }
  });
  it('refuses incomplete reference metadata, wrong mapped values and duplicate inherited IDs', () => {
    const args = input();
    expect(buildCreativeCorrectionDocumentV1({ ...args, referenceTreatment: { templateId: 'warm-color' } })).toEqual({ ok: false, code: 'invalid-input' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, referenceTemperaturePermille: 80 })).toEqual({ ok: false, code: 'stale-reference' });
    expect(buildCreativeCorrectionDocumentV1({ ...args, referenceTreatment: { templateId: 'warm-color' }, referenceOwnedEffectIds: ['warm'], correctionInheritedEffectIds: ['warm'] }))
      .toEqual({ ok: false, code: 'ownership-changed' });
  });
  it('derives the independent unmasked regional treatment on the base source resource', () => {
    const args = input();
    const result = buildCreativeCorrectionOracleDocumentV1(args);
    if (!result.ok) throw new Error('oracle refused');
    expect(result.document.layers).toHaveLength(1);
    expect(result.document.layers[0]).toMatchObject({ id: 'base', hasMask: false,
      effects: [{ id: 'regional-warm', params: { temperature: .08, tint: 0 } }] });
    expect(result.sourceLayerId).toBe('base');
    expect(result.correctionLayerId).toBeNull();
    expect(args.referenceDocument.layers[0]!.effects[0]!.params.temperature).toBe(.18);
  });
  it('replaces inherited temperature on the top, retaining the full unmasked base', () => {
    const args = input(); const before = structuredClone(args);
    const result = buildCreativeCorrectionDocumentV1(args);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error('correction refused');
    expect(result.document.layers.map(layer => [layer.id, layer.hasMask, layer.effects.length, layer.effects[0]!.params.temperature]))
      .toEqual([['base', false, 1, .18], ['top', true, 1, .08]]);
    expect(result.affectedEffectNodeIds).toEqual(['warm', 'regional-warm']);
    expect(args).toEqual(before);
  });
  it('keeps the same pair through two Keeps and derives every value against the original reference', () => {
    const args = input(); const first = buildCreativeCorrectionDocumentV1(args);
    if (!first.ok) throw new Error('first refused');
    first.document.revision += 1;
    const second = buildCreativeCorrectionDocumentV1({ ...args, currentDocument: first.document,
      intent: { ...args.intent, parentCandidateId: 'first-kept', temperaturePermille: -60 } });
    const direct = buildCreativeCorrectionDocumentV1({ ...args, intent: { ...args.intent, temperaturePermille: -60 } });
    if (!second.ok || !direct.ok) throw new Error('second refused');
    expect(second.document.layers).toEqual(direct.document.layers);
    expect(second.document.layers.map(layer => layer.effects.map(effect => effect.id))).toEqual([['warm'], ['regional-warm']]);
    expect(args.referenceDocument.layers[0]!.effects[0]!.params.temperature).toBe(.18);
  });
  it('refuses stale region/reference, changed base and unrelated top effects', () => {
    const args = input();
    expect(buildCreativeCorrectionDocumentV1({ ...args, region: { ...args.region, acceptanceId: 'other' } }))
      .toEqual({ ok: false, code: 'stale-region' });
    const wrongReference = structuredClone(args.referenceDocument);
    wrongReference.layers[0]!.effects[0]!.params.temperature = .08;
    expect(buildCreativeCorrectionDocumentV1({ ...args, referenceDocument: wrongReference }))
      .toEqual({ ok: false, code: 'stale-reference' });
    const pair = buildCreativeCorrectionDocumentV1(args); if (!pair.ok) throw new Error('pair refused');
    pair.document.layers[1]!.effects.push({ id: 'foreign', type: 'exposure', enabled: true, params: { exposure: 1 } });
    expect(buildCreativeCorrectionDocumentV1({ ...args, currentDocument: pair.document }))
      .toEqual({ ok: false, code: 'ownership-changed' });
  });
  it('permits only the explicitly bound correction IDs to change at publication', () => {
    const args = input(); const preview = buildCreativeCorrectionDocumentV1(args);
    const committedPair = { ...args.ownership, correctionLayerId: 'committed-top', correctionEffectId: 'committed-warm' };
    const committed = buildCreativeCorrectionDocumentV1({ ...args, ownership: committedPair });
    if (!preview.ok || !committed.ok) throw new Error('pair refused');
    expect(creativeCorrectionCommitMatchesPreviewV1(preview.document, committed.document, args.ownership, committedPair)).toBe(true);
    committed.document.layers[1]!.effects[0]!.params.temperature = .09;
    expect(creativeCorrectionCommitMatchesPreviewV1(preview.document, committed.document, args.ownership, committedPair)).toBe(false);
  });
});
