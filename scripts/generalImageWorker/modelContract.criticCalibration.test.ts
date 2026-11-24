import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import {
  GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE,
  evaluateGeneralImageGeometryReview,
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

describe('intent-calibrated critic instructions and per-crop checklists', () => {
  const glassGoal = "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.";
  const groundingGoal = 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.';
  const removalGoal = 'Remove the red promotional text. Keep the mailbox exactly as it is.';
  const recolorGoal = 'Make this locker dark blue. Keep everything else the same.';

  it('keeps role-static critic instructions byte-identical across intents while requiring 100% side-by-side target crop and change-measurement review', () => {
    const glass = prepareGeneralImageModelContract(makeCriticRequest(glassGoal));
    const grounding = prepareGeneralImageModelContract(makeCriticRequest(groundingGoal));
    const removal = prepareGeneralImageModelContract(makeCriticRequest(removalGoal));
    const recolor = prepareGeneralImageModelContract(makeCriticRequest(recolorGoal));

    expect(glass.instructions).toBe(grounding.instructions);
    expect(grounding.instructions).toBe(removal.instructions);
    expect(removal.instructions).toBe(recolor.instructions);
    expect(glass.instructions).toContain('100% native crops of the target area');
    expect(glass.instructions).toContain('targetChangeSummary');
    expect(glass.instructions).toContain('barely changed');
  });

  it('emits concrete per-crop realism questions for glass/composite-realism and composite-grounding in turnGuidance', () => {
    const glass = prepareGeneralImageModelContract(makeCriticRequest(glassGoal));
    expect(glass.turnGuidance).toContain('Intent: composite and glass realism.');
    expect(glass.turnGuidance).toContain('items are lit by the cubby');
    expect(glass.turnGuidance).toContain('hard cut-out outlines, bright rims or smeared texture');
    expect(glass.turnGuidance).toContain('items sit on the shelf');
    expect(glass.turnGuidance).toContain('soft occlusion on the back wall');
    expect(glass.turnGuidance).toContain('one faint continuous reflection that varies smoothly across adjacent panes');
    const preserveGlass = prepareGeneralImageModelContract(makeCriticRequest(glassGoal + ' Keep the glass unchanged.'));
    expect(preserveGlass.turnGuidance).toContain('Added haze, frost, sheen, or reflections are defects');
    expect(glass.turnGuidance).toContain('per-pane diagonal stripes');
    expect(glass.turnGuidance).toContain('Check alignment through adjacent panes');
    expect(glass.turnGuidance).toContain('reflections that follow item silhouettes');
    const preserved = prepareGeneralImageModelContract(makeCriticRequest(glassGoal, { userDirections: ['Do not add a reflection.'] }));
    expect(preserved.turnGuidance).toContain('Preserve the existing glass appearance');
    expect(glass.turnGuidance).toContain('Glass streak repetition');
    expect(glass.turnGuidance).toContain('Return verdict revise when an intended pane still looks pasted in');

    const grounding = prepareGeneralImageModelContract(makeCriticRequest(groundingGoal, {
      browserMeasurement: {
        changedPixels: 524_288,
        totalPixels: 956_320,
        meanAbsoluteDelta: 0.97,
        maxOutsideMaskDelta: 0,
        opaquePixels: 956_320,
      },
    }));
    expect(grounding.turnGuidance).toContain('Intent: composite room grounding.');
    expect(grounding.turnGuidance).toContain('contact shadow onto the floor matching the light direction');
    expect(grounding.turnGuidance).toContain('barely changed');
  });

  it('emits 100% ghost-outline verification guidance for erase-reconstruct and edge/hardware checks for recolor', () => {
    const removal = prepareGeneralImageModelContract(makeCriticRequest(removalGoal));
    expect(removal.turnGuidance).toContain('Intent: erase and reconstruct.');
    expect(removal.turnGuidance).toContain('ghost outlines at 100%');
    expect(removal.turnGuidance).toContain('broken border specks');
    expect(removal.turnGuidance).toContain('Flat-panel uniformity');

    const recolor = prepareGeneralImageModelContract(makeCriticRequest(recolorGoal));
    expect(recolor.turnGuidance).toContain('Intent: product recolour.');
    expect(recolor.turnGuidance).toContain('outer uprights, corners, feet');
    expect(recolor.turnGuidance).toContain('metallic handles, pulls, locks, and number plates');
  });

  it('projects only the composite inspection coordinates into the independent critic metadata', () => {
    const feedback = 'Composite inspection found possible defects: free-form candidate claim at x 100-140, y 110-160; bad box at x 1300-1800, y 0-24. Judge each location against the original at native scale.';
    const request = makeCriticRequest(groundingGoal, { feedback });
    const contract = prepareGeneralImageModelContract(request);
    expect(JSON.parse(contract.turnMetadata).compositeInspection).toEqual([{ x: 100, y: 110, width: 40, height: 50 }]);
    expect(contract.turnMetadata).not.toContain('free-form candidate claim');
    expect(contract.turnGuidance).toContain('pale person rim');
    const withheld = prepareGeneralImageModelContract({ ...request, shareEvidence: false });
    expect(JSON.parse(withheld.turnMetadata).compositeInspection).toBeUndefined();
  });

  it('tells the critic to inspect a 100% target crop before accepting when no paired native crop is attached on a downsampled image', () => {
    const noCrops = prepareGeneralImageModelContract(makeCriticRequest(glassGoal, {
      previews: [fullSourcePreview, fullCandPreview],
      remainingInspections: 2,
    }));
    expect(noCrops.turnGuidance).toContain('No 100% native source/candidate target crop pair is attached yet');
    expect(noCrops.turnGuidance).toContain('inspect a 100% target crop');

    const withCrops = prepareGeneralImageModelContract(makeCriticRequest(glassGoal));
    expect(withCrops.turnGuidance).not.toContain('No 100% native source/candidate target crop pair is attached yet');
  });

  it('never leaks critic intent guidance into planner turnGuidance', () => {
    const plannerReq: GeneralImageModelRequest = {
      ...makeCriticRequest(glassGoal),
      role: 'planner',
      routing: { route: 'routine', reason: 'routine' },
    };
    const plannerContract = prepareGeneralImageModelContract(plannerReq);
    expect(plannerContract.turnGuidance).not.toContain('depth and darkening toward the back');
    expect(plannerContract.turnGuidance).not.toContain('ghost outlines at 100%');
  });

  it('prefers the on-device overlay sequence for the paired image adapter, even with a different planner provider', () => {
    const request: GeneralImageModelRequest = {
      ...makeCriticRequest(removalGoal),
      role: 'planner',
      routing: { route: 'routine', reason: 'routine' },
      imageServicesAllowed: true,
      imageService: { provider: 'openai', model: 'fixture-image', executionRevision: 'fixture-image-v1', maxCostMicrosPerCall: 100 },
    };
    const toolkit = qualifiedGeneralImagePythonTools({
      imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81',
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    });
    bindGeneralImagePythonToolContext(request, toolkit, () => true);
    const { turnGuidance } = prepareGeneralImageModelContract(request);
    const steps = [
      'unmix_overlay_text(src, mask, mode="auto")',
      'sourceDetailRecovered == 1, return those pixels for native-scale review',
      'Otherwise, use refine_overlay_residue(unmixed["pixels"], src, mask, edit_mask=mask) in the same experiment',
      'Return the refined pixels for the first review',
      'REPAIR image edit on those remaining strokes',
    ];
    const order = steps.map(step => turnGuidance.indexOf(step));
    expect(order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1]!))).toBe(true);
    expect(turnGuidance).toContain('region-only chain (edit: null)');
    expect(turnGuidance).not.toContain('image-edit FIRST');
    expect(turnGuidance).not.toContain('prefer one chain (segment -> optional derive -> image-edit');
  });

  it('pairs unmixing and shadow cleanup in the first experiment when the image service is unavailable', () => {
    const request: GeneralImageModelRequest = {
      ...makeCriticRequest('Remove the text from the mailbox door'),
      role: 'planner',
      routing: { route: 'routine', reason: 'routine' },
    };
    const toolkit = qualifiedGeneralImagePythonTools({
      imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81',
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    });
    bindGeneralImagePythonToolContext(request, toolkit, () => true);
    const { turnGuidance } = prepareGeneralImageModelContract(request);
    expect(turnGuidance).toContain('unmix_overlay_text(src, mask, mode="auto")');
    expect(turnGuidance).toContain('refine_overlay_residue(unmixed["pixels"], src, mask, edit_mask=mask) in the same experiment');
    expect(turnGuidance).not.toContain('Run the bounded image-edit FIRST');
  });

  it('steers erase-reconstruct planner turns to image-edit first on grown text masks, then free on-device plateRects composite and white cleanup, gating unmix-first on no drop shadow', () => {
    const toolkit = qualifiedGeneralImagePythonTools({
      imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81',
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    });
    const plannerReq: GeneralImageModelRequest = {
      ...makeCriticRequest(removalGoal),
      role: 'planner',
      routing: { route: 'routine', reason: 'routine' },
      imageServicesAllowed: true,
    };
    bindGeneralImagePythonToolContext(plannerReq, toolkit, () => true);
    const plannerContract = prepareGeneralImageModelContract(plannerReq);
    expect(plannerContract.turnGuidance).toContain('unmix_overlay_text');
    expect(plannerContract.turnGuidance).toContain('Run the bounded image-edit FIRST on the grown text mask');
    expect(plannerContract.turnGuidance).toContain('mode="plates"');
    expect(plannerContract.turnGuidance).toContain('NEVER call unmix_overlay_text with mode="auto"');
    expect(plannerContract.turnGuidance).toContain('plateRects');
    expect(plannerContract.turnGuidance).toContain('clean_white_backdrop=True');
    expect(plannerContract.turnGuidance).toContain('hasDropShadow == 0');
    expect(plannerContract.turnGuidance).toContain('16 px');
    expect(plannerContract.turnGuidance).toContain('do not double-dilate');
    expect(plannerContract.turnGuidance).not.toContain('with pythonTools unmix_overlay_text before any paid image-edit');
  });

  it('guides overlay-text prompts to describe the overlay plainly and prefer on-device unmix/plate restore on policy refusal without evasion wording', () => {
    const toolkit = qualifiedGeneralImagePythonTools({
      imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81',
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    });
    const baseReq: GeneralImageModelRequest = {
      ...makeCriticRequest(removalGoal),
      role: 'planner',
      routing: { route: 'routine', reason: 'routine' },
    };
    const withToolkitReq: GeneralImageModelRequest = { ...baseReq };
    bindGeneralImagePythonToolContext(withToolkitReq, toolkit, () => true);

    for (const req of [withToolkitReq, baseReq]) {
      const guidance = prepareGeneralImageModelContract(req).turnGuidance;
      expect(guidance).toContain('describe the content plainly and accurately');
      expect(guidance).toContain('the red promotional text \'CUSTOM\' printed over this product photo');
      expect(guidance).toContain('product\'s own surface and lettering intact');
      expect(guidance).toContain('refuses on safety or policy grounds');
      expect(guidance).toContain('unmix_overlay_text');
      expect(guidance).toContain('plate restore');
      expect(guidance).toContain('over rephrasing and resending');
      // Never instruct the planner to disguise wording or work around provider policy filters.
      expect(guidance.toLowerCase()).not.toContain('bypass');
      expect(guidance.toLowerCase()).not.toContain('evade');
      expect(guidance.toLowerCase()).not.toContain('never write "watermark"');
      expect(guidance.toLowerCase()).not.toContain('avoid the word');
    }
  });
});

