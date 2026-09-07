import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { CreativeCorrectionDocumentInputV1, CreativeWholePhotoTreatmentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { mapCreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/instrumentCatalogV1';
import { buildCreativeTypedCandidateDocumentV1 } from '@/lib/automation/agent/creative/candidateDerivationDirectionsV1';
import { buildCreativeCorrectionDocumentV1 } from '@/lib/automation/agent/creative/candidateCorrectionDocumentV1';
import { admitCreativeRegionalCorrectionV1, admitCreativeInitialSourceV1, creativeInitialSourceShapeIsEligibleV1, creativeRegionalCorrectionShapeIsEligibleV1, creativeStreamedSourceShapeIsEligibleV1 } from './regionalCorrectionAdmission';
import { CREATIVE_MAX_SOURCE_PIXELS_V1, CREATIVE_STREAMED_SOURCE_PIXELS_V1 } from './regionalPreservationBudget';

function source() { return createDocument({ id: 'doc', name: 'CC', width: 2, height: 2, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })] }); }
function correction(): CreativeCorrectionDocumentInputV1 {
  const currentDocument = source();
  const referenceDocument = { ...currentDocument, layers: [{ ...currentDocument.layers[0]!, effects: [{ id: 'base-temp', type: 'color-temperature' as const, params: { temperature: .18, tint: 0 }, enabled: true }] }] };
  return { referenceDocument, currentDocument, intent: { kind: 'correction', target: 'region', temperaturePermille: 80, tint: 0, preservation: 'keep-complement', semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'reference' }, ownership: { baseLayerId: 'base', baseEffectId: 'base-temp', correctionLayerId: 'correction', correctionEffectId: 'correction-temp' }, region: { acceptanceId: 'region', referenceCandidateId: 'reference', source: { documentId: 'doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source' }, width: 2, height: 2, maskDigest: 'bound-by-resolver', sourceGridMapping: 'identity-v1' } };
}

/**
 * R80. `eligibleGrid`'s source-pixel bound used to be one shared constant, so the whole-photo shape
 * check and the regional entry could not disagree — and a pristine raster above 3 MP was therefore
 * refused as a shape and reconstructed from an already-edited `S2` topology instead. The bound is now
 * per path. These cases pin both halves: the streamed entry reaches the streamed tier for a pristine
 * raster and nothing else, and every full-frame caller still stops at 3 MP.
 */
describe('per-path source-pixel bounds', () => {
  const pristine = (width: number, height: number) => createDocument({ id: 'doc', name: 'Photo', width, height,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });

  it('keeps the full-frame entry at three megapixels while the streamed entry reaches the streamed tier', () => {
    expect(CREATIVE_STREAMED_SOURCE_PIXELS_V1).toBeGreaterThan(CREATIVE_MAX_SOURCE_PIXELS_V1);
    const atBound = pristine(2000, 1500), overBound = pristine(4000, 3000), atTier = pristine(6000, 4000);
    expect(atBound.width * atBound.height).toBe(CREATIVE_MAX_SOURCE_PIXELS_V1);
    expect(atTier.width * atTier.height).toBe(CREATIVE_STREAMED_SOURCE_PIXELS_V1);
    for (const document of [atBound, overBound, atTier]) expect(creativeStreamedSourceShapeIsEligibleV1(document)).toBe(true);
    expect(creativeInitialSourceShapeIsEligibleV1(atBound)).toBe(true);
    for (const document of [overBound, atTier]) expect(creativeInitialSourceShapeIsEligibleV1(document)).toBe(false);
    // One pixel of area past the streamed tier is outside both entries.
    for (const document of [pristine(2001, 1500), pristine(6000, 4001)]) {
      expect(creativeInitialSourceShapeIsEligibleV1(document)).toBe(false);
    }
    expect(creativeStreamedSourceShapeIsEligibleV1(pristine(6000, 4001))).toBe(false);
    expect(creativeStreamedSourceShapeIsEligibleV1(pristine(2001, 1500))).toBe(true);
  });

  it('still demands the whole pristine shape above three megapixels, not merely a smaller pixel count', () => {
    const document = pristine(4000, 3000);
    expect(creativeStreamedSourceShapeIsEligibleV1(document)).toBe(true);
    expect(creativeStreamedSourceShapeIsEligibleV1({ ...document, selection: createSelectionFromMask(2, 2, Float32Array.from([1, 0, 0, 0])) })).toBe(false);
    expect(creativeStreamedSourceShapeIsEligibleV1({ ...document, layers: [...document.layers, createRasterLayer({ name: 'foreign', width: 4000, height: 3000 })] })).toBe(false);
    expect(creativeStreamedSourceShapeIsEligibleV1({ ...document, layers: [{ ...document.layers[0]!,
      effects: [{ id: 'user-exposure', type: 'exposure', params: { exposure: .2 }, enabled: true }] }] })).toBe(false);
    for (const change of [{ opacity: .5 }, { rotation: .1 }, { blendMode: 'legacy-normal' as const }, { locked: true }, { hasMask: true }, { visible: false }]) {
      expect(creativeStreamedSourceShapeIsEligibleV1({ ...document, layers: [{ ...document.layers[0]!, ...change }] })).toBe(false);
    }
  });

  it('never raises the regional entry, whose proof holds whole frames per pixel', () => {
    const input = correction();
    expect(creativeRegionalCorrectionShapeIsEligibleV1(input)).toBe(true);
    const grow = (document: typeof input.referenceDocument) => ({ ...document, width: 4000, height: 3000,
      layers: document.layers.map(layer => ({ ...layer, size: { w: 4000, h: 3000 }, sourceSize: { w: 4000, h: 3000 } })) });
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, referenceDocument: grow(input.referenceDocument),
      currentDocument: grow(input.currentDocument), region: { ...input.region, width: 4000, height: 3000 } })).toBe(false);
  });
});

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

