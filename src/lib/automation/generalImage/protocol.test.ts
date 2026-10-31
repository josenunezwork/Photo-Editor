import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAssets, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageProposalForRole, parseGeneralImageRegionRequest, parseGeneralImageServiceResult } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!, id: 'source', role: 'source', name: 'Photo' };

describe('general image protocol', () => {
  it('accepts a bounded experiment and rejects host authority or hidden fields', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', program: 'def edit(images, context): return images', assets: [source] };
    expect(parseGeneralImageExperimentRequest(request)).not.toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...request, path: '/Users/private' })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this', shell: true })).toBeNull();
    const hostile = Object.defineProperty({}, 'kind', { get() { throw new Error('must not execute'); }, enumerable: true });
    expect(parseGeneralImageProposal(hostile)).toBeNull();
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
    expect(parseGeneralImageExperimentOutcome({ kind: 'candidate', pixels: source, report: { ...report, measurements: { x: Infinity } } })).toBeNull();
    expect(parseGeneralImageExperimentOutcome({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: 0, detail: 'leak' } })).toBeNull();
  });
  it('rejects evidence reports without sharing and critic journals with any author history', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', role: 'planner' as const, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [{ sequence: 1, report: { summary: 'Local detail.', measurements: {} } }], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    expect(parseGeneralImageModelRequest(request)).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, shareEvidence: true, role: 'critic', journal: [{ sequence: 1, stage: 'experiment', summary: 'author text' }], observations: [] })).toBeNull();
  });
  it('retains a full prior program only for the planner projection', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', role: 'planner' as const, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: 'x'.repeat(32768), shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    expect(parseGeneralImageModelRequest(request)?.previousProgram).toHaveLength(32768);
    expect(parseGeneralImageModelRequest({ ...request, userDirections: ['x'.repeat(8064)] })?.userDirections[0]).toHaveLength(8064);
    expect(parseGeneralImageModelRequest({ ...request, userDirections: ['x'.repeat(8065)] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, role: 'critic', previousProgram: 'x' })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, previousProgram: 'x'.repeat(32769) })).toBeNull();
  });
  it('requires no more than two valid inspection rectangles', () => {
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 512, height: 1 } }, { assetId: 'candidate-1', rect: { x: 1.5, y: 0, width: 1, height: 1 } }] })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }, { assetId: 'reference', rect: { x: 2, y: 3, width: 4, height: 5 } }] })).toMatchObject({ kind: 'inspect' });
  });
  it('normalizes absent attribution and rejects status leakage or plan role confusion', () => {
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this.' })).toMatchObject({ requirementIds: [] });
    expect(parseGeneralImageProposal({ kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] })).toMatchObject({ metRequirementIds: [], unmetRequirementIds: [] });
    expect(parseGeneralImageProposalForRole({ kind: 'plan', requirements: ['Repair the badge.'], summary: 'Split the request.' }, 'critic')).toBeNull();
    expect(parseGeneralImageProposalForRole({ kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] }, 'planner')).toBeNull();
    expect(parseGeneralImageProposalForRole({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] }, 'critic')).toMatchObject({ kind: 'inspect' });
    const planner = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', role: 'planner' as const, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair' }], step: 1 };
    expect(parseGeneralImageModelRequest(planner)).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner, role: 'critic', requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], previousProgram: null })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner, version: 'general-image-v2' })).toBeNull();
  });
  it('admits only a structured critic browser measurement', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', role: 'planner' as const, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' as const }], step: 1 };
    const measurement = { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 };
    expect(parseGeneralImageModelRequest(base)?.browserMeasurement).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserMeasurement: null })?.browserMeasurement).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, browserMeasurement: measurement })).toBeNull();
    const critic = { ...base, role: 'critic' as const, requirements: [{ id: 'req-1', text: 'Repair' }], browserMeasurement: measurement };
    expect(parseGeneralImageModelRequest(critic)?.browserMeasurement).toEqual(measurement);
    expect(parseGeneralImageModelRequest({ ...critic, browserMeasurement: { ...measurement, meanAbsoluteDelta: Number.NaN } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, browserMeasurement: { ...measurement, authorText: 'do not share' } })).toBeNull();
  });
  it('keeps derived region bytes off the model path and binds operations to intent', () => {
    const geometric = { kind: 'geometric', foreground: [[0.25, 0.25]], background: [], box: null };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 3, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam2.1-hiera-small', prompt: geometric } };
    expect(parseGeneralImageRegionRequest(request)).toMatchObject({ intentEpoch: 3, operation: { kind: 'segment', modelId: 'sam2.1-hiera-small' } });
    expect(parseGeneralImageRegionRequest({ ...request, operation: { ...request.operation, alpha8Base64: 'AAAA' } })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'region', operation: request.operation, explanation: 'Find the mug.' })).toMatchObject({ kind: 'region' });
    expect(parseGeneralImageProposal({ kind: 'region', operation: { ...request.operation, alpha8Base64: 'AAAA' }, explanation: 'Find the mug.' })).toBeNull();
  });
  it('limits composition proposals to typed native recipes', () => {
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Put the title behind the hiker.', plan: { kind: 'text-behind-subject', regionId: 'hiker', text: 'ALPINE', color: '#ffffff', fontSize: 80, x: 10, y: 20, name: 'Headline' } })).toMatchObject({ kind: 'compose' });
    expect(parseGeneralImageProposal({ kind: 'compose', explanation: 'Run this.', plan: { kind: 'command', command: 'delete-layer' } })).toBeNull();
  });
});
