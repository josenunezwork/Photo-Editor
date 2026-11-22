import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { generalImageRegionChainCapacity } from '@/lib/automation/generalImage/protocol';
import { generalImageGlassEffectRequested } from '@/lib/automation/generalImage/glassContentsIntent';
import { buildSeeThroughGlassImageEditPromptGuidance, classifyGeneralImageTaskIntent, prepareGeneralImageModelContract, type GeneralImageTaskIntent } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

const source = { id: 'source', name: 'warehouse-lockers-composite.webp', role: 'source' as const, width: 1380, height: 698 };
const sourcePreview = { assetId: 'source', role: 'source' as const, width: 512, height: 259, dataUrl: 'data:image/png;base64,c291cmNl' };

const BENCH_PROMPTS: readonly Readonly<{ id: string; prompt: string; expectedIntent: GeneralImageTaskIntent }>[] = [
  {
    id: 'T1-glass',
    prompt: "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.",
    expectedIntent: 'composite-realism',
  },
  {
    id: 'T2-composite',
    prompt: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
    expectedIntent: 'composite-grounding',
  },
  {
    id: 'T3-mailbox-text-02',
    prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T4-mailbox-text-04',
    prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T5-mailbox-text-39',
    prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T6-badge-55',
    prompt: 'Remove the old logo badge. Keep the locker exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T7-badge-57',
    prompt: 'Remove the old logo badge. Keep the locker exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T8-badge-65',
    prompt: 'Remove the old logo badge. Keep the locker exactly as it is.',
    expectedIntent: 'erase-reconstruct',
  },
  {
    id: 'T9-upscale-01',
    prompt: 'Make this a sharp 1000 × 1000 product photo without changing the product.',
    expectedIntent: 'upscale-detail',
  },
  {
    id: 'T10-upscale-02',
    prompt: 'Make this a sharp 1000 × 1000 product photo without changing the product.',
    expectedIntent: 'upscale-detail',
  },
  {
    id: 'T11-recolor-92',
    prompt: 'Make this locker dark blue. Keep everything else the same.',
    expectedIntent: 'recolor',
  },
  {
    id: 'T12-recolor-95',
    prompt: 'Make this locker dark blue. Keep everything else the same.',
    expectedIntent: 'recolor',
  },
];

function makePlannerRequest(goal: string, overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  const req: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'intent-task',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: 'policy',
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 5_000_000,
    planAllowed: true,
    goal,
    assets: [source],
    journal: [],
    previews: [sourcePreview],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    remainingExperiments: 8,
    imageServicesAllowed: true,
    imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-v3' },
    maxImageCostMicros: 3_000_000,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }],
    step: 1,
    ...overrides,
  };
  bindGeneralImagePythonToolContext(
    req,
    qualifiedGeneralImagePythonTools({ imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }),
    () => true,
  );
  return req;
}

