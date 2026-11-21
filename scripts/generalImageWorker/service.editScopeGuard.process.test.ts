import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingActivationRequest, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageCollectionManifest, parseGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionParentRequest } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { CollectionJournal, CollectionJournalEvent } from './collectionJournal';
import { ImageServiceFailure } from './imageServiceFailure';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const policy = {
  policyId: 'b'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 10 },
  repair: { model: 'repair', maxCostMicrosPerCall: 20 },
  critic: { model: 'critic', maxCostMicrosPerCall: 10 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
};
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };
const px = (values: number[]) => encodeGeneralImagePixels(values.length / 4, 1, Uint8Array.from(values))!;
const source = { id: 'source', name: 'Source', role: 'source' as const, ...px([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]) };
const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...px([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]) };
const parentPixels = px([90, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]);
const candidatePixels = px([140, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]);

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
  vi.restoreAllMocks();
});

function modelTurn(request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult {
  return {
    proposal,
    receipt: {
      taskId: request.taskId,
      intentEpoch: request.intentEpoch,
      policyId: policy.policyId,
      route: request.routing.route,
      model: policy[request.routing.route].model,
      reservedMicros: policy[request.routing.route].maxCostMicrosPerCall,
      usage: { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
    },
  };
}

function baseContext(taskId: string, withMask = false, maxImageCostMicros = 300): GeneralImageModelRequest {
  const assets = withMask ? [source, mask] : [source];
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 1000,
    planAllowed: true,
    goal: 'Adjust the photo',
    assets: assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
    journal: [],
    previews: [],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    imageServicesAllowed: true,
    imageService: descriptor,
    maxImageCostMicros,
    requirements: [{ id: 'req-1', text: 'Adjust the photo', status: 'open' }],
    step: 1,
  };
}

async function startFixture(options: Readonly<{ criticVerdict?: 'accept' | 'revise'; withCollectionJournal?: boolean }> = {}) {
  const port = await new Promise<number>((resolve, reject) => {
    const listener = createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address();
      if (!address || typeof address === 'string') return reject(new Error('port-unavailable'));
      listener.close(() => resolve(address.port));
    });
  });
  const criticProposal: GeneralImageProposal = options.criticVerdict === 'revise'
    ? { kind: 'critique', verdict: 'revise', summary: 'Needs repair', issues: ['Repair'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }
    : { kind: 'critique', verdict: 'accept', summary: 'Accepted', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };

  const backend: GeneralImageWorkerBackend = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-guard',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'routine',
      providerReady: true,
      modelRouting: policy,
      imageService: descriptor,
    })),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async req =>
      modelTurn(req, req.role === 'critic' ? criticProposal : { kind: 'question', question: 'Ready?', options: [] }),
    ),
    imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async () => ({
      pixels: candidatePixels,
      summary: 'Edited',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound',
    })),
    imageEditMany: vi.fn<NonNullable<GeneralImageWorkerBackend['imageEditMany']>>(async (_req, count) =>
      Array.from({ length: count }, () => ({
        pixels: candidatePixels,
        summary: 'Variant',
        measurements: {},
        chargedMicros: 100,
        costStatus: 'upper-bound' as const,
      })),
    ),
    selectImageVariant: vi.fn<NonNullable<GeneralImageWorkerBackend['selectImageVariant']>>(async req => ({
      batchId: req.batchId,
      selectionId: req.selectionId,
      requestDigest: req.requestDigest,
      choice: { selectedAlias: req.candidates[0]!.alias, explanation: 'First' },
      receipt: modelTurn(baseContext('task'), criticProposal).receipt,
    })),
  };
  const runner: GeneralImageComputeRunner = {
    available: vi.fn(async () => true),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: parentPixels, report: { summary: 'Local edit', measurements: {} } })),
    cancel: vi.fn(async () => undefined),
  };
  const events: CollectionJournalEvent[] = [];
  const collectionJournal: CollectionJournal | undefined = options.withCollectionJournal
    ? {
        status: 'ready',
        events: () => events,
        eventsSince: after => events.slice(after),
        reserveCapacity: async () => {},
        record: async event => { events.push(event); },
        close: async () => {},
      }
    : undefined;

  service = createGeneralImageWorkerService({ backend, runner, ...(collectionJournal ? { collectionJournal } : {}), origin, token, port });
  await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === null ? 'GET' : 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) },
    body: body === null ? null : JSON.stringify(body),
  });
  return { backend, runner, call, events };
}

