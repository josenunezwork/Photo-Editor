import { describe, expect, it } from 'vitest';
import {
  classifyGeneralImageHardTaskIntent,
  detectComplementaryCandidates,
  evaluateHardTaskTrigger,
  extractGeneralImageProgramHelpers,
  findNearDuplicateMultiPlanBranches,
  isHardTaskIntent,
  parseGeneralImageBatchCritiqueProposal,
  parseGeneralImageBatchReviewContext,
  parseGeneralImageMultiPlanPlanningContext,
  parseGeneralImageMultiPlanProposal,
} from './multiPlanPolicy';
import {
  GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
  GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
  GENERAL_IMAGE_HARD_TASK_INTENTS,
  GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
  type GeneralImageMultiPlanBranch,
} from './multiPlanTypes';
import { parseGeneralImageProposal, parseGeneralImageProposalForRole } from './protocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import type { GeneralImageCandidate } from './types';

function makeCandidate(overrides: Partial<GeneralImageCandidate> & { id: string }): GeneralImageCandidate {
  return {
    id: overrides.id,
    pixels: { width: 100, height: 100, rgbaBase64: 'AAAA' },
    summary: overrides.summary ?? 'Edited the photo.',
    measurement: { changedPixels: 500, totalPixels: 10_000, meanAbsoluteDelta: 12, maxOutsideMaskDelta: 0, opaquePixels: 10_000 },
    hardChecks: overrides.hardChecks ?? 'passed',
    review: overrides.review ?? 'revise',
    reviewSummary: overrides.reviewSummary ?? 'Needs refinement.',
    reviewRevision: overrides.reviewRevision ?? 0,
    requirementIds: overrides.requirementIds ?? ['req-1'],
    metRequirementIds: overrides.metRequirementIds ?? [],
    ...(overrides.qualityEvidence ? { qualityEvidence: overrides.qualityEvidence } : {}),
  };
}

function makeBranch(overrides: Partial<GeneralImageMultiPlanBranch> = {}): GeneralImageMultiPlanBranch {
  return {
    id: overrides.id ?? 'plan-a',
    strategy: overrides.strategy ?? 'on-device-glass-recess',
    base: overrides.base ?? 'source',
    helpers: overrides.helpers ?? ['glass_recess'],
    action: overrides.action ?? {
      kind: 'experiment',
      program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)',
      explanation: 'Apply glass recess helper.',
      requirementIds: ['req-1'],
    },
  };
}

