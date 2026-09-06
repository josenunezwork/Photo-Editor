import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeInstrumentDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeInstrumentDocumentV1, creativeInstrumentCommitMatchesPreviewV1 } from './instrumentDerivationV1';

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
  it('refuses foreign exposure IDs, unapproved values and stale mask references', () => {
    const args = input(); const first = buildCreativeInstrumentDocumentV1(args);
    if (!first.ok) throw new Error('first refused');
    first.document.layers[0]!.effects[1]!.id = 'foreign';
    expect(buildCreativeInstrumentDocumentV1({ ...args, currentDocument: first.document })).toEqual({ ok: false, code: 'ownership-changed' });
    expect(buildCreativeInstrumentDocumentV1({ ...args, intent: { ...args.intent, liftMillistops: 1001 } })).toEqual({ ok: false, code: 'invalid-input' });
    expect(buildCreativeInstrumentDocumentV1({ ...args, region: { ...args.region, referenceCandidateId: 'other' } })).toEqual({ ok: false, code: 'stale-region' });
  });
});
