import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { CreativeCorrectionDocumentInputV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { admitCreativeInitialSourceV1, creativeInitialSourceShapeIsEligibleV1, creativeRegionalCorrectionShapeIsEligibleV1 } from './regionalCorrectionAdmission';

function source() { return createDocument({ id: 'doc', name: 'CC', width: 2, height: 2, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })] }); }
function correction(): CreativeCorrectionDocumentInputV1 {
  const currentDocument = source();
  const referenceDocument = { ...currentDocument, layers: [{ ...currentDocument.layers[0]!, effects: [{ id: 'base-temp', type: 'color-temperature' as const, params: { temperature: .18, tint: 0 }, enabled: true }] }] };
  return { referenceDocument, currentDocument, intent: { kind: 'correction', target: 'region', temperaturePermille: 80, tint: 0, preservation: 'keep-complement', semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'reference' }, ownership: { baseLayerId: 'base', baseEffectId: 'base-temp', correctionLayerId: 'correction', correctionEffectId: 'correction-temp' }, region: { acceptanceId: 'region', referenceCandidateId: 'reference', source: { documentId: 'doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source' }, width: 2, height: 2, maskDigest: 'bound-by-resolver', sourceGridMapping: 'identity-v1' } };
}

describe('creative admission separates cheap structure from expensive pixel evidence', () => {
  it('requires pristine shape and treats missing alpha evidence as unverifiable', () => {
    const document = source();
    expect(creativeInitialSourceShapeIsEligibleV1(document)).toBe(true);
    expect(admitCreativeInitialSourceV1(document, null)).toBe('preservation-unverifiable');
    expect(creativeInitialSourceShapeIsEligibleV1({ ...document, layers: [...document.layers, createRasterLayer({ name: 'foreign', width: 2, height: 2 })] })).toBe(false);
    expect(creativeInitialSourceShapeIsEligibleV1({ ...document, selection: createSelectionFromMask(2, 2, Float32Array.from([1, 0, 0, 0])) })).toBe(false);
  });
  it('refuses transforms, partial opacity, legacy mode and effect fade', () => {
    const document = source();
    for (const change of [{ opacity: .5 }, { rotation: .1 }, { blendMode: 'legacy-normal' as const }, { locked: true }, { hasMask: true }]) {
      expect(creativeInitialSourceShapeIsEligibleV1({ ...document, layers: [{ ...document.layers[0]!, ...change }] })).toBe(false);
    }
    const input = correction();
    input.referenceDocument.layers[0]!.effects[0]!.opacity = .5;
    expect(creativeRegionalCorrectionShapeIsEligibleV1(input)).toBe(false);
  });
  it('admits the initial reference and only the declared continuing pair shape', () => {
    const input = correction();
    expect(creativeRegionalCorrectionShapeIsEligibleV1(input)).toBe(true);
    const pair = { ...input.referenceDocument, layers: [...input.referenceDocument.layers, { ...createRasterLayer({ id: 'correction', name: 'Correction', width: 2, height: 2, hasMask: true }), effects: [{ id: 'correction-temp', type: 'color-temperature' as const, params: { temperature: .08, tint: 0 }, enabled: true }] }] };
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: pair })).toBe(true);
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: { ...pair, layers: [pair.layers[0]!, { ...pair.layers[1]!, id: 'foreign' }] } })).toBe(false);
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: { ...pair, layers: [...pair.layers, pair.layers[1]!] } })).toBe(false);
    pair.layers[0]!.effects[0]!.params.temperature = .3;
    // Break reference alias deliberately in a fresh reference; retained reference cannot follow a parent mutation.
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...correction(), currentDocument: pair })).toBe(false);
  });
});
