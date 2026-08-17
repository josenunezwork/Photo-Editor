/** Fixed corpus schema. It cannot convert deterministic checks into a taste claim. */
export const CREATIVE_STUDIO_EVALUATION_RUBRIC_V1 = 'creative-studio-evaluation-rubric-v1' as const;
export const CREATIVE_STUDIO_EVALUATION_CLAIM_EXCLUSIONS_V1 = Object.freeze([
  'human-visual-quality', 'senior-designer-quality', 'client-readiness', 'provider-quality', 'deployment-readiness',
] as const);

export interface CreativeStudioEvaluationCaseV1 {
  readonly id: string;
  readonly fixture: string;
  readonly requiredChecks: readonly string[];
  readonly humanReviewRequired: true;
}

export interface CreativeStudioEvaluationCorpusV1 {
  readonly version: typeof CREATIVE_STUDIO_EVALUATION_RUBRIC_V1;
  readonly deterministicDimensions: readonly ('evidence-integrity' | 'text-fit' | 'safe-insets' | 'contrast' | 'source-coverage' | 'alignment-spacing' | 'brand-compliance' | 'editable-structure')[];
  readonly humanDimensions: readonly ('hierarchy' | 'composition' | 'typography' | 'color-story' | 'brief-fidelity' | 'brand-fidelity' | 'client-readiness')[];
  readonly cases: readonly CreativeStudioEvaluationCaseV1[];
  readonly claimExclusions: typeof CREATIVE_STUDIO_EVALUATION_CLAIM_EXCLUSIONS_V1;
}

export function createCreativeStudioEvaluationCorpusV1(): CreativeStudioEvaluationCorpusV1 {
  return Object.freeze({
    version: CREATIVE_STUDIO_EVALUATION_RUBRIC_V1,
    deterministicDimensions: Object.freeze(['evidence-integrity', 'text-fit', 'safe-insets', 'contrast', 'source-coverage', 'alignment-spacing', 'brand-compliance', 'editable-structure'] as const),
    humanDimensions: Object.freeze(['hierarchy', 'composition', 'typography', 'color-story', 'brief-fidelity', 'brand-fidelity', 'client-readiness'] as const),
    cases: Object.freeze([
      Object.freeze({ id: 'digital-poster-text-safe-zone', fixture: 'tests/fixtures/creative-studio/digital-poster.json', requiredChecks: Object.freeze(['text-fit', 'safe-insets', 'contrast', 'editable-structure']), humanReviewRequired: true }),
      Object.freeze({ id: 'social-adaptation-brand-policy', fixture: 'tests/fixtures/creative-studio/social-adaptation.json', requiredChecks: Object.freeze(['source-coverage', 'alignment-spacing', 'brand-palette', 'brand-font']), humanReviewRequired: true }),
    ]),
    claimExclusions: CREATIVE_STUDIO_EVALUATION_CLAIM_EXCLUSIONS_V1,
  });
}
