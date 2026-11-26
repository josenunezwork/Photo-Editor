import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA as version, type GeneralImageImageVariantsRequest, type GeneralImageImageVariantsResult } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantsResult, parseGeneralImageImageVariantsRevokeResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageComputeRunner, type GeneralImageWorkerService } from './service';
import { GeneralImageServiceScheduler } from './serviceScheduler';
import { ImageVariantsBatch } from './imageVariants';
import { ImageServiceFailure } from './imageServiceFailure';
import { createImageProviderFallback } from './imageProviderFallback';
import { createGeneralImageMixedBackend } from './mixedBackend';

const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64);
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };
const px = (red = 10) => encodeGeneralImagePixels(3, 1, new Uint8Array([red, 20, 30, 255, 40, 50, 60, 1, 70, 80, 90, 0]))!;
const source = { id: 'source', name: 'Source', role: 'source' as const, ...px() };
const context: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Tint the subject', assets: [source].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })), journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService: descriptor, maxImageCostMicros: 1000, requirements: [{ id: 'req-1', text: 'Tint the subject', status: 'open' }], step: 1 };
const request: GeneralImageImageVariantsRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, requestId: 'request', source, mask: null, variants: [{ prompt: 'Tint A', explanation: 'First choice' }, { prompt: 'Tint B', explanation: 'Second choice' }], imageService: descriptor, maxCostMicrosPerCall: 100, reviewCeilingMicros: 20, selectorCeilingMicros: 20 };
const revokeRequest = { version, taskId: 'task', intentEpoch: 0, requestId: 'request' };
const releases: (() => void)[] = [];
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; }); releases.push(resolve);
  return { promise, resolve };
}
function aborted(signal: AbortSignal) {
  return signal.aborted ? Promise.resolve() : new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
}
let service: GeneralImageWorkerService | null = null;
afterEach(async () => { releases.splice(0).forEach(release => release()); await service?.close(); service = null; vi.restoreAllMocks(); });
const receipt = (routing: GeneralImageModelRequest['routing'], taskId = 'task', intentEpoch = 0) => ({ taskId, intentEpoch, policyId: policy.policyId, route: routing.route, model: policy[routing.route].model, reservedMicros: policy[routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } });
function result(request: GeneralImageModelRequest): GeneralImageModelTurnResult {
  const proposal: GeneralImageProposal = request.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'Tint checked', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } } : { kind: 'question', question: 'Which tint?', options: [] };
  return { proposal, receipt: receipt(request.routing, request.taskId, request.intentEpoch) };
}
async function fixture(duplicateOutputs = false, tight = false, imageAllowance = 1000, routing?: {
  imageService: typeof descriptor;
  wrapBackend: (backend: GeneralImageWorkerBackend) => GeneralImageWorkerBackend;
}) {
  const taskContext = { ...(tight ? { ...context, maxModelCostMicros: 70, maxModelCalls: 8 } : context), maxImageCostMicros: imageAllowance, imageService: routing?.imageService ?? descriptor };
  const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(new Error('port-unavailable')); server.close(() => resolve(address.port)); }); });
  const backend: GeneralImageWorkerBackend = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: descriptor })),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => result(request)),
    imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async request => ({ pixels: px(duplicateOutputs || request.prompt.endsWith('A') ? 100 : 120), summary: 'Tint', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' })),
    selectImageVariant: vi.fn<NonNullable<GeneralImageWorkerBackend['selectImageVariant']>>(async request => ({ batchId: request.batchId, selectionId: request.selectionId, requestDigest: request.requestDigest, choice: { selectedAlias: request.candidates[0]!.alias, explanation: 'Preferred tint' }, receipt: receipt({ route: 'expert-critic', reason: 'generative-review' }) })),
  };
  const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: px(90), report: { summary: 'Local tint', measurements: {} } })), cancel: vi.fn(async () => undefined) };
  service = createGeneralImageWorkerService({ backend: routing?.wrapBackend(backend) ?? backend, runner, origin, token, port }); await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) }, body: body === null ? null : JSON.stringify(body) });
  expect((await call('turn', taskContext)).status).toBe(200);
  expect((await call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', turnId: 0 })).status).toBe(200);
  const generate = async () => {
    const response = await call('image-variants', request);
    expect(response.status, await response.clone().text()).toBe(200);
    const batch = parseGeneralImageImageVariantsResult(await response.json()); expect(batch).not.toBeNull(); return batch!;
  };
  const review = async (batch: GeneralImageImageVariantsResult, index: number, scopeDigest?: string) => {
    const arm = batch.outcomes[index]!; if (arm.kind !== 'candidate' || !arm.result.workingOutput) throw new Error('candidate-required');
    const candidate: GeneralImagePixels = arm.result.pixels, output = arm.result.workingOutput;
    const previews = [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'candidate', 'candidate')];
    const qualityEvidence = await createGeneralImageQualityReviewContext({ taskId: 'task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: await digestGeneralImagePixels(source), candidateSha256: await digestGeneralImagePixels(candidate), sourceWidth: 3, sourceHeight: 1 }, previews, [{ viewId: 'source-full', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' }]);
    expect(qualityEvidence).not.toBeNull();
    return call('turn', { ...taskContext, role: 'critic', routing: { route: 'expert-critic', reason: 'generative-review' }, planAllowed: false, requirements: [{ id: 'req-1', text: 'Tint the subject' }], previews, qualityEvidence, workingReview: { outputId: output.outputId, scopeDigest: scopeDigest ?? output.scopeDigest, candidate } });
  };
  const selection = (batch: GeneralImageImageVariantsResult) => ({ version, taskId: 'task', intentEpoch: 0, batchId: batch.batchId, candidates: batch.outcomes.flatMap(arm => arm.kind === 'candidate' ? [{ variantId: arm.receipt.variantId, pixels: arm.result.pixels }] : []) });
  return { backend, runner, call, generate, review, selection };
}

