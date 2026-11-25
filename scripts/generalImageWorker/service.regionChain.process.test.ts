import { createServer } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { parseGeneralImageRegionChainResult } from '@/lib/automation/generalImage/protocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT, GENERAL_IMAGE_REGION_CHAIN_FEATURE, type GeneralImageModelRequest, type GeneralImageRegionChainProposal } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { candidateFixtureService, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type Sam31WorkerRunner } from './service';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence } from './paidImageCall';

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const policy = candidateFixtureStatus.modelRouting;
const photo = Uint8Array.from({ length: 8 * 8 * 4 }, (_, index) => index % 4 === 3 ? 255 : 20);
const source = { id: 'source', name: 'Bottle', role: 'source' as const, ...encodeGeneralImagePixels(8, 8, photo)! };
const originalPermission = new Uint8Array(photo.length);
originalPermission.fill(255, 4);
const mask = { id: 'mask', name: 'Permission', role: 'mask' as const, ...encodeGeneralImagePixels(8, 8, originalPermission)! };
const regionCapabilities = [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, scoreModes: [{ promptKind: 'text', scoreKind: 'detector-confidence' }] }] as const;
const context: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, role: 'planner', taskId: 'bottle', intentEpoch: 0, routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' }, planAllowed: false, goal: 'Put the bottle in a sunlit kitchen',
  assets: [source, mask].map(({ rgbaBase64: _rgbaBase64, ...asset }) => asset), journal: [], observations: [], userDirections: [],
  previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, remainingRegionOperations: 8,
  remainingExperiments: 8, maxModelCostMicros: 1_000_000, imageServicesAllowed: true, imageService: candidateFixtureService,
  maxImageCostMicros: candidateFixtureService.maxCostMicrosPerCall, requirements: [{ id: 'req-1', text: 'Kitchen background', status: 'open' }], step: 1, regionCapabilities,
};
const chainRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: context.taskId, intentEpoch: 0, assets: [source, mask] };
const imageRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: context.taskId, intentEpoch: 0, source, mask, maskOrigin: 'person' as const, maxCostMicros: context.maxImageCostMicros, imageService: candidateFixtureService, prompt: 'Replace the background with a sunlit kitchen' };
function chain(): GeneralImageRegionChainProposal {
  return {
    kind: 'chain',
    steps: [
      { id: '$1', operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'bottle', exemplarBox: null } }, minCoverage: 0.2, maxCoverage: 0.3, minScore: 0.8, scoreKind: 'detector-confidence' },
      { id: '$2', operation: { kind: 'derive', operation: 'invert', regionIds: ['$1'] }, minCoverage: 0.7, maxCoverage: 0.8, minScore: null, scoreKind: null },
    ],
    edit: { stepId: '$2', prompt: imageRequest.prompt },
    explanation: 'Protect the bottle before editing',
  };
}

let service: ReturnType<typeof createGeneralImageWorkerService> | undefined;
afterEach(async () => { await service?.close(); service = undefined; });

async function setup(proposal: GeneralImageRegionChainProposal | Readonly<{ kind: 'plan'; requirements: readonly string[]; summary: string; initialAction: GeneralImageRegionChainProposal }>) {
  const port = await new Promise<number>((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address();
      socket.close(error => error || !address || typeof address === 'string' ? reject(error ?? new Error('No port')) : resolve(address.port));
    });
  });
  const backend = {
    status: async () => candidateFixtureStatus,
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => generalImageTestTurn(request, request.regionChainMaxSteps && !request.feedback
      ? proposal : { kind: 'question', question: 'Which part of the photo should stay?', options: [] })),
    imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async () => ({
      pixels: encodeGeneralImagePixels(8, 8, new Uint8Array(photo.length).fill(255))!,
      summary: 'Fixture result', measurements: {}, chargedMicros: context.maxImageCostMicros, costStatus: 'upper-bound',
    })),
  };
  const alpha = new Uint8Array(8 * 8);
  for (let row = 2; row < 6; row += 1) alpha.fill(255, row * 8 + 2, row * 8 + 6);
  const sam31: Sam31WorkerRunner = {
    close: async () => undefined,
    status: async () => ({ version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['text'] }),
    segment: vi.fn<Sam31WorkerRunner['segment']>(async request => ({
      version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: 8, height: 8,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text',
      masks: request.mode === 'text' && request.text === 'person' ? [] : [{ alpha8Base64: Buffer.from(alpha).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }],
      detectedCount: request.mode === 'text' && request.text === 'person' ? 0 : 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
    })),
  };
  const experiment = vi.fn(async () => ({ kind: 'observation' as const, report: { summary: 'Fixture', measurements: {} } }));
  service = createGeneralImageWorkerService({
    port, origin, token, backend, sam31, runner: { available: async () => true, experiment, cancel: async () => undefined },
  });
  await service.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = (path: string, body: unknown, accept = 'application/json') => fetch(`${base}/v1/${path}`, {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: accept }, body: JSON.stringify(body),
  });
  const turn = (request = context, accept?: string) => call(`turn?features=${GENERAL_IMAGE_REGION_CHAIN_FEATURE}`, request, accept);
  return { backend, sam31, call, turn, experiment };
}

