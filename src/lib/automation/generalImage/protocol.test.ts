import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAssets, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageProposalForRole, parseGeneralImageRegionChainRequest, parseGeneralImageRegionRequest, parseGeneralImageRegionResult, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { parseGeneralImageRegionReference, parseGeneralImageRegionResource } from './regionProtocol';
const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!, id: 'source', role: 'source', name: 'Photo' };

describe('general image protocol', () => {
  it('accepts a bounded experiment and rejects host authority or hidden fields', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, program: 'def edit(images, context): return images', assets: [source] };
    expect(parseGeneralImageExperimentRequest(request)).not.toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...request, path: '/Users/private' })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this', shell: true })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this', targetRegionId: null })).toEqual({ kind: 'experiment', program: 'x', explanation: 'Try this', requirementIds: [] });
    const unscopedEdit = parseGeneralImageProposal({ kind: 'image-edit', prompt: 'Make it warmer.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the whole image.', targetRegionId: null });
    expect(unscopedEdit).toMatchObject({ kind: 'image-edit' });
    expect(unscopedEdit).not.toHaveProperty('targetRegionId');
    const hostile = Object.defineProperty({}, 'kind', { get() { throw new Error('must not execute'); }, enumerable: true });
    expect(parseGeneralImageProposal(hostile)).toBeNull();
  });
  it('accepts only a closed image-service recipient descriptor', () => {
    const imageService = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 1500000, executionRevision: 'gemini-png-v1' };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Edit', source, mask: null, maxCostMicros: 1500000, imageService };
    expect(parseGeneralImageServiceRequest(request)?.imageService).toEqual(imageService);
    expect(parseGeneralImageServiceRequest({ ...request, imageService: { ...imageService, extra: true } })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, imageService: { ...imageService, executionRevision: '' } })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, imageService: { ...imageService, maxCostMicrosPerCall: 0 } })).toBeNull();
  });
  it('requires one unique source and a same-sized mask', () => {
    expect(parseGeneralImageAssets([source, source])).toBeNull();
    expect(parseGeneralImageAssets([{ ...source, id: 'ref', role: 'reference' }])).toBeNull();
    expect(parseGeneralImageAssets([source, { ...source, id: 'mask', role: 'mask', width: 2 }])).toBeNull();
    expect(parseGeneralImageAssets([source])).toHaveLength(1);
  });
  it('refuses malformed results and nonfinite charges', () => {
    expect(parseGeneralImageServiceResult({ pixels: source, summary: 'done', measurements: {}, chargedMicros: 3, costStatus: 'reported' })).toBeNull();
    const { width, height, rgbaBase64 } = source;
    expect(parseGeneralImageServiceResult({ pixels: { width, height, rgbaBase64 }, summary: 'done', measurements: {}, chargedMicros: Infinity, costStatus: 'reported' })).toBeNull();
  });
  it('admits only bounded closed reports, observations, and diagnostics', () => {
    const report = { summary: 'Measured the marked region.', measurements: { 'mean delta': 1.25 } };
    expect(parseGeneralImageExperimentOutcome({ kind: 'observation', report })).toEqual({ kind: 'observation', report });
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic: { stage: 'compile', code: 'syntax-error', exceptionClass: 'SyntaxError', programLine: 2 } })).toMatchObject({ kind: 'refused' });
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic: { stage: 'compile', code: 'post-edit-unmix-requires-plates', exceptionClass: null, programLine: 2 } })).toEqual({ kind: 'refused', diagnostic: { stage: 'compile', code: 'post-edit-unmix-requires-plates', exceptionClass: null, programLine: 2 } });
    expect(parseGeneralImageExperimentOutcome({ kind: 'candidate', pixels: source, report: { ...report, measurements: { x: Infinity } } })).toBeNull();
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: 0, detail: 'leak' } })).toBeNull();
  });
  it('admits the unavailable attribute code without exception text', () => {
    const diagnostic = { stage: 'execute', code: 'attribute-unavailable', exceptionClass: 'AttributeError', programLine: 2 };
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic })).toEqual({ kind: 'refused', diagnostic });
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic: { ...diagnostic, message: 'private details' } })).toBeNull();
  });
  it('rejects evidence reports without sharing and critic journals with any author history', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [{ sequence: 1, report: { summary: 'Local detail.', measurements: {} } }], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    expect(parseGeneralImageModelRequest(request)).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, shareEvidence: true, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, journal: [{ sequence: 1, stage: 'experiment', summary: 'author text' }], observations: [] })).toBeNull();
  });
  it('retains a full prior program only for the planner projection', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: 'x'.repeat(32768), shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    expect(parseGeneralImageModelRequest(request)?.previousProgram).toHaveLength(32768);
    expect(parseGeneralImageModelRequest({ ...request, userDirections: ['x'.repeat(8064)] })?.userDirections[0]).toHaveLength(8064);
    expect(parseGeneralImageModelRequest({ ...request, userDirections: ['x'.repeat(8065)] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, previousProgram: 'x' })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, previousProgram: 'x'.repeat(32769) })).toBeNull();
  });
  it('admits an explicit per-task model-call cap and bounds remaining planner calls by it', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 50_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    // Without a cap the product default (24) bounds the remaining calls, as before.
    expect(parseGeneralImageModelRequest({ ...request, remainingModelCalls: 24 })?.remainingModelCalls).toBe(24);
    expect(parseGeneralImageModelRequest({ ...request, remainingModelCalls: 25 })).toBeNull();
    expect(parseGeneralImageModelRequest(request)).not.toHaveProperty('maxModelCalls');
    // A cap of 32 admits up to 32 remaining calls and survives the parse.
    expect(parseGeneralImageModelRequest({ ...request, maxModelCalls: 32, remainingModelCalls: 32 })).toMatchObject({ maxModelCalls: 32, remainingModelCalls: 32 });
    expect(parseGeneralImageModelRequest({ ...request, maxModelCalls: 32, remainingModelCalls: 33 })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, maxModelCalls: 48, remainingModelCalls: 48 })?.remainingModelCalls).toBe(48);
    for (const maxModelCalls of [7, 49, 24.5, '32', null]) expect(parseGeneralImageModelRequest({ ...request, maxModelCalls })).toBeNull();
    // Planner capacity reports more than 24 global calls only under a matching cap.
    const capacity = { remainingGlobalCalls: 30, remainingBudgetMicros: 50_000_000, plannerRoute: 'routine', plannerCeilingMicros: 1_000_000, remainingPlannerCalls: 30, criticCeilingMicros: 1_000_000, remainingCriticCallsAfterPlanner: 29, expertCriticCeilingMicros: 1_000_000, remainingExpertCriticCallsAfterPlanner: 29 };
    expect(parseGeneralImageModelRequest({ ...request, maxModelCalls: 32, remainingModelCalls: 30, modelCallCapacity: capacity })?.modelCallCapacity?.remainingGlobalCalls).toBe(30);
    expect(parseGeneralImageModelRequest({ ...request, remainingModelCalls: 30, modelCallCapacity: capacity })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, modelCallCapacity: capacity })).toBeNull();
  });
  it('admits the remaining-time signal only as bounded planner integers', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    expect(parseGeneralImageModelRequest({ ...request, remainingTaskMs: 412_000, cycleEstimateMs: 240_000 })).toMatchObject({ remainingTaskMs: 412_000, cycleEstimateMs: 240_000 });
    expect(parseGeneralImageModelRequest({ ...request, remainingTaskMs: 0 })).toMatchObject({ remainingTaskMs: 0 });
    expect(parseGeneralImageModelRequest(request)).not.toHaveProperty('remainingTaskMs');
    for (const value of [-1, 1.5, '1000', null, 1_200_001]) {
      expect(parseGeneralImageModelRequest({ ...request, remainingTaskMs: value })).toBeNull();
      expect(parseGeneralImageModelRequest({ ...request, cycleEstimateMs: value })).toBeNull();
    }
    const critic = { ...request, role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false, previousProgram: null, requirements: [{ id: 'req-1', text: 'Repair' }] };
    expect(parseGeneralImageModelRequest(critic)).not.toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, remainingTaskMs: 1000 })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, cycleEstimateMs: 1000 })).toBeNull();
  });
  it('requires no more than two valid inspection rectangles for critic and allows up to four for planner', () => {
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 512, height: 1 } }, { assetId: 'candidate-1', rect: { x: 1.5, y: 0, width: 1, height: 1 } }] })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }, { assetId: 'reference', rect: { x: 2, y: 3, width: 4, height: 5 } }] })).toMatchObject({ kind: 'inspect' });
    const fourViews = Array.from({ length: 4 }, (_, index) => ({ assetId: 'source', rect: { x: index, y: 0, width: 1, height: 1 } }));
    expect(parseGeneralImageProposalForRole({ kind: 'inspect', views: fourViews }, 'planner')).toMatchObject({ kind: 'inspect', views: fourViews });
    expect(parseGeneralImageProposalForRole({ kind: 'inspect', views: fourViews }, 'critic')).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [...fourViews, { assetId: 'source', rect: { x: 4, y: 0, width: 1, height: 1 } }] })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 256, height: 256 }, zoom: 2 }] })).toEqual({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 256, height: 256 }, zoom: 2 }] });
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 257, height: 10 }, zoom: 2 }] })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 3 }] })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 }] })).toEqual({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 10, height: 10 } }] });
  });
  it('normalizes absent attribution and rejects status leakage or plan role confusion', () => {
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this.' })).toMatchObject({ requirementIds: [] });
    expect(parseGeneralImageProposal({ kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] })).toMatchObject({ metRequirementIds: [], unmetRequirementIds: [] });
    expect(parseGeneralImageProposalForRole({ kind: 'plan', requirements: ['Repair the badge.'], summary: 'Split the request.' }, 'critic')).toBeNull();
    expect(parseGeneralImageProposalForRole({ kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] }, 'planner')).toBeNull();
    expect(parseGeneralImageProposalForRole({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] }, 'critic')).toMatchObject({ kind: 'inspect' });
    const planner = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair' }], step: 1 };
    expect(parseGeneralImageModelRequest(planner)).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], previousProgram: null })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner, version: 'general-image-v2' })).toBeNull();
  });
  it('admits only a structured critic browser measurement', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const measurement = { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 };
    expect(parseGeneralImageModelRequest(base)?.browserMeasurement).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserMeasurement: null })?.browserMeasurement).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserMeasurement: measurement })).toBeNull();
    const critic = { ...base, role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false, requirements: [{ id: 'req-1', text: 'Repair' }], browserMeasurement: measurement };
    expect(parseGeneralImageModelRequest(critic)?.browserMeasurement).toEqual(measurement);
    expect(parseGeneralImageModelRequest({ ...critic, methods: [] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, loadedMethod: null })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, browserMeasurement: { ...measurement, meanAbsoluteDelta: Number.NaN } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, browserMeasurement: { ...measurement, authorText: 'do not share' } })).toBeNull();
    const verifiedFacts = { dimensionsMatchSource: true, sourceWidth: 1, sourceHeight: 1, candidateWidth: 1, candidateHeight: 1, totalPixels: 1, changedPixels: 1, sourceAlphaPreserved: true, alphaMismatchPixels: 0, maxAlphaDelta: 0, permissionMaskPresent: false, outsidePermissionPreserved: null, outsidePermissionMismatchPixels: null, maxOutsidePermissionDelta: null };
    expect(parseGeneralImageModelRequest({ ...critic, verifiedFacts })?.verifiedFacts).toEqual(verifiedFacts);
    expect(parseGeneralImageModelRequest({ ...base, verifiedFacts })?.verifiedFacts).toEqual(verifiedFacts);
    const detailFacts = { ...verifiedFacts, detailTilesMeasured: 1, detailRetainedPercent: 40, detailLossTiles: 1 };
    expect(parseGeneralImageModelRequest({ ...critic, verifiedFacts: detailFacts })?.verifiedFacts).toEqual(detailFacts);
    for (const partial of [{ ...verifiedFacts, detailTilesMeasured: 1 }, { ...detailFacts, detailRetainedPercent: 101 }, { ...detailFacts, detailLossTiles: 2 }, { ...detailFacts, detailTilesMeasured: 0, detailLossTiles: 0 }]) expect(parseGeneralImageModelRequest({ ...critic, verifiedFacts: partial })).not.toHaveProperty('verifiedFacts');
    // Facts are advisory: unshared, malformed, or asset-inconsistent facts are dropped and never refuse the turn.
    for (const dropped of [{ ...base, shareEvidence: false, verifiedFacts }, { ...critic, verifiedFacts: { ...verifiedFacts, sourceAlphaPreserved: false } }, { ...critic, verifiedFacts: { ...verifiedFacts, sourceWidth: 2, totalPixels: 2, dimensionsMatchSource: false } }, { ...critic, verifiedFacts: { ...verifiedFacts, permissionMaskPresent: true, outsidePermissionPreserved: true, outsidePermissionMismatchPixels: 0, maxOutsidePermissionDelta: 0 } }, { ...critic, verifiedFacts: { authorText: 'x' } }]) {
      const parsed = parseGeneralImageModelRequest(dropped);
      expect(parsed).not.toBeNull();
      expect(parsed).not.toHaveProperty('verifiedFacts');
    }
  });
  it('accepts region evidence only for a shared critic and matching task region', () => {
    const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: ['original'], overlayPreviewId: null, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null };
    const evidence = { regionId: region.id, sourceSha256: region.sourceSha256, candidateSha256: 'c'.repeat(64), maskSha256: region.maskSha256, protectionMaskSha256: null, insidePixels: 1, changedInsidePixels: 1, maxOutsideRegionDelta: 0, meanInsideLumaDelta: 10 };
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair' }], step: 1, regions: [region], browserRegionMeasurement: evidence };
    expect(parseGeneralImageModelRequest(base)?.browserRegionMeasurement).toEqual(evidence);
    expect(parseGeneralImageModelRequest({ ...base, planAllowed: true })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, regions: [] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, maskSha256: 'd'.repeat(64) } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, authorText: 'private' } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, meanInsideLumaDelta: NaN } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, insidePixels: 2 } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, changedInsidePixels: 2 } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, maxOutsideRegionDelta: 1 } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, meanInsideLumaDelta: 256 } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, insidePixels: 0, changedInsidePixels: 0, meanInsideLumaDelta: null } })).not.toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserRegionMeasurement: { ...evidence, insidePixels: 0, changedInsidePixels: 0, meanInsideLumaDelta: 0 } })).toBeNull();

    expect(parseGeneralImageModelRequest({ ...base, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: false, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }] })).toBeNull();
  });
  it('keeps derived region bytes off the model path and binds operations to intent', () => {
    const geometric = { kind: 'geometric', foreground: [[0.25, 0.25]], background: [], box: null };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 3, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: geometric } };
    expect(parseGeneralImageRegionRequest(request)).toMatchObject({ intentEpoch: 3, operation: { kind: 'segment', modelId: 'sam3.1-multiplex' } });
    expect(parseGeneralImageRegionRequest({ ...request, operation: { ...request.operation, alpha8Base64: 'AAAA' } })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'region', operation: request.operation, explanation: 'Find the mug.' })).toMatchObject({ kind: 'region' });
    expect(parseGeneralImageProposal({ kind: 'region', operation: { ...request.operation, alpha8Base64: 'AAAA' }, explanation: 'Find the mug.' })).toBeNull();
  });
  it('rejects reference pixels at the region-chain protocol boundary', () => {
    const reference = { ...source, id: 'reference-1', name: 'Reference', role: 'reference' };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 3, assets: [source] };
    expect(parseGeneralImageRegionChainRequest(request)).toEqual(request);
    const assets = [source, reference];
    expect(parseGeneralImageAssets(assets)).toEqual(assets);
    expect(parseGeneralImageRegionChainRequest({ ...request, assets })).toBeNull();
  });
  it('limits composition proposals to typed native recipes', () => {
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Put the title behind the hiker.', plan: { kind: 'text-behind-subject', regionId: 'hiker', text: 'ALPINE', color: '#ffffff', fontSize: 80, x: 10, y: 20, name: 'Headline' } })).toMatchObject({ kind: 'compose' });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Add local contrast.', plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: -0.2 }, name: 'Subject tone' } })).toMatchObject({ plan: { adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: -0.2 } } });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Soften the edge.', plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'gaussian-blur', values: { stdDevX: 12, stdDevY: 4 }, name: 'Soft edge' } })).toMatchObject({ plan: { adjustment: 'gaussian-blur' } });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Tint the garment.', plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'hue-saturation', values: { hue: [0, 0, 0, 0, 0, 0, 0], saturation: [0, 0, 0, 0, 0, 0, 0], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0.2 }, name: 'Garment color' } })).toMatchObject({ plan: { adjustment: 'hue-saturation' } });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Escape the recipe.', plan: { kind: 'masked-adjustment', regionId: { toString: () => 'subject' }, adjustment: 'brightness-contrast', values: { brightness: 0, contrast: 0 }, name: 'No coercion' } })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Use made-up values.', plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'gaussian-blur', values: { radius: 7 }, name: 'Bad blur' } })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Overflow contrast.', plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'brightness-contrast', values: { brightness: 0, contrast: 1.01 }, name: 'Bad contrast' } })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Run this.', plan: { kind: 'command', command: 'delete-layer' } })).toBeNull();
  });
  it('keeps derived provenance distinct from model confidence and bounds region resources', () => {
    const alpha = btoa(String.fromCharCode(255));
    const base = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: ['source-region'], overlayPreviewId: null };
    const derived = { ...base, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, alpha8Base64: alpha };
    const model = { ...base, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), score: 0.9, scoreKind: 'predicted-iou', alpha8Base64: alpha };
    expect(parseGeneralImageRegionResource(derived)?.provenance).toBe('derived');
    expect(parseGeneralImageRegionResource({ ...derived, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), score: 0.9, scoreKind: 'predicted-iou' })).toBeNull();
    expect(parseGeneralImageRegionResource(model)).toMatchObject({ modelId: 'sam3.1-multiplex', scoreKind: 'predicted-iou' });
    // ADR 0098: a record naming the removed SAM 2.1 model stays readable; dispatch, not parsing, refuses it.
    const removedModel = { ...model, modelId: 'sam2.1-hiera-small', checkpointSha256: '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38' };
    expect(parseGeneralImageRegionResource(removedModel)).toMatchObject({ modelId: 'sam2.1-hiera-small', provenance: 'model' });
    const { alpha8Base64: _mask, ...removedReference } = removedModel;
    expect(parseGeneralImageRegionReference(removedReference)).toMatchObject({ modelId: 'sam2.1-hiera-small' });
    expect(parseGeneralImageRegionResource({ ...model, unexpected: true })).toBeNull();
    expect(parseGeneralImageRegionResource({ ...model, sourceSha256: 'not-a-sha' })).toBeNull();
    expect(parseGeneralImageRegionResource({ ...model, maskSha256: 'not-a-sha' })).toBeNull();
    expect(parseGeneralImageRegionResource({ ...model, alpha8Base64: 'AAAA' })).toBeNull();
    expect(parseGeneralImageRegionResource({ region: model, alpha8Base64: alpha })).toBeNull();
  });
  it('admits only exact selected-version structural learning for planners and rejects local text', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const method = { methodId: 'method', version: 1, contentDigest: 'b'.repeat(64), name: 'Technique', purpose: 'Repair', appliesWhen: 'A photo needs repair', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' };
    const learning = { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here', reason: 'critic-rejected', reviewBasis: 'expert', conditions: { artifactKind: 'python', referenceCount: 0, targetMode: 'whole-image', protectedArea: false } };
    expect(parseGeneralImageModelRequest({ ...base, methods: [method], methodLearning: [learning] })?.methodLearning).toEqual([learning]);
    expect(parseGeneralImageModelRequest({ ...base, methods: [method], methodLearning: [{ ...learning, summary: 'private' }] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, methods: [method], methodLearning: [{ ...learning, contentDigest: 'c'.repeat(64) }] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, methodLearning: [learning] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, methodLearning: [] })).toBeNull();
    expect(parseGeneralImageModelRequest(base)).not.toBeNull();
  });
  it('accepts per-prompt score semantics and refuses duplicate or malformed modes', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const capability = { modelId: 'sam3.1-multiplex', checkpointSha256: 'd'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] };
    expect(parseGeneralImageModelRequest({ ...base, regionCapabilities: [capability] })?.regionCapabilities?.[0]?.scoreModes).toHaveLength(2);
    expect(parseGeneralImageModelRequest({ ...base, regionCapabilities: [{ ...capability, scoreModes: [capability.scoreModes[0], capability.scoreModes[0]] }] })).toBeNull();
  });
  it('permits only share-gated local region previews bound to metadata', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: 'region-1' };
    const preview = { assetId: 'region-1', role: 'region' as const, dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 };
    expect(parseGeneralImageModelRequest({ ...base, regions: [region], previews: [preview] })?.previews).toHaveLength(1);
    expect(parseGeneralImageModelRequest({ ...base, regions: [region], previews: [{ ...preview, assetId: 'orphan' }] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, shareEvidence: false, regions: [region], previews: [] })).toBeNull();
  });
  it('keeps region transport source-bound and leaves overlay rendering local', () => {
    const alpha = btoa(String.fromCharCode(255));
    const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: 'source' };
    expect(parseGeneralImageRegionResult({ regions: [{ ...region, alpha8Base64: alpha }], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })).toMatchObject({ regions: [{ id: 'region-1' }] });
    expect(parseGeneralImageRegionResult({ regions: [{ ...region, alpha8Base64: alpha }], outcome: { kind: 'instances', matchedCount: 3, returnedCount: 1, hasMore: false } })).toBeNull();
  });
  it('treats a text no-match as a valid result while retaining truncation facts', () => {
    expect(parseGeneralImageRegionResult({ regions: [], outcome: { kind: 'instances', matchedCount: 0, returnedCount: 0, hasMore: false } })).toEqual({ regions: [], outcome: { kind: 'instances', matchedCount: 0, returnedCount: 0, hasMore: false } });
    expect(parseGeneralImageRegionResult({ regions: [], outcome: { kind: 'instances', matchedCount: 7, returnedCount: 0, hasMore: true } })).toEqual({ regions: [], outcome: { kind: 'instances', matchedCount: 7, returnedCount: 0, hasMore: true } });
  });
  it('keeps inverse and occluder regions raw so later dispatch can apply protection', () => {
    const inverse = { kind: 'derive', operation: 'invert', regionIds: ['subject'] };
    expect(parseGeneralImageProposal({ kind: 'region', operation: inverse, explanation: 'Use the background around the protected subject.' })).toMatchObject({ kind: 'region', operation: inverse });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Keep the hiker in front of the title.', plan: { kind: 'text-behind-subject', regionId: 'subject', text: 'ALPINE', color: '#ffffff', fontSize: 80, x: 0, y: 0, name: 'Headline' } })).toMatchObject({ kind: 'compose' });
  });
  it('admits explicit quality and crop-only scope only for a masked edit', () => {
    const pixels = encodeGeneralImagePixels(2, 1, new Uint8Array(8).fill(255))!;
    const source = { ...pixels, id: 'source', role: 'source', name: 'Photo' };
    const mask = { ...pixels, id: 'mask', role: 'mask', name: 'Mask' };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Edit', source, mask, maxCostMicros: 60_000 };
    expect(parseGeneralImageServiceRequest({ ...request, cropOnly: true, quality: 'low' })).toMatchObject({ cropOnly: true, quality: 'low' });
    for (const patchKind of ['remove', 'clean-plate', 'composite-relight', 'surgical-repair', 'add-integrate', 'outpaint-frame', 'paste-harmonize'] as const) {
      expect(parseGeneralImageServiceRequest({ ...request, cropOnly: true, quality: 'low', patchKind })).toMatchObject({ cropOnly: true, quality: 'low', patchKind });
    }
    for (const invalid of [{ quality: 'auto' }, { quality: 'medium' }, { cropOnly: false }, { quality: 'high', mask: null },
      { cropOnly: true, mask: null }, { cropOnly: true, approvedReferenceDigests: [] }, { patchKind: 'unknown' }, { patchKind: 123 }]) {
      expect(parseGeneralImageServiceRequest({ ...request, ...invalid })).toBeNull();
    }
    // softZone is admitted only on crop-only remove or clean-plate requests with a mask, on the source grid.
    const softZone = encodeGeneralImagePixels(2, 1, new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]))!;
    const wrongSizeSoftZone = encodeGeneralImagePixels(1, 1, new Uint8Array([255, 0, 0, 255]))!;
    expect(parseGeneralImageServiceRequest({ ...request, cropOnly: true, patchKind: 'remove', softZone })).toMatchObject({ softZone });
    expect(parseGeneralImageServiceRequest({ ...request, cropOnly: true, patchKind: 'clean-plate', softZone })).toMatchObject({ softZone });
    for (const invalid of [{ patchKind: 'remove', softZone }, { cropOnly: true, softZone }, { cropOnly: true, patchKind: 'surgical-repair', softZone },
      { cropOnly: true, patchKind: 'remove', mask: null, softZone }, { cropOnly: true, patchKind: 'remove', softZone: wrongSizeSoftZone },
      { cropOnly: true, patchKind: 'remove', softZone: { width: 2, height: 1, rgbaBase64: 'x' } }]) {
      expect(parseGeneralImageServiceRequest({ ...request, ...invalid })).toBeNull();
    }
    // surgicalCheckpoint is admitted only on crop-only surgical-repair requests with matching dimensions.
    const checkpoint = encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))!;
    const wrongSizeCheckpoint = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))!;
    expect(parseGeneralImageServiceRequest({
      ...request, cropOnly: true, quality: 'low', patchKind: 'surgical-repair', surgicalCheckpoint: checkpoint,
    })).toMatchObject({ cropOnly: true, quality: 'low', patchKind: 'surgical-repair', surgicalCheckpoint: checkpoint });
    for (const invalid of [
      { surgicalCheckpoint: checkpoint },
      { cropOnly: true, surgicalCheckpoint: checkpoint },
      { cropOnly: true, patchKind: 'remove', surgicalCheckpoint: checkpoint },
      { cropOnly: true, patchKind: 'surgical-repair', mask: null, surgicalCheckpoint: checkpoint },
      { cropOnly: true, patchKind: 'surgical-repair', surgicalCheckpoint: wrongSizeCheckpoint },
    ]) {
      expect(parseGeneralImageServiceRequest({ ...request, ...invalid })).toBeNull();
    }
    // samePhotoReference is admitted on masked requests (including cropOnly: true) when bounded to <=256px inside source.
    const samePhotoAsset = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 255]))!, id: 'same-ref', role: 'reference' as const, name: 'Donor' };
    const samePhotoReference = {
      rect: { x: 0, y: 0, width: 1, height: 1 },
      asset: samePhotoAsset,
      sourcePixelSha256: 'a'.repeat(64),
      pixelSha256: 'b'.repeat(64),
    };
    expect(parseGeneralImageServiceRequest({ ...request, cropOnly: true, quality: 'low', patchKind: 'remove', samePhotoReference }))
      .toMatchObject({ cropOnly: true, samePhotoReference });
    for (const invalid of [
      { mask: null, samePhotoReference },
      { cropOnly: true, samePhotoReference: { ...samePhotoReference, rect: { x: 2, y: 0, width: 1, height: 1 } } },
      { cropOnly: true, samePhotoReference: { ...samePhotoReference, sourcePixelSha256: 'bad' } },
      { cropOnly: true, samePhotoReference: { ...samePhotoReference, pixelSha256: 'bad' } },
      { samePhotoReference, approvedReference: { asset: samePhotoAsset, purpose: 'Ref', disclosed: true as const } },
    ]) {
      expect(parseGeneralImageServiceRequest({ ...request, ...invalid })).toBeNull();
    }
  });
  it('admits target rects only as one to four whole-pixel boxes inside the source', () => {
    const wide = { ...encodeGeneralImagePixels(8, 4, new Uint8Array(8 * 4 * 4).fill(255))!, id: 'source', role: 'source', name: 'Photo' };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Edit', source: wide, mask: null, maxCostMicros: 1500000 };
    const box = { x: 1, y: 0, width: 7, height: 4 };
    expect(parseGeneralImageServiceRequest(request)).not.toHaveProperty('targetRects');
    expect(parseGeneralImageServiceRequest({ ...request, targetRects: [box] })?.targetRects).toEqual([box]);
    expect(parseGeneralImageServiceRequest({ ...request, targetRects: [box, box, box, box] })?.targetRects).toHaveLength(4);
    for (const targetRects of [[], [box, box, box, box, box], [{ ...box, x: 2 }], [{ ...box, height: 5 }], [{ ...box, width: 0 }], [{ ...box, x: -1 }], [{ ...box, x: 0.5 }], [{ ...box, extra: 1 }], [{ x: 0, y: 0, width: 1 }], box, null, ['1,0,7,4']]) {
      expect(parseGeneralImageServiceRequest({ ...request, targetRects })).toBeNull();
    }
  });
  it('admits prior open findings only on a planner or critic request, at most twelve, with normalized boxes', () => {
    const planner = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner' as const, routingPolicyId: 'a'.repeat(64), routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const critic = { ...planner, role: 'critic' as const, routing: { route: 'critic' as const, reason: 'critic' as const }, planAllowed: false, requirements: [{ id: 'req-1', text: 'Repair' }] };
    const finding = { bbox: { x: 0.5, y: 0.25, width: 0.5, height: 0.75 }, severity: 'minor', category: 'matte-edge' };
    expect(parseGeneralImageModelRequest({ ...critic, priorOpenFindings: [finding] })?.priorOpenFindings).toEqual([finding]);
    expect(parseGeneralImageModelRequest({ ...critic, priorOpenFindings: Array(12).fill(finding) })?.priorOpenFindings).toHaveLength(12);
    expect(parseGeneralImageModelRequest(critic)).not.toHaveProperty('priorOpenFindings');
    // The open-tell ledger also reaches planner requests, under the same validation.
    expect(parseGeneralImageModelRequest({ ...planner, priorOpenFindings: [finding] })?.priorOpenFindings).toEqual([finding]);
    expect(parseGeneralImageModelRequest(planner)).not.toHaveProperty('priorOpenFindings');
    for (const priorOpenFindings of [Array(13).fill(finding), [{ ...finding, severity: 'none' }], [{ ...finding, bbox: { ...finding.bbox, x: 0.6 } }], finding]) {
      expect(parseGeneralImageModelRequest({ ...planner, priorOpenFindings })).toBeNull();
    }
    // Every other role is rejected. Each request differs from a planner or critic request that parses only by its role, so the role
    // is the one reason it fails; the base parser admits only those two roles, and the prior-findings clause repeats the restriction.
    for (const base of [planner, critic]) {
      expect(parseGeneralImageModelRequest({ ...base, priorOpenFindings: [finding] })).not.toBeNull();
      for (const role of ['selector', 'worker', 'judge', 'image', 'Planner', 'critic ', '', null, undefined]) {
        expect(parseGeneralImageModelRequest({ ...base, role, priorOpenFindings: [finding] })).toBeNull();
      }
    }
    for (const priorOpenFindings of [Array(13).fill(finding), [{ ...finding, severity: 'none' }], [{ ...finding, category: 'halo' }], [{ ...finding, bbox: { ...finding.bbox, x: 0.6 } }], [{ ...finding, bbox: { ...finding.bbox, width: 0 } }], [{ ...finding, bbox: { ...finding.bbox, y: -0.1 } }], [{ ...finding, bbox: { ...finding.bbox, x: Number.NaN } }], [{ ...finding, origin: 'introduced' }], [{ bbox: finding.bbox, severity: 'minor' }], finding, null]) {
      expect(parseGeneralImageModelRequest({ ...critic, priorOpenFindings })).toBeNull();
    }
  });
  it('parses an experiment that names region masks and refuses one that also targets a region, repeats a handle or names too many', () => {
    const base = { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Ground the product.' };
    expect(parseGeneralImageProposal({ ...base, maskRegionIds: ['region_1_1', 'region_2_1'] })).toMatchObject({ kind: 'experiment', maskRegionIds: ['region_1_1', 'region_2_1'] });
    expect(parseGeneralImageProposal(base)).not.toHaveProperty('maskRegionIds');
    // One region to edit plus four to keep is the most a step may name.
    expect(parseGeneralImageProposal({ ...base, maskRegionIds: ['a', 'b', 'c', 'd', 'e'] })).toMatchObject({ maskRegionIds: ['a', 'b', 'c', 'd', 'e'] });
    expect(parseGeneralImageProposal({ ...base, input: 'repair-integration', maskRegionIds: ['region_1_1', 'region_4_1'] })).toMatchObject({ kind: 'experiment', input: 'repair-integration', maskRegionIds: ['region_1_1', 'region_4_1'] });
    for (const bad of [{ maskRegionIds: [] }, { maskRegionIds: ['a', 'a'] }, { maskRegionIds: ['a', 'b', 'c', 'd', 'e', 'f'] }, { maskRegionIds: ['a'], targetRegionId: 'a' }, { maskRegionIds: ['a'], input: 'CURRENT' }, { maskRegionIds: ['not ok'] }]) expect(parseGeneralImageProposal({ ...base, ...bad })).toBeNull();
  });

  it('admits an experiment request with region masks only inside the asset and pixel limits', () => {
    const asset = (id: string, role: 'source' | 'mask', side: number) => ({ id, name: id, role, width: side, height: side, rgbaBase64: Buffer.alloc(side * side * 4, 255).toString('base64') });
    const request = (side: number, maskRegionIds: readonly string[], extra: Record<string, unknown> = {}) => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', assets: [asset('source', 'source', side)], maskRegionIds, ...extra });
    expect(parseGeneralImageExperimentRequest(request(8, ['region_1_1', 'region_2_1']))).toMatchObject({ maskRegionIds: ['region_1_1', 'region_2_1'] });
    const smallPixels = { width: 8, height: 8, rgbaBase64: Buffer.alloc(8 * 8 * 4, 255).toString('base64') };
    const localRepairInput = { purpose: 'reviewed-local-integration', activationId: 'act-1', selectionRevision: 1, scopeDigest: 'a'.repeat(64), pixels: smallPixels, footprint: { kind: 'task-permission' }, parent: { kind: 'original' } };
    expect(parseGeneralImageExperimentRequest(request(8, ['region_1_1', 'region_4_1'], { localRepairInput }))).toMatchObject({ maskRegionIds: ['region_1_1', 'region_4_1'], localRepairInput });
    expect(parseGeneralImageExperimentRequest(request(8, ['REPAIR'], { localRepairInput }))).toBeNull();
    expect(parseGeneralImageExperimentRequest(request(8, ['REPAIR_PARENT'], { localRepairInput }))).toBeNull();
    expect(parseGeneralImageExperimentRequest(request(8, ['region_1_1'], { targetRegionId: 'region_1_1' }))).toBeNull();
    expect(parseGeneralImageExperimentRequest(request(8, ['source']))).toBeNull();
    expect(parseGeneralImageExperimentRequest(request(8, ['a', 'a']))).toBeNull();
    // A 2048 px source is half the total-pixel limit: one mask fits, two do not.
    expect(parseGeneralImageExperimentRequest(request(2048, ['region_1_1']))).not.toBeNull();
    expect(parseGeneralImageExperimentRequest(request(2048, ['region_1_1', 'region_2_1']))).toBeNull();
  });

  it('admits 1024 px previews for layerProgram review while keeping plan previews capped at 512 px', () => {
    const base = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-lp-review',
      intentEpoch: 0,
      role: 'planner' as const,
      routingPolicyId: 'a'.repeat(64),
      routing: { route: 'routine' as const, reason: 'routine' as const },
      maxModelCostMicros: 5_000_000,
      planAllowed: false,
      goal: 'Remove the corner badge.',
      assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1000, height: 1000 }],
      journal: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 8,
      remainingInspections: 0,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      requirements: [{ id: 'req-1', text: 'Remove the corner badge.', status: 'open' as const }],
      step: 1,
    };
    const scene = {
      native: { width: 1000, height: 1000 },
      working: { width: 1000, height: 1000 },
      backdrop: 'plain' as const,
      subject: { x: 100, y: 100, width: 800, height: 800 },
      tilt: null,
      corners: [],
      logoReference: false,
      upscale: false,
      parts: [],
    };
    const preview1000 = {
      assetId: 'source',
      role: 'source' as const,
      dataUrl: 'data:image/png;base64,AA==',
      width: 1000,
      height: 1000,
    };
    const planReq = {
      ...base,
      previews: [preview1000],
      layerProgram: { mode: 'plan' as const, scene, refusedRungs: [] },
    };
    const reviewReq = {
      ...base,
      role: 'critic' as const,
      routing: { route: 'critic' as const, reason: 'critic' as const },
      requirements: base.requirements.map(({ id, text }) => ({ id, text })),
      previews: [preview1000],
      layerProgram: {
        mode: 'review' as const,
        scene,
        refusedRungs: [],
        review: {
          instructions: 'Check the corner badge removal.',
          allowedLayerIds: ['l-1'],
        },
      },
    };
    expect(parseGeneralImageModelRequest(planReq)).toBeNull();
    expect(parseGeneralImageModelRequest(reviewReq)?.previews).toHaveLength(1);
    expect(parseGeneralImageModelRequest({ ...reviewReq, role: base.role, routing: base.routing })).toBeNull();
  });
});