describe('image variant attachment lifetime over authenticated loopback', () => {
  it('uses prefunded holds to independently review and select distinct outputs', async () => {
    const f = await fixture(false, true), generate = ImageVariantsBatch.prototype.generate;
    const admitted: ImageVariantsBatch[] = [];
    vi.spyOn(ImageVariantsBatch.prototype, 'generate').mockImplementation(function (this: ImageVariantsBatch, options) { admitted.push(this); return generate.call(this, options); });
    const batch = await f.generate();
    const candidates = batch.outcomes.flatMap(arm => arm.kind === 'candidate' ? [arm] : []);
    expect(candidates).toHaveLength(2);
    expect(await digestGeneralImagePixels(candidates[0]!.result.pixels)).not.toBe(await digestGeneralImagePixels(candidates[1]!.result.pixels));
    expect(admitted[0]!.budget.heldModelCalls).toBe(3);
    expect((await f.review(batch, 0, '0'.repeat(64))).status).toBe(409);
    expect(admitted[0]!.budget.heldModelCalls).toBe(3);
    for (let index = 0; index < 2; index++) {
      const reviewed = await f.review(batch, index);
      expect(reviewed.status, await reviewed.clone().text()).toBe(200);
      expect((await reviewed.json()).workingAcceptedReview).toBeTruthy();
      expect(admitted[0]!.budget.heldModelCalls).toBe(2 - index);
    }
    const selected = await f.call('image-variants/select', f.selection(batch));
    expect(selected.status, await selected.clone().text()).toBe(200);
    const selection = await selected.json();
    const selectorRequest = vi.mocked(f.backend.selectImageVariant!).mock.calls[0]![0];
    const chosenPreview = selectorRequest.candidates[0]!.preview;
    // Compare the selected preview through the same encoder used by the selector.
    const expected = (await Promise.all(candidates.map(async arm => ({ arm, preview: await createGeneralImagePreview(arm.result.pixels, chosenPreview.assetId, 'candidate') })))).find(item => item.preview.dataUrl === chosenPreview.dataUrl);
    expect(expected).toBeDefined();
    expect(selection).toMatchObject({ outcome: 'selected', selectedVariantId: expected!.arm.receipt.variantId });
    expect(admitted[0]!.budget).toMatchObject({ heldModelCalls: 0, heldModelMicros: 0, calls: 4, modelCost: 70 });
    expect(f.backend.propose).toHaveBeenCalledTimes(3);
    expect(vi.mocked(f.backend.propose).mock.calls.map(([sent]) => sent.role)).toEqual(['planner', 'critic', 'critic']);
    expect(f.backend.selectImageVariant).toHaveBeenCalledOnce();
    expect(vi.mocked(f.backend.propose).mock.calls.every(([sent]) => sent.workingReview === undefined)).toBe(true);
  });

  it('generates, reviews, selects and finishes a batch with duplicate provider outputs and releases its holds', async () => {
    const f = await fixture(true), generate = ImageVariantsBatch.prototype.generate;
    const admitted: ImageVariantsBatch[] = [];
    vi.spyOn(ImageVariantsBatch.prototype, 'generate').mockImplementation(function (this: ImageVariantsBatch, options) { admitted.push(this); expect(this.signal.aborted).toBe(false); expect(this.budget.heldModelCalls).toBe(3); return generate.call(this, options); });
    const batch = await f.generate(); expect(batch.outcomes.every(arm => arm.kind === 'candidate')).toBe(true);
    for (let index = 0; index < 2; index++) { const reviewed = await f.review(batch, index); expect(reviewed.status, await reviewed.clone().text()).toBe(200); expect(await reviewed.json()).toHaveProperty('workingAcceptedReview'); }
    const selected = await f.call('image-variants/select', f.selection(batch)); expect(selected.status, await selected.clone().text()).toBe(200); expect(await selected.json()).toMatchObject({ outcome: 'selected' });
    expect(f.backend.selectImageVariant).toHaveBeenCalledOnce();
    const finished = await f.call('image-variants/finish', { version, taskId: 'task', intentEpoch: 0, batchId: batch.batchId });
    expect(finished.status).toBe(200); expect(await finished.json()).toMatchObject({ finished: true });
    expect(admitted).toHaveLength(1);
    expect(admitted[0]!.budget).toMatchObject({ heldModelCalls: 0, heldModelMicros: 0, imageCalls: 2, cost: 200 });
    const drained = parseGeneralImageImageVariantsRevokeResult(await (await f.call('image-variants/revoke', revokeRequest)).json());
    expect(drained).toMatchObject({ generationAdmitted: true, drained: true }); expect(drained!.imageReceipts).toHaveLength(2);
    expect(drained!.imageReceipts.every(receipt => receipt.dispatch === 'sent' && receipt.retainedMicros === 100 && receipt.settledAt <= drained!.drainedAt)).toBe(true);
  });

  it('registers pending before task acquisition and drains revocation only after the queued attachment releases', async () => {
    const f = await fixture(), entered = gate(), release = gate(), revoked = gate(), acquire = GeneralImageServiceScheduler.prototype.acquireTask;
    vi.spyOn(GeneralImageServiceScheduler.prototype, 'acquireTask').mockImplementationOnce(async function (this: GeneralImageServiceScheduler, taskId, signal) {
      void aborted(signal).then(revoked.resolve); entered.resolve(); await release.promise; return acquire.call(this, taskId, signal);
    });
    const pending = f.call('image-variants', request); await Promise.race([entered.promise, pending.then(async response => { throw new Error(`Operation refused before dispatch: ${response.status} ${await response.text()}`); })]);
    let acknowledged = false;
    const drain = f.call('image-variants/revoke', revokeRequest).then(response => { acknowledged = true; return response; });
    await revoked.promise; expect((await f.call('status')).status).toBe(200); expect(acknowledged).toBe(false); expect(f.backend.imageEdit).not.toHaveBeenCalled();
    release.resolve(); expect((await pending).status).toBe(409);
    const response = await drain; expect(response.status).toBe(200);
    expect(parseGeneralImageImageVariantsRevokeResult(await response.json())).toMatchObject({ drained: true, generationAdmitted: false, imageReceipts: [] });
  });

  it('waits for dispatched image arms before image-variants/revoke acknowledgment and aborts their linked signals', async () => {
    const f = await fixture(), entered = gate(), release = gate(), revoked = gate(); let calls = 0;
    vi.mocked(f.backend.imageEdit).mockImplementation(async (_request, signal) => { void aborted(signal).then(revoked.resolve); if (++calls === 2) entered.resolve(); await release.promise; throw new ImageServiceFailure('unknown', 'unknown'); });
    const pending = f.call('image-variants', request); await entered.promise;
    let acknowledged = false;
    const drain = f.call('image-variants/revoke', revokeRequest).then(response => { acknowledged = true; return response; });
    await revoked.promise; expect((await f.call('status')).status).toBe(200); expect(acknowledged).toBe(false); release.resolve();
    expect((await pending).status).toBe(409); const response = await drain; expect(response.status).toBe(200);
    const result = parseGeneralImageImageVariantsRevokeResult(await response.json()); expect(result).not.toBeNull(); expect(result!.imageReceipts).toHaveLength(2);
    expect(result!.imageReceipts.every(receipt => receipt.dispatch === 'unknown' && receipt.retainedMicros === 100)).toBe(true);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(2);
  });

  it('acknowledges cancel promptly for dispatched image arms, aborts their linked signals, and keeps holds counted in the ledger until settled', async () => {
    const f = await fixture(), entered = gate(), release = gate(), revoked = gate(); let calls = 0;
    vi.mocked(f.backend.imageEdit).mockImplementation(async (_request, signal) => { void aborted(signal).then(revoked.resolve); if (++calls === 2) entered.resolve(); await release.promise; throw new ImageServiceFailure('unknown', 'unknown'); });
    const pending = f.call('image-variants', request); await entered.promise;
    const cancelResponse = await f.call('cancel', { taskId: 'task' });
    await revoked.promise;
    expect(cancelResponse.status).toBe(200);
    // While the detached upstream arms are still running, both holds remain counted in the worker ledger.
    expect(service?.spendLedgerSnapshot?.('task')).toMatchObject({ heldMicros: 200, settledMicros: 0 });
    release.resolve();
    expect((await pending).status).toBe(409);
    expect(service?.spendLedgerSnapshot?.('task')).toMatchObject({ heldMicros: 0, unconfirmedMicros: 200 });
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(2);
  });

  it.each(['critic', 'selector'] as const)('drains pending %s work before acknowledging revocation', async kind => {
    const f = await fixture(kind === 'selector'), batch = await f.generate(), entered = gate(), release = gate(), revoked = gate();
    if (kind === 'selector') for (let index = 0; index < 2; index++) { const reviewed = await f.review(batch, index); expect(reviewed.status, await reviewed.clone().text()).toBe(200); expect(await reviewed.json()).toHaveProperty('workingAcceptedReview'); }
    if (kind === 'critic') vi.mocked(f.backend.propose).mockImplementationOnce(async (request, signal) => { void aborted(signal).then(revoked.resolve); entered.resolve(); await release.promise; return result(request); });
    else {
      const select = f.backend.selectImageVariant!;
      vi.mocked(select).mockImplementationOnce(async (request, signal) => { void aborted(signal).then(revoked.resolve); entered.resolve(); await release.promise; return { batchId: request.batchId, selectionId: request.selectionId, requestDigest: request.requestDigest, choice: null, receipt: receipt({ route: 'expert-critic', reason: 'generative-review' }) }; });
    }
    const pending = kind === 'critic' ? f.review(batch, 0) : f.call('image-variants/select', f.selection(batch)); await Promise.race([entered.promise, pending.then(async response => { throw new Error(`Operation refused before dispatch: ${response.status} ${await response.text()}`); })]);
    let acknowledged = false;
    const drain = f.call('image-variants/revoke', revokeRequest).then(response => { acknowledged = true; return response; });
    await revoked.promise; expect((await f.call('status')).status).toBe(200); expect(acknowledged).toBe(false); release.resolve();
    expect((await pending).status).toBe(409); const response = await drain; expect(response.status).toBe(200);
    const drained = parseGeneralImageImageVariantsRevokeResult(await response.json()); expect(drained).toMatchObject({ drained: true, generationAdmitted: true }); expect(drained!.imageReceipts).toHaveLength(2);
  });

  it('quarantines failed local cleanup while a variant attachment waits and refuses a drained acknowledgment', async () => {
    const f = await fixture(), entered = gate(), release = gate(), queued = gate(), stopped = gate(), acquire = GeneralImageServiceScheduler.prototype.acquireTask;
    vi.mocked(f.runner.experiment).mockImplementationOnce(async (_request, signal) => { void aborted(signal).then(stopped.resolve); entered.resolve(); await release.promise; return { kind: 'candidate', pixels: px(90), report: { summary: 'Local tint', measurements: {} } }; });
    vi.mocked(f.runner.cancel).mockRejectedValue(new Error('cleanup-uncertain'));
    const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint', appliesWhen: 'Always', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
    const invocation: GeneralImageMethodInvocation = { parameters: [], referenceBindings: [] };
    const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    const local = f.call('experiment', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): pass', assets: [source], method }); await entered.promise;
    vi.spyOn(GeneralImageServiceScheduler.prototype, 'acquireTask').mockImplementationOnce(function (this: GeneralImageServiceScheduler, taskId, signal) { queued.resolve(); return acquire.call(this, taskId, signal); });
    const pending = f.call('image-variants', request); await queued.promise;
    const cancel = f.call('cancel', { taskId: 'task' }); await stopped.promise; release.resolve();
    expect((await local).status).toBe(409); expect((await pending).status).toBe(409); expect((await cancel).status).toBe(502);
    expect((await f.call('image-variants/revoke', revokeRequest)).status).toBe(503); expect(f.backend.imageEdit).not.toHaveBeenCalled(); expect(f.runner.cancel).toHaveBeenCalled();
  });
});