it('executes the negotiated local program once and only against its finalized chain target', async () => {
  const program = 'def edit(images, context): return images["source"]';
  const { backend, call, turn, experiment } = await setup({ ...chain(), edit: { stepId: '$2', program } });
  const localContext = { ...context, imageServicesAllowed: false, maxImageCostMicros: 0 };
  const experimentRequest = { ...chainRequest, program };
  expect((await turn(localContext)).status).toBe(502);
  expect((await turn(localContext, GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT)).status).toBe(200);
  expect((await call('experiment', experimentRequest)).status).toBe(409);
  expect(experiment).not.toHaveBeenCalled();

  const response = await call('region-chain', chainRequest);
  expect(response.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await response.json())!;
  const request = { ...experimentRequest, targetRegionId: local.targetRegionId };
  expect(local.targetRegionId).toBe(local.regions[1]?.id);
  expect((await call('experiment', { ...request, targetRegionId: local.regions[0]?.id })).status).toBe(409);
  expect((await call('experiment', { ...request, program: 'different program' })).status).toBe(409);
  expect(experiment).not.toHaveBeenCalled();

  expect((await call('experiment', request)).status).toBe(200);
  expect((await call('experiment', request)).status).toBe(409);
  expect(experiment).toHaveBeenCalledOnce();
  expect(backend.imageEdit).not.toHaveBeenCalled();
});

it('admits the chain only when requested and dispatches the exact measured edit once', async () => {
  const { backend, call, turn } = await setup(chain());
  expect((await call('turn', context)).status).toBe(200);
  expect(backend.propose.mock.lastCall?.[0].regionChainMaxSteps).toBeUndefined();
  backend.propose.mockClear();
  expect((await turn()).status).toBe(200);
  expect((await call('image-edit', imageRequest)).status).toBe(422);
  const response = await call('region-chain', chainRequest);
  expect(response.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await response.json());
  expect(local?.regions.map(region => region.coverage)).toEqual([0.25, 0.75]);
  expect(local?.attemptedSteps).toBe(2);
  expect(local?.targetRegionId).toBe(local?.regions[1]?.id);
  expect((await call('region-chain', chainRequest)).status).toBe(409);
  expect((await call('image-edit', { ...imageRequest, targetRegionId: local?.regions[0]?.id })).status).toBe(422);
  const edit = { ...imageRequest, targetRegionId: local?.targetRegionId };
  const output = await call('image-edit', edit);
  expect(output.status).toBe(200);
  const pixels = decodeGeneralImagePixels((await output.json()).pixels)!;
  expect(pixels[0]).toBe(20);
  expect(pixels[(2 * 8 + 2) * 4]).toBe(20);
  expect(pixels[4]).toBe(255);
  expect((await call('image-edit', edit)).status).toBe(422);
  expect(backend.propose).toHaveBeenCalledTimes(1);
  expect(backend.imageEdit).toHaveBeenCalledTimes(1);
});

it.each(['score', 'coverage'] as const)('refuses to dispatch an image when a later %s bound fails', async bound => {
  const proposal = chain();
  const first = proposal.steps[0]!;
  const failing = bound === 'score'
    ? { ...first, id: '$2', minScore: 0.95 }
    : { ...proposal.steps[1]!, maxCoverage: 0.74 };
  const { backend, call, turn } = await setup({ ...proposal, steps: [first, failing], edit: { stepId: '$1', prompt: imageRequest.prompt } });
  expect((await turn()).status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await (await call('region-chain', chainRequest)).json());
  const refused = await call('image-edit', { ...imageRequest, targetRegionId: local?.regions[0]?.id });
  expect(backend.imageEdit).not.toHaveBeenCalled();
  expect(refused.status).toBe(422);
  expect(local).toMatchObject({ attemptedSteps: 2, targetRegionId: null, regions: [{ coverage: 0.25 }] });
  expect(local?.feedback).toContain(bound === 'score' ? 'detector-confidence 0.9000' : 'coverage 0.7500');
  expect(local?.feedback).toContain('Region chain stopped');
  expect((await turn({ ...context, feedback: local!.feedback })).status).toBe(200);
  expect(backend.propose.mock.lastCall?.[0].feedback).toBe(local!.feedback);
  expect((await call('image-edit', imageRequest)).status).toBe(200);
});