describe('intent-split planner and critic guidance', () => {
  it('classifies all 12 shop bench prompts into their exact intent classes', () => {
    for (const item of BENCH_PROMPTS) {
      expect(classifyGeneralImageTaskIntent(item.prompt), item.id).toBe(item.expectedIntent);
    }
    // Background removal stays distinct from erase-reconstruct of overlays/badges.
    expect(classifyGeneralImageTaskIntent('Remove the background from the cordless drill.')).toBe('general');
    // Mid-task steering overrides earlier intent.
    expect(classifyGeneralImageTaskIntent(BENCH_PROMPTS[0]!.prompt, ['Actually make this locker dark blue.'])).toBe('recolor');
  });

  it('uses the active backdrop and framing scope for worker review routing', () => {
    expect(classifyGeneralImageTaskIntent('Erase the red caption.', ['Replace the backdrop with white.'])).toBe('general');
    expect(classifyGeneralImageTaskIntent('Straighten the photograph and crop it to 1200 × 900.')).toBe('general');
  });

  it('stops over-constraining erase-reconstruct and composite-realism prompts while keeping role-static instructions cacheable', () => {
    const erase = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[2]!.prompt));
    const glass = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt));
    const upscale = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[8]!.prompt));
    const general = prepareGeneralImageModelContract(makePlannerRequest('Replace the old logo on the truck.'));

    // Role-static instructions remain byte-identical across intents so prompt caching holds.
    expect(erase.instructions).toBe(glass.instructions);
    expect(glass.instructions).toBe(upscale.instructions);
    expect(upscale.instructions).toBe(general.instructions);
    expect(erase.instructions).not.toContain('explicitly preserve relevant internal landmarks and structure');

    // Erase/reconstruct forbids preserving the marks being erased.
    expect(erase.turnGuidance).toContain('Intent: erase and reconstruct.');
    expect(erase.turnGuidance).toContain('Describe the unmarked surface that replaces the overlay.');
    expect(erase.turnGuidance).toContain("Keep the product's own surface and lettering intact");
    expect(erase.turnGuidance).not.toContain('explicitly preserve relevant internal landmarks and structure');

    expect(glass.turnGuidance).toContain('Intent: composite and glass realism.');
    expect(glass.turnGuidance).toContain('glass_recess FIRST on device');
    expect(glass.turnGuidance).toContain('mode="through-glass"');
    expect(glass.turnGuidance).toContain('after two on-device attempts fail');
    expect(glass.turnGuidance).toContain('cropped single cubby');
    expect(glass.turnGuidance).toContain('remove bright matte fringes');
    expect(glass.turnGuidance).toContain('forbid added haze, frost, streaks, sheen, and reflections');
    expect(glass.turnGuidance).toContain('reflection_strength=0.20');
    expect(glass.turnGuidance).toContain('one faint reflection field across the entire pane bank');
    expect(glass.turnGuidance).not.toContain('add_contact_shadow across all grounded subjects');

    const glassNoToolkit = prepareGeneralImageModelContract({
      ...makePlannerRequest(BENCH_PROMPTS[0]!.prompt),
      remainingExperiments: 0,
    });
    expect(glassNoToolkit.turnGuidance).toContain('Intent: composite and glass realism.');
    expect(glassNoToolkit.turnGuidance).not.toContain('glass_recess FIRST');
    expect(glassNoToolkit.turnGuidance).toContain('another admitted on-device experiment');
    expect(glassNoToolkit.turnGuidance).toContain('after two on-device attempts fail');

    // Upscale and general retain internal landmark preservation.
    expect(upscale.turnGuidance).toContain('Intent: upscale and sharpen detail.');
    expect(upscale.turnGuidance).toContain('Explicitly preserve relevant internal landmarks and structure');
    expect(general.turnGuidance).toContain('explicitly preserve relevant internal landmarks and structure');
  });

  it('targets lettering printed on the door and preserves its physical seams in planning and review', () => {
    const goal = 'Remove the text from the mailbox door without changing the door seams.';
    const planner = makePlannerRequest(goal);
    expect(prepareGeneralImageModelContract(planner).turnGuidance).toContain('Keep the door seams, locks and plate borders in place');
    expect(prepareGeneralImageModelContract(planner).turnGuidance).not.toContain("Keep the product's own surface and lettering intact");
    const critic = { ...planner, role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false };
    expect(prepareGeneralImageModelContract(critic).turnGuidance).toContain('return revise if any of the requested glyphs remain');
  });

  it('reads glass on a locker bank as a pane edit with the explicitly requested subtle reflections', () => {
    const prompt = 'Make the glass on this locker bank look realistic, with subtle reflections and the contents still clearly visible';
    expect(classifyGeneralImageTaskIntent(prompt)).toBe('composite-realism');
    expect(generalImageGlassEffectRequested(prompt)).toBe(true);
    expect(generalImageGlassEffectRequested('Make the glass look realistic, with no reflections.')).toBe(false);
    const { turnGuidance } = prepareGeneralImageModelContract(makePlannerRequest(prompt));
    expect(turnGuidance).toContain('glass_recess FIRST on device');
    expect(turnGuidance).toContain('mode="through-glass"');
    expect(turnGuidance).toContain('keep empty panes empty');
    expect(turnGuidance).toContain('depth_strength=0, contact_strength=0, glass_attenuation=0');
    expect(prepareGeneralImageModelContract(makePlannerRequest(prompt, {
      userDirections: ['Keep the glass unchanged, without adding reflections.'],
    })).turnGuidance).toContain('mode="contents"');
    expect(classifyGeneralImageTaskIntent('Make the text on this glass locker bank look realistic.')).toBe('general');
  });

  it('steers recolor and lockers-in-room grounding to deterministic Python helpers first before calling the image service', () => {
    const recolor = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[10]!.prompt));
    const grounding = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[1]!.prompt));

    expect(recolor.turnGuidance).toContain('Intent: product recolour.');
    expect(recolor.turnGuidance).toContain('recolor_to_target first');
    expect(recolor.turnGuidance).toContain('call the image service only if the deterministic pass fails the gate');

    expect(grounding.turnGuidance).toContain('Intent: composite room grounding.');
    expect(grounding.turnGuidance).toContain('defringe_subject_edges');
    expect(grounding.turnGuidance).toContain('harmonize_subject_to_scene');
    expect(grounding.turnGuidance).toContain('add_contact_shadow');
    expect(grounding.turnGuidance).toContain('bridge_gap_px=12');
    expect(grounding.turnGuidance).toContain('full subject-to-floor seam');
    expect(grounding.turnGuidance).toContain('Protect visible contents behind glass during the exterior lighting match');
    expect(grounding.turnGuidance).toContain('feathered blend');
    expect(grounding.turnGuidance).toContain('call the image service only if the deterministic pass fails the gate');
  });

  it('calibrates critic instructions around 100% target crops and visible seam, halo, warp or damage', () => {
    const criticReq: GeneralImageModelRequest = {
      ...makePlannerRequest(BENCH_PROMPTS[0]!.prompt),
      role: 'critic',
      routing: { route: 'critic', reason: 'critic' },
    };
    const contract = prepareGeneralImageModelContract(criticReq);
    expect(contract.instructions).toContain('100% native crops of the target area');
    expect(contract.instructions).toContain('visible seam, halo, warped geometry, garbled text, or damage');
    expect(contract.instructions).toContain('return verdict accept with empty issues');
  });

  it('keeps regionChain enabled when a reference asset is attached', () => {
    const withRef = makePlannerRequest(BENCH_PROMPTS[10]!.prompt, {
      assets: [source, { id: 'ref-swatch', name: 'swatch.png', role: 'reference', width: 200, height: 200 }],
      regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text', scoreKind: 'detector-confidence' }] }],
      regionChainMaxSteps: 3,
      remainingRegionOperations: 4,
    });
    expect(generalImageRegionChainCapacity(withRef)).toBe(3);
    const contract = prepareGeneralImageModelContract(withRef);
    expect(contract.turnGuidance).toContain('prefer one chain');
  });

  it('guides image-edit prompts to take interior look, lighting, and materials from an attached reference without copying its layout or logo', () => {
    const withRef = makePlannerRequest(BENCH_PROMPTS[10]!.prompt, {
      assets: [source, { id: 'ref-locker', name: 'lockers-see-through.png', role: 'reference', width: 1024, height: 768 }],
      imageServicesAllowed: true,
    });
    const withRefContract = prepareGeneralImageModelContract(withRef);
    expect(withRefContract.turnGuidance).toContain('interior look, lighting, reflections, materials');
    expect(withRefContract.turnGuidance).toContain('never to copy the reference photo’s layout or logo');

    // Absent when no reference is attached or when image services are disabled.
    const withoutRefContract = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[10]!.prompt, { imageServicesAllowed: true }));
    expect(withoutRefContract.turnGuidance).not.toContain('never to copy the reference photo’s layout or logo');

    const imageOffContract = prepareGeneralImageModelContract({ ...withRef, imageServicesAllowed: false });
    expect(imageOffContract.turnGuidance).not.toContain('never to copy the reference photo’s layout or logo');
  });

  it('directs fallback edits to one cubby and uses a reference only for interior appearance', () => {
    const plain = buildSeeThroughGlassImageEditPromptGuidance({ hasApprovedReference: false });
    expect(plain).toContain('one eroded interior mask');
    expect(plain).toContain('composite the result back through only that pane mask');
    expect(plain).toContain('relight the existing items to match the dim cubby');
    expect(plain).toContain('soften the cut-out edges by 1–2 pixels');
    expect(plain).toContain('close shelf contact and soft back-wall occlusion');
    expect(plain).toContain('Preserve the existing clear glass exactly');
    expect(plain).not.toContain('approved reference');

    const withRef = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt, {
      assets: [source, { id: 'ref-locker', name: 'lockers-see-through-4tier-3wide-new-logo.png', role: 'reference', width: 1000, height: 1000 }],
      imageServicesAllowed: true,
    }));
    expect(withRef.turnGuidance).toContain('approved reference for the recessed interior lighting and dark material colour only');
    expect(withRef.turnGuidance).toContain('never copy the reference photo’s layout, empty compartments, or logo');
    expect(withRef.turnGuidance).toContain('forbid added haze, frost, streaks, sheen, and reflections');

    const requestedEffect = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt + ' Add a subtle reflection.'));
    expect(requestedEffect.turnGuidance).toContain('Add only the glass effect the person explicitly requested.');
    const forbiddenEffect = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt + ' Do not add a reflection.'));
    expect(forbiddenEffect.turnGuidance).toContain('Preserve the existing clear glass exactly');
    expect(forbiddenEffect.turnGuidance).toContain('reflection_strength=0)');

    const preserve = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt + ' Keep the clear glass unchanged.'));
    expect(preserve.turnGuidance).toContain('reflection_strength=0)');
    expect(preserve.turnGuidance).not.toContain('one faint continuous reflection');
    expect(forbiddenEffect.turnGuidance).toContain('mode="contents"');
    const protectedGlass = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[0]!.prompt, {
      userDirections: ['Leave the glass unchanged.'],
    }));
    expect(protectedGlass.turnGuidance).toContain('mode="contents"');
  });

  it('uses the visible attached reference in local glass experiments and pane review with image sharing off', () => {
    const reference = { id: 'reference-1', name: 'lockers.png', role: 'reference' as const, width: 1000, height: 1000 };
    const preview = { ...sourcePreview, assetId: reference.id, role: reference.role, height: 512 };
    const request = makePlannerRequest(BENCH_PROMPTS[0]!.prompt, {
      assets: [source, reference],
      previews: [sourcePreview, preview],
      imageServicesAllowed: false,
    });

    const planner = prepareGeneralImageModelContract(request);
    expect(planner.turnGuidance).toContain('Use the attached image in the first local experiment');
    expect(planner.turnGuidance).toContain('reference_pane=(x, y, width, height)');
    expect(planner.turnGuidance).toContain('fractions of the full reference width and height');
    expect(planner.turnGuidance).toContain('Keep the frame, keypad, nameplate and people outside the mask');
    expect(JSON.parse(planner.turnMetadata).pythonInputs.defaultImagesKeys).toContain(reference.id);

    const critic = { ...request, role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const } };
    expect(prepareGeneralImageModelContract(critic).turnGuidance)
      .toContain('Use the attached reference to check the recess colour and broad light falloff in each pane');
    expect(prepareGeneralImageModelContract({ ...critic, shareEvidence: false }).turnGuidance)
      .not.toContain('Use the attached reference to check');
    expect(prepareGeneralImageModelContract({ ...critic, previews: [sourcePreview] }).turnGuidance)
      .not.toContain('Use the attached reference to check');

    expect(planner.turnGuidance).toContain('mode="contents"');
    const withReflection = prepareGeneralImageModelContract(makePlannerRequest(request.goal + ' Add a faint reflection.', {
      assets: request.assets, previews: request.previews, imageServicesAllowed: false,
    }));
    expect(withReflection.turnGuidance).toContain('mode="through-glass"');
    expect(withReflection.turnGuidance).toContain('reference_pane=(x, y, width, height)');
  });

  it('steers overlay-text residue repairs to refine the reviewed candidate with original as the map and states the general rule across intents', () => {
    const repairOverlay = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[4]!.prompt, {
      step: 2,
      routing: { route: 'repair', reason: 'candidate-revision' },
      feedback: 'Removed the red text, but faint ghost outlines and mottling remain on the lower-right grey panel and white backdrop.',
    }));
    expect(repairOverlay.turnGuidance).toContain('refine_overlay_residue');
    expect(repairOverlay.turnGuidance).toContain('images["previous-candidate"]');
    expect(repairOverlay.turnGuidance).toContain('images["REPAIR"]');
    expect(repairOverlay.turnGuidance).toContain('images[context["sourceAssetId"]]');
    expect(repairOverlay.turnGuidance).toContain('cited finding boxes');
    expect(repairOverlay.turnGuidance).toContain('Do NOT restart text removal from the source');
    expect(repairOverlay.turnGuidance).toContain('boxes=context["openFindingBoxes"]');
    expect(repairOverlay.turnGuidance).toContain('Keep already-crisp print byte-identical');

    const initialOverlay = prepareGeneralImageModelContract(makePlannerRequest(BENCH_PROMPTS[4]!.prompt));
    expect(initialOverlay.turnGuidance).toContain('"red text"');
    expect(initialOverlay.turnGuidance).toContain('standalone region before using geometric points');

    // The general "refine the best candidate, use the original as the map" rule applies across intents in role-static planner instructions.
    const generalTask = prepareGeneralImageModelContract(makePlannerRequest('Replace the old logo on the truck.'));
    expect(generalTask.instructions).toContain('refine that best candidate as the base and use the original (images[context["sourceAssetId"]]) as the map');
    expect(generalTask.instructions).toContain('instead of discarding the candidate and starting over from the source');
    expect(repairOverlay.instructions).toBe(generalTask.instructions);
  });
});
