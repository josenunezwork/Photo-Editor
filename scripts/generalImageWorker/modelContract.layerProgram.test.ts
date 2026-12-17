import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID } from '@/lib/automation/generalImage/layerProgramOverlay';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { resolveAgySessionKey } from './agyCliProvider';
import { projectAgyRequest } from './agyCliProtocol';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 },
  tilt: 0.8,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

function makeRequest(
  layerProgram: GeneralImageLayerProgramContext,
  overrides: Partial<GeneralImageModelRequest> = {},
): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'lp-contract-task',
    intentEpoch: 0,
    role: 'planner',
    goal: 'Remove the corner badge and brighten the locker.',
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
    routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true,
    planAllowed: false,
    imageServicesAllowed: false,
    maxImageCostMicros: 0,
    maxModelCostMicros: 200_000,
    previousProgram: null,
    feedback: '',
    userDirections: [],
    journal: [],
    observations: [],
    step: 1,
    requirements: [{ id: 'req-1', text: 'Remove the corner badge and brighten the locker.', status: 'open' }],
    remainingInspections: 0,
    remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }],
    previews: [
      renderGeneralImagePreviewFromBytes(
        1000,
        800,
        new Uint8Array(1000 * 800 * 4).fill(240),
        'source',
        'source',
        GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
      ),
    ],
    layerProgram,
    ...overrides,
  };
}

