import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_OPERATION_PLAN, GENERAL_IMAGE_OPERATION_PLAN_HEADER, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest, parseGeneralImageModelTurnResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend } from './service';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const origin = 'http://127.0.0.1:6242';
const token = 'a'.repeat(64);
const goal = 'Remove the bottom-right badge and frame the product square.';
const operations = [
  { kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } },
  { kind: 'frame', parameters: { width: 900, height: 900, square: true, margin: 0.1, marginPixels: 0 } },
] as const;
const compound = { kind: 'operation-plan', operations } as const;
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

async function setup(reply: GeneralImageProposal) {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => error || !address || typeof address === 'string' ? reject(error ?? new Error('No port')) : resolve(address.port));
    });
  });
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async turn => generalImageTestTurn(turn, turn.operationScene ? reply : question));
  const imageEdit = vi.fn();
  service = createGeneralImageWorkerService({
    origin, token, port, backend: { status: async () => candidateFixtureStatus, propose, imageEdit },
    runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
  });
  await service.listen();
  const url = `http://127.0.0.1:${port}`;
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const turn = (body: GeneralImageModelRequest) => fetch(`${url}/v1/turn`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { propose, imageEdit, turn, status: () => fetch(`${url}/v1/status`, { headers }) };
}

describe('operation planner admission', () => {
  it('keeps the consented overview at planner resolution and excludes unavailable operations', () => {
    const parsed = parseGeneralImageModelRequest(request)!;
    const contract = prepareGeneralImageModelContract(parsed);
    expect(contract.previews[0]?.metadata).toContain(`"width":${GENERAL_IMAGE_OPERATION_PREVIEW_EDGE}`);
    expect(JSON.stringify(contract.schema)).not.toContain('replace-logo');
    expect(JSON.stringify(contract.schema)).not.toContain('straighten');
    expect(validateGeneralImageModelProposal({ proposal: compound }, parsed)).toEqual(compound);
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'operation-plan', operations: [operations[1]] } }, parsed)).toThrow();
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
    const run = await setup({ kind: 'operation-plan', operations: [operations[1]] });
    expect((await run.turn({ ...request, shareEvidence: false })).ok).toBe(false);
    expect(run.propose).not.toHaveBeenCalled();
    const partial = await run.turn(request);
    expect(partial.status).toBe(422);
    expect(await partial.json()).toMatchObject({ reason: 'invalid-proposal', receipt: { taskId: request.taskId } });
    expect(run.imageEdit).not.toHaveBeenCalled();
  });

  it('rejects paid and program proposals on the device-operation turn', async () => {
    const run = await setup({ kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Reframe it', explanation: goal });
    expect((await run.turn(request)).status).toBe(422);
    expect(run.imageEdit).not.toHaveBeenCalled();
  });
});
