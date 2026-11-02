import { digestGeneralImageMethodRegionPreparationSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { verifyGeneralImageCohortSelection } from './generalImageCohortSelection';
import { digestGeneralImageCohortSelectionDecision, digestGeneralImageCohortSelectionInput, digestGeneralImageCohortSelectionPolicy, digestGeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import type { GeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_METHOD_SCHEMA, GENERAL_IMAGE_METHOD_SCHEMA_V2, type GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import { generalImageTestTurn, GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { runGeneralImageMethodItem } from './generalImageMethodItemRunner';

async function fixture(canary = true, prepared = false) {
  const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([30, 40, 50, 1]))!, id: 'source', name: 'photo', role: 'source' as const };
  const definition: GeneralImageMethodDefinition = { schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
  if (prepared) {
    Object.assign(definition, { schema: 'general-image-method-v3', regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } });
  }
  const invocation = { parameters: [], referenceBindings: [] };
  const item = { itemId: 'item-1', sourcePixelDigest: await digestGeneralImagePixels(source), width: 1, height: 1, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const manifest = { cohortId: 'cohort-1', items: canary ? [item] : [{ ...item, itemId: 'other', sourcePixelDigest: await sha256Bytes(new Uint8Array([31, 40, 50, 1])), invocation: { parameters: [], referenceBindings: [] } }, item], method: { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'sol', route: 'repair' as const } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 5000000, imageMicros: 0, totalMicros: 5000000 } };
  const manifestDigest = await digestGeneralImageCohortManifest(manifest);
  const receipt = { cohortId: 'cohort-1', manifestDigest, admissionId: 'admission-1' };
  const worker: GeneralImageCohortWorkerPort = { status: vi.fn(), admitCohort: vi.fn(), admitItem: vi.fn().mockResolvedValue({ ...receipt, itemId: item.itemId, taskId: 'task-1', sourcePixelDigest: item.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, invocationDigest: item.invocationDigest, visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(manifest.visualRequirements), budgets: manifest.budgets }), continueCohort: vi.fn(), stopCohort: vi.fn(), experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels: encodeGeneralImagePixels(1, 1, new Uint8Array([90, 40, 50, 1]))!, report: { summary: 'Tint', measurements: {} } }), imageEdit: vi.fn(), cancel: vi.fn(), propose: vi.fn().mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Tint visible.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] })) };
  const controller = new AbortController();
  const input = { manifest, manifestDigest, receipt, item, taskId: 'task-1', source, signal: controller.signal, budget: { reserve: vi.fn().mockResolvedValue({ dispatched: vi.fn(), releaseNotSent: vi.fn() }) }, preview: async (pixels: GeneralImagePixels, assetId: string, role: 'source' | 'reference' | 'candidate' | 'region') => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) };
  return { worker, input, controller };
}
async function configurePreparation(f: Awaited<ReturnType<typeof fixture>>) {
  const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
  vi.mocked(f.worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', provider: 'openai', model: 'planner', runtime: 'ready', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, methodRegionPreparation: { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [model] } });
  f.worker.prepareMethodRegion = vi.fn(async request => {
    const invocation = { ...request.invocation, targetRegionId: 'prepared-support' };
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(request.source)!);
    const mask = new Uint8Array([0, 0, 0, 255]);
    const result: GeneralImageMethodRegionPreparationResult = { invocation, receipt: { schema: 'general-image-method-region-preparation-v2', proofRevision: 'sam-support-reuse-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'preparation-1', registryId: 'registry-1', supportKey: await digestGeneralImageMethodRegionPreparationSupportKey(request, 'registry-1'), preparationId: 'preparation-1', taskId: request.taskId, intentEpoch: 0, methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(invocation), sourceDigest: await digestGeneralImagePixels(request.source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(mask), model, targetRegionId: 'prepared-support', completedOperations: 1 }, region: { id: 'prepared-support', taskId: request.taskId, intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255])), width: 1, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 1, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(1, 1, mask)! } };
    return result;
  });
}
describe('compute-only cohort item', () => {
  it('uses verified representative identity for a non-first expert canary and refuses missing selection proof', async () => {
    const f = await fixture(false);
    const items = [{ ...f.input.manifest.items[0]!, sourcePixelDigest: 'e'.repeat(64) }, f.input.item];
    const png = encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) });
    const sheet = { version: 'general-image-cohort-contact-sheet-v1' as const, width: 1152, height: 320, pngSha256: await sha256Bytes(png), cells: items.map((item, index) => ({ index, sourcePixelDigest: item.sourcePixelDigest, sourceWidth: item.width, sourceHeight: item.height, x: index * 384, y: 0, width: 384, height: 320 })) };
    const policy = { kind: 'representative' as const, version: 'general-image-cohort-selection-v1' as const, sheet, sheetDigest: await digestGeneralImageCohortSelectionSheet(sheet), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall };
    const manifest: GeneralImageCohortManifest = { ...f.input.manifest, items, canarySelectionPolicy: policy };
    const manifestDigest = await digestGeneralImageCohortManifest(manifest);
    const receipt = { ...f.input.receipt, manifestDigest };
    const request = { version: GENERAL_IMAGE_PROTOCOL, ...receipt, selectionPolicyDigest: await digestGeneralImageCohortSelectionPolicy(policy), sheetDigest: policy.sheetDigest, sheetPngBase64: btoa(Array.from(png, byte => String.fromCharCode(byte)).join('')) };
    const decision = { kind: 'chosen' as const, chosenIndex: 1, reason: 'Representative angle.' };
    const selection = (await verifyGeneralImageCohortSelection(request, manifest, { status: 'selected', decision, receipt: { ...receipt, selectionPolicyDigest: request.selectionPolicyDigest, sheetDigest: policy.sheetDigest, inputDigest: await digestGeneralImageCohortSelectionInput(manifest), routingPolicyId: policy.routingPolicyId, model: policy.model, reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, schema: 'general-image-cohort-selection-v1', selectionId: 'selection', chosenIndex: 1, chosenItemId: f.input.item.itemId, selectionKind: 'model-choice', fallbackReason: null, decisionDigest: await digestGeneralImageCohortSelectionDecision(decision), modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine', model: policy.model, reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } } }, () => true))!;
    expect(await runGeneralImageMethodItem(f.worker, { ...f.input, manifest, manifestDigest, receipt })).toMatchObject({ status: 'needs-repair' });
    expect(f.worker.admitItem).not.toHaveBeenCalled();
    vi.mocked(f.worker.admitItem).mockResolvedValue({ ...receipt, itemId: f.input.item.itemId, taskId: f.input.taskId, sourcePixelDigest: f.input.item.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, invocationDigest: f.input.item.invocationDigest, visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(manifest.visualRequirements), budgets: manifest.budgets });
    expect(await runGeneralImageMethodItem(f.worker, { ...f.input, manifest, manifestDigest, receipt, selection })).toMatchObject({ status: 'ready' });
    expect(vi.mocked(f.worker.propose).mock.calls[0]![0].routing).toEqual({ route: 'expert-critic', reason: 'cohort-canary' });
  });

  it('serves a permitted support crop from the current verified preparation and forwards only its exact reference', async () => {
    const f = await fixture(true, true); await configurePreparation(f);
    vi.mocked(f.worker.propose).mockImplementation(async request => generalImageTestTurn(request, request.previews.some(preview => preview.role === 'region')
      ? { kind: 'critique', verdict: 'accept', summary: 'Support checked.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }
      : { kind: 'inspect', views: [{ assetId: 'prepared-support', rect: { x: 0, y: 0, width: 1, height: 1 } }] }));
    const crop = vi.fn(async (pixels: GeneralImagePixels, assetId: string, role: 'source' | 'reference' | 'candidate' | 'region', rect: { x: number; y: number; width: number; height: number }) => ({ assetId, role, width: rect.width, height: rect.height, dataUrl: 'data:image/png;base64,AA==', crop: { ...rect, sourceWidth: pixels.width, sourceHeight: pixels.height } }));
    expect(await runGeneralImageMethodItem(f.worker, { ...f.input, previewCrop: crop })).toMatchObject({ status: 'ready' });
    expect(crop).toHaveBeenCalledWith(expect.anything(), 'prepared-support', 'region', { x: 0, y: 0, width: 1, height: 1 });
    const followup = vi.mocked(f.worker.propose).mock.calls[1]![0];
    expect(followup.regions).toEqual([expect.objectContaining({ id: 'prepared-support', overlayPreviewId: 'prepared-support', taskId: 'task-1' })]);
    expect(followup.regions?.[0]).not.toHaveProperty('alpha8Base64');
    expect(followup).toMatchObject({ journal: [], observations: [], previousProgram: null, feedback: '', userDirections: [] });
    expect(vi.mocked(f.worker.propose).mock.calls[0]![0].regions).toBeUndefined();
  });

  it('does not forward an unrelated region or continue after Stop while cropping support', async () => {
    for (const target of ['unrelated-region', 'prepared-support']) {
      const f = await fixture(true, true); await configurePreparation(f);
      vi.mocked(f.worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: target, rect: { x: 0, y: 0, width: 1, height: 1 } }] }));
      const crop = vi.fn(async () => { f.controller.abort(); throw new Error('cancelled'); });
      expect(await runGeneralImageMethodItem(f.worker, { ...f.input, previewCrop: crop })).toMatchObject({ status: 'unresolved' });
      expect(f.worker.propose).toHaveBeenCalledOnce();
      if (target === 'unrelated-region') expect(crop).not.toHaveBeenCalled();
    }
  });

  it('refuses unavailable or invalid V3 preparation before execution or paid reservation', async () => {
    const { worker, input } = await fixture(true, true);
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', provider: 'openai', model: 'planner', runtime: 'ready', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, methodRegionPreparation: { version: 'general-image-method-region-preparation-v2', ready: false, executionRevision: 'sam-text-region-preparation-v2', models: [] } });
    worker.prepareMethodRegion = vi.fn().mockRejectedValue(new Error('incomplete census'));
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'needs-repair', reason: 'The method target could not be prepared completely for this source.' });
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(worker.propose).not.toHaveBeenCalled();
    expect(input.budget.reserve).not.toHaveBeenCalled();
    expect(input.item.invocation).not.toHaveProperty('targetRegionId');
  });

  it('stops a V3 item while preparation is awaiting its local worker', async () => {
    const { worker, input, controller } = await fixture(true, true);
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', provider: 'openai', model: 'planner', runtime: 'ready', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, methodRegionPreparation: { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }] } });
    worker.prepareMethodRegion = vi.fn(async () => { controller.abort(); throw new Error('cancelled'); });
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'unresolved' });
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(input.budget.reserve).not.toHaveBeenCalled();
  });

  it('checks the fresh grant and independently reviews the actual candidate', async () => {
    const { worker, input } = await fixture();
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'ready', reviewReceiptId: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(worker.experiment).toHaveBeenCalledOnce();
    expect(worker.propose).toHaveBeenCalledOnce();
    expect(vi.mocked(worker.propose).mock.calls[0]![0]).toMatchObject({ role: 'critic', routing: { route: 'expert-critic', reason: 'cohort-canary' }, previousProgram: null, journal: [], cohortBinding: { itemId: 'item-1' } });
  });
  it('keeps large set allowances within the per-task critic protocol limit', async () => {
    const { worker, input } = await fixture();
    const manifest = { ...input.manifest, budgets: { modelMicros: 101_000_000, imageMicros: 0, totalMicros: 101_000_000 } };
    const manifestDigest = await digestGeneralImageCohortManifest(manifest);
    const receipt = { ...input.receipt, manifestDigest };
    vi.mocked(worker.admitItem).mockResolvedValue({ ...receipt, itemId: input.item.itemId, taskId: input.taskId, sourcePixelDigest: input.item.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, invocationDigest: input.item.invocationDigest, visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(manifest.visualRequirements), budgets: manifest.budgets });
    expect(await runGeneralImageMethodItem(worker, { ...input, manifest, manifestDigest, receipt })).toMatchObject({ status: 'ready' });
    expect(vi.mocked(worker.propose).mock.calls[0]![0].maxModelCostMicros).toBe(100_000_000);
  });
  it('rejects changed sources before issuing a grant', async () => {
    const { worker, input } = await fixture();
    expect(await runGeneralImageMethodItem(worker, { ...input, source: { ...input.source, rgbaBase64: btoa(String.fromCharCode(31, 40, 50, 1)) } })).toMatchObject({ status: 'needs-repair' });
    expect(worker.admitItem).not.toHaveBeenCalled();
  });
  it('allows a Python method to change alpha with fresh visual review', async () => {
    const { worker, input } = await fixture();
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: encodeGeneralImagePixels(1, 1, new Uint8Array([90, 40, 50, 2]))!, report: { summary: '', measurements: {} } });
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'ready' });
    expect(worker.propose).toHaveBeenCalledOnce();
  });
  it('sends a fresh image-service method and rejects an altered execution receipt', async () => {
    const { worker, input } = await fixture();
    const imageService = { provider: 'provider', model: 'image', executionRevision: 'revision', maxCostMicrosPerCall: 10 };
    const serviceContextDigest = await digestGeneralImageImageServiceContext(imageService);
    const definition: GeneralImageMethodDefinition = { ...input.manifest.method.definition, schema: GENERAL_IMAGE_METHOD_SCHEMA_V2, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Tint photo' }] } };
    const method = { ...input.manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) };
    const manifest = { ...input.manifest, method, imageService, serviceContextDigest, shareImageService: true, budgets: { modelMicros: 5000000, imageMicros: 10, totalMicros: 5000010 } };
    const manifestDigest = await digestGeneralImageCohortManifest(manifest);
    const receipt = { ...input.receipt, manifestDigest };
    vi.mocked(worker.admitItem).mockResolvedValue({ ...receipt, itemId: input.item.itemId, taskId: input.taskId, sourcePixelDigest: input.item.sourcePixelDigest, methodContentDigest: method.contentDigest, invocationDigest: input.item.invocationDigest, visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(manifest.visualRequirements), budgets: manifest.budgets });
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: input.source, summary: '', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound', method: { contentDigest: 'f'.repeat(64), invocationDigest: input.item.invocationDigest, serviceContextDigest } });
    expect(await runGeneralImageMethodItem(worker, { ...input, manifest, manifestDigest, receipt })).toMatchObject({ status: 'needs-repair', reason: 'The image service returned an invalid receipt.' });
    expect(worker.propose).not.toHaveBeenCalled();
    const releaseNotSent = vi.fn();
    vi.mocked(worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('billing', 'notSent'));
    const budget = { reserve: vi.fn().mockResolvedValue({ dispatched: vi.fn(), releaseNotSent }) };
    expect(await runGeneralImageMethodItem(worker, { ...input, manifest, manifestDigest, receipt, budget })).toMatchObject({ status: 'needs-repair', providerBlocked: true });
    expect(releaseNotSent).toHaveBeenCalledOnce();
    vi.mocked(worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('unknown', 'unknown'));
    const unknown = await runGeneralImageMethodItem(worker, { ...input, manifest, manifestDigest, receipt, budget });
    expect(unknown).toMatchObject({ status: 'needs-repair' });
    expect(unknown).not.toHaveProperty('settlementEligible');
    vi.mocked(worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('unknown', 'sent'));
    const unknownSent = await runGeneralImageMethodItem(worker, { ...input, manifest, manifestDigest, receipt, budget });
    expect(unknownSent).not.toHaveProperty('settlementEligible');
  });
  it('uses one independent expert review only for explicit ambiguity', async () => {
    const { worker, input } = await fixture(false);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Ambiguous.', issues: [] })).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }));
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'ready' });
    const calls = vi.mocked(worker.propose).mock.calls;
    expect(calls.map(call => call[0].routing.route)).toEqual(['critic', 'expert-critic']);
    expect(calls[1]![0]).toMatchObject({ previousProgram: null, journal: [], feedback: '' });
  });
  it('allows one expert inspection within the same independent review', async () => {
    const { worker, input } = await fixture(false);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Ambiguous.', issues: [] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'candidate', rect: { x: 0, y: 0, width: 1, height: 1 } }] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }));
    const previewCrop: typeof import('@/lib/automation/generalImage/pixels').createGeneralImagePreviewCrop = async (pixels, assetId, role, rect) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==', crop: { ...rect, sourceWidth: pixels.width, sourceHeight: pixels.height } });
    expect(await runGeneralImageMethodItem(worker, { ...input, previewCrop })).toMatchObject({ status: 'ready' });
    const calls = vi.mocked(worker.propose).mock.calls;
    expect(calls.map(call => call[0].routing.route)).toEqual(['critic', 'expert-critic', 'expert-critic']);
    expect(calls[2]![0].remainingInspections).toBe(0);
  });
  it.each([3, 4])('bounds an uncertainty escalation after %i routine inspections', async routineInspections => {
    const { worker, input } = await fixture(false);
    const inspect = { kind: 'inspect' as const, views: [{ assetId: 'candidate', rect: { x: 0, y: 0, width: 1, height: 1 } }] };
    const uncertain = { kind: 'critique' as const, verdict: 'uncertain' as const, uncertainReason: 'ambiguous-result' as const, summary: 'Unclear.', issues: [] };
    const accepted = { kind: 'critique' as const, verdict: 'accept' as const, summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
    const proposals = [...Array.from({ length: routineInspections }, () => inspect), uncertain, ...(routineInspections === 3 ? [inspect] : []), accepted];
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, proposals.shift()!));
    const previewCrop: typeof import('@/lib/automation/generalImage/pixels').createGeneralImagePreviewCrop = async (pixels, assetId, role, rect) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==', crop: { ...rect, sourceWidth: pixels.width, sourceHeight: pixels.height } });
    expect(await runGeneralImageMethodItem(worker, { ...input, previewCrop })).toMatchObject({ status: 'ready' });
    const routes = vi.mocked(worker.propose).mock.calls.map(call => call[0].routing.route);
    expect(routes.filter(route => route === 'critic')).toHaveLength(routineInspections + 1);
    expect(routes.filter(route => route === 'expert-critic')).toHaveLength(routineInspections === 3 ? 2 : 1);
    expect(routes).toHaveLength(6);
  });
  it.each(['reject', 'revise', 'uncertain'] as const)('retains a normalized terminal %s finding', async verdict => {
    const { worker, input } = await fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict, ...(verdict === 'uncertain' ? { uncertainReason: 'insufficient-evidence' as const } : {}), summary: '  The edge\n\t is uneven.\u202e  Check the label.  ', issues: [], metRequirementIds: [], unmetRequirementIds: ['req-1'] }));
    const result = await runGeneralImageMethodItem(worker, input);
    expect(result).toMatchObject({ status: 'needs-repair', reason: 'The edge is uneven. Check the label.', settlementEligible: true });
  });
  it.each(['', ' \n\t\u0000 '])('uses a generic reason for an empty review finding', async summary => {
    const { worker, input } = await fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary, issues: [], unmetRequirementIds: ['req-1'] }));
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'needs-repair', reason: 'The result did not receive complete visual acceptance.' });
  });
  it('bounds long findings without splitting a Unicode surrogate pair', async () => {
    const { worker, input } = await fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: `${'A'.repeat(239)}😀 and more`, issues: [], unmetRequirementIds: ['req-1'] }));
    const result = await runGeneralImageMethodItem(worker, input);
    expect(result.status).toBe('needs-repair');
    if (result.status === 'ready') throw new Error('Unexpected acceptance.');
    expect(result.reason).toBe('A'.repeat(239));
    expect(result.reason.length).toBeLessThanOrEqual(240);
  });
  it.each([
    { metRequirementIds: [], unmetRequirementIds: [] },
    { metRequirementIds: [], unmetRequirementIds: ['req-1'] },
  ])('keeps a generic reason for an incomplete or contradictory accept', async attribution => {
    const { worker, input } = await fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'A specific but unsupported claim.', issues: [], ...attribution }));
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'needs-repair', reason: 'The result did not receive complete visual acceptance.' });
  });
  it.each([
    { metRequirementIds: [], unmetRequirementIds: ['unknown'] },
    { metRequirementIds: ['req-1'], unmetRequirementIds: ['req-1'] },
  ])('rejects malformed requirement attribution without exposing its summary', async attribution => {
    const { worker, input } = await fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: 'Untrusted misleading detail.', issues: [], ...attribution }));
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'needs-repair', reason: 'The critic returned an invalid review.' });
  });
  it('ignores a candidate arriving after Stop', async () => {
    const { worker, input, controller } = await fixture();
    vi.mocked(worker.experiment).mockImplementation(async () => { controller.abort(); return { kind: 'candidate', pixels: input.source, report: { summary: '', measurements: {} } }; });
    expect(await runGeneralImageMethodItem(worker, input)).toMatchObject({ status: 'unresolved' });
    expect(worker.propose).not.toHaveBeenCalled();
  });
});
