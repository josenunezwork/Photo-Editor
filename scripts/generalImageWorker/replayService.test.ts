import { afterEach, expect, it } from 'vitest';
import { request } from 'node:http';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from '@/lib/automation/generalImage/binaryTransport';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LAYER_PROGRAM_FEATURE, GENERAL_IMAGE_LAYER_PROGRAM_HEADER } from '@/lib/automation/generalImage/layerProgramContract';
import { createGeneralImageReplayService, REPLAY_ENGINE_ID } from './replayService';
import { candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelTurnResult, parseGeneralImageServiceResult, parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';

const origin = 'http://127.0.0.1:36700';
let service: ReturnType<typeof createGeneralImageReplayService> | null = null;
let base: string;
afterEach(async () => { await service?.close(); service = null; });

async function startReplay(criticVerdict?: 'accept' | 'revise') {
  // A new listener needs its own origin in the fetch pool. Teardown closes the old listener's sockets.
  service = createGeneralImageReplayService({ port: 0, origin, criticVerdict });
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
  expect(await statusOf(call('cancel', token, { taskId: 'task' }))).toBe(200);
  expect(await statusOf(call('image-edit', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source, mask: null, prompt: 'Warm it', maxCostMicros: 100_000, imageService: candidateFixtureService }))).toBe(409);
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

it('replays a masked image edit and preserves the protected subject', async () => {
  await startReplay();
  const token = await connect();
  const rgba = Uint8Array.from({ length: 12 * 12 * 4 }, (_, index) => index % 4 === 3 ? 255 : 50);
  const photo = { ...source, width: 12, height: 12, rgbaBase64: Buffer.from(rgba).toString('base64') };
  const { rgbaBase64: _pixels, ...asset } = photo;
  await call('turn', token, { ...planner, assets: [asset] });
  const alpha = Buffer.alloc(rgba.length, 0);
  for (let y = 0; y < 12; y += 1) for (let x = 0; x < 12; x += 1) {
    if (x < 4 || x > 7 || y < 3 || y > 8) alpha[(y * 12 + x) * 4 + 3] = 255;
  }
  const mask = { ...photo, id: 'mask', name: 'Backdrop', role: 'mask', rgbaBase64: alpha.toString('base64') };
  const response = await call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, source: photo, mask,
    maxCostMicros: 100_000, prompt: 'Warm the backdrop.',
  });
  expect(response.status).toBe(200);
  const edited = parseGeneralImageServiceResult(await response.json());
  expect(edited).not.toBeNull();
  const pixels = Buffer.from(edited!.pixels.rgbaBase64, 'base64');
  expect(pixels[0]).toBe(75);
  const center = (6 * 12 + 6) * 4;
  expect(pixels.subarray(center, center + 4)).toEqual(Buffer.from(rgba.subarray(center, center + 4)));
});

it('replays an on-device plan and refuses an unapproved image-service call', async () => {
  await startReplay('revise');
  const token = await connect();
  const status = await call('status', token);
  expect(status.headers.get(GENERAL_IMAGE_LAYER_PROGRAM_HEADER)).toBe(GENERAL_IMAGE_LAYER_PROGRAM_FEATURE);
  expect(await status.json()).not.toHaveProperty('imageVariants');
  const size = { width: 1, height: 1 };
  const { imageService: _imageService, ...localPlanner } = planner;
  const scene = { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts: [] };
  const response = await call('turn', token, {
    ...localPlanner,
    imageServicesAllowed: false, maxImageCostMicros: 0,
    previews: [renderGeneralImagePreviewFromBytes(1, 1, new Uint8Array([10, 20, 30, 255]), 'source', 'source')],
    layerProgram: {
      mode: 'plan', refusedRungs: [],
      scene,
    },
  });
  expect(response.status).toBe(200);
  expect(parseGeneralImageModelTurnResult(await response.json())?.proposal).toMatchObject({
    kind: 'layer-program-plan',
    pre: [{ kind: 'adjust', node: { type: 'color-temperature' } }],
  });
  const review = await call('turn', token, {
    ...localPlanner, role: 'critic', routing: { route: 'critic', reason: 'critic' },
    imageServicesAllowed: false, maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: 'Warm the photo' }],
    layerProgram: { mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review warmth.', allowedLayerIds: ['warm-photo'] } },
  });
  expect(review.status).toBe(200);
  expect(parseGeneralImageModelTurnResult(await review.json())?.proposal).toMatchObject({
    kind: 'layer-program-review', findings: [{ layerId: 'warm-photo', result: 'fail' }],
  });
  expect(await statusOf(call('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, turnId: 0 }))).toBe(200);
  expect(await statusOf(call('image-edit', token, {
    version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0,
    source, mask: null, prompt: 'Warm it.', maxCostMicros: 100_000,
  }))).toBe(409);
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