describe('hard-task branching trigger rules', () => {
  it('triggers branching immediately for intents in GENERAL_IMAGE_HARD_TASK_INTENTS', () => {
    expect(GENERAL_IMAGE_HARD_TASK_INTENTS).toEqual(['composite-realism', 'composite-grounding']);
    expect(isHardTaskIntent('composite-realism')).toBe(true);
    expect(isHardTaskIntent('composite-grounding')).toBe(true);
    expect(isHardTaskIntent('recolor')).toBe(false);
    expect(isHardTaskIntent('erase-reconstruct')).toBe(false);
    expect(isHardTaskIntent('general')).toBe(false);

    // T1 see-through glass
    const glass = evaluateHardTaskTrigger({
      goal: 'Make what you see through the locker glass look real with realistic depth and reflections.',
    });
    expect(glass).toMatchObject({ branching: true, trigger: 'hard-intent', intent: 'composite-realism' });

    // T2 composite realism/grounding
    const composite = evaluateHardTaskTrigger({
      goal: 'Make the lockers sit in the room naturally with realistic floor contact shadows and matching lighting.',
    });
    expect(composite).toMatchObject({ branching: true, trigger: 'hard-intent', intent: 'composite-grounding' });
  });

  it('keeps easy tasks on the single-plan path unless planner rates hard or first candidate fails/revises major', () => {
    const easyRecolor = evaluateHardTaskTrigger({ goal: 'Recolor the metal locker to navy blue.' });
    expect(easyRecolor).toEqual({ branching: false, trigger: null, intent: 'recolor', reason: null });

    const easyErase = evaluateHardTaskTrigger({ goal: 'Remove the promotional text from the mailbox.' });
    expect(easyErase).toEqual({ branching: false, trigger: null, intent: 'erase-reconstruct', reason: null });

    // Minor-only revise on an easy task does NOT trigger branching.
    const minorRevise = evaluateHardTaskTrigger({
      goal: 'Recolor the metal locker to navy blue.',
      firstReviewedCandidate: makeCandidate({
        id: 'candidate-1',
        review: 'revise',
        reviewSummary: 'One small corner speck left.',
        qualityEvidence: {
          version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
          viewSetDigest: 'a'.repeat(64),
          findings: [{
            requirementId: 'req-1',
            viewIds: ['quality-view-0', 'quality-view-1'],
            bbox: { x: 0.1, y: 0.1, width: 0.05, height: 0.05 },
            category: 'matte-edge',
            sourceObservation: 'Original blue corner.',
            candidateObservation: 'Tiny 2px speck.',
            origin: 'inherited',
            disposition: 'defect',
            severity: 'minor',
            confidence: 'high',
            suggestedIntervention: 'local-compositing',
          }],
        },
      }),
    });
    expect(minorRevise.branching).toBe(false);
  });

  it('triggers branching when planner rates hard in its first plan', () => {
    const decision = evaluateHardTaskTrigger({
      goal: 'Recolor the metal locker to navy blue.',
      plannerDifficulty: 'hard',
    });
    expect(decision).toMatchObject({ branching: true, trigger: 'planner-rated-hard', intent: 'recolor' });

    const parsedPlan = parseGeneralImageProposal({
      kind: 'plan',
      requirements: ['Recolor locker navy blue.'],
      methodRequirements: [],
      summary: 'Complex metallic surface.',
      difficulty: 'hard',
    });
    expect(parsedPlan).toMatchObject({ kind: 'plan', difficulty: 'hard' });
  });

  it('triggers branching when first reviewed candidate fails hard checks, fails delivery gate, or gets major/global revise', () => {
    expect(evaluateHardTaskTrigger({
      goal: 'Remove the promotional text from the mailbox.',
      firstReviewedCandidate: makeCandidate({ id: 'c1', hardChecks: 'failed' }),
    })).toMatchObject({ branching: true, trigger: 'first-candidate-hard-fail' });

    expect(evaluateHardTaskTrigger({
      goal: 'Remove the promotional text from the mailbox.',
      firstReviewedCandidate: makeCandidate({ id: 'c1', hardChecks: 'passed', review: 'revise' }),
      firstCandidateGate: { pass: false, failures: ['person-identity'], measured: ['person-identity'] },
    })).toMatchObject({ branching: true, trigger: 'first-candidate-gate-fail' });

    expect(evaluateHardTaskTrigger({
      goal: 'Remove the promotional text from the mailbox.',
      firstReviewedCandidate: makeCandidate({
        id: 'c1',
        review: 'revise',
        qualityEvidence: {
          version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
          viewSetDigest: 'a'.repeat(64),
          findings: [{
            requirementId: 'req-1',
            viewIds: ['quality-view-0', 'quality-view-1'],
            bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            category: 'text-logo',
            sourceObservation: 'Text present.',
            candidateObservation: 'Major smeared ghost text remains.',
            origin: 'introduced',
            disposition: 'defect',
            severity: 'major',
            confidence: 'high',
            suggestedIntervention: 'bounded-image-repair',
          }],
        },
      }),
    })).toMatchObject({ branching: true, trigger: 'first-candidate-major-or-global-revise' });

    // Global finding (large area >= 0.35 or global prose) triggers branching even if severity is minor.
    expect(evaluateHardTaskTrigger({
      goal: 'Sharpen the image cleanly.',
      firstReviewedCandidate: makeCandidate({
        id: 'c1',
        review: 'revise',
        reviewSummary: 'Uniform haze across the entire subject.',
        qualityEvidence: {
          version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
          viewSetDigest: 'a'.repeat(64),
          findings: [{
            requirementId: 'req-1',
            viewIds: ['quality-view-0', 'quality-view-1'],
            bbox: { x: 0.05, y: 0.05, width: 0.7, height: 0.6 },
            category: 'lighting',
            sourceObservation: 'Clear contrast.',
            candidateObservation: 'Whole-subject milky veil.',
            origin: 'introduced',
            disposition: 'defect',
            severity: 'minor',
            confidence: 'high',
            suggestedIntervention: 'regenerate',
          }],
        },
      }),
    })).toMatchObject({ branching: true, trigger: 'first-candidate-major-or-global-revise' });
  });
});

