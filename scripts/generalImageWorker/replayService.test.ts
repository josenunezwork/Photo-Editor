import { afterEach, expect, it } from 'vitest';
import { request } from 'node:http';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from '@/lib/automation/generalImage/binaryTransport';
import { createGeneralImageReplayService, REPLAY_ENGINE_ID } from './replayService';
import { candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_REGION_CHAIN_FEATURE, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelTurnResult, parseGeneralImageRegionChainResult, parseGeneralImageServiceResult, parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';

const origin = 'http://127.0.0.1:36700';
let service: ReturnType<typeof createGeneralImageReplayService> | null = null;
let base: string;
afterEach(async () => { await service?.close(); service = null; });

async function startReplay(regionChain = false) {
  // A new listener needs its own origin in the fetch pool. Teardown closes the old listener's sockets.
  service = createGeneralImageReplayService({ port: 0, origin, regionChain });
  const port = await service.listen();
  base = `http://127.0.0.1:${port}/v1/`;
  return port;
}
const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 2_000_000, planAllowed: false, goal: 'Warm the photo',
  assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: true, imageService: candidateFixtureService, maxImageCostMicros: 1_000_000, requirements: [{ id: 'req-1', text: 'Warm the photo', status: 'open' }], step: 1,
};
async function call(path: string, token = '', body?: unknown, requestOrigin = origin) {
  return fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Origin: requestOrigin, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
async function statusOf(result: Promise<Response>) {
  const response = await result;
  await response.arrayBuffer();
  return response.status;
}
async function connect() {
  const discovery = await (await call('discover')).json() as { challenge: string };
  const response = await call('connect', '', { challenge: discovery.challenge });
  expect(response.status).toBe(200);
  return (await response.json() as { token: string }).token;
}
it('pairs, replays a complete fixture result, cancels and reconnects without a provider', async () => {
  await startReplay();
  expect(await statusOf(call('status'))).toBe(403);
  const token = await connect();
  const statusRes = await call('status', token);
  expect(statusRes.headers.get(IMAGE_PACKET_HEADER)).toBe(IMAGE_PACKET_VERSION);
  const status = parseGeneralImageWorkerStatus(await statusRes.json());
  expect(status?.workerId).toBe(REPLAY_ENGINE_ID);
  const turn = parseGeneralImageModelTurnResult(await (await call('turn', token, planner)).json());
  expect(turn?.proposal.kind).toBe('image-edit');
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', turnId: 0 }))).toBe(200);
  const editPacket = await encodeImagePacket({
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task',
    intentEpoch: 0,
    source,
    mask: null,
    prompt: 'Warm it',
    maxCostMicros: 100_000,
    imageService: candidateFixtureService,
  });
  const editRes = await fetch(base + 'image-edit', {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': IMAGE_PACKET_TYPE,
      Accept: `${IMAGE_PACKET_TYPE}, application/json`,
    },
    body: new Blob([editPacket.bytes as Uint8Array<ArrayBuffer>]),
  });
  expect(editRes.status).toBe(200);
  expect(editRes.headers.get('content-type')).toBe(IMAGE_PACKET_TYPE);
  const decodedEdit = await decodeImagePacket(new Uint8Array(await editRes.arrayBuffer()), new ImagePacketCache()) as { pixels: { width: number; height: number } };
  expect(decodedEdit.pixels).toMatchObject({ width: 1, height: 1 });
  const variants = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, requestId: 'request', humanSelection: true, source, mask: null, variants: Array.from({ length: 3 }, () => ({ prompt: 'Warm it', explanation: 'Warm it' })), imageService: candidateFixtureService, maxCostMicrosPerCall: 100_000, reviewCeilingMicros: 210_000, selectorCeilingMicros: 21_000 };
  const output = await call('image-variants', token, variants);
  expect(output.status).toBe(200);
  expect(output.headers.get('content-type')).toBe('application/x-ndjson');
  const lines = (await output.text()).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
  expect(lines).toHaveLength(4);
  expect(lines.slice(0, 3).every(line => 'outcome' in line)).toBe(true);
  expect(await statusOf(call('cancel', token, { taskId: 'task' }))).toBe(200);
  expect(await statusOf(call('image-variants', token, variants))).toBe(409);
  const reconnected = await connect();
  expect(await statusOf(call('status', reconnected))).toBe(200);
  expect(await statusOf(call('status', token, undefined, 'http://unapproved.invalid'))).toBe(403);
  expect(await statusOf(call('shell', token, { command: 'anything' }))).toBe(404);
});