describe('worker last-door edit-scope guard across every caller path', () => {
  it('1. ordinary caller: refuses unmasked /v1/image-edit with 422, 0 provider calls, and 0 budget reserved', async () => {
    const f = await startFixture();
    // Budget is 100 (exact price of ONE call): if the refused call reserved anything, the second call would fail with 409.
    expect((await f.call('turn', baseContext('task-ord', false, 100))).status).toBe(200);

    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ord',
      intentEpoch: 0,
      prompt: 'Make it warmer',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();

    // Full budget (100) must still be available once the worker records a task-bound whole-photo grant.
    expect((await f.call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-ord', turnId: 0 })).status).toBe(200);
    const admitted = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ord',
      intentEpoch: 0,
      prompt: 'Make it warmer',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);
    expect(admitted.status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('admits a whole-photo glass edit only after the task-bound explicit grant, even while a crop is deferred', async () => {
    const f = await startFixture();
    const taskId = 'task-glass-scope';
    const context = { ...baseContext(taskId, false, 100), goal: 'Make what you see through the locker glass look real.', glassFallbackPending: true };
    expect((await f.call('turn', context)).status).toBe(200);
    const edit = {
      version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt: 'Relight the locker contents.',
      source, mask: null, imageService: descriptor, maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest;

    const refused = await f.call('image-edit', edit);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ dispatch: 'notSent', reason: 'local-mask-required' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();

    expect((await f.call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId, turnId: 0 })).status).toBe(200);
    expect((await f.call('image-edit', edit)).status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledOnce();
  });

  it('2. variants caller (three options + Try Three More + 2-variant batch): refuses unmasked /v1/image-variants with 422, 0 provider calls, and 0 reservations', async () => {
    const f = await startFixture();
    expect((await f.call('turn', baseContext('task-var', false, 300))).status).toBe(200);

    // Three options (humanSelection: true)
    const threeOptions: GeneralImageImageVariantsRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-var',
      intentEpoch: 0,
      requestId: 'req-three',
      humanSelection: true,
      source,
      mask: null,
      variants: [
        { prompt: 'Option 1', explanation: '1' },
        { prompt: 'Option 2', explanation: '2' },
        { prompt: 'Option 3', explanation: '3' },
      ],
      imageService: descriptor,
      maxCostMicrosPerCall: 100,
      reviewCeilingMicros: 20,
      selectorCeilingMicros: 20,
    };
    const r1 = await f.call('image-variants', threeOptions);
    expect(r1.status).toBe(422);
    expect(await r1.json()).toMatchObject({ code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' });

    // Try Three More (new requestId on same task, still unmasked & no flag)
    const r2 = await f.call('image-variants', { ...threeOptions, requestId: 'req-try-three-more' });
    expect(r2.status).toBe(422);
    expect(await r2.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });

    // Non-human 2-variant batch
    const r3 = await f.call('image-variants', {
      ...threeOptions,
      requestId: 'req-two',
      humanSelection: undefined,
      variants: [{ prompt: 'A', explanation: 'A' }, { prompt: 'B', explanation: 'B' }],
    });
    expect(r3.status).toBe(422);
    expect(await r3.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });

    expect(f.backend.imageEdit).not.toHaveBeenCalled();
    expect(f.backend.imageEditMany).not.toHaveBeenCalled();

    // Budget (300 = 3 * 100) was NOT consumed by the three refused calls, so an authorized batch succeeds after worker grant.
    expect((await f.call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-var', turnId: 0 })).status).toBe(200);
    const admitted = await f.call('image-variants', {
      ...threeOptions,
      requestId: 'req-authorized',
    });
    expect(admitted.status).toBe(200);
    expect(f.backend.imageEditMany).toHaveBeenCalledTimes(1);
  });

  it('3. retries caller: refuses an unmasked retry after a post-provider refusal with 422 and 0 additional provider calls', async () => {
    const f = await startFixture();
    expect((await f.call('turn', baseContext('task-retry', false, 300))).status).toBe(200);

    // First attempt is authorized on turn 0 and reaches the provider, which fails notSent.
    expect((await f.call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-retry', turnId: 0 })).status).toBe(200);
    vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('rate', 'notSent'));
    const failed = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-retry',
      intentEpoch: 0,
      prompt: 'First attempt',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);
    expect(failed.status).toBe(422);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // Next turn arrives without a fresh grant; an unmasked retry (even with a forged body claim) is refused before the provider!
    expect((await f.call('turn', { ...baseContext('task-retry', false, 300), intentEpoch: 1 })).status).toBe(200);
    const retryRefused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-retry',
      intentEpoch: 1,
      prompt: 'Retry without fresh grant',
      source,
      mask: null,
      editScope: { kind: 'whole-photo', taskId: 'task-retry', turnId: 1, grantedBy: 'user-click' },
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);
    expect(retryRefused.status).toBe(422);
    expect(await retryRefused.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('4. repair caller: refuses unmasked REPAIR input with 422 and 0 provider calls', async () => {
    const f = await startFixture({ criticVerdict: 'revise' });
    const ctx = baseContext('task-repair', false, 200);
    expect((await f.call('turn', ctx)).status).toBe(200);
    const produced = await f.call('experiment', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-repair', intentEpoch: 0, program: 'def edit(images, context): pass', assets: [source] });
    expect(produced.status).toBe(200);
    const output = (await produced.json()).workingOutput as GeneralImageWorkingOutputProof;
    expect(output.effectiveMaskSha256).toBeNull();

    const reviewReq: GeneralImageModelRequest = {
      ...ctx,
      role: 'critic',
      routing: { route: 'critic', reason: 'critic' },
      planAllowed: false,
      requirements: [{ id: 'req-1', text: 'Adjust the photo' }],
      previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(parentPixels, 'candidate', 'candidate')],
      workingReview: { outputId: output.outputId, scopeDigest: output.scopeDigest, candidate: parentPixels },
      repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    };
    const reviewed = await f.call('turn', reviewReq);
    expect(reviewed.status).toBe(200);
    const receipt = (await reviewed.json()).workingRepairReview as GeneralImageRepairReviewReceipt;
    const activationReq: GeneralImageRepairActivationRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      purpose: 'reviewed-repair',
      taskId: 'task-repair',
      intentEpoch: 0,
      outputId: output.outputId,
      reviseReviewId: receipt.reviseReviewId,
      reviewSequence: receipt.reviewSequence,
      selectionRevision: 1,
      scopeDigest: output.scopeDigest,
      sourceSha256: output.sourceSha256,
      protectionMaskSha256: output.protectionMaskSha256,
      serviceContextDigest: output.serviceContextDigest!,
      effectiveMaskSha256: output.effectiveMaskSha256,
      width: source.width,
      height: source.height,
      goal: ctx.goal,
      userDirections: [],
      requirements: [{ id: 'req-1', text: 'Adjust the photo' }],
    };
    const activated = await f.call('repair-input/activate', activationReq);
    expect(activated.status).toBe(200);
    const { activationId } = await activated.json() as { activationId: string };

    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-repair',
      intentEpoch: 0,
      prompt: 'Repair unmasked',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
      repairInput: { purpose: 'reviewed-repair', activationId, selectionRevision: 1, scopeDigest: output.scopeDigest, pixels: parentPixels, footprint: { kind: 'task-permission' } },
    } satisfies GeneralImageServiceRequest);

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('5. current-photo caller: refuses unmasked WORKING/CURRENT input with 422 and 0 provider calls', async () => {
    const f = await startFixture({ criticVerdict: 'accept' });
    const ctx = baseContext('task-current', false, 200);
    expect((await f.call('turn', ctx)).status).toBe(200);
    const produced = await f.call('experiment', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-current', intentEpoch: 0, program: 'def edit(images, context): pass', assets: [source] });
    expect(produced.status).toBe(200);
    const output = (await produced.json()).workingOutput as GeneralImageWorkingOutputProof;

    const reviewReq: GeneralImageModelRequest = {
      ...ctx,
      role: 'critic',
      routing: { route: 'critic', reason: 'critic' },
      planAllowed: false,
      requirements: [{ id: 'req-1', text: 'Adjust the photo' }],
      previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(parentPixels, 'candidate', 'candidate')],
      workingReview: { outputId: output.outputId, scopeDigest: output.scopeDigest, candidate: parentPixels },
    };
    const acceptedRes = await f.call('turn', reviewReq);
    expect(acceptedRes.status).toBe(200);
    const accepted = (await acceptedRes.json()).workingAcceptedReview as GeneralImageWorkingAcceptedReview;

    const activationReq: GeneralImageWorkingActivationRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-current',
      intentEpoch: 0,
      outputId: output.outputId,
      acceptedReviewId: accepted.acceptedReviewId,
      selectionRevision: 1,
      scopeDigest: output.scopeDigest,
      sourceSha256: output.sourceSha256,
      protectionMaskSha256: output.protectionMaskSha256,
      serviceContextDigest: output.serviceContextDigest!,
      width: source.width,
      height: source.height,
      goal: ctx.goal,
      userDirections: [],
      requirements: [{ id: 'req-1', text: 'Adjust the photo' }],
    };
    const activated = await f.call('working-input/activate', activationReq);
    expect(activated.status).toBe(200);
    const { activationId } = await activated.json() as { activationId: string };

    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-current',
      intentEpoch: 0,
      prompt: 'Continue on CURRENT unmasked',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
      workingInput: { activationId, selectionRevision: 1, scopeDigest: output.scopeDigest, pixels: parentPixels },
    } satisfies GeneralImageServiceRequest);

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('6. resumed/different task caller: refuses whole-photo flag carried over from an earlier taskId or future turnId', async () => {
    const f = await startFixture();
    expect((await f.call('turn', baseContext('task-resumed-2', false, 200))).status).toBe(200);

    // Flag from task-resumed-1 must NOT authorize task-resumed-2.
    const wrongTask = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-resumed-2',
      intentEpoch: 0,
      prompt: 'Resumed edit',
      source,
      mask: null,
      editScope: { kind: 'whole-photo', taskId: 'task-resumed-1', turnId: 0, grantedBy: 'user-click' },
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);
    expect(wrongTask.status).toBe(422);
    expect(await wrongTask.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });

    // Future turnId (> intentEpoch) must also be refused.
    const futureTurn = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-resumed-2',
      intentEpoch: 0,
      prompt: 'Resumed edit',
      source,
      mask: null,
      editScope: { kind: 'whole-photo', taskId: 'task-resumed-2', turnId: 2, grantedBy: 'user-click' },
      imageService: descriptor,
      maxCostMicros: 100,
    } satisfies GeneralImageServiceRequest);
    expect(futureTurn.status).toBe(422);
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('7. methods caller: refuses unmasked method image-edit with 422 and 0 provider calls (methods are NOT exempt)', async () => {
    const f = await startFixture();
    const definition: GeneralImageMethodDefinition = {
      schema: 'general-image-method-v2',
      name: 'Warm method',
      purpose: 'Warm photo',
      appliesWhen: 'Always',
      excludes: '',
      guidance: '',
      parameters: [],
      referenceSlots: [],
      artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Warm the photo.' }] },
    };
    const contentDigest = await digestGeneralImageMethodDefinition(definition);
    const invocation = { parameters: [], referenceBindings: [] };
    const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(descriptor);

    expect((await f.call('turn', baseContext('task-method', false, 200))).status).toBe(200);
    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-method',
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
      method: { definition, contentDigest, invocation, invocationDigest, serviceContextDigest },
    } satisfies GeneralImageServiceRequest);

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('8. collection children caller: refuses unmasked collection child image-edit with 422, 0 provider calls, and 0 child image reservation', async () => {
    const f = await startFixture({ withCollectionJournal: true });
    const definition: GeneralImageMethodDefinition = {
      schema: 'general-image-method-v2',
      name: 'Collection warm method',
      purpose: 'Warm photo',
      appliesWhen: 'Always',
      excludes: '',
      guidance: '',
      parameters: [],
      referenceSlots: [],
      artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Warm the photo.' }] },
    };
    const contentDigest = await digestGeneralImageMethodDefinition(definition);
    const invocation = { parameters: [], referenceBindings: [] };
    const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(descriptor);
    const sourceIdentity = {
      originalSha256: '1'.repeat(64),
      sourcePixelDigest: await digestGeneralImagePixels(source),
      width: source.width,
      height: source.height,
      encodedBytes: 32,
      decodeRevision: 'general-image-raster-decode-v1' as const,
    };
    const manifest: GeneralImageCollectionManifest = {
      schema: 'general-image-collection-v1',
      collectionId: 'collection-guard',
      members: [{ memberId: 'member-1', index: 0, kind: 'image', source: sourceIdentity, invocation, invocationDigest }],
      method: { methodId: 'method-img', version: 1, contentDigest, parentDigest: null, definition, provenance: { model: 'fixture', route: 'repair' } },
      goal: 'Warm every photo',
      visualRequirements: [{ id: 'req-1', text: 'Warm' }],
      sharePreviews: true,
      shareImageService: true,
      imageService: descriptor,
      serviceContextDigest,
      routingPolicy: policy,
      budgets: { modelMicros: 1_000_000, imageMicros: 100, totalMicros: 1_000_100 },
      canaryPolicy: { kind: 'first-eligible' },
    };
    const admitted = await f.call('collection/admit', {
      version: GENERAL_IMAGE_PROTOCOL,
      manifest,
      manifestDigest: await digestGeneralImageCollectionManifest(manifest),
    });
    expect(admitted.status).toBe(200);
    const receipt = parseGeneralImageCollectionReceipt(await admitted.json());
    expect(receipt).not.toBeNull();
    const parent: GeneralImageCollectionParentRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      collectionId: receipt!.collectionId,
      manifestDigest: receipt!.manifestDigest,
      ledgerId: receipt!.ledgerId,
      admissionId: receipt!.admissionId,
      executionEpoch: receipt!.executionEpoch,
    };
    const childTaskId = 'collection-child-task';
    const itemRes = await f.call('collection/item', {
      ...parent,
      memberId: 'member-1',
      attemptId: 'attempt-1',
      taskId: childTaskId,
      source,
      sourceIdentity,
      deadlineAt: Date.now() + 599_000,
    });
    expect(itemRes.status).toBe(200);

    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: childTaskId,
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
      collectionBinding: {
        collectionId: parent.collectionId,
        manifestDigest: parent.manifestDigest,
        admissionId: parent.admissionId,
        executionEpoch: parent.executionEpoch,
        memberId: 'member-1',
        attemptId: 'attempt-1',
      },
      method: { definition, contentDigest, invocation, invocationDigest, serviceContextDigest },
    } satisfies GeneralImageServiceRequest);

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
    expect(f.events.some(e => e.kind === 'image-settlement' || e.kind === 'image-overage' || e.kind === 'charge')).toBe(false);
  });

  it('9. refuses direct /v1/image-edit and /v1/image-variants requests carrying a forged user-click claim without a worker-held grant (422, 0 dispatches)', async () => {
    const f = await startFixture();
    const taskId = 'forged-claim-task';
    expect((await f.call('turn', baseContext(taskId, false))).status).toBe(200);

    const forgedEdit = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Change the whole photo.',
      source,
      mask: null,
      editScope: { kind: 'whole-photo', taskId, turnId: 0, grantedBy: 'user-click' },
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(forgedEdit.status).toBe(422);
    expect(await forgedEdit.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });

    const forgedVariants = await f.call('image-variants', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      requestId: 'forged-var-1',
      source,
      mask: null,
      editScope: { kind: 'whole-photo', taskId, turnId: 0, grantedBy: 'user-click' },
      variants: [{ prompt: 'Option A', explanation: 'A' }, { prompt: 'Option B', explanation: 'B' }],
      imageService: descriptor,
      maxCostMicrosPerCall: 100,
      reviewCeilingMicros: 20,
      selectorCeilingMicros: 20,
    });
    expect(forgedVariants.status).toBe(422);
    expect(await forgedVariants.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('10. allows unmasked edit with NO scope claim only after authenticated /v1/edit-scope/whole-photo grant for that exact task, refuses a different task, and clears on worker restart', async () => {
    const f1 = await startFixture();
    const taskA = 'granted-task-a';
    const taskB = 'other-task-b';
    expect((await f1.call('turn', baseContext(taskA, false))).status).toBe(200);
    expect((await f1.call('turn', baseContext(taskB, false))).status).toBe(200);

    // Record grant for taskA via dedicated authenticated route.
    const grantRes = await f1.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: taskA,
      turnId: 0,
    });
    expect(grantRes.status).toBe(200);
    expect(await grantRes.json()).toMatchObject({ taskId: taskA, turnId: 0, grantedBy: 'user-click' });

    // Request for taskA with NO scope claim in body -> allowed (200).
    const allowedA = await f1.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: taskA,
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(allowedA.status).toBe(200);
    expect(f1.backend.imageEdit).toHaveBeenCalledTimes(1);

    // Request for different taskB -> refused (422), 0 additional dispatches.
    const refusedB = await f1.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: taskB,
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(refusedB.status).toBe(422);
    expect(await refusedB.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f1.backend.imageEdit).toHaveBeenCalledTimes(1);

    // Restart worker -> in-memory grant table is empty, taskA must fail closed (422).
    await service?.close();
    service = null;
    const f2 = await startFixture();
    expect((await f2.call('turn', baseContext(taskA, false))).status).toBe(200);
    const afterRestart = await f2.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: taskA,
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(afterRestart.status).toBe(422);
    expect(await afterRestart.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f2.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('11. clears the whole-photo grant when the task ends (cancel) and refuses grants for unknown or ended tasks', async () => {
    const f = await startFixture();
    const taskId = 'task-cancel-grant';

    // No active task yet -> grant endpoint refuses (409).
    const beforeTurn = await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    });
    expect(beforeTurn.status).toBe(409);

    expect((await f.call('turn', baseContext(taskId, false))).status).toBe(200);
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    })).status).toBe(200);

    // End task -> grant is cleared and subsequent grant/image-edit fails closed.
    expect((await f.call('cancel', { taskId })).status).toBe(200);
    const grantAfterCancel = await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    });
    expect(grantAfterCancel.status).toBe(409);

    const editAfterCancel = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Warm the photo.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(editAfterCancel.status).toBe(409);
    expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });

  it('12. binds whole-photo grant strictly to current turn N (turn-0 grant cannot authorize turn-1 edit; stale/future turn grant requests fail with 409)', async () => {
    const f = await startFixture();
    const taskId = 'task-turn-bound';
    expect((await f.call('turn', baseContext(taskId, false, 300))).status).toBe(200);

    // Grant for turn 0 authorizes turn 0.
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    })).status).toBe(200);
    expect((await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Turn 0 edit.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    })).status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // Advance task to turn 1 -> turn-0 grant MUST NOT authorize turn-1 edit.
    expect((await f.call('turn', { ...baseContext(taskId, false, 300), intentEpoch: 1 })).status).toBe(200);
    const turn1WithoutFreshGrant = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 1,
      prompt: 'Turn 1 edit without new click.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(turn1WithoutFreshGrant.status).toBe(422);
    expect(await turn1WithoutFreshGrant.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // At turn 1, requesting a stale turn-0 grant or future turn-2 grant MUST fail with 409.
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    })).status).toBe(409);
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 2,
    })).status).toBe(409);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // A fresh grant naming current turn 1 succeeds and authorizes turn-1 edit.
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 1,
    })).status).toBe(200);
    expect((await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 1,
      prompt: 'Turn 1 edit with fresh click.',
      source,
      mask: null,
      imageService: descriptor,
      maxCostMicros: 100,
    })).status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(2);
  });
});