describe('multi-plan proposal parsing and near-duplicate rejection', () => {
  it('accepts K=2..3 clearly distinct plans including at most 1 paid image-edit', () => {
    const proposal = parseGeneralImageMultiPlanProposal({
      kind: 'multi-plan',
      explanation: 'Try two distinct on-device helpers plus one bounded image-edit.',
      plans: [
        makeBranch({ id: 'plan-a', strategy: 'glass-recess-helper', base: 'source', helpers: ['glass_recess'] }),
        makeBranch({
          id: 'plan-b',
          strategy: 'harmonize-plus-shadow',
          base: 'source',
          helpers: ['harmonize_subject_to_scene', 'add_contact_shadow'],
          action: {
            kind: 'experiment',
            program: 'def edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)',
            explanation: 'Harmonize interior tone.',
            requirementIds: ['req-1'],
          },
        }),
        makeBranch({
          id: 'plan-c',
          strategy: 'bounded-image-edit',
          base: 'source',
          helpers: [],
          action: {
            kind: 'image-edit',
            prompt: 'LOCAL EDIT: Make the glass compartments look naturally recessed with soft reflections.',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            explanation: 'Bounded generative glass realism.',
            requirementIds: ['req-1'],
          },
        }),
      ],
    });
    expect(proposal).not.toBeNull();
    expect(proposal!.plans).toHaveLength(3);
  });

  it('rejects near-duplicate branches with same helpers and same base even if declared helpers omit them', () => {
    const a = makeBranch({ id: 'plan-a', strategy: 'glass-v1', base: 'source', helpers: [] });
    const b = makeBranch({
      id: 'plan-b',
      strategy: 'glass-v2',
      base: 'source',
      helpers: ['glass_recess'],
      action: {
        kind: 'experiment',
        program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0, depth=0.7)',
        explanation: 'Tweak depth.',
        requirementIds: ['req-1'],
      },
    });
    expect(extractGeneralImageProgramHelpers(a.action.kind === 'experiment' ? a.action.program : '')).toEqual(['glass_recess']);
    expect(findNearDuplicateMultiPlanBranches([a, b])).toEqual({ firstIndex: 0, duplicateIndex: 1, reason: 'same-helpers-and-base' });
    expect(parseGeneralImageMultiPlanProposal({ kind: 'multi-plan', explanation: 'Dup.', plans: [a, b] })).toBeNull();
  });

  it('allows same helper when starting from different bases (source vs repair-integration)', () => {
    const a = makeBranch({ id: 'plan-a', strategy: 'from-source', base: 'source', helpers: ['glass_recess'] });
    const b = makeBranch({
      id: 'plan-b',
      strategy: 'from-repair',
      base: 'repair-integration',
      helpers: ['glass_recess'],
      action: {
        kind: 'experiment',
        input: 'repair-integration',
        program: 'def edit(images, context):\n    return glass_recess(images["REPAIR"], images["mask"][..., 3] > 0)',
        explanation: 'Refine prior candidate.',
        requirementIds: ['req-1'],
      },
    });
    expect(findNearDuplicateMultiPlanBranches([a, b])).toBeNull();
    expect(parseGeneralImageMultiPlanProposal({ kind: 'multi-plan', explanation: 'Distinct bases.', plans: [a, b] })).not.toBeNull();
  });

  it('rejects more than 1 paid image-edit branch in a single multi-plan response', () => {
    const ie1 = makeBranch({
      id: 'plan-a',
      strategy: 'edit-1',
      base: 'source',
      helpers: [],
      action: { kind: 'image-edit', prompt: 'LOCAL EDIT: A', sourceAssetId: 'source', maskAssetId: null, explanation: 'A', requirementIds: ['req-1'] },
    });
    const ie2 = makeBranch({
      id: 'plan-b',
      strategy: 'edit-2',
      base: 'REPAIR',
      helpers: [],
      action: { kind: 'image-edit', prompt: 'LOCAL EDIT: B', sourceAssetId: 'REPAIR', maskAssetId: null, explanation: 'B', requirementIds: ['req-1'] },
    });
    expect(parseGeneralImageMultiPlanProposal({ kind: 'multi-plan', explanation: 'Two paid edits.', plans: [ie1, ie2] })).toBeNull();
  });

  it('parses multiPlan planning context, batchReview context, and batch-critique proposals', () => {
    const ctx = parseGeneralImageMultiPlanPlanningContext({
      version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
      trigger: 'hard-intent',
      minPlans: 2,
      maxPlans: 3,
      maxPaidImageBranches: 1,
      maxConcurrentOnDevice: 3,
    });
    expect(ctx).not.toBeNull();

    const batchCtx = parseGeneralImageBatchReviewContext({
      version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
      maxCropCandidates: 2,
      candidates: [
        { label: 'A', candidateId: 'candidate-1', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], changedPixels: 400, meanAbsoluteDelta: 10, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
        { label: 'B', candidateId: 'candidate-2', strategy: 'image-edit', base: 'source', helpers: [], changedPixels: 500, meanAbsoluteDelta: 15, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
      ],
    });
    expect(batchCtx).not.toBeNull();

    const batchCritique = parseGeneralImageBatchCritiqueProposal({
      kind: 'batch-critique',
      ranking: ['B', 'A'],
      winnerLabel: 'B',
      summary: 'Candidate B delivers deeper interiors and a cleaner reflection.',
      candidates: [
        {
          label: 'B',
          verdict: 'revise',
          summary: 'Deepened interiors with a slight corner seam.',
          issues: ['Minor corner seam.'],
          metRequirementIds: ['req-1'],
          unmetRequirementIds: ['req-2'],
          findings: [{
            requirementId: 'req-2',
            bbox: { x: 0.1, y: 0.2, width: 0.1, height: 0.1 },
            category: 'matte-edge',
            sourceObservation: 'Clean corner.',
            candidateObservation: 'Slight dark seam.',
            origin: 'introduced',
            disposition: 'defect',
            severity: 'minor',
            confidence: 'high',
            suggestedIntervention: 'local-compositing',
          }],
        },
        {
          label: 'A',
          verdict: 'revise',
          summary: 'Kept clean corners but lighting remained flat.',
          issues: ['Flat interior lighting.'],
          metRequirementIds: ['req-2'],
          unmetRequirementIds: ['req-1'],
          findings: [{
            requirementId: 'req-1',
            bbox: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 },
            category: 'lighting',
            sourceObservation: 'Flat cutout.',
            candidateObservation: 'Still too bright inside.',
            origin: 'inherited',
            disposition: 'defect',
            severity: 'major',
            confidence: 'high',
            suggestedIntervention: 'regenerate',
          }],
        },
      ],
    });
    expect(batchCritique).not.toBeNull();
    expect(parseGeneralImageProposalForRole(batchCritique, 'critic')).not.toBeNull();
    expect(parseGeneralImageProposalForRole(batchCritique, 'planner')).toBeNull();
  });
});