it('admits a chain carried inside plan.initialAction and dispatches its measured edit once', async () => {
  const { backend, call, turn } = await setup({
    kind: 'plan',
    requirements: ['Put the bottle in a sunlit kitchen.'],
    summary: 'Plan and run segment -> invert -> edit in one turn.',
    initialAction: chain(),
  });
  expect((await turn({ ...context, planAllowed: true })).status).toBe(200);
  const response = await call('region-chain', chainRequest);
  expect(response.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await response.json());
  expect(local?.targetRegionId).toBe(local?.regions[1]?.id);
  const output = await call('image-edit', { ...imageRequest, targetRegionId: local?.targetRegionId });
  expect(output.status).toBe(200);
  expect(backend.propose).toHaveBeenCalledTimes(1);
  expect(backend.imageEdit).toHaveBeenCalledTimes(1);
});

it('refuses a region-chain dilate step on an already-grown deterministic overlay-text mask and keeps the single-grown region', async () => {
  const redTextPhoto = Uint8Array.from({ length: 8 * 8 * 4 }, (_, index) => {
    const px = index >> 2;
    const x = px % 8;
    const y = (px - x) / 8;
    const isRed = x >= 2 && x <= 5 && y >= 3 && y <= 4;
    if (index % 4 === 3) return 255;
    if (index % 4 === 0) return isRed ? 220 : 240;
    return isRed ? 20 : 240;
  });
  const textSource = { id: 'source', name: 'TextPhoto', role: 'source' as const, ...encodeGeneralImagePixels(8, 8, redTextPhoto)! };
  const textContext: GeneralImageModelRequest = {
    ...context,
    taskId: 'red-text-chain',
    goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
    assets: [textSource].map(({ rgbaBase64: _rgbaBase64, ...asset }) => asset),
  };
  const dilateChain: GeneralImageRegionChainProposal = {
    kind: 'chain',
    steps: [
      { id: '$1', operation: { kind: 'segment', sourceAssetId: textSource.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'red promotional text', exemplarBox: null } }, minCoverage: 0.05, maxCoverage: 1, minScore: 0.5, scoreKind: 'detector-confidence' },
      { id: '$2', operation: { kind: 'derive', operation: 'dilate', regionIds: ['$1'], radiusPx: 8 }, minCoverage: 0.05, maxCoverage: 1, minScore: null, scoreKind: null },
    ],
    edit: { stepId: '$2', prompt: 'LOCAL EDIT: remove the red promotional text.' },
    explanation: 'Find red text then dilate.',
  };
  const { call, turn } = await setup(dilateChain);
  expect((await turn(textContext)).status).toBe(200);
  const response = await call('region-chain', { version: GENERAL_IMAGE_PROTOCOL, taskId: textContext.taskId, intentEpoch: 0, assets: [textSource] });
  expect(response.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await response.json());
  expect(local?.targetRegionId).toBeNull();
  expect(local?.regions).toHaveLength(1);
  expect(local?.regions[0]?.alreadyGrown).toBe(true);
  expect(local?.feedback).toContain('already-grown overlay-text mask');
  expect(local?.feedback).toContain(local!.regions[0]!.id);
});

