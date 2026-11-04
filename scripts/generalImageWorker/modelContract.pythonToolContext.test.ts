import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_MATTING_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { prepareGeneralImageModelContract } from './modelContract';
import { describeGeneralImagePythonToolOverview, describeGeneralImagePythonTools } from './pythonToolCatalog';
import { GENERAL_IMAGE_DEFRINGE_HELPER_REVISION } from './pythonPreludes';

const tools: GeneralImageQualifiedPythonTools = { imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81', matteForeground: { revision: GENERAL_IMAGE_MATTING_HELPER_REVISION } };
function request(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Correct mixed edge colors while preserving the object.', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Correct the mixed edge colors.' }], step: 1 };
}

describe('qualified Python helper model discovery', () => {
  it('keeps the default contract unchanged for absent context, forged JSON claims and cloned planner objects', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    expect(JSON.parse(baseline.metadata)).not.toHaveProperty('pythonTools');
    expect(baseline.instructions).toContain('Do not use other packages.');
    expect(baseline.instructions).not.toContain('matte_foreground');
    const forged = { ...input, pythonTools: tools };
    expect(prepareGeneralImageModelContract(forged)).toEqual(baseline);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    expect(prepareGeneralImageModelContract({ ...input })).toEqual(baseline);
    expect(prepareGeneralImageModelContract(JSON.parse(JSON.stringify(input)))).toEqual(baseline);
  });

  it('projects the exact qualified runtime descriptor without changing schemas, inputs or execution allowances', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    const qualified = prepareGeneralImageModelContract(input), metadata = JSON.parse(qualified.metadata);
    expect(metadata.pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    const { pythonTools: _tools, ...ordinary } = metadata;
    expect(ordinary).toEqual(JSON.parse(baseline.metadata));
    expect(qualified.schema).toEqual(baseline.schema);
    expect(qualified.previews).toEqual(baseline.previews);
    expect(metadata.pythonTools.matteForeground.call).toBe('matte_foreground(image_rgb, trimap) [global]');
    expect(qualified.instructions).not.toContain('Do not use other packages.');
    expect(qualified.instructions).toContain('do not import other packages');
  });

  it('removes discovery on currentness loss and never forwards a planner association into critic content', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input); let current = true;
    bindGeneralImagePythonToolContext(input, tools, () => current);
    expect(JSON.parse(prepareGeneralImageModelContract(input).metadata).pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    current = false;
    expect(prepareGeneralImageModelContract(input)).toEqual(baseline);
    current = true;
    Object.assign(input, { role: 'critic', planAllowed: false });
    const critic = prepareGeneralImageModelContract(input), unboundCritic = prepareGeneralImageModelContract({ ...input });
    expect(critic).toEqual(unboundCritic);
    expect(critic.instructions).not.toContain('matte_foreground');
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('pythonTools');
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
    expect(steered.instructions).not.toContain('Prefer pythonTools.defringeSubjectEdges in one ordinary experiment over a generative image edit');
    expect(steered.instructions).toContain('Route them by the defect routing table; for the defringe step, call defringe_subject_edges');
    expect(steered.instructions).toContain('thin edge halo or stair-step -> pythonTools.defringeSubjectEdges at most once per region');
    expect(steered.instructions).toContain('keep the default band_px="auto"');
    expect(steered.instructions).toContain('residualSegments (source-pixel bboxes worst first)');
    expect(JSON.parse(steered.metadata).pythonTools.defringeSubjectEdges.revision).toBe(GENERAL_IMAGE_DEFRINGE_HELPER_REVISION);

    const stepped = { ...request(), feedback: 'req=req-1 box=[0.5,0.5,0.2,0.2] edge origin=introduced defect minor/high native-paired suggested=local-compositing candidate="visible pale, stair-stepped edge along the trouser boundary"' };
    bindGeneralImagePythonToolContext(stepped, toolkit, () => true);
    expect(prepareGeneralImageModelContract(stepped).instructions).toContain('alpha_source="mask": the default smooth_outline="auto"');

    const unrelated = { ...request(), feedback: 'req=req-1 box=[0,0,1,1] lighting origin=introduced defect minor/high native-paired suggested=local-compositing' };
    bindGeneralImagePythonToolContext(unrelated, toolkit, () => true);
    // The routing table names the helper whenever the toolkit is qualified; the matte-edge procedure stays feedback-gated.
    expect(prepareGeneralImageModelContract(unrelated).instructions).not.toContain('for the defringe step');
    const exhausted = { ...matte, remainingExperiments: 0 };
    bindGeneralImagePythonToolContext(exhausted, toolkit, () => true);
    expect(prepareGeneralImageModelContract(exhausted).instructions).not.toContain('for the defringe step');
    const mattingOnly = { ...matte };
    bindGeneralImagePythonToolContext(mattingOnly, tools, () => true);
    expect(prepareGeneralImageModelContract(mattingOnly).instructions).not.toContain('defringeSubjectEdges');
  });

  it('leads planner metadata with per-route constants, then task identity, then per-turn state, without changing content', () => {
    const input = { ...request(), regionCapabilities: [], feedback: 'The left edge has a pale halo.' };
    bindGeneralImagePythonToolContext(input, tools, () => true);
    const metadata = JSON.parse(prepareGeneralImageModelContract(input).metadata) as Record<string, unknown>;
    const keys = Object.keys(metadata);
    expect(keys.slice(0, 8)).toEqual(['role', 'pythonTools', 'regionCapabilities', 'experimentContract', 'taskId', 'goal', 'assets', 'requirements']);
    for (const turn of ['step', 'feedback', 'remainingExperiments', 'observations', 'regions']) expect(keys.indexOf(turn)).toBeGreaterThan(keys.indexOf('requirements'));
    const critic = JSON.parse(prepareGeneralImageModelContract({ ...input, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false }).metadata) as Record<string, unknown>;
    expect(Object.keys(critic).slice(0, 2)).toEqual(['taskId', 'role']);
  });
});