function catalogCorrection(treatment: CreativeWholePhotoTreatmentV1): CreativeCorrectionDocumentInputV1 {
  const legacy = correction();
  const ids = treatment.templateId === 'exposure-temperature-v1' ? ['base-temp', 'reference-temperature'] : ['base-temp'];
  const reference = buildCreativeTypedCandidateDocumentV1({ sourceDocument: legacy.currentDocument, sourceLayerId: 'base', treatment, ownedEffectIds: ids });
  if (!reference.ok) throw new Error(`Reference fixture refused: ${reference.code}`);
  return { ...legacy, referenceDocument: reference.document, currentDocument: reference.document,
    referenceTreatment: treatment, referenceOwnedEffectIds: ids,
    correctionInheritedEffectIds: reference.document.layers[0]!.effects.filter(effect => effect.type !== 'color-temperature').map((_, index) => `inherited-${index}`),
    region: { ...legacy.region, source: { ...legacy.region.source, revision: reference.document.revision } } };
}

const catalogReferences: CreativeWholePhotoTreatmentV1[] = [
  { templateId: 'tonal-contrast' }, { templateId: 'soft-detail' },
  { templateId: 'exposure-v1', exposureMilliEv: 2000 },
  { templateId: 'exposure-temperature-v1', exposureMilliEv: 2000, temperaturePermille: 120 },
  { templateId: 'temperature-v1', temperaturePermille: -120 }, { templateId: 'warm-color' },
];

