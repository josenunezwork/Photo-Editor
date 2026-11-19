import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import {
  GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE,
  evaluateGeneralImageMinimumVisibleChange,
  prepareGeneralImageModelContract,
  validateGeneralImageModelProposal,
} from './modelContract';

const source = { id: 'source', name: 'warehouse-lockers-composite.webp', role: 'source' as const, width: 1376, height: 695 };
const fullSourcePreview = { assetId: 'source', role: 'source' as const, width: 512, height: 259, dataUrl: 'data:image/png;base64,c291cmNl' };
const fullCandPreview = { assetId: 'candidate-1', role: 'candidate' as const, width: 512, height: 259, dataUrl: 'data:image/png;base64,Y2FuZA==' };
const cropSourcePreview = { assetId: 'source', role: 'source' as const, width: 256, height: 256, dataUrl: 'data:image/png;base64,c291cmNl', crop: { x: 100, y: 100, width: 256, height: 256, sourceWidth: 1376, sourceHeight: 695 } };
const cropCandPreview = { assetId: 'candidate-1', role: 'candidate' as const, width: 256, height: 256, dataUrl: 'data:image/png;base64,Y2FuZA==', crop: { x: 100, y: 100, width: 256, height: 256, sourceWidth: 1376, sourceHeight: 695 } };

function makeCriticRequest(goal: string, overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'cal-task',
    intentEpoch: 0,
    role: 'critic',
    routingPolicyId: 'policy',
    routing: { route: 'critic', reason: 'critic' },
    maxModelCostMicros: 5_000_000,
    planAllowed: false,
    goal,
    assets: [source],
    journal: [],
    previews: [fullSourcePreview, fullCandPreview, cropSourcePreview, cropCandPreview],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingInspections: 2,
    observations: [],
    userDirections: [],
    remainingExperiments: 4,
    imageServicesAllowed: false,
    maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: goal }],
    step: 3,
    ...overrides,
  };
}

function makeAcceptCritique(requirements: readonly { id: string }[], summary = 'Added a soft shadow beneath the lockers and cooled their lighting to match the warehouse.') {
  return {
    proposal: {
      kind: 'critique',
      verdict: 'accept',
      uncertainReason: null,
      summary,
      issues: [],
      metRequirementIds: requirements.map(r => r.id),
      unmetRequirementIds: [],
      sourceComparison: {
        revision: 'source-comparison-v2',
        reviewScope: 'individual-item',
        edgeEvidence: 'sufficient',
        requirements: requirements.map(r => ({
          requirementId: r.id,
          sourceObservation: 'Source lockers sit flat on the concrete floor.',
          candidateObservation: 'Candidate shows subtle darkening along the base.',
          result: 'met',
        })),
        preservation: {
          sourceLandmarks: ['Locker frames, hardware, workers, warehouse room'],
          candidateDifferences: ['Subtle tonal shift near locker base'],
          result: 'preserved',
        },
      },
    },
  };
}

const critique = (proposal: GeneralImageProposal) => {
  if (proposal.kind !== 'critique') throw new Error('expected critique');
  return proposal;
};