it('permits one retry of a region-chain image-edit after a pre-image upstream failure and still refuses any third attempt', async () => {
  const { backend, call, turn } = await setup(chain());
  expect((await turn()).status).toBe(200);
  const chainRes = await call('region-chain', chainRequest);
  expect(chainRes.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await chainRes.json());
  const edit = { ...imageRequest, targetRegionId: local?.targetRegionId };

  let attempts = 0;
  backend.imageEdit.mockImplementation(async () => {
    attempts += 1;
    if (attempts === 1) {
      const receipt = { chargedMicros: 0, costStatus: 'reported' as const, reservedMicros: context.maxImageCostMicros, usageStatus: 'not-billed-provider-docs' as const };
      throw attachAdapterSettlementEvidence(
        new ImageServiceFailure('unknown', 'sent', 'The image service could not complete the request.', undefined, undefined, receipt),
        { quoteMicros: context.maxImageCostMicros, failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true, invalidUsageFlag: false },
      );
    }
    return {
      pixels: encodeGeneralImagePixels(8, 8, new Uint8Array(photo.length).fill(255))!,
      summary: 'Recovered fixture result', measurements: {}, chargedMicros: context.maxImageCostMicros, costStatus: 'upper-bound',
    };
  });

  const first = await call('image-edit', edit);
  expect(first.status).toBe(422);
  expect(await first.json()).toMatchObject({
    code: 'image-service-failed',
    kind: 'unknown',
    dispatch: 'sent',
    receipt: { chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs' },
  });

  // Single automatic retry on the exact same region-chain target succeeds.
  const retry = await call('image-edit', edit);
  expect(retry.status).toBe(200);
  // Any subsequent call is still refused.
  expect((await call('image-edit', edit)).status).toBe(422);
  expect(backend.imageEdit).toHaveBeenCalledTimes(2);
});

it('permits one retry of a region-chain image-edit after a not-billed HTTP 400 pre-image upstream failure', async () => {
  const { backend, call, turn } = await setup(chain());
  expect((await turn()).status).toBe(200);
  const chainRes = await call('region-chain', chainRequest);
  expect(chainRes.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await chainRes.json());
  const edit = { ...imageRequest, targetRegionId: local?.targetRegionId };

  let attempts = 0;
  backend.imageEdit.mockImplementation(async () => {
    attempts += 1;
    if (attempts === 1) {
      const receipt = { chargedMicros: 0, costStatus: 'reported' as const, reservedMicros: context.maxImageCostMicros, usageStatus: 'not-billed-provider-docs' as const };
      throw attachAdapterSettlementEvidence(
        new ImageServiceFailure('input', 'sent', 'The image service could not complete the request.', undefined, undefined, receipt),
        { quoteMicros: context.maxImageCostMicros, failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true, invalidUsageFlag: false },
      );
    }
    return {
      pixels: encodeGeneralImagePixels(8, 8, new Uint8Array(photo.length).fill(255))!,
      summary: 'Recovered fixture result', measurements: {}, chargedMicros: context.maxImageCostMicros, costStatus: 'upper-bound',
    };
  });

  const first = await call('image-edit', edit);
  expect(first.status).toBe(422);
  expect(await first.json()).toMatchObject({
    code: 'image-service-failed',
    kind: 'input',
    dispatch: 'sent',
    receipt: { chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs' },
  });

  const retry = await call('image-edit', edit);
  expect(retry.status).toBe(200);
  expect((await call('image-edit', edit)).status).toBe(422);
  expect(backend.imageEdit).toHaveBeenCalledTimes(2);
});

it('does NOT keep a region-chain image-edit target open for automatic retry after a safety or policy block', async () => {
  const { backend, call, turn } = await setup(chain());
  expect((await turn()).status).toBe(200);
  const chainRes = await call('region-chain', chainRequest);
  expect(chainRes.status).toBe(200);
  const local = parseGeneralImageRegionChainResult(await chainRes.json());
  const edit = { ...imageRequest, targetRegionId: local?.targetRegionId };

  const upstreamFailure = {
    httpStatus: 400,
    message: 'Image generation blocked due to safety violations. Please modify your input and retry.',
  };
  backend.imageEdit.mockImplementation(async () => {
    const receipt = {
      chargedMicros: 0,
      costStatus: 'reported' as const,
      reservedMicros: context.maxImageCostMicros,
      usageStatus: 'not-billed-provider-docs' as const,
      upstreamFailure,
    };
    throw attachAdapterSettlementEvidence(
      new ImageServiceFailure('input', 'sent', 'The image service could not complete the request.', undefined, undefined, receipt),
      { quoteMicros: context.maxImageCostMicros, failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true, upstreamFailure, invalidUsageFlag: false },
    );
  });

  const first = await call('image-edit', edit);
  expect(first.status).toBe(422);
  expect(await first.json()).toMatchObject({
    code: 'image-service-failed',
    kind: 'input',
    dispatch: 'sent',
    receipt: { chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs', upstreamFailure },
  });

  // A second immediate image-edit reusing the same region-chain target must be refused without calling backend.imageEdit again.
  const second = await call('image-edit', edit);
  expect(second.status).toBe(422);
  expect(backend.imageEdit).toHaveBeenCalledTimes(1);
});
