import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeCorrectionDocumentInputV1 } from './creativeSessionTypes';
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