describe('framing, geometry, and cross-grid review-before-Ready', () => {
  const framingSource = { id: 'source', name: 'product.jpg', role: 'source' as const, width: 1000, height: 1000 };
  const full1000Source = { assetId: 'source', role: 'source' as const, width: 1000, height: 1000, dataUrl: 'data:image/png;base64,c291cmNl' };

  const recordedFramingCases = [
    {
      id: 'D-frame-padding',
      goal: 'Give it a 1200 × 900 landscape crop.',
      outputWidth: 1200,
      outputHeight: 900,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 1024, height: 768, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: true,
      geometricTransform: true,
      backdropReplaced: false,
      checks: ['framing', 'framed-detail-preserved'] as const,
      summary: 'Framed the base cover to a 1200 × 900 landscape layout with balanced white side padding.',
    },
    {
      id: 'D-frame-large-white',
      goal: 'Make it 2000 × 2000 on white.',
      outputWidth: 2000,
      outputHeight: 2000,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 1024, height: 1024, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: true,
      geometricTransform: true,
      backdropReplaced: true,
      checks: ['framing', 'framed-detail-preserved'] as const,
      summary: 'Centered the mailbox on a 2000 × 2000 pure white canvas with original details intact.',
    },
    {
      id: 'D-frame-portrait',
      goal: 'Make it a 4:5 portrait. Center the product. Resize to 800 × 1000.',
      outputWidth: 800,
      outputHeight: 1000,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 800, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: true,
      geometricTransform: true,
      backdropReplaced: false,
      checks: ['framing', 'framed-detail-preserved'] as const,
      summary: 'Resized the photo to an 800 × 1000 4:5 portrait with the mailbox centered.',
    },
    {
      id: 'D-frame-extend',
      goal: 'Extend the background to fill a square. Make it 1000 × 1000.',
      outputWidth: 1000,
      outputHeight: 1000,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: false,
      geometricTransform: true,
      backdropReplaced: false,
      checks: ['framing', 'framed-detail-preserved'] as const,
      summary: 'Extended the plain backdrop to a balanced 1000 × 1000 square frame.',
    },
    {
      id: 'D-frame-square',
      goal: 'Make it square. Center the product with even margins.',
      outputWidth: 1000,
      outputHeight: 1000,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: false,
      geometricTransform: true,
      backdropReplaced: false,
      checks: ['framing', 'framed-detail-preserved'] as const,
      summary: 'Centered the locker in a square frame with balanced margins and intact logo.',
    },
    {
      id: 'D-frame-gray',
      goal: 'Change the background to light gray.',
      outputWidth: 1000,
      outputHeight: 1000,
      candPreview: { assetId: 'candidate-1', role: 'candidate' as const, width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      gridChanged: false,
      geometricTransform: false,
      backdropReplaced: true,
      checks: ['background-replaced', 'subject-preserved', 'subject-edge'] as const,
      summary: 'Changed the white studio background to a uniform light gray while keeping the mailbox crisp.',
    },
  ] as const;

  function makePreservationAccept(
    checkIds: readonly string[],
    summary: string,
    shape: 'sol' | 'gemini',
  ) {
    const preservationChecks = Object.fromEntries(checkIds.map(id => [
      id,
      {
        result: 'pass' as const,
        observation: shape === 'sol'
          ? `Verified ${id} cleanly on the candidate preview.`
          : `Compared BEFORE and AFTER: ${id} matches the requested output with crisp product geometry and margins.`,
      },
    ]));
    return {
      proposal: {
        kind: 'critique',
        verdict: 'accept',
        uncertainReason: null,
        summary,
        issues: [],
        metRequirementIds: ['req-1'],
        unmetRequirementIds: [],
        sourceComparison: {
          revision: 'source-comparison-v2',
          reviewScope: 'individual-item',
          edgeEvidence: 'sufficient',
          requirements: [{
            requirementId: 'req-1',
            sourceObservation: shape === 'sol'
              ? 'Original product photo on plain studio background at 1000 × 1000.'
              : 'Source shows the full product on a plain studio backdrop at 1000 × 1000 px.',
            candidateObservation: summary,
            result: 'met',
          }],
          preservation: {
            sourceLandmarks: ['Product body, hardware, surface finish, and existing corner mark'],
            candidateDifferences: [summary],
            result: 'preserved',
          },
          preservationChecks,
        },
      },
    };
  }

  it.each(recordedFramingCases)(
    'admits correct $id framing draft without a 0.00/255 general-edit floor for both Sol-shaped and Gemini-shaped critic replies',
    scenario => {
      const totalPixels = scenario.outputWidth * scenario.outputHeight;
      // 1) Recorded legacy framing review shape (unmeasured meanAbsoluteDelta: 0 + Host framing feedback, no browserGeometry).
      const recordedReq = makeCriticRequest(scenario.goal, {
        assets: [framingSource],
        previews: [full1000Source, scenario.candPreview],
        remainingInspections: 0,
        preservationReview: true,
        feedback: `Host framing places the original on a ${scenario.outputWidth} × ${scenario.outputHeight} px canvas. BEFORE and AFTER show different coordinates. Compare matching visual features rather than matching pixel positions.`,
        browserMeasurement: {
          changedPixels: totalPixels,
          totalPixels,
          meanAbsoluteDelta: 0,
          maxOutsideMaskDelta: null,
          opaquePixels: totalPixels,
        },
      });
      // 2) Current host shape (browserGeometry + null browserMeasurement when cross-grid, real diff when same-grid).
      const modernReq = makeCriticRequest(scenario.goal, {
        assets: [framingSource],
        previews: [full1000Source, scenario.candPreview],
        remainingInspections: 0,
        preservationReview: true,
        feedback: scenario.gridChanged || scenario.geometricTransform
          ? `Host framing places the original on a ${scenario.outputWidth} × ${scenario.outputHeight} px canvas. BEFORE and AFTER show different coordinates. Compare matching visual features rather than matching pixel positions.`
          : 'Browser-created candidate measurements: The browser measured 703375 changed pixels.',
        browserMeasurement: scenario.gridChanged
          ? null
          : { changedPixels: 418_710, totalPixels: 1_000_000, meanAbsoluteDelta: 13.95, maxOutsideMaskDelta: null, opaquePixels: 1_000_000 },
        browserGeometry: {
          sourceWidth: 1000,
          sourceHeight: 1000,
          candidateWidth: scenario.outputWidth,
          candidateHeight: scenario.outputHeight,
          outputWidth: scenario.outputWidth,
          outputHeight: scenario.outputHeight,
          gridChanged: scenario.gridChanged,
          geometricTransform: scenario.geometricTransform,
          backdropReplaced: scenario.backdropReplaced,
          scale: 0.9,
          rotation: 0,
          measuredChecks: ['output-size', 'subject-position'],
        },
      });

      for (const req of [recordedReq, modernReq]) {
        expect(evaluateGeneralImageMinimumVisibleChange(req)).toBeNull();
        const geometry = evaluateGeneralImageGeometryReview(req);
        expect(geometry).not.toBeNull();
        expect(geometry!.outputWidth).toBe(scenario.outputWidth);
        expect(geometry!.outputHeight).toBe(scenario.outputHeight);
        if (geometry!.requestedSize !== null) expect(geometry!.requestedSizeMatch).toBe(true);

        const contract = prepareGeneralImageModelContract(req);
        const turnMeta = JSON.parse(contract.turnMetadata) as Record<string, unknown>;
        const stableMeta = JSON.parse(contract.metadata) as Record<string, unknown>;
        expect(stableMeta).not.toHaveProperty('geometrySummary');
        expect(turnMeta).toHaveProperty('geometrySummary');
        expect(turnMeta).not.toHaveProperty('targetChangeSummary');
        expect(contract.turnGuidance).not.toContain('below the minimum for general image edit');
        expect(contract.turnGuidance).not.toContain('barely changed');

        for (const shape of ['sol', 'gemini'] as const) {
          const reply = makePreservationAccept(scenario.checks, scenario.summary, shape);
          const admitted = critique(validateGeneralImageModelProposal(reply, req));
          expect(admitted.verdict).toBe('accept');
          expect(admitted.issues).toEqual([]);
          expect(admitted.metRequirementIds).toEqual(['req-1']);
        }
      }
    },
  );

  it('blocks accept and reports a dimension defect when a framing draft output size disagrees with the requested size', () => {
    const req = makeCriticRequest('Give it a 1200 × 900 landscape crop.', {
      assets: [framingSource],
      previews: [full1000Source, { assetId: 'candidate-1', role: 'candidate', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' }],
      remainingInspections: 0,
      preservationReview: true,
      browserMeasurement: null,
      browserGeometry: {
        sourceWidth: 1000,
        sourceHeight: 1000,
        candidateWidth: 1000,
        candidateHeight: 1000,
        outputWidth: 1000,
        outputHeight: 1000,
        gridChanged: false,
        geometricTransform: true,
        backdropReplaced: false,
        scale: 1,
        rotation: 0,
        measuredChecks: [],
      },
    });
    const geometry = evaluateGeneralImageGeometryReview(req);
    expect(geometry?.requestedSizeMatch).toBe(false);
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('1000 × 1000 px');
    expect(contract.turnGuidance).toContain('1200 × 900 px');

    const reply = makePreservationAccept(['framing', 'framed-detail-preserved'], 'Cropped to landscape.', 'sol');
    const admitted = critique(validateGeneralImageModelProposal(reply, req));
    expect(admitted.verdict).toBe('revise');
    expect(admitted.issues[0]).toContain('1000 × 1000 px');
    expect(admitted.issues[0]).toContain('1200 × 900 px');
    expect(admitted.unmetRequirementIds).toEqual(['req-1']);
  });

  it('keeps a visual framing defect as revise when the critic flags clipped or uneven margins', () => {
    const req = makeCriticRequest('Make it square. Center the product with even margins.', {
      assets: [framingSource],
      previews: [full1000Source, { assetId: 'candidate-1', role: 'candidate', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' }],
      remainingInspections: 0,
      preservationReview: true,
      browserMeasurement: { changedPixels: 300_000, totalPixels: 1_000_000, meanAbsoluteDelta: 9.2, maxOutsideMaskDelta: null, opaquePixels: 1_000_000 },
      browserGeometry: {
        sourceWidth: 1000,
        sourceHeight: 1000,
        candidateWidth: 1000,
        candidateHeight: 1000,
        outputWidth: 1000,
        outputHeight: 1000,
        gridChanged: false,
        geometricTransform: true,
        backdropReplaced: false,
        scale: 0.9,
        rotation: 0,
        measuredChecks: ['output-size'],
      },
    });
    const badReply = {
      proposal: {
        kind: 'critique',
        verdict: 'revise',
        uncertainReason: null,
        summary: 'The product sits too far right and its top edge is clipped.',
        issues: ['Left margin is much wider than right margin and the top lip is clipped.'],
        metRequirementIds: [],
        unmetRequirementIds: ['req-1'],
        sourceComparison: {
          revision: 'source-comparison-v2',
          reviewScope: 'individual-item',
          edgeEvidence: 'sufficient',
          requirements: [{
            requirementId: 'req-1',
            sourceObservation: 'Full locker visible inside 1000 × 1000.',
            candidateObservation: 'Locker shifted right and clipped along the top edge.',
            result: 'unmet',
          }],
          preservation: {
            sourceLandmarks: ['Top edge and side uprights of locker'],
            candidateDifferences: ['Top lip clipped by frame boundary'],
            result: 'regressed',
          },
          preservationChecks: {
            framing: { result: 'fail', observation: 'Margins are uneven and top edge is clipped.' },
            'framed-detail-preserved': { result: 'fail', observation: 'Top lip of the locker was cut off.' },
          },
        },
      },
    };
    const admitted = critique(validateGeneralImageModelProposal(badReply, req));
    expect(admitted.verdict).toBe('revise');
    expect(admitted.issues.some(issue => issue.includes('Margins are uneven'))).toBe(true);
  });

  it('still catches a zero-change no-op on same-grid backdrop replacement and skips fine-detail native-crop gate on cross-grid drafts', () => {
    const noopBackdrop = makeCriticRequest('Change the background to light gray.', {
      assets: [framingSource],
      previews: [full1000Source, { assetId: 'candidate-1', role: 'candidate', width: 1000, height: 1000, dataUrl: 'data:image/png;base64,Y2FuZA==' }],
      remainingInspections: 0,
      preservationReview: true,
      browserMeasurement: { changedPixels: 0, totalPixels: 1_000_000, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels: 1_000_000 },
      browserGeometry: {
        sourceWidth: 1000,
        sourceHeight: 1000,
        candidateWidth: 1000,
        candidateHeight: 1000,
        outputWidth: 1000,
        outputHeight: 1000,
        gridChanged: false,
        geometricTransform: false,
        backdropReplaced: true,
        scale: 1,
        rotation: 0,
        measuredChecks: [],
      },
    });
    expect(evaluateGeneralImageMinimumVisibleChange(noopBackdrop)?.belowMinimum).toBe(true);

    // Cross-grid framing with edge wording must not force uncertain for missing paired same-coordinate native crops.
    const crossGridEdges = makeCriticRequest('Make it 2000 × 2000 on white with clean edges.', {
      assets: [{ ...framingSource, width: 2000, height: 2000 }],
      previews: [
        { assetId: 'source', role: 'source', width: 1024, height: 1024, dataUrl: 'data:image/png;base64,c291cmNl' },
        { assetId: 'candidate-1', role: 'candidate', width: 1024, height: 768, dataUrl: 'data:image/png;base64,Y2FuZA==' },
      ],
      remainingInspections: 0,
      preservationReview: true,
      browserMeasurement: null,
      browserGeometry: {
        sourceWidth: 2000,
        sourceHeight: 2000,
        candidateWidth: 2000,
        candidateHeight: 1500,
        outputWidth: 2000,
        outputHeight: 2000,
        gridChanged: true,
        geometricTransform: true,
        backdropReplaced: true,
        scale: 1,
        rotation: 0,
        measuredChecks: ['output-size'],
      },
    });
    const reply = makePreservationAccept(['framing', 'framed-detail-preserved'], 'Centered on 2000 × 2000 white with clean edges.', 'gemini');
    expect(critique(validateGeneralImageModelProposal(reply, crossGridEdges)).verdict).toBe('accept');
  });
});
