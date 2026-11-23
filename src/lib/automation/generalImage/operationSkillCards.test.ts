import { describe, expect, it } from 'vitest';
import {
  assessGeneralImageSkillEvidence, GENERAL_IMAGE_FIXED_HELPERS, GENERAL_IMAGE_LOCAL_SKILLS,
  GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE, generalImageSkillCards, type GeneralImageSkillEvidence,
} from './operationSkillCards';

const hash = (digit: string) => digit.repeat(64);
const evidence: GeneralImageSkillEvidence = {
  runtimeDigest: hash('a'), expectedRuntimeDigest: hash('a'), taskDigest: hash('b'), expectedTaskDigest: hash('b'),
  requestKinds: ['product', 'catalogue'], servesCatalogues: false,
  devPhotoDigests: [hash('1'), hash('2')], freshPhotos: [
    { digest: hash('3'), maxDevSimilarity: 0.2 }, { digest: hash('4'), maxDevSimilarity: 0.5 },
    { digest: hash('5'), maxDevSimilarity: 0.89 },
  ], similarityGridEdge: 96, admissionPassed: 95, admissionTotal: 100,
  measurable: true, consensusAgreements: 85, consensusTotal: 100, consensusFamilies: ['a', 'b', 'c'],
  devLowerBound: -0.02, freshLowerBound: -0.02, canaryDrop: 0.03, familyRubricDrop: 0.03,
  sustainedNearZeroUsage: false,
};

describe('local operation skills', () => {
  it('selects all matching compound request cards only when a mask can be obtained', () => {
    const scene = { scene: { subject: null }, semanticMaskAvailable: true };
    expect(generalImageSkillCards('Recolor the product blue and replace the background with white.', scene)
      .map(card => card.operationKind)).toEqual(['recolor-surface', 'cutout-background']);
    expect(generalImageSkillCards('Brighten the subject only.', scene).map(card => card.operationKind)).toEqual(['masked-tone']);
    expect(generalImageSkillCards('Recolor the product blue.', { ...scene, semanticMaskAvailable: false })).toEqual([]);
    expect(generalImageSkillCards('Recolor the product blue.', { ...scene, semanticMaskAvailable: false, scene: { subject: {} } }))
      .toHaveLength(1);
    expect(generalImageSkillCards('Make the glass contents look real.', scene)).toEqual([]);
  });

  it('keeps every skill under review until source-owned evidence is supplied', () => {
    expect(GENERAL_IMAGE_LOCAL_SKILLS.every(skill =>
      assessGeneralImageSkillEvidence(GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE[skill.operationKind] ?? null) === 'review-required')).toBe(true);
    expect(GENERAL_IMAGE_FIXED_HELPERS).toHaveLength(8);
    expect(assessGeneralImageSkillEvidence(evidence)).toBe('admitted');
  });

  it('requires identity, distinct splits, near-duplicate screening and broad applicability', () => {
    for (const change of [
      { expectedTaskDigest: hash('c') }, { runtimeDigest: 'invalid' }, { requestKinds: ['one'] },
      { devPhotoDigests: [hash('1'), hash('1')] }, { freshPhotos: evidence.freshPhotos.slice(0, 2) },
      { freshPhotos: [{ digest: hash('1'), maxDevSimilarity: 0 }, ...evidence.freshPhotos.slice(1)] },
      { freshPhotos: [{ digest: hash('3'), maxDevSimilarity: 0.9 }, ...evidence.freshPhotos.slice(1)] },
      { similarityGridEdge: 64 },
    ]) expect(assessGeneralImageSkillEvidence({ ...evidence, ...change })).toBe('review-required');
    expect(assessGeneralImageSkillEvidence({ ...evidence, requestKinds: [], servesCatalogues: true })).toBe('admitted');
  });

  it('requires admission, consensus calibration, non-inferiority and healthy canaries', () => {
    for (const change of [
      { admissionPassed: 94 }, { admissionTotal: 0 }, { consensusAgreements: 84 },
      { consensusFamilies: ['a', 'b'] }, { devLowerBound: -0.021 }, { freshLowerBound: -0.021 },
      { canaryDrop: 0.031 }, { familyRubricDrop: 0.031 }, { sustainedNearZeroUsage: true },
      { freshLowerBound: Number.NaN },
    ]) expect(assessGeneralImageSkillEvidence({ ...evidence, ...change })).toBe('review-required');
  });
});


it('routes selective exposure when the person explicitly protects the backdrop', () => {
  expect(generalImageSkillCards('Lift the exposure of the jacket. Leave the tiled backdrop unchanged.', {
    scene: { subject: {} }, semanticMaskAvailable: false,
  }).map(card => card.operationKind)).toEqual(['masked-tone']);
});
