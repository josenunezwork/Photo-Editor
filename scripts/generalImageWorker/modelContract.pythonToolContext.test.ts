import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_MATTING_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { prepareGeneralImageModelContract } from './modelContract';
import { describeGeneralImagePythonToolOverview, describeGeneralImagePythonTools } from './pythonToolCatalog';
import { GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, GENERAL_IMAGE_HARMONIZE_HELPER_REVISION } from './pythonPreludes';
import { modelMetadata, modelText } from './modelContractTestView';

const tools: GeneralImageQualifiedPythonTools = { imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81', matteForeground: { revision: GENERAL_IMAGE_MATTING_HELPER_REVISION } };
function request(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Correct mixed edge colors while preserving the object.', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Correct the mixed edge colors.' }], step: 1 };
}

describe('qualified Python helper model discovery', () => {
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
    expect(String(catalog.addContactShadow!.call)).toMatch(/^add_contact_shadow\(image_rgba, subject_mask, \*, light_dir_deg=None, contact_strength=0\.45, cast_strength=0\.0,/);
    expect(String(catalog.harmonizeSubjectToScene!.example)).toContain('"measurements": r["measurements"]');
    expect(String(catalog.addContactShadow!.example)).toContain('"measurements": r["measurements"]');
    expect(String(catalog.harmonizeSubjectToScene!.returns)).toContain('flat numeric dict of at most 20 keys');
    expect(String(catalog.addContactShadow!.returns)).toContain('flat numeric dict of at most 16 keys');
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
    for (const feedback of ['No contact shadow under the feet.', 'Missing cast shadows on the floor.', 'the person is floating above the floor', 'The product floats.', 'weak grounding at the base', 'drop shadow absent']) {
      expect(steer(feedback)).toContain(shadow);
    }
    const unrelated = steer('req=req-1 box=[0,0,1,1] lighting origin=introduced defect minor/high native-paired suggested=local-compositing');
    expect(unrelated).not.toContain(harmonize);
    expect(unrelated).not.toContain(shadow);
    const both = steer('Pasted-on look with no contact shadow.');
    expect(both).toContain(harmonize);
    expect(both).toContain(shadow);
    expect(both).toContain('A bounded image-edit remains preferred for relighting');
    expect(both).toContain('A bounded image-edit remains preferred for complex shadows');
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
    // The task-stable part leads the input; per-turn state is a separate part after the previews.
    expect(Object.keys(JSON.parse(contract.metadata) as Record<string, unknown>)).toEqual(['role', 'pythonTools', 'regionCapabilities', 'experimentContract', 'taskId', 'goal', 'assets', 'requirements']);
    const turnKeys = Object.keys(JSON.parse(contract.turnMetadata) as Record<string, unknown>);
    for (const turn of ['step', 'feedback', 'remainingExperiments', 'observations', 'regions']) expect(turnKeys).toContain(turn);
    const critic = prepareGeneralImageModelContract({ ...input, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false });
    expect(Object.keys(JSON.parse(critic.metadata) as Record<string, unknown>)).toEqual(['role', 'regionCapabilities', 'taskId', 'goal', 'assets', 'requirements', 'journal', 'observations', 'previousProgram']);
    expect(Object.keys(modelMetadata(critic))).toEqual(expect.arrayContaining(['step', 'remainingInspections', 'inspectionAssetIds']));
  });
});