describe('closed catalog reference admission', () => {
  it('admits adopted contrast, soft detail and HDR references and their exact continuing pairs', () => {
    for (const treatment of catalogReferences) {
      const input = catalogCorrection(treatment);
      const before = structuredClone(input);
      expect(creativeRegionalCorrectionShapeIsEligibleV1(input), treatment.templateId).toBe(true);
      const first = buildCreativeCorrectionDocumentV1(input);
      if (!first.ok) throw new Error(`Correction fixture refused: ${first.code}`);
      expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: first.document }), treatment.templateId).toBe(true);
      expect(input).toEqual(before);
    }
  });
  it('requires complete exact catalog metadata, distinct owned IDs and matching frozen reference', () => {
    const input = catalogCorrection({ templateId: 'tonal-contrast' });
    for (const changed of [
      { referenceTreatment: undefined }, { referenceOwnedEffectIds: undefined }, { correctionInheritedEffectIds: undefined },
      { referenceOwnedEffectIds: ['foreign'] }, { correctionInheritedEffectIds: ['base-temp'] },
      { referenceTreatment: { templateId: 'soft-detail' } as const },
      { referenceTemperaturePermille: 80 },
      { region: { ...input.region, referenceCandidateId: 'foreign' } },
      { region: { ...input.region, source: { ...input.region.source, revision: 999 } } },
    ]) expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, ...changed })).toBe(false);
  });
  it('does not accept a two-region instrument as a whole-photo reference graph', () => {
    const input = catalogCorrection({ templateId: 'tonal-contrast' });
    const treatment = { templateId: 'light-balance-v1' as const, balanceMillistops: 100, liftMillistops: 0 };
    const ids = ['base-temp', 'second-exposure'];
    const effects = mapCreativeTypedCandidateV1(treatment, ids)!;
    const reference = structuredClone(input.referenceDocument);
    reference.layers[0]!.effects = [...effects];
    const forged = { ...input, referenceDocument: reference, currentDocument: reference,
      referenceTreatment: treatment as unknown as CreativeWholePhotoTreatmentV1, referenceOwnedEffectIds: ids, correctionInheritedEffectIds: ['inherited-0', 'inherited-1'] };
    expect(creativeRegionalCorrectionShapeIsEligibleV1(forged)).toBe(false);
  });
  it('refuses mutated catalog values and unrelated or reordered reference effects', () => {
    for (const treatment of catalogReferences) {
      const input = catalogCorrection(treatment);
      const reference = structuredClone(input.referenceDocument);
      reference.layers[0]!.effects[0]!.enabled = false;
      expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, referenceDocument: reference })).toBe(false);
      const extra = structuredClone(input.referenceDocument);
      extra.layers[0]!.effects.push({ id: 'foreign', type: 'exposure', params: { exposure: 0, blackLevel: 0 }, enabled: true, opacity: 1 });
      expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, referenceDocument: extra })).toBe(false);
    }
    const mixed = catalogCorrection({ templateId: 'exposure-temperature-v1', exposureMilliEv: 2000, temperaturePermille: 120 });
    const reversed = structuredClone(mixed.referenceDocument);
    reversed.layers[0]!.effects.reverse();
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...mixed, referenceDocument: reversed })).toBe(false);
  });
  it('refuses mutated inherited pair values, unrelated layer identity and remapped inherited ownership', () => {
    const input = catalogCorrection({ templateId: 'tonal-contrast' });
    const first = buildCreativeCorrectionDocumentV1(input);
    if (!first.ok) throw new Error('Pair fixture refused');
    const changed = structuredClone(first.document);
    changed.layers[1]!.effects[0]!.params.contrast = .2;
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: changed })).toBe(false);
    const foreign = structuredClone(first.document); foreign.layers[1]!.id = 'foreign-layer';
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: foreign })).toBe(false);
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: first.document, correctionInheritedEffectIds: ['foreign-effect'] })).toBe(false);
    const base = structuredClone(first.document); base.layers[0]!.effects[0]!.params.contrast = .2;
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: base })).toBe(false);
  });
  it('retains geometry, live selection, mask and full source alpha admission', () => {
    const input = catalogCorrection({ templateId: 'soft-detail' });
    for (const change of [{ opacity: .5 }, { rotation: .1 }, { locked: true }, { blendMode: 'legacy-normal' as const }]) {
      const current = structuredClone(input.currentDocument);
      Object.assign(current.layers[0]!, change);
      expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: current })).toBe(false);
    }
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: { ...input.currentDocument, selection: createSelectionFromMask(2, 2, new Float32Array(4)) } })).toBe(false);
    const first = buildCreativeCorrectionDocumentV1(input);
    if (!first.ok) throw new Error('Pair fixture refused');
    first.document.layers[1]!.maskEnabled = false;
    expect(creativeRegionalCorrectionShapeIsEligibleV1({ ...input, currentDocument: first.document })).toBe(false);
    const data = new Uint8Array(16).fill(255);
    const pixels = { version: 1 as const, role: 'resource-color' as const, origin: 'webgl-lower-left' as const, storage: 'rgba8' as const, width: 2, height: 2, data };
    expect(admitCreativeRegionalCorrectionV1(input, null)).toBe('preservation-unverifiable');
    expect(admitCreativeRegionalCorrectionV1(input, pixels)).toBeNull();
    data[3] = 254;
    expect(admitCreativeRegionalCorrectionV1(input, pixels)).toBe('unsupported-target');
  });
});