it('records computed variant price bounds and releases the excess worker hold', async () => {
  const f = await fixture();
  vi.mocked(f.backend.imageEdit).mockImplementation(async () => ({ pixels: px(100), summary: 'Tint', measurements: {}, chargedMicros: 40, costStatus: 'upper-bound' }));
  const admitted: ImageVariantsBatch[] = [], generate = ImageVariantsBatch.prototype.generate;
  vi.spyOn(ImageVariantsBatch.prototype, 'generate').mockImplementation(function (this: ImageVariantsBatch, ports) { admitted.push(this); return generate.call(this, ports); });
  const batch = await f.generate();
  expect(batch.outcomes.every(arm => arm.receipt.reservedMicros === 40 && arm.receipt.retainedMicros === 40)).toBe(true);
  expect(admitted[0]!.budget.cost).toBe(80);
});

describe('human image choices over authenticated loopback', () => {
  const human = () => ({ ...request, humanSelection: true as const, variants: Array.from({ length: 3 }, () => ({ prompt: 'Tint A', explanation: 'Same requested edit' })) });
  it('delivers an already-dispatched candidate when a sibling cools down the admitted provider', async () => {
    const initial = { ...descriptor, provider: 'gemini' };
    const next = { ...descriptor, provider: 'openai' };
    const alternateEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>();
    const f = await fixture(false, false, 1000, {
      imageService: initial,
      wrapBackend(planner) {
        const fallback = createImageProviderFallback(['gemini', 'openai'], provider => provider === 'gemini'
          ? { status: async () => initial, imageEdit: planner.imageEdit }
          : { status: async () => next, imageEdit: alternateEdit });
        return createGeneralImageMixedBackend({ planner, imageService: fallback.service, providerRefusal: fallback.refusal });
      },
    });
    const entered = gate(), release = gate();
    vi.mocked(f.backend.imageEdit).mockImplementation(async edit => {
      if (edit.prompt === 'Tint A') {
        entered.resolve();
        await release.promise;
        return { pixels: px(100), summary: 'Tint', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' };
      }
      await entered.promise;
      throw new ImageServiceFailure('billing', 'sent');
    });
    const pending = f.call('image-variants', { ...human(), imageService: initial, variants: [...request.variants, { prompt: 'Tint C', explanation: 'Third choice' }] });
    await vi.waitFor(async () => expect(await (await f.call('status')).json()).toMatchObject({
      imageService: next, imageProviderRefusal: { provider: 'gemini', reason: 'billing' },
    }));
    release.resolve();
    const response = await pending;
    expect(response.status).toBe(200);
    const last = (await response.text()).trim().split('\n').at(-1)!;
    const result = parseGeneralImageImageVariantsResult((JSON.parse(last) as { result: unknown }).result);
    expect(result?.outcomes[0]).toMatchObject({ kind: 'candidate', result: { workingOutput: { taskId: 'task' } } });
    expect(result?.outcomes).toContainEqual(expect.objectContaining({
      kind: 'failed', failure: expect.objectContaining({ imageProviderRefusal: { provider: 'gemini', reason: 'billing' } }),
    }));
    expect(alternateEdit).not.toHaveBeenCalled();
  });
  it('records a computed bound for every human option', async () => {
    const f = await fixture();
    vi.mocked(f.backend.imageEdit).mockImplementation(async () => ({ pixels: px(100), summary: 'Tint', measurements: {}, chargedMicros: 40, costStatus: 'upper-bound' }));
    const response = await f.call('image-variants', human());
    expect(response.status).toBe(200);
    const lines = (await response.text()).trim().split('\n');
    const result = parseGeneralImageImageVariantsResult((JSON.parse(lines.at(-1)!) as { result: unknown }).result);
    expect(result?.outcomes.every(arm => arm.receipt.reservedMicros === 40 && arm.receipt.retainedMicros === 40)).toBe(true);
  });

  it('refuses three image ceilings atomically and refuses a malformed two-option native batch', async () => {
    const f = await fixture(false, false, 250);
    expect((await f.call('image-variants', human())).status).toBe(409);
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
    expect((await f.call('image-variants', { ...human(), requestId: 'other', variants: request.variants })).status).toBe(409);
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('admits one human retry within the remaining allowance and refuses the next before provider dispatch', async () => {
    const f = await fixture(false, false, 100);
    f.backend.imageEditMany = vi.fn();
    const single = { ...human(), variants: [human().variants[0]!] };
    const response = await f.call('image-variants', single);
    expect(response.status).toBe(200);
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    const result = parseGeneralImageImageVariantsResult(events.at(-1)!.result);
    expect(result?.outcomes).toHaveLength(1);
    expect(f.backend.imageEdit).toHaveBeenCalledOnce();
    expect(f.backend.imageEditMany).not.toHaveBeenCalled();
    expect((await f.call('image-variants/finish', { version, taskId: 'task', intentEpoch: 0, batchId: result!.batchId })).status).toBe(200);
    expect((await f.call('image-variants', { ...single, requestId: 'retry-again' })).status).toBe(409);
    expect(f.backend.imageEdit).toHaveBeenCalledOnce();
  });

  it('drains a single human retry before acknowledging revocation and retains its uncertain charge', async () => {
    const f = await fixture(), entered = gate(), release = gate(), revoked = gate();
    vi.mocked(f.backend.imageEdit).mockImplementation(async (_request, signal) => { void aborted(signal).then(revoked.resolve); entered.resolve(); await release.promise; throw new ImageServiceFailure('unknown', 'unknown'); });
    const pending = f.call('image-variants', { ...human(), variants: [human().variants[0]!] }).then(response => response.text()).catch((error: unknown) => error);
    await entered.promise;
    let acknowledged = false;
    const drain = f.call('image-variants/revoke', revokeRequest).then(response => { acknowledged = true; return response; });
    await revoked.promise;
    expect(acknowledged).toBe(false);
    release.resolve();
    expect(await pending).toBeInstanceOf(Error);
    const response = await drain;
    expect(response.status).toBe(200);
    const result = parseGeneralImageImageVariantsRevokeResult(await response.json());
    expect(result?.imageReceipts).toHaveLength(1);
    expect(result?.imageReceipts[0]).toMatchObject({ dispatch: 'unknown', retainedMicros: 100 });
  });

  it('streams the first completed candidate before the others settle with no review holds', async () => {
    const f = await fixture(), delayed = gate();
    let calls = 0;
    vi.mocked(f.backend.imageEdit).mockImplementation(async () => {
      const index = calls++;
      if (index > 0) await delayed.promise;
      return { pixels: px(100 + index * 10), summary: 'Tint', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' };
    });
    const batch = ImageVariantsBatch.prototype.generate;
    const admitted: ImageVariantsBatch[] = [];
    vi.spyOn(ImageVariantsBatch.prototype, 'generate').mockImplementation(function (this: ImageVariantsBatch, options) { admitted.push(this); return batch.call(this, options); });
    const response = await f.call('image-variants', human());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/x-ndjson');
    const reader = response.body!.getReader(), decoder = new TextDecoder();
    let text = '';
    while (!text.includes('\n')) text += decoder.decode((await reader.read()).value);
    expect(JSON.parse(text.split('\n')[0]!).outcome.kind).toBe('candidate');
    expect(admitted[0]!.budget).toMatchObject({ cost: 300, heldModelCalls: 0, heldModelMicros: 0 });
    expect(f.backend.selectImageVariant).not.toHaveBeenCalled();
    delayed.resolve();
    for (;;) { const part = await reader.read(); if (part.done) break; text += decoder.decode(part.value); }
    const events = text.trim().split('\n').map(line => JSON.parse(line));
    expect(events.filter(event => event.outcome)).toHaveLength(3);
    const result = parseGeneralImageImageVariantsResult(events.at(-1)!.result);
    expect(result).toMatchObject({ humanSelection: true, reviewHolds: [], selectorHoldMicros: 0 });
    expect(result?.outcomes).toHaveLength(3);
    expect((await f.call('image-variants/finish', { version, taskId: 'task', intentEpoch: 0, batchId: result!.batchId })).status).toBe(200);
  });

  it('uses one scheduler-owned native multi-image call when the selected backend supports it', async () => {
    const f = await fixture();
    f.backend.imageEditMany = vi.fn(async (_request, count) => Array.from({ length: count }, (_, ordinal) => ({ pixels: px(100 + ordinal), summary: 'Tint', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' as const })));
    const response = await f.call('image-variants', human());
    expect(response.status).toBe(200);
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    expect(events.filter(event => event.outcome)).toHaveLength(3);
    expect(f.backend.imageEditMany).toHaveBeenCalledOnce();
    expect(vi.mocked(f.backend.imageEditMany).mock.calls[0]![1]).toBe(3);
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('clamps unmasked provider pixels outside the permission mask across 3-option area edits', async () => {
    const f = await fixture();
    const mask = { id: 'selection', name: 'Selection', role: 'mask' as const, ...encodeGeneralImagePixels(3, 1, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]))! };
    const maskedTurn: GeneralImageModelRequest = { ...context, taskId: 'masked-task', assets: [source, mask].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })) };
    expect((await f.call('turn', maskedTurn)).status).toBe(200);
    f.backend.imageEditMany = vi.fn(async (_req, count) => Array.from({ length: count }, (_, ordinal) => ({
      pixels: encodeGeneralImagePixels(3, 1, new Uint8Array([100 + ordinal * 20, 20, 30, 255, 200, 210, 220, 255, 230, 240, 250, 255]))!,
      summary: 'Area tint',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    })));
    const response = await f.call('image-variants', { ...human(), taskId: 'masked-task', mask, maskOrigin: 'person' });
    expect(response.status).toBe(200);
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    const parsed = parseGeneralImageImageVariantsResult(events.at(-1)!.result);
    expect(parsed?.outcomes.map(item => item.kind)).toEqual(['candidate', 'candidate', 'candidate']);
    const sourceBytes = decodeGeneralImagePixels(source)!;
    for (const [ordinal, arm] of parsed!.outcomes.entries()) {
      if (arm.kind !== 'candidate') throw new Error('expected candidate');
      const outBytes = decodeGeneralImagePixels(arm.result.pixels)!;
      expect(outBytes[0]).toBe(100 + ordinal * 20);
      expect([...outBytes.slice(4)]).toEqual([...sourceBytes.slice(4)]);
    }
  });
});

it.each([40,120])('reconciles actual variant usage at %i per image and blocks the budget after an over-cap result',async chargedMicros=>{
 const f=await fixture();
 vi.mocked(f.backend.imageEdit).mockImplementation(async()=>({pixels:px(100),summary:'Tint',measurements:{},chargedMicros,costStatus:'actual',reservedMicros:100,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}}));
 const admitted:ImageVariantsBatch[]=[],generate=ImageVariantsBatch.prototype.generate;
 vi.spyOn(ImageVariantsBatch.prototype,'generate').mockImplementation(function(this:ImageVariantsBatch,ports){admitted.push(this);return generate.call(this,ports);});
 const batch=await f.generate();
 expect(batch.outcomes.every(arm=>arm.kind==='candidate'&&arm.result.costStatus==='actual'&&arm.receipt.reservedMicros===100&&arm.receipt.retainedMicros===chargedMicros)).toBe(true);
 expect(admitted[0]!.budget.cost).toBe(chargedMicros*2);
 expect(admitted[0]!.budget.imageBlocked).toBe(chargedMicros>100);
});

it.each([false,true])('retains failed actual variant receipts across the HTTP wire (human=%s)',async humanSelection=>{
 const f=await fixture(),receipt={chargedMicros:120,reservedMicros:100,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:4}};
 vi.mocked(f.backend.imageEdit).mockRejectedValue(new ImageServiceFailure('invalid','sent','PRIVATE',undefined,undefined,receipt));
 const batches:ImageVariantsBatch[]=[],generate=ImageVariantsBatch.prototype.generate;
 vi.spyOn(ImageVariantsBatch.prototype,'generate').mockImplementation(function(this:ImageVariantsBatch,ports){batches.push(this);return generate.call(this,ports);});
 const response=await f.call('image-variants',humanSelection?{...request,humanSelection:true,variants:[request.variants[0]!]}:request);
 expect(response.status).toBe(200);
 const body=await response.text();
 const result=parseGeneralImageImageVariantsResult(humanSelection?(JSON.parse(body.trim().split('\n').at(-1)!) as {result:unknown}).result:JSON.parse(body));
 expect(result?.outcomes.some(arm=>arm.kind==='failed'&&arm.receipt.actual?.chargedMicros===120)).toBe(true);
 expect(batches[0]!.budget.imageBlocked).toBe(true);
 expect(batches[0]!.budget.cost).toBeGreaterThanOrEqual(120);
});

it('keeps a reported-only human option at its full reservation without usage-backed settlement',async()=>{
 const f=await fixture(),batches:ImageVariantsBatch[]=[],generate=ImageVariantsBatch.prototype.generate;
 vi.mocked(f.backend.imageEdit).mockResolvedValue({pixels:px(100),summary:'Tint',measurements:{},chargedMicros:40,costStatus:'reported'});
 vi.spyOn(ImageVariantsBatch.prototype,'generate').mockImplementation(function(this:ImageVariantsBatch,ports){batches.push(this);return generate.call(this,ports);});
 const response=await f.call('image-variants',{...request,humanSelection:true,variants:[request.variants[0]!]});
 expect(response.status).toBe(200);await response.text();
 expect(batches[0]!.budget.cost).toBe(100);
 expect(batches[0]!.imageReceipts[0]).toMatchObject({retainedMicros:100,reservedMicros:100});
});
