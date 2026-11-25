import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_MATTING_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { prepareGeneralImageModelContract } from './modelContract';
import { describeGeneralImagePythonToolOverview, describeGeneralImagePythonTools } from './pythonToolCatalog';
import { GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, GENERAL_IMAGE_HARMONIZE_HELPER_REVISION } from './pythonPreludes';
import { modelMetadata, modelText } from './modelContractTestView';

const tools: GeneralImageQualifiedPythonTools = { imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81', matteForeground: { revision: GENERAL_IMAGE_MATTING_HELPER_REVISION } };
function request(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Correct mixed edge colors while preserving the object.', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Correct the mixed edge colors.' }], step: 1 };
}

describe('qualified Python helper model discovery', () => {
  it('offers bounded inpainting for small textured removals on the qualified image only', () => {
    const goal = 'Remove the red promotional text printed across the metal photo.';
    const base = { imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION };
    const ordinary = { ...request(), goal };
    bindGeneralImagePythonToolContext(ordinary, qualifiedGeneralImagePythonTools(base), () => true);
    expect(modelMetadata(prepareGeneralImageModelContract(ordinary)).pythonTools)
      .not.toHaveProperty('inpaintLocalRegion');

    const candidate = { ...ordinary };
    const inpaint = qualifiedGeneralImagePythonTools({ ...base, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION });
    bindGeneralImagePythonToolContext(candidate, inpaint, () => true);
    const contract = prepareGeneralImageModelContract(candidate);
    expect(modelMetadata(contract).pythonTools.inpaintLocalRegion.revision).toBe(GENERAL_IMAGE_INPAINT_HELPER_REVISION);
    expect(modelText(contract)).toContain('use inpaint_local_region on the verified removal mask');
    expect(contract.schema).toEqual(prepareGeneralImageModelContract(ordinary).schema);

    const spent = { ...candidate, remainingExperiments: 0 };
    bindGeneralImagePythonToolContext(spent, inpaint, () => true);
    expect(modelText(prepareGeneralImageModelContract(spent))).not.toContain('use inpaint_local_region on the verified removal mask');
  });

  it('keeps the default contract unchanged for absent context, forged JSON claims and cloned planner objects', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    expect(modelMetadata(baseline)).not.toHaveProperty('pythonTools');
    expect(modelText(baseline)).toContain('Do not use other packages.');
    expect(modelText(baseline)).not.toContain('matte_foreground');
    const forged = { ...input, pythonTools: tools };
    expect(prepareGeneralImageModelContract(forged)).toEqual(baseline);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    expect(prepareGeneralImageModelContract({ ...input })).toEqual(baseline);
    expect(prepareGeneralImageModelContract(JSON.parse(JSON.stringify(input)))).toEqual(baseline);
  });

  it('projects the exact qualified runtime descriptor without changing schemas, inputs or execution allowances', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    const qualified = prepareGeneralImageModelContract(input), metadata = modelMetadata(qualified);
    expect(metadata.pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    const { pythonTools: _tools, ...ordinary } = metadata;
    expect(ordinary).toEqual(modelMetadata(baseline));
    expect(qualified.schema).toEqual(baseline.schema);
    expect(qualified.previews).toEqual(baseline.previews);
    expect(metadata.pythonTools.matteForeground.call).toBe('matte_foreground(image_rgb, trimap) [global]');
    expect(modelText(qualified)).not.toContain('Do not use other packages.');
    expect(modelText(qualified)).toContain('do not import other packages');
  });

  it('removes discovery on currentness loss and never forwards a planner association into critic content', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input); let current = true;
    bindGeneralImagePythonToolContext(input, tools, () => current);
    expect(modelMetadata(prepareGeneralImageModelContract(input)).pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    current = false;
    expect(prepareGeneralImageModelContract(input)).toEqual(baseline);
    current = true;
    Object.assign(input, { role: 'critic', planAllowed: false });
    const critic = prepareGeneralImageModelContract(input), unboundCritic = prepareGeneralImageModelContract({ ...input });
    expect(critic).toEqual(unboundCritic);
    expect(modelText(critic)).not.toContain('matte_foreground');
    expect(modelMetadata(critic)).not.toHaveProperty('pythonTools');
  });

  it('advertises the one-call defringe helper with the toolkit and steers matte-edge critiques to it', () => {
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const catalog = describeGeneralImagePythonTools(toolkit) as unknown as Record<string, Record<string, unknown>>;
    expect(catalog.defringeSubjectEdges).toMatchObject({ revision: GENERAL_IMAGE_DEFRINGE_HELPER_REVISION });
    expect(String(catalog.defringeSubjectEdges!.call)).toMatch(/^defringe_subject_edges\(image_rgba, subject_mask, \*, band_px="auto"/);
    expect(String(catalog.defringeSubjectEdges!.example)).toContain('"measurements": r["measurements"]');
    expect(String(catalog.defringeSubjectEdges!.returns)).toMatch(/residualSegments.*bbox \[x0, y0, x1, y1\] in source pixels/s);
    expect(String(catalog.defringeSubjectEdges!.tuning)).toMatch(/Keep band_px="auto"/);
    expect(String(catalog.defringeSubjectEdges!.example)).toContain('defringe_subject_edges(src, images["mask"][..., 3] > 0');
    expect(String(catalog.defringeSubjectEdges!.useWhen)).toMatch(/matte-edge.*first pass for thin matte halos; use it at most once per region/s);
    expect((describeGeneralImagePythonToolOverview(toolkit) as unknown as Record<string, Record<string, unknown>>).defringeSubjectEdges).toMatchObject({ call: catalog.defringeSubjectEdges!.call, useWhen: catalog.defringeSubjectEdges!.useWhen });
    expect(describeGeneralImagePythonTools(tools)).not.toHaveProperty('defringeSubjectEdges');

    const matte = { ...request(), feedback: 'REPAIR candidate=candidate-1\nreq=req-1 box=[0.8,0.4,0.1,0.3] matte-edge origin=inherited defect major/high native-paired suggested=local-compositing source="clean sleeve" candidate="pale fringe along the sleeve"' };
    bindGeneralImagePythonToolContext(matte, toolkit, () => true);
    const steered = prepareGeneralImageModelContract(matte);
    expect(modelText(steered)).not.toContain('Prefer pythonTools.defringeSubjectEdges in one ordinary experiment over a generative image edit');
    expect(modelText(steered)).toContain('Route them by the defect routing table; for the defringe step, call defringe_subject_edges');
    expect(modelText(steered)).toContain('thin edge halo or stair-step -> pythonTools.defringeSubjectEdges at most once per region');
    expect(modelText(steered)).toContain('keep the default band_px="auto"');
    expect(modelText(steered)).toContain('residualSegments (source-pixel bboxes worst first)');
    expect(modelMetadata(steered).pythonTools.defringeSubjectEdges.revision).toBe(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION);

    const stepped = { ...request(), feedback: 'req=req-1 box=[0.5,0.5,0.2,0.2] edge origin=introduced defect minor/high native-paired suggested=local-compositing candidate="visible pale, stair-stepped edge along the trouser boundary"' };
    bindGeneralImagePythonToolContext(stepped, toolkit, () => true);
    expect(modelText(prepareGeneralImageModelContract(stepped))).toContain('alpha_source="mask": the default smooth_outline="auto"');

    const unrelated = { ...request(), feedback: 'req=req-1 box=[0,0,1,1] lighting origin=introduced defect minor/high native-paired suggested=local-compositing' };
    bindGeneralImagePythonToolContext(unrelated, toolkit, () => true);
    // The routing table names the helper whenever the toolkit is qualified; the matte-edge procedure stays feedback-gated.
    expect(modelText(prepareGeneralImageModelContract(unrelated))).not.toContain('for the defringe step');
    const exhausted = { ...matte, remainingExperiments: 0 };
    bindGeneralImagePythonToolContext(exhausted, toolkit, () => true);
    expect(modelText(prepareGeneralImageModelContract(exhausted))).not.toContain('for the defringe step');
    const mattingOnly = { ...matte };
    bindGeneralImagePythonToolContext(mattingOnly, tools, () => true);
    expect(modelText(prepareGeneralImageModelContract(mattingOnly))).not.toContain('defringeSubjectEdges');
  });

  it('advertises the harmonize and contact-shadow helpers with the toolkit and steers matching critiques to them', () => {
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const catalog = describeGeneralImagePythonTools(toolkit) as unknown as Record<string, Record<string, unknown>>;
    expect(catalog.harmonizeSubjectToScene).toMatchObject({ revision: GENERAL_IMAGE_HARMONIZE_HELPER_REVISION });
    expect(catalog.addContactShadow).toMatchObject({ revision: GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION });
    expect(String(catalog.harmonizeSubjectToScene!.call)).toMatch(/^harmonize_subject_to_scene\(image_rgba, subject_mask, \*, strength=1\.0, band_px=24, edit_mask=None, match=/);
    expect(String(catalog.addContactShadow!.call)).toMatch(/^add_contact_shadow\(image_rgba, subject_mask, \*, light_dir_deg=None, contact_strength=0\.5, cast_strength=None,/);
    expect(String(catalog.harmonizeSubjectToScene!.example)).toContain('"measurements": r["measurements"]');
    expect(String(catalog.addContactShadow!.example)).toContain('"measurements": r["measurements"]');
    expect(String(catalog.harmonizeSubjectToScene!.returns)).toContain('flat numeric dict of at most 20 keys');
    expect(String(catalog.addContactShadow!.returns)).toContain('flat numeric dict of at most 18 keys');
    expect(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION).toBe('add-contact-shadow-v11');
    expect(String(catalog.harmonizeSubjectToScene!.useWhen)).toMatch(/Prefer a bounded image-edit for relighting/);
    expect(String(catalog.addContactShadow!.useWhen)).toMatch(/Prefer a bounded image-edit for complex shadows/);
    const overview = describeGeneralImagePythonToolOverview(toolkit) as unknown as Record<string, Record<string, unknown>>;
    for (const key of ['harmonizeSubjectToScene', 'addContactShadow']) {
      expect(overview[key]).toMatchObject({ call: catalog[key]!.call, useWhen: catalog[key]!.useWhen });
      expect(overview[key]).not.toHaveProperty('returns');
      expect(overview[key]).not.toHaveProperty('handoff');
    }
    expect(describeGeneralImagePythonTools(tools)).not.toHaveProperty('harmonizeSubjectToScene');
    expect(describeGeneralImagePythonTools(tools)).not.toHaveProperty('addContactShadow');

    const steer = (feedback: string, base = request(), qualified = toolkit) => {
      const input = { ...base, feedback };
      bindGeneralImagePythonToolContext(input, qualified, () => true);
      return modelText(prepareGeneralImageModelContract(input));
    };
    const harmonize = 'call harmonize_subject_to_scene on the current image';
    const shadow = 'call add_contact_shadow on the current image';
    for (const feedback of ['The nurse has a color mismatch with the corridor.', 'Subject tone does not match the warm scene.', 'white-balance inconsistent between subject and room', 'She looks pasted-on.', 'Harmonise the subject with the scene light.', 'exposure mismatch on the figure']) {
      expect(steer(feedback)).toContain(harmonize);
    }
    // The shared s01-s08 goal wording is not evidence of a mismatch.
    expect(steer('Fix mismatched lighting or color on the products.')).not.toContain(harmonize);
    for (const feedback of ['No contact shadow under the feet.', 'Missing cast shadows on the floor.', 'the person is floating above the floor', 'The product floats.', 'weak grounding at the base', 'drop shadow absent']) {
      expect(steer(feedback)).toContain(shadow);
      expect(steer(feedback)).toContain('Pass the union of all product masks (or all person masks) as subject_mask in one call, not one call per unit');
    }
    const unrelated = steer('req=req-1 box=[0,0,1,1] texture origin=introduced defect minor/high native-paired suggested=local-compositing');
    expect(unrelated).not.toContain(harmonize);
    expect(unrelated).not.toContain(shadow);
    // An open contact or lighting finding line routes to both helpers; the same category recorded as a nonissue does not.
    for (const category of ['contact', 'lighting']) {
      const finding = steer(`req=req-1 box=[0.4,0.8,0.2,0.1] ${category} origin=introduced defect minor/high native-paired suggested=bounded-image-repair`);
      expect(finding).toContain(harmonize);
      expect(finding).toContain(shadow);
      expect(steer(`req=req-1 box=[0.4,0.8,0.2,0.1] ${category} origin=intentional-or-valid nonissue none/high native-paired suggested=none`)).not.toContain(shadow);
    }
    const both = steer('Pasted-on look with no contact shadow.');
    expect(both).toContain(harmonize);
    expect(both).toContain(shadow);
    expect(both).toContain('A bounded image-edit remains preferred for relighting');
    expect(both).toContain('A bounded image-edit remains preferred for complex shadows');
    expect(both).not.toContain('also fine');
    // Same gates as the defringe procedure: planner, toolkit, experiments left.
    expect(steer('Pasted-on look with no contact shadow.', { ...request(), remainingExperiments: 0 })).not.toContain(harmonize);
    expect(steer('Pasted-on look with no contact shadow.', request(), tools)).not.toContain(shadow);
    const critic = { ...request(), role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false, feedback: 'Pasted-on look with no contact shadow.' };
    bindGeneralImagePythonToolContext(critic, toolkit, () => true);
    expect(modelText(prepareGeneralImageModelContract(critic))).not.toContain(shadow);
    // Other guidance is unchanged by the new critiques: the defringe procedure stays matte-gated.
    expect(both).not.toContain('for the defringe step');
  });

  it('leads planner metadata with per-route constants, then task identity, then per-turn state, without changing content', () => {
    const input = { ...request(), regionCapabilities: [], feedback: 'The left edge has a pale halo.' };
    bindGeneralImagePythonToolContext(input, tools, () => true);
    const contract = prepareGeneralImageModelContract(input);
    // The task-stable part leads the input; per-turn state (including mutable requirement statuses) is a separate part after the previews.
    expect(Object.keys(JSON.parse(contract.metadata) as Record<string, unknown>)).toEqual(['role', 'pythonTools', 'regionCapabilities', 'experimentContract', 'taskId', 'goal', 'assets']);
    const turnKeys = Object.keys(JSON.parse(contract.turnMetadata) as Record<string, unknown>);
    for (const turn of ['requirements', 'step', 'feedback', 'remainingExperiments', 'observations', 'regions']) expect(turnKeys).toContain(turn);
    const critic = prepareGeneralImageModelContract({ ...input, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false });
    expect(Object.keys(JSON.parse(critic.metadata) as Record<string, unknown>)).toEqual(['role', 'regionCapabilities', 'taskId', 'goal', 'assets', 'requirements', 'journal', 'observations', 'previousProgram']);
    expect(Object.keys(modelMetadata(critic))).toEqual(expect.arrayContaining(['step', 'remainingInspections', 'inspectionAssetIds']));
  });

  it('gives the planner the remaining character budget in both pythonTools and turnMetadata before writing a program', () => {
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const prev = 'def edit(images, context):\n    return unmix_overlay_text(images["source"], images["mask"][..., 3] > 0)\n';
    const input = { ...request(), previousProgram: prev };
    bindGeneralImagePythonToolContext(input, toolkit, () => true);
    const contract = prepareGeneralImageModelContract(input);
    const stable = JSON.parse(contract.metadata) as { pythonTools: { programCharacterBudget: { maxProgramCharacters: number; remainingProgramCharactersByHelper: Record<string, number>; preludeCharactersByHelper: Record<string, number> } } };
    const turn = JSON.parse(contract.turnMetadata) as { programCharacterBudget: { maxProgramCharacters: number; remainingProgramCharacters: number; previousProgramCharacters: number; previousProgramHelpers: string[]; previousProgramPreludeCharacters: number; previousProgramRemainingCharacters: number } };

    expect(stable.pythonTools.programCharacterBudget.maxProgramCharacters).toBe(32_768);
    expect(stable.pythonTools.programCharacterBudget.remainingProgramCharactersByHelper.unmix_overlay_text).toBe(
      32_768 - stable.pythonTools.programCharacterBudget.preludeCharactersByHelper.unmix_overlay_text!,
    );
    expect(turn.programCharacterBudget.maxProgramCharacters).toBe(32_768);
    expect(turn.programCharacterBudget.previousProgramCharacters).toBe(prev.length);
    expect(turn.programCharacterBudget.previousProgramHelpers).toEqual(['unmix_overlay_text']);
    expect(turn.programCharacterBudget.remainingProgramCharacters).toBe(
      32_768 - turn.programCharacterBudget.previousProgramPreludeCharacters,
    );
    expect(turn.programCharacterBudget.previousProgramRemainingCharacters).toBe(
      32_768 - turn.programCharacterBudget.previousProgramPreludeCharacters - prev.length,
    );
  });

  it('tells the planner the exact per-turn Python images and context keys in turnMetadata after the cached prefix (T1/T1__r2 KeyError guard)', () => {
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const base = { ...request(), shareEvidence: true };
    bindGeneralImagePythonToolContext(base, toolkit, () => true);
    const initial = prepareGeneralImageModelContract(base);
    const initialTurn = JSON.parse(initial.turnMetadata) as { pythonInputs: { defaultImagesKeys: string[]; repairIntegrationAvailable?: boolean; contextKeys: string[]; openFindingBoxesItemKeys?: string[] } };
    expect(initialTurn.pythonInputs).toEqual({
      defaultImagesKeys: ['source', 'mask', 'verified_clean_mask'],
      repairIntegrationAvailable: false,
      contextKeys: ['sourceAssetId', 'openFindingBoxes'],
      openFindingBoxesItemKeys: ['x', 'y', 'width', 'height', 'severity', 'category', 'origin'],
    });

    // T1 pattern: previous-candidate preview + open findings, but NO localRepairInput bound -> REPAIR must NOT be advertised, openFindingBoxes MUST be advertised.
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
    const t1NoLocalRepair: GeneralImageModelRequest = {
      ...request(),
      shareEvidence: true,
      routing: { route: 'repair', reason: 'candidate-revision' },
      previews: [
        { assetId: 'source', role: 'source', width: 1, height: 1, dataUrl: pngDataUrl },
        { assetId: 'previous-candidate', role: 'candidate', width: 1, height: 1, dataUrl: pngDataUrl },
      ],
      priorOpenFindings: [{ bbox: { x: 0.0, y: 0.2, width: 0.2, height: 0.3 }, severity: 'major', category: 'lighting' }],
    };
    bindGeneralImagePythonToolContext(t1NoLocalRepair, toolkit, () => true);
    const t1Contract = prepareGeneralImageModelContract(t1NoLocalRepair);
    // Cached stable prefix stays byte-identical between turn 1 and the post-review repair turn!
    expect(t1Contract.metadata).toBe(initial.metadata);
    expect(t1Contract.instructions).toBe(initial.instructions);
    const t1Turn = JSON.parse(t1Contract.turnMetadata) as { pythonInputs: { defaultImagesKeys: string[]; repairIntegrationAvailable?: boolean; repairIntegrationImagesKeys?: string[]; contextKeys: string[]; openFindingBoxesItemKeys?: string[] } };
    expect(t1Turn.pythonInputs.defaultImagesKeys).toEqual(['source', 'mask', 'verified_clean_mask', 'previous-candidate', 'finding_mask']);
    expect(t1Turn.pythonInputs.repairIntegrationAvailable).toBe(false);
    expect(t1Turn.pythonInputs.repairIntegrationImagesKeys).toBeUndefined();
    expect(t1Turn.pythonInputs.contextKeys).toEqual(['sourceAssetId', 'openFindingBoxes']);
    expect(t1Turn.pythonInputs.openFindingBoxesItemKeys).toEqual(['x', 'y', 'width', 'height', 'severity', 'category', 'origin']);
    expect(t1Contract.turnGuidance).toContain('images["REPAIR"] is NOT present');
    expect(t1Contract.turnGuidance).toContain('context["openFindingBoxes"] is a tuple of dicts');

    // T1__r2 pattern: localRepairInput IS bound -> repairIntegrationImagesKeys advertises REPAIR + finding_mask and contextKeys advertises openFindingBoxes.
    const t1r2LocalRepair: GeneralImageModelRequest = {
      ...t1NoLocalRepair,
      previews: [
        { assetId: 'source', role: 'source', width: 1, height: 1, dataUrl: pngDataUrl },
        { assetId: 'REPAIR', role: 'candidate', width: 1, height: 1, dataUrl: pngDataUrl },
      ],
      localRepairInput: {
        version: 'general-image-local-repair-input-v1',
        sourceAssetId: 'REPAIR',
        parentAssetId: 'source',
        verdict: 'revise',
        summary: 'Gray haze remains above items in two panes.',
        issues: ['Reduce gray haze inside the two cited panes.'],
        findings: [{ category: 'lighting', severity: 'major', bbox: [0.0, 0.2, 0.2, 0.3], pixelBox: [0, 2, 4, 3], observation: 'Haze remains.' }],
      },
    };
    bindGeneralImagePythonToolContext(t1r2LocalRepair, toolkit, () => true);
    const t1r2Contract = prepareGeneralImageModelContract(t1r2LocalRepair);
    expect(t1r2Contract.metadata).toBe(initial.metadata);
    const t1r2Turn = JSON.parse(t1r2Contract.turnMetadata) as { pythonInputs: { repairIntegrationImagesKeys?: string[]; repairIntegrationAvailable?: boolean; contextKeys: string[]; openFindingBoxesItemKeys?: string[] } };
    expect(t1r2Turn.pythonInputs.repairIntegrationAvailable).toBeUndefined();
    expect(t1r2Turn.pythonInputs.repairIntegrationImagesKeys).toEqual(['source', 'mask', 'verified_clean_mask', 'REPAIR', 'finding_mask']);
    expect(t1r2Turn.pythonInputs.contextKeys).toEqual(['sourceAssetId', 'openFindingBoxes']);
    expect(t1r2Turn.pythonInputs.openFindingBoxesItemKeys).toEqual(['x', 'y', 'width', 'height', 'severity', 'category', 'origin']);
  });
});

/** wave34-001 s02-04-multi-unit-mailboxes model-request-1.json (the turn that chose a full-frame shadow image-edit), previews stripped. */
const W34_S02_TURN_1 = {'version':'general-image-v13','taskId':'s02-04-multi-unit-mailboxes','intentEpoch':0,'role':'planner','routingPolicyId':'063607b37a71cdb8e383d8d514883eb1d91d97d9c6f0162a24fbc9b754303865','routing':{'route':'routine','reason':'routine'},'maxModelCostMicros':9840000,'maxModelCalls':24,'planAllowed':true,'planRequired':true,'goal':"Make this composite marketing image look like one real, naturally photographed scene. The mailbox or storage products (and any people) were placed into a generated environment. Find and fix whatever gives that away: hard, haloed or mismatched subject edges, matte remnants, mismatched lighting or color, missing or floating contact shadows, and anything physically implausible or obviously AI-generated (warped or impossible geometry, garbled signage, malformed hands or limbs, duplicated or melting objects). Preserve the products exactly: door layout, numbers, locks, branding, hardware and proportions. Keep people's identities, poses and positions, the camera framing and real photographic detail. Do not redraw product lettering, invent objects or blur away useful detail. Preserve every source alpha byte. Full-image permission is an outer safety ceiling, not an instruction to regenerate everything. Inspect the combined result closely and report remaining limits honestly.",'assets':[{'id':'source','name':'source','role':'source','width':760,'height':761}],'journal':[],'previews':[],'feedback':'Image-service availability: available. The image service is enabled and the existing allowance can cover another call. Do not infer unsupported geometry from an unavailable service.\nStart from the submitted goal.','previousProgram':null,'shareEvidence':true,'remainingExperiments':16,'remainingInspections':4,'remainingRegionOperations':8,'remainingMethodCreations':0,'remainingTaskMs':1199844,'cycleEstimateMs':240000,'remainingModelCalls':24,'modelCallCapacity':{'remainingGlobalCalls':24,'remainingBudgetMicros':9840000,'plannerRoute':'routine','plannerCeilingMicros':410000,'remainingPlannerCalls':24,'criticCeilingMicros':410000,'remainingCriticCallsAfterPlanner':23,'expertCriticCeilingMicros':410000,'remainingExpertCriticCallsAfterPlanner':23},'observations':[],'userDirections':[],'imageServicesAllowed':true,'imageService':{'provider':'gemini','model':'gemini-nano-banana-2.1','maxCostMicrosPerCall':4520000,'executionRevision':'gemini-image-jpeg-full-frame-v4-best-of-routed-26b1bc25-ranked-v1'},'maxImageCostMicros':36160000,'requirements':[{'id':'req-1','text':'Make this composite marketing image look like one real, naturally photographed scene. The mailbox or storage products (and any people) were placed into a generated environment. Find and fix whatever gives that away: hard, haloed or mismatched subject edges, matte remnants, mismatched lighting or col','status':'open'}],'step':1,'browserMeasurement':null,'regionCapabilities':[{'modelId':'sam3.1-multiplex','checkpointSha256':'0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6','scoreModes':[{'promptKind':'geometric','scoreKind':'predicted-iou'},{'promptKind':'text','scoreKind':'detector-confidence'}]}]} as unknown as GeneralImageModelRequest;
const HELPER_ROW = 'contact or cast shadow under a product or person -> pythonTools add_contact_shadow with the SAM subject mask and a SAM floor region as ground_mask, first; a bounded image-edit for that shadow only after the helper candidate was reviewed and still failed; a review-cited subject tone or color cast mismatch -> pythonTools harmonize_subject_to_scene first, never on a subject the goal says to preserve exactly without that citation';
const OLD_SHADOW_ROW = 'material or real-surface recolor, contact or cast shadow, relighting and light direction';
const INVENTORY = 'open its summary with a composite-tell inventory';
const CRITIC_RULES = ['A changed albedo, hue, lettering or metal color of a protected product is a defect, never lighting integration.', 'A dark outline, ring or dashed line under a base is a painted defect; a real contact shadow is a soft gradient with no outline.', 'Subject texture that was smoothed or softened is damage, not cleanup.', 'A candidate with no visible change at a cited box is not progress there, and restraint is not grounds to accept.', 'When the feedback lists change-atlas pairs or host collateral boxes, give one localized finding per listed box.'];

describe('helper-first shadow and harmonize routing, first-plan inventory and critic loss-pattern rules', () => {
  const toolkit = qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
  const contract = (input: GeneralImageModelRequest, qualified: GeneralImageQualifiedPythonTools | null = toolkit) => {
    const copy = { ...input };
    if (qualified) bindGeneralImagePythonToolContext(copy, qualified, () => true);
    return prepareGeneralImageModelContract(copy);
  };
  const critic = (patch: Partial<GeneralImageModelRequest> = {}) => ({ ...request(), role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false, ...patch });
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it('routes the w34 s02 turn-1 shadow to add_contact_shadow first, with no image-edit shadow row and no "also fine"', () => {
    const text = modelText(contract(W34_S02_TURN_1));
    expect(text).toContain(HELPER_ROW);
    expect(text).not.toContain(OLD_SHADOW_ROW);
    expect(text).toContain('material or real-surface recolor, relighting and light direction, reflections, texture or finish harmonization');
    expect(text).not.toContain('also fine');
    // Turn 1 has no critique: the shared goal ("missing or floating contact shadows") and requirement ("Harmonize") steer neither helper.
    expect(text).not.toContain('call add_contact_shadow on the current image');
    expect(text).not.toContain('call harmonize_subject_to_scene on the current image');
    // The inventory rides with the controller tell ledger, which ships off: helper-first alone does not ask for it.
    expect(text).not.toContain(INVENTORY);
    // With no Python experiments left the helpers cannot run, so the shadow stays on the image-edit row.
    const exhausted = modelText(contract({ ...W34_S02_TURN_1, remainingExperiments: 0 }));
    expect(exhausted).toContain(OLD_SHADOW_ROW);
    expect(exhausted).not.toContain(HELPER_ROW);
    // Without the qualified toolkit the helpers do not exist, so the shadow stays on the image-edit row.
    expect(modelText(contract(W34_S02_TURN_1, null))).toContain(OLD_SHADOW_ROW);
    expect(modelText(contract(W34_S02_TURN_1, tools))).not.toContain(HELPER_ROW);
  });

  it('steers the helpers from feedback or a prior open finding, never from the goal or requirement text', () => {
    const shadow = 'call add_contact_shadow on the current image', harmonize = 'call harmonize_subject_to_scene on the current image';
    expect(modelText(contract({ ...request(), goal: 'Add a soft contact shadow under the chair.', feedback: '' }))).not.toContain(shadow);
    expect(modelText(contract({ ...request(), requirements: [{ id: 'req-1', text: 'The pasted nurse has a color mismatch with the corridor.' }] }))).not.toContain(harmonize);
    const prior = { ...request(), priorOpenFindings: [{ bbox: { x: 0.4, y: 0.8, width: 0.2, height: 0.1 }, severity: 'minor', category: 'contact' }] } as GeneralImageModelRequest;
    expect(modelText(contract(prior))).toContain(shadow);
    const texture = { ...request(), priorOpenFindings: [{ bbox: { x: 0.4, y: 0.8, width: 0.2, height: 0.1 }, severity: 'minor', category: 'texture' }] } as GeneralImageModelRequest;
    expect(modelText(contract(texture))).not.toContain(shadow);
    expect(modelText(contract(request()))).not.toContain(shadow);
  });

  it('does not steer the helpers from a goal or plan-inventory contact or lighting line, only from a review finding line', () => {
    const shadow = 'call add_contact_shadow on the current image', harmonize = 'call harmonize_subject_to_scene on the current image';
    const ledger = 'Open composite tells (plan inventory and earlier reviews; normalized source boxes): [x 0.400, y 0.800, w 0.200, h 0.100] major contact; [x 0.100, y 0.200, w 0.300, h 0.400] minor lighting. Address one tell class per step, name the boxes it fixes, and do not finish while one stays open and work remains.';
    const inventoryOnly = modelText(contract({ ...W34_S02_TURN_1, feedback: `${W34_S02_TURN_1.feedback}\n${ledger}` }));
    expect(inventoryOnly).not.toContain(shadow);
    expect(inventoryOnly).not.toContain(harmonize);
    const finding = modelText(contract({ ...W34_S02_TURN_1, feedback: `${W34_S02_TURN_1.feedback}\nreq=req-1 box=[0.4,0.8,0.2,0.1] contact origin=introduced defect minor/high native-paired suggested=bounded-image-repair candidate="the base meets the floor"` }));
    expect(finding).toContain(shadow);
  });

  it('gives the critic the loss-pattern rules once, in its cached instructions, with the atlas and collateral rule conditional', () => {
    const reviewed = contract(critic(), null);
    for (const rule of CRITIC_RULES) expect(count(reviewed.instructions, rule)).toBe(1);
    const text = modelText(reviewed);
    expect(count(text, 'atlas')).toBe(1);
    expect(count(text, 'collateral')).toBe(1);
    expect(text).toMatch(/When the feedback lists change-atlas pairs or host collateral boxes, /);
    expect(contract(critic({ feedback: 'other turn' }), null).instructions).toBe(reviewed.instructions);
    const planner = modelText(contract(request()));
    for (const rule of CRITIC_RULES) expect(planner).not.toContain(rule);
  });

  it('restores the earlier routing, guidance and critic text with GENERAL_IMAGE_HELPER_FIRST_CONTRACT=off', () => {
    const before = process.env.GENERAL_IMAGE_HELPER_FIRST_CONTRACT;
    process.env.GENERAL_IMAGE_HELPER_FIRST_CONTRACT = 'off';
    try {
      const text = modelText(contract(W34_S02_TURN_1));
      expect(text).toContain(OLD_SHADOW_ROW);
      expect(text).not.toContain(HELPER_ROW);
      expect(text).not.toContain(INVENTORY);
      // The feedback-only gate: turn 1 carries no helper guidance.
      expect(text).not.toContain('call add_contact_shadow on the current image');
      expect(modelText(contract({ ...request(), feedback: 'No contact shadow under the feet.' }))).toContain('when image calls remain, a bounded image-edit is also fine for the shadow');
      for (const rule of CRITIC_RULES) expect(contract(critic(), null).instructions).not.toContain(rule);
      const catalog = describeGeneralImagePythonTools(toolkit) as unknown as Record<string, Record<string, string>>;
      expect(catalog.addContactShadow!.useWhen).toMatch(/^The latest critique says/);
    } finally {
      if (before === undefined) delete process.env.GENERAL_IMAGE_HELPER_FIRST_CONTRACT; else process.env.GENERAL_IMAGE_HELPER_FIRST_CONTRACT = before;
    }
  });
});
