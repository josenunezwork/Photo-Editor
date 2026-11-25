import { CAPABILITY_MIN_HELD_OUT_PHOTOS, CAPABILITY_NEAR_DUPLICATE_CORRELATION,
  CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE } from './capability/capabilityScoring';
import { requestContract, type GeneralImagePreservationFamily } from './requestContract';

export type GeneralImageLocalSkillId = 'recolor-surface' | 'ground-composite' | 'cutout-background' | 'masked-tone';
type SkillFamily = GeneralImagePreservationFamily | 'masked-tone';

export interface GeneralImageLocalSkillCard {
  readonly operationKind: GeneralImageLocalSkillId;
  readonly version: 1;
  readonly families: readonly SkillFamily[];
  readonly helpers: readonly string[];
  readonly guidance: string;
  readonly needsSubjectMask: boolean;
}

export const GENERAL_IMAGE_LOCAL_SKILLS: readonly GeneralImageLocalSkillCard[] = Object.freeze([
  { operationKind: 'recolor-surface', version: 1, families: ['recolor'],
    helpers: ['recolorToTarget.py', 'sam31Runner.ts'], needsSubjectMask: true,
    guidance: 'Recolor the requested surface with its target color. Preserve hardware, texture, rims, alpha and pixels outside the permitted mask.' },
  { operationKind: 'ground-composite', version: 1, families: ['composite'],
    helpers: ['defringeSubjectEdges.py', 'harmonizeSubject.py', 'contactShadow.py', 'floorShadowComposite.py', 'sam31Runner.ts'],
    needsSubjectMask: true,
    guidance: 'Match subject lighting and edges, then confine contact shadows to the floor. Preserve people and protected pixels.' },
  { operationKind: 'cutout-background', version: 1, families: ['background'],
    helpers: ['localFrameRunner.ts', 'sam31Runner.ts'], needsSubjectMask: true,
    guidance: 'Extract the subject with a measured matte and preserve detail and edge color when replacing the background.' },
  { operationKind: 'masked-tone', version: 1, families: ['masked-tone'],
    helpers: ['methodLocalOperations.ts', 'sam31Runner.ts'], needsSubjectMask: true,
    guidance: 'Adjust tone only within the requested mask. Preserve alpha and pixels outside the mask.' },
]);

export const GENERAL_IMAGE_FIXED_HELPERS = Object.freeze([
  'recolorToTarget.py', 'defringeSubjectEdges.py', 'harmonizeSubject.py', 'contactShadow.py',
  'floorShadowComposite.py', 'unmixOverlayText.py', 'sam31Runner.ts', 'methodLocalOperations.ts',
].map(name => Object.freeze({ name, version: 1 as const })));

// No qualification receipt has yet established admission for these operations.
export const GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE: Readonly<Partial<Record<GeneralImageLocalSkillId, GeneralImageSkillEvidence>>> = Object.freeze({});

export interface GeneralImageSkillScene {
  readonly scene: Readonly<{ subject: unknown | null }>;
  readonly semanticMaskAvailable: boolean;
}

export function requestsGeneralImageMaskedTone(goal: string): boolean {
  return /\b(?:brighten(?:ing)?|darken(?:ing)?|lighten(?:ing)?|exposure|underexposed|overexposed)\b/iu.test(goal)
    && (/\b(?:subject|product|object|inside|area|region|mask|only|selective(?:ly)?)\b/iu.test(goal)
      || requestContract(goal).protected.some(text => /\b(?:background|backdrop)\b/iu.test(text)));
}

export function generalImageSkillCards(goal: string, facts: GeneralImageSkillScene): readonly GeneralImageLocalSkillCard[] {
  const families: SkillFamily[] = [...requestContract(goal).families];
  if (requestsGeneralImageMaskedTone(goal)) families.push('masked-tone');
  return GENERAL_IMAGE_LOCAL_SKILLS.filter(skill => skill.families.some(family => families.includes(family))
    && (!skill.needsSubjectMask || facts.semanticMaskAvailable || facts.scene.subject !== null));
}

export interface GeneralImageSkillEvidence {
  readonly runtimeDigest: string;
  readonly taskDigest: string;
  readonly expectedRuntimeDigest: string;
  readonly expectedTaskDigest: string;
  readonly requestKinds: readonly string[];
  readonly servesCatalogues: boolean;
  readonly devPhotoDigests: readonly string[];
  readonly freshPhotos: readonly Readonly<{ digest: string; maxDevSimilarity: number }>[];
  readonly admissionPassed: number;
  readonly admissionTotal: number;
  readonly measurable: boolean;
  readonly consensusAgreements: number;
  readonly consensusTotal: number;
  readonly consensusFamilies: readonly string[];
  readonly similarityGridEdge: number;
  readonly devLowerBound: number;
  readonly freshLowerBound: number;
  readonly canaryDrop: number;
  readonly familyRubricDrop: number;
  readonly sustainedNearZeroUsage: boolean;
}

const SHA256 = /^[a-f0-9]{64}$/u;
const ratioAtLeast = (passed: number, total: number, threshold: number) => Number.isSafeInteger(passed)
  && Number.isSafeInteger(total) && total > 0 && passed >= 0 && passed <= total && passed / total >= threshold;

/** Evidence is supplied by the host's retained qualification receipts, never by a model proposal. */
export function assessGeneralImageSkillEvidence(evidence: GeneralImageSkillEvidence | null): 'admitted' | 'review-required' {
  if (!evidence) return 'review-required';
  const { runtimeDigest, taskDigest, expectedRuntimeDigest, expectedTaskDigest, devPhotoDigests, freshPhotos } = evidence;
  const digests = [runtimeDigest, taskDigest, expectedRuntimeDigest, expectedTaskDigest, ...devPhotoDigests,
    ...freshPhotos.map(photo => photo.digest)];
  const freshDigests = freshPhotos.map(photo => photo.digest);
  const metrics = [evidence.devLowerBound, evidence.freshLowerBound, evidence.canaryDrop, evidence.familyRubricDrop];
  if (digests.some(digest => !SHA256.test(digest)) || runtimeDigest !== expectedRuntimeDigest || taskDigest !== expectedTaskDigest
    || devPhotoDigests.length < 2 || new Set(devPhotoDigests).size !== devPhotoDigests.length
    || freshPhotos.length < CAPABILITY_MIN_HELD_OUT_PHOTOS || new Set(freshDigests).size !== freshDigests.length
    || freshDigests.some(digest => devPhotoDigests.includes(digest))
    || evidence.similarityGridEdge !== CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE
    || freshPhotos.some(photo => !Number.isFinite(photo.maxDevSimilarity) || photo.maxDevSimilarity < -1
      || photo.maxDevSimilarity >= CAPABILITY_NEAR_DUPLICATE_CORRELATION)
    || !evidence.servesCatalogues && new Set(evidence.requestKinds.filter(kind => kind.trim().length > 0)).size < 2
    || !ratioAtLeast(evidence.admissionPassed, evidence.admissionTotal, 0.95)
    || evidence.measurable && (new Set(evidence.consensusFamilies.filter(family => family.trim().length > 0)).size < 3
      || !ratioAtLeast(evidence.consensusAgreements, evidence.consensusTotal, 0.85))
    || metrics.some(metric => !Number.isFinite(metric)) || evidence.devLowerBound < -0.02 || evidence.freshLowerBound < -0.02
    || evidence.canaryDrop > 0.03 || evidence.familyRubricDrop > 0.03 || evidence.sustainedNearZeroUsage) return 'review-required';
  return 'admitted';
}
