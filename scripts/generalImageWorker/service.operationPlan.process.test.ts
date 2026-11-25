import { GENERAL_IMAGE_LOCAL_SKILL_EVALUATION, GENERAL_IMAGE_LOCAL_SKILL_HEADER, GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID } from '@/lib/automation/generalImage/operationSkillSupport';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_OPERATION_PLAN, GENERAL_IMAGE_OPERATION_PLAN_HEADER, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
  GENERAL_IMAGE_REMOVAL_PLAN, GENERAL_IMAGE_REMOVAL_PLAN_HEADER, GENERAL_IMAGE_TYPED_FAMILIES_HEADER,
  type GeneralImageTypedCoverageFamily } from '@/lib/automation/generalImage/operationRegistry';
import { GENERAL_IMAGE_REMOVAL_PROGRAM_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME, generalImageRemovalWindow } from '@/lib/automation/generalImage/operationRemoval';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest, parseGeneralImageModelTurnResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend } from './service';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import { generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';

const origin = 'http://127.0.0.1:6242';
const token = 'a'.repeat(64);
const goal = 'Center the locker cleanly inside a balanced square frame for the storefront.';
const operations = [
  { kind: 'frame', parameters: { width: 900, height: 900, square: true, margin: 0.1, marginPixels: 0 } },
] as const;
const compound = { kind: 'operation-plan', operations } as const;
const partialGoal = 'Remove the red sticker and center the locker cleanly inside a square frame.';
const cannot = { kind: 'operation-cannot' } as const;
const question = { kind: 'question', question: 'Which color?', options: [] } as const;
const size = { width: 800, height: 600 };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'operation-task', intentEpoch: 0, role: 'planner', goal,
  routingPolicyId: candidateFixtureStatus.modelRouting.policyId, routing: { route: 'routine', reason: 'routine' },
  shareEvidence: true, planAllowed: false, imageServicesAllowed: true, imageService: candidateFixtureStatus.imageService!,
  maxImageCostMicros: candidateFixtureStatus.imageService!.maxCostMicrosPerCall, maxModelCostMicros: 400_000,
  previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
  requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 8,
  assets: [{ id: 'source', role: 'source', name: 'Product', ...size }],
  operationScene: { native: size, working: size, backdrop: 'plain', subject: { x: 130, y: 98, width: 380, height: 450 },
    tilt: null, corners: ['bottom-right'], logoReference: false, upscale: false },
  previews: [renderGeneralImagePreviewFromBytes(size.width, size.height, new Uint8Array(size.width * size.height * 4).fill(255),
    'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
};

let service: ReturnType<typeof createGeneralImageWorkerService> | undefined;
afterEach(async () => { await service?.close(); service = undefined; });

async function setup(reply: GeneralImageProposal, qualified = false,
  experimentalLocalSkillsOrReview?: boolean | ((turn: GeneralImageModelRequest, signal: AbortSignal) => Promise<GeneralImageProposal>),
  enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[]) {
  const experimentalLocalSkills = typeof experimentalLocalSkillsOrReview === 'boolean' ? experimentalLocalSkillsOrReview : false;
  const review = typeof experimentalLocalSkillsOrReview === 'function' ? experimentalLocalSkillsOrReview : undefined;
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => error || !address || typeof address === 'string' ? reject(error ?? new Error('No port')) : resolve(address.port));
    });
  });
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async (turn, signal) => generalImageTestTurn(turn,
    turn.verification && review ? await review(turn, signal) : turn.operationScene ? reply
      : turn.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'The product fits.', issues: [], metRequirementIds: ['req-1'] }
        : question));
  const imageEdit = vi.fn();
  const experiment = vi.fn(async ({ assets }: GeneralImageExperimentRequest) => {
    const source = assets[0]!, mask = decodeGeneralImagePixels(assets[1]!)!;
    const data = decodeGeneralImagePixels(source)!;
    const index = mask.findIndex(value => value === 255);
    data[index - 3] = 128;
    return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(source.width, source.height, data)!,
      report: { summary: 'Removed mark.', measurements: { removalMethod: 3 } } };
  });
  service = createGeneralImageWorkerService({
    origin, token, port, experimentalLocalSkills, ...(enabledTypedFamilies ? { enabledTypedFamilies } : {}),
    backend: { status: async () => candidateFixtureStatus, propose, imageEdit },
    runner: { available: async () => true, experiment, cancel: async () => {},
      ...(qualified ? { qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
        imageId: 'sha256:' + 'b'.repeat(64), revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
      }) } : {}),
    },
  });
  await service.listen();
  const url = `http://127.0.0.1:${port}`;
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const post = (path: 'turn' | 'experiment', body: GeneralImageModelRequest | GeneralImageExperimentRequest, signal?: AbortSignal) => fetch(`${url}/v1/${path}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  return { propose, imageEdit, experiment, turn: (body: GeneralImageModelRequest, signal?: AbortSignal) => post('turn', body, signal),
    compute: (body: GeneralImageExperimentRequest) => post('experiment', body), status: () => fetch(`${url}/v1/status`, { headers }) };
}

describe('operation planner admission', () => {
  it('admits a consented local draft review without granting image edits to the fallback planner', async () => {
    const run = await setup(cannot);
    const base = { ...request, operationScene: undefined };
    const overview = renderGeneralImagePreviewFromBytes(size.width, size.height, new Uint8Array(size.width * size.height * 4).fill(255), 'source', 'source', 512);
    const review: GeneralImageModelRequest = {
      ...base, assignmentId: 'local-assignment', assignmentAllowanceMicros: request.maxImageCostMicros,
      role: 'critic', routing: { route: 'critic', reason: 'critic' }, imageServicesAllowed: false,
      requirements: [{ id: 'req-1', text: goal }], previews: [overview, { ...overview, role: 'candidate', assetId: 'candidate-1' }],
    };
    expect(parseGeneralImageModelRequest(review)).not.toBeNull();
    expect((await run.turn({ ...review, shareEvidence: false })).ok).toBe(false);
    expect((await run.turn({ ...review, imageServicesAllowed: true })).ok).toBe(false);
    expect(run.propose).not.toHaveBeenCalled();
    expect((await run.turn(review)).status).toBe(200);
    expect((await run.turn({ ...base, previews: [] })).status).toBe(409);
    expect((await run.turn({ ...base, previews: [], imageServicesAllowed: false })).status).toBe(200);
    expect(run.propose.mock.calls.map(([turn]) => turn.imageServicesAllowed)).toEqual([false, false]);
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('refuses a forged local skill mode before dispatching a model turn', async () => {
    const run = await setup(cannot, true);
    const response = await run.turn({ ...request, operationScene: { ...request.operationScene!, localSkills: 'evaluation' } });
    expect(response.status).toBe(409);
    expect(run.propose).not.toHaveBeenCalled();
    expect((await run.status()).headers.get(GENERAL_IMAGE_LOCAL_SKILL_HEADER)).toBeNull();
  });

  it('advertises the evaluated capability and keeps worker variants behind their task grant', async () => {
    const run = await setup(cannot, true, true);
    const status = await run.status();
    expect(status.headers.get(GENERAL_IMAGE_LOCAL_SKILL_HEADER)).toBe(GENERAL_IMAGE_LOCAL_SKILL_EVALUATION);
    expect(status.headers.get('access-control-expose-headers')).toContain(GENERAL_IMAGE_LOCAL_SKILL_HEADER);
    const body = { ...request, operationScene: { ...request.operationScene!, localSkills: 'evaluation' as const } };
    expect((await run.turn(body)).status).toBe(200);
    const pixels = encodeGeneralImagePixels(32, 32, new Uint8Array(32 * 32 * 4).fill(255))!;
    expect((await run.compute({ version: GENERAL_IMAGE_PROTOCOL, taskId: body.taskId, intentEpoch: 0,
      program: GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID + ':0', maskRegionIds: ['region_1_1'],
      assets: [{ ...pixels, role: 'source', name: 'Native skill detail', id: 'source' }],
    })).status).toBe(409);
    expect(run.experiment).not.toHaveBeenCalled();
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('refuses forged enabledTypedFamilies by default and advertises opted-in color-variant on status', async () => {
    const offRun = await setup(cannot, true, true);
    expect((await offRun.status()).headers.get(GENERAL_IMAGE_TYPED_FAMILIES_HEADER)).toBeNull();
    const forged = { ...request, operationScene: { ...request.operationScene!, localSkills: 'evaluation' as const, enabledTypedFamilies: ['color-variant' as const] } };
    expect((await offRun.turn(forged)).status).toBe(409);
    expect(offRun.propose).not.toHaveBeenCalled();
    await service?.close();
    service = undefined;

    const onRun = await setup(cannot, true, true, ['color-variant']);
    const status = await onRun.status();
    expect(status.headers.get(GENERAL_IMAGE_TYPED_FAMILIES_HEADER)).toBe('color-variant');
    expect(status.headers.get('access-control-expose-headers')).toContain(GENERAL_IMAGE_TYPED_FAMILIES_HEADER);
    expect((await onRun.turn(forged)).status).toBe(200);
  });

  it('sends a family manual and admits exactly one crop into the fixed local removal program', async () => {
    const mark = { kind: 'remove-mark', parameters: { left: 3800, top: 3900, right: 4800, bottom: 4700 } } as const;
    const run = await setup({ kind: 'operation-plan', operations: [mark] }, true);
    const body = { ...request, goal: 'Remove the see-through red watermark on the door.',
      operationScene: { ...request.operationScene!, markRemoval: true as const } };
    const { crop, mask } = generalImageRemovalWindow(mark.parameters, size)!;
    const pixels = encodeGeneralImagePixels(crop.width, crop.height, new Uint8Array(crop.width * crop.height * 4).fill(255))!;
    const dispatch = { version: GENERAL_IMAGE_PROTOCOL, taskId: body.taskId, intentEpoch: 0, program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID,
      assets: [{ ...pixels, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME, id: 'source', role: 'source' as const }] };
    expect((await run.status()).headers.get(GENERAL_IMAGE_REMOVAL_PLAN_HEADER)).toBe(GENERAL_IMAGE_REMOVAL_PLAN);
    expect((await run.compute(dispatch)).status).toBe(409);
    expect((await run.turn(body)).status).toBe(200);
    const requestSentToPlanner = run.propose.mock.calls[0]![0];
    expect(JSON.parse(prepareGeneralImageModelContract(requestSentToPlanner).metadata).helperManual).toMatchObject({
      unmixOverlayText: { call: expect.stringContaining('unmix_overlay_text') },
      inpaintLocalRegion: { call: expect.stringContaining('inpaint_local_region') },
      otherQualifiedCalls: { productFrame: expect.any(String) },
    });
    expect((await run.compute({ ...dispatch, intentEpoch: 1 })).status).toBe(409);
    expect((await run.compute({ ...dispatch, assets: [{ ...dispatch.assets[0]!, name: 'Different asset' }] })).status).toBe(409);
    expect((await run.compute(dispatch)).status).toBe(200);
    expect((await run.compute(dispatch)).status).toBe(409);
    expect(run.experiment).toHaveBeenCalledOnce();
    const prepared = run.experiment.mock.calls[0]![0];
    expect(prepared.program).toContain('def edit');
    const permission = decodeGeneralImagePixels(prepared.assets[1]!)!;
    expect(permission.filter(value => value === 255)).toHaveLength(mask.width * mask.height);
    expect(permission[(mask.y * crop.width + mask.x) * 4 + 3]).toBe(255);
    expect((await run.turn({ ...body, operationScene: undefined, previews: [] })).status).toBe(200);
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('keeps the consented overview at planner resolution and excludes unavailable or gated-off operations', () => {
    const parsed = parseGeneralImageModelRequest(request)!;
    const contract = prepareGeneralImageModelContract(parsed);
    expect(contract.previews[0]?.metadata).toContain(`"width":${GENERAL_IMAGE_OPERATION_PREVIEW_EDGE}`);
    expect(JSON.stringify(contract.schema)).not.toContain('replace-logo');
    expect(JSON.stringify(contract.schema)).not.toContain('straighten');
    expect(JSON.stringify(contract.schema)).not.toContain('remove-corner-mark');
    expect(validateGeneralImageModelProposal({ proposal: compound }, parsed)).toEqual(compound);
    const partialRequest = parseGeneralImageModelRequest({ ...request, goal: partialGoal,
      operationScene: { ...request.operationScene!, markRemoval: true as const } })!;
    expect(() => validateGeneralImageModelProposal({ proposal: compound }, partialRequest)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'operation-plan',
      operations: [{ kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } }] } }, { ...parsed, goal: 'Remove the old logo badge.' })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: compound }, { ...parsed, operationScene: undefined })).toThrow();
    expect(parseGeneralImageModelRequest({ ...request, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, previews: [{ ...request.previews[0], width: GENERAL_IMAGE_OPERATION_PREVIEW_EDGE + 1 }] })).toBeNull();
  });

  it('admits compound plans through the worker and keeps the original authorization on fallback', async () => {
    const run = await setup(cannot);
    expect((await run.status()).headers.get(GENERAL_IMAGE_OPERATION_PLAN_HEADER)).toBe(GENERAL_IMAGE_OPERATION_PLAN);
    const initial = await run.turn(request);
    expect(initial.status).toBe(200);
    expect(parseGeneralImageModelTurnResult(await initial.json())?.proposal).toEqual(cannot);
    const fallback = await run.turn({ ...request, operationScene: undefined, previews: [] });
    expect(fallback.status).toBe(200);
    expect(parseGeneralImageModelTurnResult(await fallback.json())?.proposal).toEqual(question);
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('refuses an unconsented scene before dispatch and a partial reply after dispatch', async () => {
    const run = await setup(compound);
    expect((await run.turn({ ...request, shareEvidence: false })).ok).toBe(false);
    expect(run.propose).not.toHaveBeenCalled();
    const partial = await run.turn({ ...request, goal: partialGoal, operationScene: { ...request.operationScene!, markRemoval: true as const } });
    expect(partial.status).toBe(422);
    expect(await partial.json()).toMatchObject({ reason: 'invalid-proposal', receipt: { taskId: request.taskId } });
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('rejects paid and program proposals on the device-operation turn', async () => {
    const run = await setup({ kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Reframe it', explanation: goal });
    expect((await run.turn(request)).status).toBe(422);
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('refuses forged enabledTypedFamilies before dispatch and admits configured families with multi-mark crop grants', async () => {
    const forged = await setup(cannot, true);
    expect((await forged.status()).headers.get(GENERAL_IMAGE_TYPED_FAMILIES_HEADER)).toBeNull();
    expect((await forged.turn({
      ...request,
      goal: 'Remove the red promotional text.',
      operationScene: { ...request.operationScene!, markRemoval: true as const, enabledTypedFamilies: ['overlay-text'] },
    })).status).toBe(409);
    expect(forged.propose).not.toHaveBeenCalled();
    await service?.close();
    service = undefined;

    const markA = { kind: 'remove-mark' as const, parameters: { left: 500, top: 500, right: 1500, bottom: 1300 } };
    const markB = { kind: 'remove-mark' as const, parameters: { left: 7800, top: 8000, right: 9200, bottom: 9000 } };
    const configured = await setup({ kind: 'operation-plan', operations: [markA, markB] }, true, false, ['overlay-text', 'old-badge']);
    const status = await configured.status();
    expect(status.headers.get(GENERAL_IMAGE_TYPED_FAMILIES_HEADER)).toBe('overlay-text,old-badge');
    expect(status.headers.get('access-control-expose-headers')).toContain(GENERAL_IMAGE_TYPED_FAMILIES_HEADER);
    // A family not in the worker's enabled list is still refused fail-closed.
    expect((await configured.turn({
      ...request,
      goal: 'Make this locker dark blue.',
      operationScene: { ...request.operationScene!, enabledTypedFamilies: ['color-variant'] },
    })).status).toBe(409);
    expect(configured.propose).not.toHaveBeenCalled();

    const body: GeneralImageModelRequest = {
      ...request,
      goal: 'Remove both margin captions. Keep the locker unchanged.',
      operationScene: { ...request.operationScene!, markRemoval: true as const, enabledTypedFamilies: ['overlay-text', 'old-badge'] },
    };
    expect((await configured.turn(body)).status).toBe(200);
    for (const markOp of [markA, markB]) {
      const { crop } = generalImageRemovalWindow(markOp.parameters, size)!;
      const pixels = encodeGeneralImagePixels(crop.width, crop.height, new Uint8Array(crop.width * crop.height * 4).fill(255))!;
      const dispatch = {
        version: GENERAL_IMAGE_PROTOCOL, taskId: body.taskId, intentEpoch: 0, program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID,
        assets: [{ ...pixels, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME, id: 'source', role: 'source' as const }],
      };
      expect((await configured.compute(dispatch)).status).toBe(200);
    }
    const { crop: extraCrop } = generalImageRemovalWindow(markA.parameters, size)!;
    const extraPixels = encodeGeneralImagePixels(extraCrop.width, extraCrop.height, new Uint8Array(extraCrop.width * extraCrop.height * 4).fill(255))!;
    expect((await configured.compute({
      version: GENERAL_IMAGE_PROTOCOL, taskId: body.taskId, intentEpoch: 0, program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID,
      assets: [{ ...extraPixels, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME, id: 'source', role: 'source' as const }],
    })).status).toBe(409);
    expect(configured.experiment).toHaveBeenCalledTimes(2);
  });
});

function verificationTurns() {
  const bytes = new Uint8Array(size.width * size.height * 4).fill(255);
  const previews = [renderGeneralImagePreviewFromBytes(size.width, size.height, bytes, 'source', 'source', 1024),
    renderGeneralImagePreviewFromBytes(size.width, size.height, bytes, 'candidate', 'candidate', 1024)];
  const { operationScene: _scene, imageService: _imageService, ...plan } = request;
  return (scope: 'edit' | 'preservation' | 'all'): GeneralImageModelRequest => ({
    ...plan, imageServicesAllowed: false, role: 'critic', routing: { route: 'critic', reason: 'critic' }, previews,
    requirements: [{ id: 'req-1', text: goal }], verification: { scope, alternateOperations: [] },
  });
}

it('admits two verifier scopes concurrently under the same task budget and refuses duplicates', async () => {
  let release: () => void = () => {};
  const block = new Promise<void>(resolve => { release = resolve; });
  const run = await setup(cannot, false, async turn => {
    await block;
    return { kind: 'verification', checks: generalImageVerificationRubric(turn).map(({ id }) => ({
      id, result: 'unclear', observation: 'The photo needs a closer look.', defect: null, alternateOperation: null,
    })) };
  });
  const turn = verificationTurns();
  expect((await run.turn(request)).status).toBe(200);
  expect((await run.turn({ ...turn('all'), intentEpoch: 1 })).status).toBe(409);
  expect((await run.turn({ ...turn('all'), shareEvidence: false })).status).toBe(400);
  const started = Promise.all([run.turn(turn('edit')), run.turn(turn('preservation'))]);
  try {
    await vi.waitFor(() => expect(run.propose.mock.calls.filter(([req]) => req.verification)).toHaveLength(2));
    expect((await run.turn(turn('all'))).status).toBe(409);
  } finally {
    release();
  }
  const results = await started;
  expect(results.map(response => response.status)).toEqual([200, 200]);
  expect(run.propose).toHaveBeenCalledTimes(3);
  expect(run.imageEdit).not.toHaveBeenCalled();
});


it('keeps the verifier peer and task alive when one verification request disconnects', async () => {
  let release: () => void = () => {};
  const block = new Promise<void>(resolve => { release = resolve; });
  const run = await setup(cannot, false, async (turn, signal) => {
    await block;
    signal.throwIfAborted();
    return { kind: 'verification', checks: generalImageVerificationRubric(turn).map(({ id }) => ({
      id, result: 'pass', observation: 'The visible result meets the check.', defect: null, alternateOperation: null,
    })) };
  });
  const turn = verificationTurns();
  expect((await run.turn(request)).status).toBe(200);
  const disconnect = new AbortController();
  const edit = run.turn(turn('edit'), disconnect.signal).catch(error => error);
  const preservation = run.turn(turn('preservation'));
  try {
    await vi.waitFor(() => expect(run.propose).toHaveBeenCalledTimes(3));
    disconnect.abort();
    expect(await edit).toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => {
      const calls = run.propose.mock.calls.filter(([req]) => req.verification);
      expect(calls.find(([req]) => req.verification?.scope === 'edit')?.[1].aborted).toBe(true);
      expect(calls.find(([req]) => req.verification?.scope === 'preservation')?.[1].aborted).toBe(false);
    });
  } finally {
    release();
  }
  expect((await preservation).status).toBe(200);
  expect((await run.turn(request)).status).toBe(200);
});

it('admits on-device framing drafts to Ready through controller + worker modelContract for both Sol-shaped and Gemini-shaped reviews, while rejecting wrong framing', async () => {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => error || !address || typeof address === 'string' ? reject(error ?? new Error('No port')) : resolve(address.port));
    });
  });
  let mode: 'sol-accept' | 'gemini-accept' | 'wrong-framing' = 'sol-accept';
  const observedTurnMetadata: Record<string, unknown>[] = [];
  const observedGuidance: string[] = [];
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async turn => {
    const prepared = prepareGeneralImageModelContract(turn);
    observedTurnMetadata.push(JSON.parse(prepared.turnMetadata) as Record<string, unknown>);
    observedGuidance.push(prepared.turnGuidance);
    if (turn.role === 'critic') {
      const raw = mode === 'wrong-framing'
        ? {
          proposal: {
            kind: 'critique',
            verdict: 'revise',
            uncertainReason: null,
            summary: 'The product sits off-center with uneven margins.',
            issues: ['Left and right margins are uneven.'],
            metRequirementIds: [],
            unmetRequirementIds: ['req-1'],
            sourceComparison: {
              revision: 'source-comparison-v2',
              reviewScope: 'individual-item',
              edgeEvidence: 'sufficient',
              requirements: [{ requirementId: 'req-1', sourceObservation: 'Product on plain backdrop.', candidateObservation: 'Product sits off-center.', result: 'unmet' }],
              preservation: { sourceLandmarks: ['Product silhouette'], candidateDifferences: ['Shifted left'], result: 'preserved' },
              preservationChecks: {
                framing: { result: 'fail', observation: 'Margins are visibly uneven.' },
                'framed-detail-preserved': { result: 'pass', observation: 'Product geometry is preserved.' },
              },
            },
          },
        }
        : {
          proposal: {
            kind: 'critique',
            verdict: 'accept',
            uncertainReason: null,
            summary: mode === 'sol-accept'
              ? 'Framed the product cleanly on a 1200 × 900 landscape canvas.'
              : 'Framed the product to 1200 × 900 px with centered balanced margins and crisp detail.',
            issues: [],
            metRequirementIds: ['req-1'],
            unmetRequirementIds: [],
            sourceComparison: {
              revision: 'source-comparison-v2',
              reviewScope: 'individual-item',
              edgeEvidence: 'sufficient',
              requirements: [{
                requirementId: 'req-1',
                sourceObservation: 'Original product photo on plain studio backdrop.',
                candidateObservation: 'Output is 1200 × 900 landscape with centered placement and balanced margins.',
                result: 'met',
              }],
              preservation: {
                sourceLandmarks: ['Product shape and finish'],
                candidateDifferences: ['Padded symmetrically onto a 1200 × 900 landscape canvas'],
                result: 'preserved',
              },
              preservationChecks: {
                framing: { result: 'pass', observation: 'Output is 1200 × 900 with balanced margins.' },
                'framed-detail-preserved': { result: 'pass', observation: 'Proportions and finish match the source.' },
              },
            },
          },
        };
      return generalImageTestTurn(turn, validateGeneralImageModelProposal(raw, turn));
    }
    return generalImageTestTurn(turn, { kind: 'finish', outcome: 'unsupported', summary: 'Legacy fallback reached.', unmet: ['req-1'] });
  });
  service = createGeneralImageWorkerService({
    origin, token, port,
    backend: { status: async () => candidateFixtureStatus, propose, imageEdit: vi.fn() },
    runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
  });
  await service.listen();
  const rawFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (input: Parameters<typeof rawFetch>[0], init?: Parameters<typeof rawFetch>[1]) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const routed = rawUrl.startsWith(GENERAL_IMAGE_WORKER_ORIGIN)
      ? `http://127.0.0.1:${port}${rawUrl.slice(GENERAL_IMAGE_WORKER_ORIGIN.length)}`
      : rawUrl;
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    return rawFetch(routed, { ...init, headers });
  });
  try {
    const worker = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);
    for (const nextMode of ['sol-accept', 'gemini-accept', 'wrong-framing'] as const) {
      mode = nextMode;
      observedTurnMetadata.length = 0;
      observedGuidance.length = 0;
      const publish = vi.fn<import('@/lib/automation/generalImage/types').GeneralImageCanvasPort['publish']>(async () => ({ status: 'cancelled' }));
      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish });
      await controller.start({
        goal: 'Give it a 1200 × 900 landscape crop.',
        assets: [operationTestPhoto(false)],
        sourceKey: null,
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 400_000,
      });
      expect(observedTurnMetadata[0]).toHaveProperty('geometrySummary');
      expect(observedTurnMetadata[0]).not.toHaveProperty('targetChangeSummary');
      expect(observedGuidance[0]).not.toContain('below the minimum for general image edit');
      const snap = controller.getSnapshot();
      if (nextMode === 'wrong-framing') {
        expect(snap.phase).toBe('unsupported');
        expect(snap.candidates[0]?.review).toBe('revise');
        expect(snap.candidates[0]?.reviewSummary).toContain('Margins are visibly uneven.');
      } else {
        expect(snap.phase).toBe('ready');
        expect(snap.delivery?.basis).toBe('accepted');
        expect(snap.candidates[0]?.review).toBe('accepted');
        expect(snap.candidates[0]?.pixels).toMatchObject({ width: 1200, height: 900 });
      }
      controller.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