describe('modelContract LayerProgram integration', () => {
  it('names a rejected frame field without retaining the proposed value', () => {
    const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
    const answer = { proposal: {
      kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: 'Frame the product.',
      intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame the product.' }],
      reframe: { kind: 'frame', width: 0, height: 0, square: true,
        margin: 'data:image/png;base64,PRIVATE', marginPixels: null, padding: 'auto' },
    } };
    expect(() => validateGeneralImageModelProposal(answer, request)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal', diagnostic: { path: 'proposal.reframe.margin', reason: 'invalid-value' },
    }));
  });

  it('advertises and admits a deterministic studio shadow without an image service', () => {
    const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, {
      goal: 'Give the product a soft studio shadow.', previews: [],
    });
    const prepared = prepareGeneralImageModelContract(request, true);
    expect(prepared.metadata).toContain('"studio-shadow"');
    const projected = projectAgyRequest(request);
    expect(projected.schemaText).toContain('"studio-shadow"');
    expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);
    const answer = { proposal: {
      kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: request.goal,
      intent: [{ id: 'contact', layerId: 'shadow', say: request.goal }],
      pre: [{ id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
        source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } } }],
    } };
    expect(() => validateGeneralImageModelProposal(answer, request)).not.toThrow();
  });

  it('advertises and admits a selective marketplace crop without an image service', () => {
    const req = makeRequest({ mode: 'plan', scene: { ...scene, subject: null }, refusedRungs: [] },
      { goal: 'Crop tightly around the lock and window for a 4:5 detail photo.' });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.instructions).toContain('reframe.kind=crop');
    expect(JSON.stringify(prepared.schema)).toContain('"enum":["crop"]');
    const compact = projectAgyRequest(req);
    expect(compact.schemaText).toContain('"enum":["crop"]');
    expect(compact.schemaText.length).toBeLessThan(55 * 1024);
    const reframe = {
      kind: 'crop', width: 4, height: 5, native: true, margin: 0.04, padding: 'refuse',
      box: { left: 3500, top: 2000, right: 6000, bottom: 7800 },
    };
    expect(validateGeneralImageModelProposal({ proposal: {
      kind: 'layer-program-plan', queries: [], pre: [], post: [], reframe,
      intent: [{ id: 'crop', layerId: 'reframe', say: 'Crop around the lock and window.' }],
      summary: 'Crop to the selected detail.',
    } }, req)).toMatchObject({ reframe });
  });

  it('shares a compact ACP schema and tool prefix across photos and planner repairs', () => {
    const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
    const plan = projectAgyRequest(req);
    const otherPlan = projectAgyRequest({ ...req, goal: 'Frame the cabinet.', previews: [] });
    expect(otherPlan.promptBlocks.slice(0, 2)).toEqual(plan.promptBlocks.slice(0, 2));
    expect(plan.schemaText.length).toBeLessThan(JSON.stringify(prepareGeneralImageModelContract(req).schema).length);
    expect(Buffer.byteLength(JSON.stringify(prepareGeneralImageModelContract(req).schema))).toBeLessThan(35 * 1024);
    expect(JSON.parse(plan.schemaText).$defs.layer.anyOf[0].properties.where).toEqual({ $ref: '#/$defs/matte' });
    const repair = projectAgyRequest(makeRequest({ mode: 'repair', scene, refusedRungs: [] }, { previews: [] }));
    expect(repair.systemAppend).toBe(plan.systemAppend);
    expect(repair.promptBlocks[0]).toEqual(plan.promptBlocks[0]);
    // A repair keeps the plan's layer and part-ref definitions; both mattes name part refs from $defs, and the repair's
    // offers the inner ring.
    const repairDefs = JSON.parse(repair.schemaText).$defs, planDefs = JSON.parse(plan.schemaText).$defs;
    expect(repairDefs.layer).toEqual(planDefs.layer);
    expect(repairDefs.ref).toEqual(planDefs.ref);
    expect(planDefs.matte.anyOf[0]).toEqual({ $ref: '#/$defs/ref' });
    expect(JSON.stringify(repairDefs.matte)).toContain('"px":{"anyOf":[{"type":"integer","minimum":-64,"maximum":-1}');
    // Instructions go before the per-task metadata so the shared prefix runs through them (es-planprompt).
    expect(repair.promptBlocks[3]).toMatchObject({ text: repair.stableMetadata });
    expect(repair.promptBlocks[2]).toMatchObject({ text: expect.stringContaining('Copy targetLayerId from repair.targetLayerId.') });
  });

  it.each(['plan', 'repair', 'diff'] as const)('gives %s turns positive, concrete protect-noun guidance', mode => {
    const request = projectAgyRequest(makeRequest({ mode, scene, refusedRungs: [] }));
    expect(request.promptBlocks[2]).toMatchObject({
      text: expect.stringContaining(COPY.protectNounGuidance),
    });
  });

  it('keeps the ACP visual review schema fixed while binding each request to its own layer IDs', () => {
    const makeReview = (id: string) => makeRequest({
      mode: 'review', scene, refusedRungs: [], review: { instructions: `Review ${id}.`, allowedLayerIds: [id] },
    }, { role: 'critic', routing: { route: 'critic', reason: 'critic' }, previews: [] });
    const first = projectAgyRequest(makeReview('first'));
    const second = projectAgyRequest(makeReview('second'));
    expect(second.systemAppend).toBe(first.systemAppend);
    expect(second.promptBlocks[0]).toEqual(first.promptBlocks[0]);
    expect(first.schemaText).not.toContain('first');
    expect(first.stableMetadata).toContain('"allowedLayerIds":["first"]');
    const text = first.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : []);
    expect(text[2]).toBe(first.stableMetadata);
    expect(text[1]).toContain('Copy findings[].l verbatim from allowedLayerIds');
    expect(text[1]).toContain('Review first.');
    expect(second.promptBlocks[1]).not.toEqual(first.promptBlocks[1]);
  });

  it('projects a focused review with bounded finding IDs and rejects invented resolutions', () => {
    const box = { left: 1000, top: 2000, right: 4000, bottom: 6000 };
    const req = makeRequest({
      mode: 'review', scene, refusedRungs: [],
      review: {
        instructions: 'Check only the repaired edge.', allowedLayerIds: ['patch'],
        deltaReview: {
          changedBox: box,
          openFindings: [{ findingId: 'f1', layerId: 'patch', primitive: 'seam', about: 'where', box, note: 'Halo.' }],
        },
      },
    }, {
      role: 'critic', routing: { route: 'critic', reason: 'critic' },
      requirements: [{ id: 'req-1', text: 'Remove the corner badge.' }],
      remainingExperiments: 0,
    });
    const parsed = parseGeneralImageModelRequest(req)!;
    expect(parsed).not.toBeNull();
    const projected = projectAgyRequest(parsed);
    expect(projected.stableMetadata).toContain('"findingId":"f1"');
    expect(projected.schemaText).toContain('"resolutions"');
    expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(8_000);
    const answer = (findingId: string) => ({ proposal: {
      kind: 'layer-program-review', findings: [], summary: 'Repaired.', resolutions: [{ findingId, status: 'resolved' }],
    } });
    expect(() => validateGeneralImageModelProposal(answer('f1'), parsed)).not.toThrow();
    expect(() => validateGeneralImageModelProposal(answer('f2'), parsed)).toThrow();
  });

  it('isolates photo-specific planner guidance from the fixed ACP declarations', () => {
    const a = projectAgyRequest(makeRequest({ mode: 'plan', scene, refusedRungs: [] }));
    const b = projectAgyRequest(makeRequest({
      mode: 'plan', scene: { ...scene, corners: [], logoReference: false, inpaintLamaAvailable: true, hasUserMask: true },
      refusedRungs: ['source:fill'],
    }));
    expect(a.promptBlocks[0]).toEqual(b.promptBlocks[0]);
    expect(a.promptBlocks[0]).toMatchObject({ text: expect.stringContaining('Adjustment parameter declarations') });
    expect(a.schemaText).not.toBe(b.schemaText);
    expect(b.promptBlocks[3]).toMatchObject({ text: expect.stringContaining('"refusedRungs":["source:fill"]') });
    expect(b.promptBlocks[2]).toMatchObject({ text: expect.stringContaining('only when the person explicitly asks to edit the entire selection') });
  });

  it('prepares a stateless agy-compatible contract under 65 KiB schema limit and disables warm session reuse', () => {
    const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.instructions).toContain('LayerProgram');
    expect(prepared.previews).toHaveLength(1);
    // Must project cleanly through agyCliProtocol (enforces <= 65,536 byte schema limit).
    const projected = projectAgyRequest(req);
    expect(projected.imageCount).toBe(1);
    expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);
    // Stateless enforcement: never reuse a warm append-only ACP session for LayerProgram turns.
    expect(resolveAgySessionKey(req, 'gemini-4-neon-low', 'low', projected.systemAppend)).toBeNull();
  });

  it('attempts a single removal over detail when reconstruction is unavailable', () => {
    const context = { mode: 'plan', scene, refusedRungs: [] } as const;
    const request = makeRequest(context, { goal: 'Remove the text over the textured surface.' });
    const local = prepareGeneralImageModelContract(request);
    expect(local.instructions).toContain('return layer-program-cannot-meet only if no available capability can satisfy the request');
    expect(local.instructions).not.toContain('Preserve the source in any region that would require unavailable reconstruction');
    const offered = prepareGeneralImageModelContract({ ...request, imageServicesAllowed: true });
    expect(offered.instructions).toContain('return layer-program-cannot-meet only if no available capability can satisfy the request');
  });

  it('tells the planner an attached artwork is already on the device and how to place it', () => {
    const context = { mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: [] } as const;
    const attached = prepareGeneralImageModelContract(makeRequest(context, { goal: 'Replace the corner badge with the attached artwork.' }));
    expect(attached.instructions).toContain('{asset:"logo"}');
    expect(attached.instructions).toContain('do not ask for the artwork');
    expect(prepareGeneralImageModelContract(makeRequest(context)).instructions).not.toContain('do not ask for the artwork');
    expect(prepareGeneralImageModelContract(makeRequest({ mode: 'plan', scene, refusedRungs: [] })).instructions).not.toContain('{asset:"logo"}');
    expect(prepareGeneralImageModelContract(makeRequest({ mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: ['source:asset'] })).instructions)
      .not.toContain('{asset:"logo"}');
  });

  it('offers generation for missing pixels only when the service is available and preserves local advice', () => {
    const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { imageServicesAllowed: true });
    const offered = prepareGeneralImageModelContract(request);
    expect(offered.instructions).toContain('photographic pixels that the input does not contain');
    expect(offered.instructions).toContain('use the deterministic on-device operation first');
    expect(offered.instructions).toContain('frame-extension');
    expect(prepareGeneralImageModelContract({ ...request, imageServicesAllowed: false }).instructions)
      .not.toContain('Choose a generative Source');
    expect(prepareGeneralImageModelContract({ ...request, layerProgram: { mode: 'plan', scene, refusedRungs: ['source:generative'] } }).instructions)
      .not.toContain('Choose a generative Source');
  });

  it('admits the planner’s batched grounding review only with shared overlay evidence and bounded picks', () => {
    const context: GeneralImageLayerProgramContext = {
      mode: 'review', scene, refusedRungs: [],
      review: {
        instructions: 'Identify the badges in the source.',
        allowedLayerIds: ['badge-a', 'badge-b'],
        groundingQuestions: [
          { queryId: 'question-a', layerId: 'badge-a', noun: 'old badge', candidates: [
            { pick: 2, label: 'Left badge', box: scene.parts[0]!.box },
            { pick: 3, label: 'Right badge', box: scene.parts[2]!.box },
          ] },
          { queryId: 'question-b', layerId: 'badge-b', noun: 'badge with blue lettering', candidates: [
            { pick: 3, label: 'Right badge', box: scene.parts[2]!.box },
            { pick: 4, label: 'Upper badge', box: scene.parts[0]!.box },
          ] },
        ],
      },
    };
    const base = makeRequest(context);
    const overlay = { ...base.previews[0]!, assetId: GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID };
    const request = { ...base, previews: [overlay] };
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, previews: [] })).toBeNull();
    const prepared = prepareGeneralImageModelContract(request);
    expect(prepared.instructions).toContain('selectedPick');
    expect(projectAgyRequest(request).imageCount).toBe(1);
    const answer = (selectedPick: number | null) => ({
      proposal: {
        kind: 'layer-program-review', findings: [], summary: 'Grounding reviewed.',
        groundingPicks: [{ queryId: 'question-a', selectedPick }, { queryId: 'question-b', selectedPick: null }],
      },
    });
    expect(validateGeneralImageModelProposal(answer(2), request)).toMatchObject({
      groundingPicks: [{ queryId: 'question-a', selectedPick: 2 }, { queryId: 'question-b', selectedPick: null }],
    });
    expect(() => validateGeneralImageModelProposal(answer(4), request)).toThrow();
  });

  it('omits previews when shareEvidence is false', () => {
    const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { shareEvidence: false });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.previews).toHaveLength(0);
  });

  it('admits valid LayerProgram plan/repair/point/diff proposals and refuses disallowed generative sources', () => {
    const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { imageServicesAllowed: false });
    const validPlan = {
      proposal: {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove the corner badge cleanly.',
      },
    };
    const admitted = validateGeneralImageModelProposal(validPlan, req);
    expect(admitted.kind).toBe('layer-program-plan');

    const disallowedGen = {
      proposal: {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Replace badge generatively.', layerId: 'l-gen' }],
        queries: [],
        pre: [{ id: 'l-gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'Clean white corner', refs: [] } }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Generative fill.',
      },
    };
    expect(() => validateGeneralImageModelProposal(disallowedGen, req)).toThrow();
    expect(validateGeneralImageModelProposal(disallowedGen, { ...req, imageServicesAllowed: true }).kind).toBe('layer-program-plan');
  });

  it('includes scene-numbered-parts guidance and admits layer-program-diff under the 48 KiB schema budget when startingProgram is provided', () => {
    const startingProgram = {
      programId: 'lp-starting',
      sourceSha256: 'a'.repeat(64),
      intent: [{ id: 'int-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch' as const, where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      attempts: [],
      steerEpoch: 0,
    };
    const req = makeRequest({
      mode: 'plan',
      scene,
      refusedRungs: [],
      startingProgram,
      startingProgramInfo: {
        templateId: 'mem-badge-cleanup',
        name: 'Badge Cleanup',
        summary: 'Remove corner badge cleanly.',
        matchScore: 0.72,
        matchedRoles: ['subject', 'backdrop', 'corner-marks'],
      },
    }, {
      previews: [
        renderGeneralImagePreviewFromBytes(
          1000,
          800,
          new Uint8Array(1000 * 800 * 4).fill(240),
          'source',
          'source',
          GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
        ),
        renderGeneralImagePreviewFromBytes(
          1000,
          800,
          new Uint8Array(1000 * 800 * 4).fill(230),
          'scene-numbered-parts',
          'source',
          GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
        ),
      ],
    });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.instructions).toContain('scene-numbered-parts');
    expect(prepared.instructions).toContain('startingProgram');
    expect(prepared.instructions).toContain('use the diff to remove its layers and supply replacements');
    const projected = projectAgyRequest(req);
    expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);

    const diffProposal = {
      proposal: {
        kind: 'layer-program-diff',
        intent: [{ id: 'int-2', say: 'Brighten the locker.', layerId: 'l-exp' }],
        queries: [],
        removeLayerIds: [],
        upsertPre: [
          { id: 'l-exp', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 }, opacity: 1 } },
        ],
        reframe: null,
        keepReframe: true,
        upsertPost: [],
        summary: 'Keep badge cleanup from memory and brighten the locker.',
      },
    };
    const admitted = validateGeneralImageModelProposal(diffProposal, req);
    expect(admitted.kind).toBe('layer-program-diff');
  });

  it('instructs diff-mode follow-up turns to ground structural-line protection queries', () => {
    const req = makeRequest({
      mode: 'diff',
      scene,
      refusedRungs: [],
      currentProgram: {
        programId: 'lp-diff-lines',
        sourceSha256: 'a'.repeat(64),
        steerEpoch: 0,
        intent: [{ id: 'i1', say: 'Fix the scratch.', layerId: 'fix-scratch' }],
        queries: [{ id: 'scratch-mark', query: { kind: 'mark-stroke', near: { left: 4960, top: 420, right: 5720, bottom: 640 } } }],
        pre: [{ id: 'fix-scratch', kind: 'patch', where: { part: 'scratch-mark' }, source: { inpaint: 'donor' }, detail: 'none' }],
        reframe: null,
        post: [],
        attempts: [],
      },
      steer: { direction: 'Too far, back off. Keep the door frame lines.', steerEpoch: 1 },
    });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.instructions).toContain('door frame lines');
    expect(prepared.instructions).toContain('protect');
  });

  it('guides the planner to use fit:mark and box when placing an attached mark on a larger surface', () => {
    const req = makeRequest({
      mode: 'plan',
      scene: { ...scene, logoReference: true },
      refusedRungs: [],
    }, { goal: 'Add the attached badge above the vents.' });
    const prepared = prepareGeneralImageModelContract(req);
    expect(prepared.instructions).toContain('fit:"mark"');
    expect(prepared.instructions).toContain('box');
    expect(prepared.instructions).toContain('fit:"contain"');
  });

  it('names the failing field when a layer-program-repair proposal fails parsing', () => {
    const req = makeRequest({
      mode: 'repair',
      scene,
      refusedRungs: [],
      currentProgram: {
        programId: 'lp-repair-diag',
        sourceSha256: 'a'.repeat(64),
        steerEpoch: 0,
        intent: [{ id: 'i1', say: 'Brighten.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 } } }],
        reframe: null,
        post: [],
        attempts: [],
      },
      repair: {
        targetLayerId: 'l-1',
        doubt: { layerId: 'l-1', primitive: 'edit-effect', about: 'what', box: null, from: 'review', gating: true, note: 'Too bright.' },
        triedRungs: [],
        frozenLayerIds: [],
        replayLayerIds: [],
      },
    });
    const outOfRange = {
      proposal: {
        kind: 'layer-program-repair',
        targetLayerId: 'l-1',
        queries: [],
        replacementLayers: [
          { id: 'l-1', kind: 'adjust', where: { pick: 1 }, protect: null, node: { type: 'exposure', params: { exposure: 12, blackLevel: null }, opacity: null } },
        ],
        reframe: null,
        summary: 'Reduce exposure.',
      },
    };
    let caught: unknown = null;
    try { validateGeneralImageModelProposal(outOfRange, req); } catch (error) { caught = error; }
    expect(caught).toMatchObject({
      reason: 'invalid-proposal',
      detail: 'layer-program-repair proposal does not parse (replacementLayers[0].node.params.exposure out of range -8..8)',
    });
  });

  it('does not tell the planner the person attached artwork when only machine-made references are present', () => {
    for (const machineId of ['collection-reference', 'edit_result', 'REPAIR', 'REPAIR_PARENT']) {
      const req = makeRequest({ mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: [] }, {
        assets: [
          { id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 },
          { id: machineId, role: 'reference', name: 'Reference', width: 1000, height: 800 },
        ],
      });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).not.toContain('The person attached the artwork');
    }
  });
});
