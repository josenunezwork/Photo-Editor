import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TURN_GUIDANCE_HEADER, generalImageModelInputParts, prepareGeneralImageModelContract } from './modelContract';
import { projectAgyRequest } from './agyCliProtocol';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

// wave18 (2026-11-04): prompt_cache_key was sent, yet 18.8% of input tokens were cached. Conditional guidance spliced into instructions,
// per-turn metadata ahead of the previews and per-call enums in text.format moved the first difference to the start of every request.
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 800, height: 400 };
const sourcePreview = { assetId: 'source', role: 'source' as const, width: 512, height: 256, dataUrl: 'data:image/png;base64,c291cmNl' };
const repairPreview = { ...sourcePreview, assetId: 'REPAIR', role: 'candidate' as const, dataUrl: 'data:image/png;base64,cmVwYWly' };
const imageService = { provider: 'gemini' as const, model: 'image-model', executionRevision: 'gemini-image-jpeg-full-frame-v3', maxCostMicrosPerCall: 1_500_000 };
const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'cache-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Recolor the truck deep blue.', assets: [source], journal: [], previews: [sourcePreview], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the truck.', status: 'open' }], step: 2,
};
const region = (id: string): GeneralImageRegionReference => ({ id, taskId: 'cache-task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 800, height: 400, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: `${id}-overlay`, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null });
/** A later turn of the same task: every per-turn field moves, the task does not. */
const laterPlanner = (): GeneralImageModelRequest => ({
  ...planner, step: 7, feedback: 'The critic found a pale halo along the left edge of the truck.', remainingExperiments: 1, remainingInspections: 2,
  imageServicesAllowed: true, imageService, maxImageCostMicros: 3_000_000, regions: [region('truck-body')], remainingTaskMs: 300_000, cycleEstimateMs: 200_000,
  localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, sourceAssetId: 'REPAIR', parentAssetId: 'source', verdict: 'revise', summary: 'A pale strip remains.', issues: ['Pale strip beside the lamp.'] },
  previews: [sourcePreview, repairPreview],
} as GeneralImageModelRequest);

/** Shaped like the host's quality capture (see modelContract.criticCache.test.ts): one full matched pair per review. */
function critic(candidateId: string, digest: string): GeneralImageModelRequest {
  const sourceRect = { x: 0, y: 0, width: 100, height: 100 };
  const views = (['source', 'candidate'] as const).map((role, index) => ({ viewId: `quality-view-${index}`, previewIndex: index, assetId: role === 'source' ? 'source' : candidateId, role, kind: 'individual-full' as const, width: 100, height: 100, sourceRect, scale: 'native' as const, previewSha256: 'd'.repeat(64) }));
  const qualityEvidence: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'cache-task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: digest, views };
  return {
    ...planner, role: 'critic', routing: { route: 'critic', reason: 'critic' }, step: 3, assets: [{ ...source, width: 100, height: 100 }], qualityEvidence,
    previews: views.map(view => ({ assetId: view.assetId, role: view.role, width: 100, height: 100, dataUrl: `data:image/png;base64,${Buffer.from(view.assetId).toString('base64')}` })),
  } as GeneralImageModelRequest;
}
const format = (request: GeneralImageModelRequest) => JSON.stringify(prepareGeneralImageModelContract(request).schema);

describe('prompt-cache layout', () => {
  it('keeps instructions role-static and moves every conditional sentence into the last input part', () => {
    const tooled = laterPlanner();
    bindGeneralImagePythonToolContext(tooled, qualifiedGeneralImagePythonTools({ imageId: `sha256:${'e'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }), () => true);
    const first = prepareGeneralImageModelContract(planner), later = prepareGeneralImageModelContract(tooled);
    expect(later.instructions).toBe(first.instructions);
    for (const conditional of ['Defect routing:', 'An admitted image-edit is a strong, inexpensive tool', 'localRepairInput offers a useful but unaccepted', 'Little task time remains', 'Only helpers disclosed in pythonTools', 'You can create a reusable method']) {
      expect(first.instructions + later.instructions).not.toContain(conditional);
    }
    expect(later.turnGuidance.startsWith(`${GENERAL_IMAGE_TURN_GUIDANCE_HEADER} Defect routing:`)).toBe(true);
    expect(later.turnGuidance).toContain('Little task time remains');
    expect(first.turnGuidance).toContain('Do not use other packages.');
    const critics = [critic('candidate-1', '1'.repeat(64)), { ...critic('candidate-2', '2'.repeat(64)), priorOpenFindings: [{ bbox: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, severity: 'minor', category: 'matte-edge' }] } as GeneralImageModelRequest];
    const [one, two] = critics.map(request => prepareGeneralImageModelContract(request));
    expect(two!.instructions).toBe(one!.instructions);
    expect(two!.turnGuidance).toContain('Earlier reviews left these findings open');
    expect(one!.instructions).not.toContain('Localized quality evidence is negotiated');
    expect(one!.turnGuidance).toContain('Localized quality evidence is negotiated');
  });

  it('sends task-stable metadata first, the previews next, per-turn metadata and guidance last', () => {
    const first = prepareGeneralImageModelContract(planner);
    const withLedger = {
      ...laterPlanner(),
      journal: [
        { sequence: 1, stage: 'review' as const, candidateId: 'candidate-1', summary: '#1 candidate-1 [BEST #1] image-edit base=source gate=PASS crit=revise(1M)' },
        { sequence: 2, stage: 'failure' as const, summary: '#2 [REFUSED] experiment base=REPAIR(candidate-1) reason=compile:resource-limit' },
      ],
    };
    const later = prepareGeneralImageModelContract(withLedger);
    expect(later.metadata).toBe(first.metadata);
    expect(Object.keys(JSON.parse(later.metadata) as object)).toEqual(['role', 'regionCapabilities', 'experimentContract', 'taskId', 'goal', 'assets']);
    expect(JSON.parse(later.turnMetadata)).toMatchObject({ requirements: planner.requirements, step: 7, feedback: expect.stringContaining('pale halo'), journal: withLedger.journal, remainingTaskMs: 300_000, cycleEstimateMs: 200_000 });
    expect(generalImageModelInputParts(later)).toEqual([
      { text: later.metadata },
      { text: later.previews[0]!.metadata }, { image: sourcePreview.dataUrl },
      { text: later.previews[1]!.metadata }, { image: repairPreview.dataUrl },
      { text: later.turnMetadata },
      { text: later.turnGuidance },
    ]);
    // Turn 1 (planRequired with pythonTools + initial requirement) shares byte-identical stable metadata with Turn 2+ (planned requirements + flipped statuses).
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: `sha256:${'e'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const planTurn = { ...planner, step: 1, planAllowed: true, planRequired: true, requirements: [{ id: 'req-0', text: 'Initial raw goal.', status: 'open' as const }] };
    const repairTurn = { ...laterPlanner(), requirements: [{ id: 'req-1', text: 'Recolor the truck.', status: 'met' as const }, { id: 'req-2', text: 'Clean left rim.', status: 'open' as const }] };
    bindGeneralImagePythonToolContext(planTurn, toolkit, () => true);
    bindGeneralImagePythonToolContext(repairTurn, toolkit, () => true);
    const planContract = prepareGeneralImageModelContract(planTurn);
    const repairContract = prepareGeneralImageModelContract(repairTurn);
    expect(repairContract.instructions).toBe(planContract.instructions);
    expect(repairContract.metadata).toBe(planContract.metadata);
    expect(repairContract.previews[0]).toEqual(planContract.previews[0]);

    const one = prepareGeneralImageModelContract(critic('candidate-1', '1'.repeat(64))), two = prepareGeneralImageModelContract(critic('candidate-2', '2'.repeat(64)));
    expect(two.metadata).toBe(one.metadata);
    expect(one.metadata).not.toContain('1'.repeat(64));
    expect(JSON.parse(one.turnMetadata)).toMatchObject({ qualityEvidence: { viewSetDigest: '1'.repeat(64) } });
  });

  it('keeps text.format byte-identical when the admitted inspection ids change between turns', () => {
    const before = { ...planner, regions: [region('truck-body')] } as GeneralImageModelRequest, after = { ...planner, step: 3, regions: [region('truck-body'), region('wheel')] } as GeneralImageModelRequest;
    expect(prepareGeneralImageModelContract(after).turnMetadata).toContain('wheel-overlay');
    expect(format(after)).toBe(format(before));
    expect(format(critic('candidate-2', '2'.repeat(64)))).toBe(format(critic('candidate-1', '1'.repeat(64))));
    expect(format(critic('candidate-1', '1'.repeat(64)))).not.toContain('candidate-1');
  });

  it('keeps agy-cli leading prompt blocks identical across capability and schema changes by placing schemaLead last', () => {
    const first = projectAgyRequest(planner);
    const later = projectAgyRequest(laterPlanner());
    expect(later.systemAppend).toBe(first.systemAppend);
    expect(later.promptBlocks.slice(0, 3)).toEqual(first.promptBlocks.slice(0, 3));
    const tail = later.promptBlocks.at(-1);
    expect(tail?.type).toBe('text');
    expect((tail as { text: string }).text).toContain(later.schemaText);
  });
});
