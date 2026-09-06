import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeInstrumentDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeCorrectionDocumentV1, buildCreativeCorrectionOracleDocumentV1 } from './candidateCorrectionDocumentV1';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeInstrumentDocumentV1, buildCreativeInstrumentOracleDocumentV1, creativeInstrumentCommitMatchesPreviewV1 } from './instrumentDerivationV1';

function input(): CreativeInstrumentDocumentInputV1 {
  const source = createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'base' });
  const initial = buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm',
    intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
  if (!initial.ok) throw new Error('initial refused');
  return {
    referenceDocument: initial.document, currentDocument: source, temperaturePermille: 80,
    insideExposureEffectId: 'inside-light', outsideExposureEffectId: 'outside-light',
    ownership: { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' },
    intent: { kind: 'light-balance', target: 'both-regions', balanceMillistops: 500, liftMillistops: 100,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'initial', referenceCandidateId: 'initial' },
    region: { acceptanceId: 'region', referenceCandidateId: 'initial', width: 8, height: 4, maskDigest: 'a'.repeat(64), sourceGridMapping: 'identity-v1',
      source: { documentId: 'doc', revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'source' } },
  };
}

describe('creative light balance document', () => {
  it('places each exposure on its owned treatment, retaining local color and original reference', () => {
    const args = input(); const before = structuredClone(args);
    const result = buildCreativeInstrumentDocumentV1(args);
    if (!result.ok) throw new Error('instrument refused');
    expect(result.document.layers.map(layer => layer.effects.map(effect => [effect.id, effect.params])))
      .toEqual([[['warm', { temperature: .18, tint: 0 }], ['outside-light', { exposure: -.4, blackLevel: 0 }]],
        [['regional-warm', { temperature: .08, tint: 0 }], ['inside-light', { exposure: .6, blackLevel: 0 }]]]);
    expect(args).toEqual(before);
  });
  it('replaces both owned exposures without graph growth after a Keep', () => {
    const args = input(); const first = buildCreativeInstrumentDocumentV1(args);
    if (!first.ok) throw new Error('first refused');
    first.document.revision += 1;
    const updated = buildCreativeInstrumentDocumentV1({ ...args, currentDocument: first.document,
      intent: { ...args.intent, balanceMillistops: 0, liftMillistops: 0 } });
    if (!updated.ok) throw new Error('update refused');
    expect(updated.document.layers).toHaveLength(2);
    expect(updated.document.layers.map(layer => layer.effects.length)).toEqual([2, 2]);
    expect(updated.document.layers.map(layer => layer.effects[1]!.params.exposure)).toEqual([0, 0]);
  });
  it('permits exact first publication IDs and refuses hidden parameter or graph changes', () => {
    const args = input(); const preview = buildCreativeInstrumentDocumentV1(args);
    const committedArgs = { ...args, ownership: { ...args.ownership, correctionLayerId: 'committed-top', correctionEffectId: 'committed-warm' },
      insideExposureEffectId: 'committed-inside', outsideExposureEffectId: 'committed-outside' };
    const committed = buildCreativeInstrumentDocumentV1(committedArgs);
    if (!preview.ok || !committed.ok) throw new Error('instrument refused');
    const matches = () => creativeInstrumentCommitMatchesPreviewV1(preview.document, committed.document, args.ownership,
      committedArgs.ownership, args, committedArgs);
    expect(matches()).toBe(true);
    committed.document.layers[0]!.effects[1]!.params.exposure = .2;
    expect(matches()).toBe(false);
    committed.document.layers[0]!.effects[1]!.params.exposure = -.4;
    committed.document.layers[1]!.hasMask = false;
    expect(matches()).toBe(false);
  });
  it('keeps both exposures on a later temperature correction and refuses changed retained coordinates', () => {
    const args = input(); const first = buildCreativeInstrumentDocumentV1(args);
    if (!first.ok) throw new Error('instrument refused');
    const correction = { referenceDocument: args.referenceDocument, currentDocument: first.document, ownership: args.ownership, region: args.region,
      intent: { kind: 'correction' as const, target: 'region' as const, preservation: 'keep-complement' as const, tint: 0 as const,
        temperaturePermille: -50, semanticEditId: args.intent.semanticEditId, regionAcceptanceId: args.intent.regionAcceptanceId,
        referenceCandidateId: args.intent.referenceCandidateId, parentCandidateId: 'kept-instrument' },
      retainedInstrument: { intent: args.intent, insideExposureEffectId: args.insideExposureEffectId, outsideExposureEffectId: args.outsideExposureEffectId } };
    const updated = buildCreativeCorrectionDocumentV1(correction);
    if (!updated.ok) throw new Error('retained correction refused');
    expect(updated.document.layers.map(layer => layer.effects[1])).toEqual(first.document.layers.map(layer => layer.effects[1]));
    expect(updated.document.layers[1]!.effects[0]!.params.temperature).toBe(-.05);
    expect(updated.document.layers[0]).toEqual(first.document.layers[0]);
    expect(buildCreativeCorrectionDocumentV1({ ...correction, retainedInstrument: { ...correction.retainedInstrument,
      intent: { ...args.intent, balanceMillistops: 0 } } })).toEqual({ ok: false, code: 'ownership-changed' });
    for (const side of ['inside', 'outside'] as const) {
      const oracle = buildCreativeCorrectionOracleDocumentV1(correction, side);
      if (!oracle.ok) throw new Error('oracle refused');
      expect(oracle.document.layers).toHaveLength(1);
      expect(oracle.document.layers[0]!.id).toBe('base');
      expect(oracle.document.layers[0]!.hasMask).toBe(false);
      expect(oracle.document.layers[0]!.effects).toEqual(updated.document.layers[side === 'inside' ? 1 : 0]!.effects);
    }
  });
  it('retains a full mixed reference stack and its inherited IDs through instruments and oracle derivation', () => {
    const args = input();
    const treatment = { templateId: 'exposure-temperature-v1' as const, exposureMilliEv: 200, temperaturePermille: -100 };
    const reference = buildCreativeTypedCandidateDocumentV1({ sourceDocument: args.currentDocument, sourceLayerId: 'base', treatment, ownedEffectIds: ['warm', 'reference-temperature'] });
    if (!reference.ok) throw new Error('reference refused');
    const extended = { ...args, referenceDocument: reference.document, referenceTreatment: treatment,
      referenceOwnedEffectIds: ['warm', 'reference-temperature'], correctionInheritedEffectIds: ['inherited-exposure'] };
    const first = buildCreativeInstrumentDocumentV1(extended);
    if (!first.ok) throw new Error('instrument refused');
    const second = buildCreativeInstrumentDocumentV1({ ...extended, currentDocument: first.document, intent: { ...args.intent, liftMillistops: -200 } });
    if (!second.ok) throw new Error('second refused');
    expect(second.document.layers.map(layer => layer.effects.length)).toEqual([3, 3]);
    expect(second.document.layers[1]!.effects[0]!.id).toBe('inherited-exposure');
    expect(creativeInstrumentCommitMatchesPreviewV1(second.document, second.document, args.ownership, args.ownership, args, args,
      ['inherited-exposure'], ['inherited-exposure'])).toBe(true);
    const oracle = buildCreativeInstrumentOracleDocumentV1(extended, 'outside');
    if (!oracle.ok) throw new Error('oracle refused');
    expect(oracle.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature', 'exposure']);
    expect(oracle.document.layers[0]!.hasMask).toBe(false);
  });
  it('refuses foreign exposure IDs, unapproved values and stale mask references', () => {
    const args = input(); const first = buildCreativeInstrumentDocumentV1(args);
    if (!first.ok) throw new Error('first refused');
    first.document.layers[0]!.effects[1]!.id = 'foreign';
    expect(buildCreativeInstrumentDocumentV1({ ...args, currentDocument: first.document })).toEqual({ ok: false, code: 'ownership-changed' });
    expect(buildCreativeInstrumentDocumentV1({ ...args, intent: { ...args.intent, liftMillistops: 1001 } })).toEqual({ ok: false, code: 'invalid-input' });
    expect(buildCreativeInstrumentDocumentV1({ ...args, region: { ...args.region, referenceCandidateId: 'other' } })).toEqual({ ok: false, code: 'stale-region' });
  });
});
