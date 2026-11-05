import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_MATTING_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { prepareGeneralImageModelContract } from './modelContract';
import { modelText } from './modelContractTestView';

const imageId = 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81';
const toolkit = qualifiedGeneralImagePythonTools({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
const mattingOnly: GeneralImageQualifiedPythonTools = { imageId, matteForeground: { revision: GENERAL_IMAGE_MATTING_HELPER_REVISION } };
const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 4_520_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-best-of-3-ranked-v1' };
const MATTE = 'req=req-1 box=[0.8,0.4,0.1,0.3] matte-edge origin=inherited defect major/high native-paired suggested=local-compositing candidate="pale fringe along the sleeve"';
const SHADOW = 'req=req-1 box=[0.4,0.8,0.2,0.1] contact origin=introduced defect minor/high native-paired suggested=bounded-image-repair candidate="the subject floats without a contact shadow"';

function planner(patch: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true,
    goal: 'Composite the woman into the office scene with clean edges.', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true,
    remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService, maxImageCostMicros: 27_120_000, requirements: [{ id: 'req-1', text: 'Clean subject edges.', status: 'open' }], step: 1, ...patch,
  } as GeneralImageModelRequest;
}
function instructions(request: GeneralImageModelRequest, tools: GeneralImageQualifiedPythonTools | null = toolkit): string {
  if (tools) bindGeneralImagePythonToolContext(request, tools, () => true);
  return modelText(prepareGeneralImageModelContract(request));
}

const DEFRINGE_INPUTS = ' For defringe_subject_edges, an edit_mask equal to the subject mask blocks the outer halo band where pale rims sit (outerHaloBlockedPx > 0 shows it): pass edit_mask = a dilate of the subject region with radiusPx 6 intersected with task permission, or omit edit_mask. Segment held or touching objects (for example a clipboard) and pass them as attached_mask; do not cut rectangles out of edit_mask. SAM text prompts take plain nouns only (\'woman\', \'clipboard\'), with no counts or qualifiers: counted or qualified prompts matched nothing. erode shrinks a region inward and is not a boundary band; use dilate to reach rims.';
const SHADOW_TARGET = ' Before routing a defect to contact or cast shadow, confirm that no visible matte remnant or white rim remains at that location; a remnant there is an edge defect.';
const DEFRINGE_EDIT_MASK = 'Never pass the subject mask itself as edit_mask (outerHaloBlockedPx > 0 shows the blocked outer halo): use the subject region dilated by radiusPx 6 intersected with task permission, or omit edit_mask, and pass held objects as attached_mask.';
const CONTACT_R9 = 'First confirm that no visible matte remnant or white rim remains at that location; a remnant there is an edge defect, not a missing shadow.';

describe('defringe input, SAM prompt and shadow-target guidance', () => {
  it('routes defringe inputs with the toolkit, in both routing branches, and nowhere else', () => {
    const admitted = instructions(planner());
    expect(admitted).toContain(DEFRINGE_INPUTS);
    // Defect routing is per-turn guidance after the role-static instructions, so the cached instructions never vary with it.
    expect(admitted.indexOf(DEFRINGE_INPUTS)).toBeGreaterThan(admitted.indexOf('Before choosing source support'));
    const bound = planner(); bindGeneralImagePythonToolContext(bound, toolkit, () => true);
    const layout = prepareGeneralImageModelContract(bound);
    expect(layout.instructions).not.toContain(DEFRINGE_INPUTS);
    expect(layout.turnGuidance).toContain(DEFRINGE_INPUTS);
    expect(instructions(planner({ imageServicesAllowed: false }))).toContain(` Defect routing: thin edge halo or stair-step -> pythonTools.defringeSubjectEdges at most once per region; uniform tonal or white-balance shift -> native adjustment or a Python color fit; exact geometry, compositing, alpha and measurement -> Python.${DEFRINGE_INPUTS}`);
    for (const text of [instructions(planner(), null), instructions(planner(), mattingOnly), instructions(planner({ role: 'critic', planAllowed: false }))]) {
      expect(text).not.toContain('outerHaloBlockedPx');
      expect(text).not.toContain('plain nouns');
    }
    // The radius in the copy is the one the host safety net dilates by.
    expect(DEFRINGE_INPUTS).toMatch(/radiusPx 6 intersected with task permission/);
  });

  it('puts the shadow-target check only in the image-edit routing branch and the shadow-gated helper text', () => {
    expect(instructions(planner())).toContain(SHADOW_TARGET);
    expect(instructions(planner(), null)).toContain(SHADOW_TARGET);
    expect(instructions(planner({ imageServicesAllowed: false }))).not.toContain(SHADOW_TARGET);
    expect(instructions(planner({ feedback: SHADOW }))).toContain(CONTACT_R9);
    expect(instructions(planner({ feedback: MATTE }))).not.toContain(CONTACT_R9);
    expect(instructions(planner({ feedback: SHADOW }), mattingOnly)).not.toContain(CONTACT_R9);
  });

  it('keeps the defringe edit_mask sentence under the matte-edge feedback gate', () => {
    expect(instructions(planner({ feedback: MATTE }))).toContain(DEFRINGE_EDIT_MASK);
    expect(instructions(planner({ feedback: SHADOW }))).not.toContain(DEFRINGE_EDIT_MASK);
    expect(instructions(planner({ feedback: MATTE, remainingExperiments: 0 }))).not.toContain(DEFRINGE_EDIT_MASK);
    expect(instructions(planner({ feedback: MATTE }), mattingOnly)).not.toContain(DEFRINGE_EDIT_MASK);
  });
});