it('binds an isolated port and still refuses a different Host header before discovery', async () => {
  const actualPort = await startReplay();
  expect(await statusOf(call('discover'))).toBe(200);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const probe = request({ hostname: '127.0.0.1', port: actualPort, path: '/v1/discover', headers: { Origin: origin, Host: 'unapproved.invalid' } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
    probe.on('error', reject); probe.end();
  });
  expect(status).toBe(403);
});

it('replays a protected background edit in one planner turn', async () => {
  await startReplay(true);
  const token = await connect();
  const rgba = Uint8Array.from({ length: 12 * 12 * 4 }, (_, index) => index % 4 === 3 ? 255 : 50);
  const photo = { ...source, width: 12, height: 12, rgbaBase64: Buffer.from(rgba).toString('base64') };
  const { rgbaBase64: _pixels, ...asset } = photo;
  const status = parseGeneralImageWorkerStatus(await (await call('status', token)).json());
  const request = { ...planner, goal: 'Put the bottle in a sunlit kitchen and keep the bottle unchanged', assets: [asset], remainingRegionOperations: 8, regionCapabilities: status?.regionCapabilities };
  const turn = await call(`turn?features=${GENERAL_IMAGE_REGION_CHAIN_FEATURE}`, token, request);
  const proposal = parseGeneralImageModelTurnResult(await turn.json())?.proposal;
  expect(proposal).toMatchObject({ kind: 'chain', edit: { stepId: '$2' } });
  if (proposal?.kind !== 'chain' || !proposal.edit || !('prompt' in proposal.edit)) {
    throw new Error('Expected a replay chain with an image edit.');
  }
  const chainRequest = await call('region-chain', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, assets: [photo] });
  expect(chainRequest.status).toBe(200);
  const result = parseGeneralImageRegionChainResult(await chainRequest.json());
  expect(result).toMatchObject({ attemptedSteps: 2, targetRegionId: expect.any(String) });
  expect(result?.regions[1]?.parentIds).toEqual([result?.regions[0]?.id]);
  const response = await call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, source: photo, mask: null,
    maxCostMicros: 100_000, targetRegionId: result?.targetRegionId, prompt: proposal.edit.prompt,
  });
  expect(response.status).toBe(200);
  const edited = parseGeneralImageServiceResult(await response.json());
  expect(edited).not.toBeNull();
  const pixels = Buffer.from(edited!.pixels.rgbaBase64, 'base64');
  expect(pixels[0]).toBe(75);
  const center = (6 * 12 + 6) * 4;
  expect(pixels.subarray(center, center + 4)).toEqual(Buffer.from(rgba.subarray(center, center + 4)));
});

it('binds whole-photo grant strictly to the current turn in replay service', async () => {
  await startReplay();
  const token = await connect();

  // Turn 0: grant turn 0, verify turn-0 edit admitted.
  expect(await statusOf(call('turn', token, { ...planner, taskId: 'replay-turn-bound', intentEpoch: 0 }))).toBe(200);
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', turnId: 0 }))).toBe(200);
  expect(await statusOf(call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', intentEpoch: 0, source, mask: null, prompt: 'Turn 0', maxCostMicros: 100_000, imageService: candidateFixtureService,
  }))).toBe(200);

  // Advance to turn 1: turn-0 grant does NOT authorize turn 1, stale turn-0 grant request fails 409, fresh turn-1 grant authorizes turn 1.
  expect(await statusOf(call('turn', token, { ...planner, taskId: 'replay-turn-bound', intentEpoch: 1 }))).toBe(200);
  expect(await statusOf(call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', intentEpoch: 1, source, mask: null, prompt: 'Turn 1 ungranted', maxCostMicros: 100_000, imageService: candidateFixtureService,
  }))).toBe(422);
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', turnId: 0 }))).toBe(409);
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', turnId: 2 }))).toBe(409);
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', turnId: 1 }))).toBe(200);
  expect(await statusOf(call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'replay-turn-bound', intentEpoch: 1, source, mask: null, prompt: 'Turn 1 granted', maxCostMicros: 100_000, imageService: candidateFixtureService,
  }))).toBe(200);
});