describe('critic minimum visible change gate ("barely changed") and targetChangeSummary', () => {
  it('defines named minimum visible change thresholds for every task intent', () => {
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['composite-grounding'].minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(3);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['composite-grounding'].minWholeMeanAbsoluteDelta).toBeGreaterThanOrEqual(1.5);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['composite-realism'].minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(3);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['erase-reconstruct'].minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(4);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['erase-reconstruct'].minWholeMeanAbsoluteDelta).toBe(0);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE.recolor.minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(6);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['upscale-detail'].minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(2);
    expect(GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE.general.minTargetMeanAbsoluteDelta).toBeGreaterThanOrEqual(2);
  });

  it('flags T2-composite candidate-3 (meanAbsoluteDelta 0.97) as barely changed and blocks accept', () => {
    const goal = 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.';
    const req = makeCriticRequest(goal, {
      requirements: [
        { id: 'req-1', text: goal },
        { id: 'req-2', text: 'Preserve every source alpha byte and exact image dimensions.' },
      ],
      browserMeasurement: {
        changedPixels: 524_288,
        totalPixels: 956_320,
        meanAbsoluteDelta: 0.9712107349004517,
        maxOutsideMaskDelta: 0,
        opaquePixels: 956_320,
      },
      verifiedFacts: {
        dimensionsMatchSource: true,
        sourceWidth: 1376,
        sourceHeight: 695,
        candidateWidth: 1376,
        candidateHeight: 695,
        totalPixels: 956_320,
        changedPixels: 524_288,
        sourceAlphaPreserved: true,
        alphaMismatchPixels: 0,
        maxAlphaDelta: 0,
        permissionMaskPresent: false,
        outsidePermissionPreserved: null,
        outsidePermissionMismatchPixels: null,
        maxOutsidePermissionDelta: null,
      },
    });
    const check = evaluateGeneralImageMinimumVisibleChange(req);
    expect(check).not.toBeNull();
    expect(check!.belowMinimum).toBe(true);
    expect(check!.intent).toBe('composite-grounding');
    expect(check!.targetMeanAbsoluteDelta).toBeCloseTo(1.77, 1);

    const validated = critique(validateGeneralImageModelProposal(makeAcceptCritique(req.requirements), req));
    expect(validated.verdict).toBe('revise');
    expect(validated.summary.toLowerCase()).toContain('barely changed');
    expect(validated.issues.some(issue => issue.toLowerCase().includes('barely changed'))).toBe(true);
    expect(validated.unmetRequirementIds).toEqual(['req-1']);
    expect(validated.metRequirementIds).toEqual(['req-2']);
  });

  it('flags a single-pane glass edit with tiny target changed fraction as barely changed', () => {
    const goal = "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.";
    const req = makeCriticRequest(goal, {
      browserMeasurement: {
        changedPixels: 3_000,
        totalPixels: 956_320,
        meanAbsoluteDelta: 0.08,
        maxOutsideMaskDelta: 0,
        opaquePixels: 956_320,
      },
      browserRegionMeasurement: {
        regionId: 'region_9',
        sourceSha256: 'a'.repeat(64),
        candidateSha256: 'b'.repeat(64),
        maskSha256: 'c'.repeat(64),
        protectionMaskSha256: null,
        insidePixels: 152_288,
        changedInsidePixels: 3_000,
        maxOutsideRegionDelta: 0,
        meanInsideLumaDelta: -0.2,
      },
    });
    const check = evaluateGeneralImageMinimumVisibleChange(req);
    expect(check!.belowMinimum).toBe(true);
    const validated = critique(validateGeneralImageModelProposal(makeAcceptCritique(req.requirements), req));
    expect(validated.verdict).toBe('revise');
    expect(validated.summary.toLowerCase()).toContain('barely changed');
  });

  it('does NOT falsely block clean small-area corner badge removals (T6/T7) or substantial recolors (T12)', () => {
    const badgeGoal = 'Remove the old logo badge. Keep the locker exactly as it is.';
    const badgeReq = makeCriticRequest(badgeGoal, {
      assets: [{ ...source, width: 320, height: 320 }],
      browserMeasurement: {
        changedPixels: 2_566,
        totalPixels: 102_400,
        meanAbsoluteDelta: 1.42210205078125,
        maxOutsideMaskDelta: 0,
        opaquePixels: 102_400,
      },
    });
    const badgeCheck = evaluateGeneralImageMinimumVisibleChange(badgeReq);
    expect(badgeCheck!.belowMinimum).toBe(false);
    expect(badgeCheck!.targetMeanAbsoluteDelta).toBeCloseTo(56.75, 1);
    expect(critique(validateGeneralImageModelProposal(makeAcceptCritique(badgeReq.requirements, 'Removed the old logo badge cleanly.'), badgeReq)).verdict).toBe('accept');

    const recolorGoal = 'Make this locker dark blue. Keep everything else the same.';
    const recolorReq = makeCriticRequest(recolorGoal, {
      assets: [{ ...source, width: 1000, height: 1000 }],
      browserMeasurement: {
        changedPixels: 375_929,
        totalPixels: 1_000_000,
        meanAbsoluteDelta: 29.8033595,
        maxOutsideMaskDelta: null,
        opaquePixels: 1_000_000,
      },
    });
    expect(evaluateGeneralImageMinimumVisibleChange(recolorReq)!.belowMinimum).toBe(false);
    expect(critique(validateGeneralImageModelProposal(makeAcceptCritique(recolorReq.requirements, 'Recolored the locker dark blue.'), recolorReq)).verdict).toBe('accept');
  });

  it('does NOT falsely block incremental repair measurements when verifiedFacts shows large cumulative change from source', () => {
    const goal = 'Make this locker dark blue. Keep everything else the same.';
    const req = makeCriticRequest(goal, {
      assets: [{ ...source, width: 1000, height: 1000 }],
      browserMeasurement: {
        changedPixels: 24_579,
        totalPixels: 1_000_000,
        meanAbsoluteDelta: 0.67768075,
        maxOutsideMaskDelta: 0,
        opaquePixels: 1_000_000,
      },
      verifiedFacts: {
        dimensionsMatchSource: true,
        sourceWidth: 1000,
        sourceHeight: 1000,
        candidateWidth: 1000,
        candidateHeight: 1000,
        totalPixels: 1_000_000,
        changedPixels: 401_923,
        sourceAlphaPreserved: true,
        alphaMismatchPixels: 0,
        maxAlphaDelta: 0,
        permissionMaskPresent: false,
        outsidePermissionPreserved: null,
        outsidePermissionMismatchPixels: null,
        maxOutsidePermissionDelta: null,
      },
    });
    const check = evaluateGeneralImageMinimumVisibleChange(req);
    expect(check!.belowMinimum).toBe(false);
  });

  it('exposes targetChangeSummary in critic turnMetadata only and keeps instructions/metadata cache-stable', () => {
    const goal = 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.';
    const req = makeCriticRequest(goal, {
      browserMeasurement: {
        changedPixels: 524_288,
        totalPixels: 956_320,
        meanAbsoluteDelta: 0.9712107349004517,
        maxOutsideMaskDelta: 0,
        opaquePixels: 956_320,
      },
    });
    const contract = prepareGeneralImageModelContract(req);
    const stable = JSON.parse(contract.metadata) as Record<string, unknown>;
    const turn = JSON.parse(contract.turnMetadata) as Record<string, unknown>;
    expect(stable).not.toHaveProperty('targetChangeSummary');
    expect(turn.targetChangeSummary).toMatchObject({
      intent: 'composite-grounding',
      belowMinimum: true,
      pairedNativeCropCount: 1,
      minimumTargetMeanAbsoluteDelta: GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE['composite-grounding'].minTargetMeanAbsoluteDelta,
    });

    // When shareEvidence is false or role is planner, targetChangeSummary is omitted.
    const withheld = prepareGeneralImageModelContract({ ...req, shareEvidence: false });
    expect(JSON.parse(withheld.turnMetadata)).not.toHaveProperty('targetChangeSummary');
    const plannerContract = prepareGeneralImageModelContract({ ...req, role: 'planner', routing: { route: 'routine', reason: 'routine' } });
    expect(JSON.parse(plannerContract.turnMetadata)).not.toHaveProperty('targetChangeSummary');
  });
});