describe('complementary candidate detection for merge_candidate_regions', () => {
  it('detects complementary candidates by distinct met requirements', () => {
    const c1 = makeCandidate({ id: 'candidate-1', metRequirementIds: ['req-1'], review: 'revise' });
    const c2 = makeCandidate({ id: 'candidate-2', metRequirementIds: ['req-2'], review: 'revise' });
    const hint = detectComplementaryCandidates({
      candidates: [c1, c2],
      requirements: [
        { id: 'req-1', text: 'Match cool room lighting on lockers.' },
        { id: 'req-2', text: 'Add realistic floor contact shadow.' },
      ],
      intentRevision: 0,
      preferredPrimaryId: 'candidate-1',
    });
    expect(hint).toEqual({
      primaryCandidateId: 'candidate-1',
      donorCandidateId: 'candidate-2',
      primaryAssetId: 'previous-candidate',
      donorAssetId: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
      primaryStrengths: ['met:req-1'],
      donorStrengths: ['met:req-2'],
      suggestedHelper: 'merge_candidate_regions',
    });
  });

  it('detects complementary candidates by per-candidate critic findings even on single-requirement tasks', () => {
    const c1 = makeCandidate({
      id: 'candidate-1',
      qualityEvidence: {
        version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
        viewSetDigest: 'a'.repeat(64),
        findings: [{
          requirementId: 'req-1',
          viewIds: ['quality-view-0', 'quality-view-1'],
          bbox: { x: 0.1, y: 0.7, width: 0.7, height: 0.2 },
          category: 'contact',
          sourceObservation: 'No shadow.',
          candidateObservation: 'Missing floor contact shadow.',
          origin: 'inherited',
          disposition: 'defect',
          severity: 'major',
          confidence: 'high',
          suggestedIntervention: 'local-compositing',
        }],
      },
    });
    const c2 = makeCandidate({
      id: 'candidate-2',
      qualityEvidence: {
        version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
        viewSetDigest: 'b'.repeat(64),
        findings: [{
          requirementId: 'req-1',
          viewIds: ['quality-view-0', 'quality-view-1'],
          bbox: { x: 0.1, y: 0.1, width: 0.7, height: 0.5 },
          category: 'lighting',
          sourceObservation: 'Cool warehouse lighting.',
          candidateObservation: 'Lockers drifted warm/grey.',
          origin: 'introduced',
          disposition: 'defect',
          severity: 'major',
          confidence: 'high',
          suggestedIntervention: 'local-compositing',
        }],
      },
    });
    const hint = detectComplementaryCandidates({
      candidates: [c1, c2],
      requirements: [{ id: 'req-1', text: 'Make lockers sit in the room naturally.' }],
      intentRevision: 0,
      preferredPrimaryId: 'candidate-1',
    });
    expect(hint).toMatchObject({
      primaryCandidateId: 'candidate-1',
      donorCandidateId: 'candidate-2',
      primaryStrengths: ['clean:lighting'],
      donorStrengths: ['clean:contact'],
      suggestedHelper: 'merge_candidate_regions',
    });
    expect(classifyGeneralImageHardTaskIntent('Make the lockers sit in the room naturally.')).toBe('composite-grounding');
  });

  it('returns null when one candidate dominates the other or a candidate fails the gate', () => {
    const c1 = makeCandidate({ id: 'candidate-1', metRequirementIds: ['req-1', 'req-2'] });
    const c2 = makeCandidate({ id: 'candidate-2', metRequirementIds: ['req-1'] });
    expect(detectComplementaryCandidates({
      candidates: [c1, c2],
      requirements: [{ id: 'req-1', text: 'A' }, { id: 'req-2', text: 'B' }],
      intentRevision: 0,
    })).toBeNull();

    const g1 = makeCandidate({ id: 'candidate-1', metRequirementIds: ['req-1'] });
    const g2 = makeCandidate({ id: 'candidate-2', metRequirementIds: ['req-2'] });
    expect(detectComplementaryCandidates({
      candidates: [g1, g2],
      requirements: [{ id: 'req-1', text: 'A' }, { id: 'req-2', text: 'B' }],
      intentRevision: 0,
      gatePassed: c => c.id === 'candidate-1',
    })).toBeNull();
  });
});
