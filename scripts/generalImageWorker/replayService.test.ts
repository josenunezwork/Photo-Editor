import { afterEach, expect, it } from 'vitest';
import { request } from 'node:http';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from '@/lib/automation/generalImage/binaryTransport';
import { createGeneralImageReplayService, REPLAY_ENGINE_ID } from './replayService';
import { candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelTurnResult, parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';

const port = 36702, origin = 'http://127.0.0.1:36700', base = `http://127.0.0.1:${port}/v1/`;
let service: ReturnType<typeof createGeneralImageReplayService> | null = null;
afterEach(async () => { await service?.close(); service = null; });
const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 2_000_000, planAllowed: false, goal: 'Warm the photo',
  assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: true, imageService: candidateFixtureService, maxImageCostMicros: 1_000_000, requirements: [{ id: 'req-1', text: 'Warm the photo', status: 'open' }], step: 1,
};
async function call(path: string, token = '', body?: unknown, requestOrigin = origin) {
  return fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Origin: requestOrigin, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
async function connect() {
  const discovery = await (await call('discover')).json() as { challenge: string };
  const response = await call('connect', '', { challenge: discovery.challenge });
  expect(response.status).toBe(200);
  return (await response.json() as { token: string }).token;
}
it('pairs, replays a complete fixture result, cancels and reconnects without a provider', async () => {
  service = createGeneralImageReplayService({ port, origin }); await service.listen();
  expect((await call('status')).status).toBe(403);
  const token = await connect();
  const statusRes = await call('status', token);
  expect(statusRes.headers.get(IMAGE_PACKET_HEADER)).toBe(IMAGE_PACKET_VERSION);
  const status = parseGeneralImageWorkerStatus(await statusRes.json());
  expect(status?.workerId).toBe(REPLAY_ENGINE_ID);
  const turn = parseGeneralImageModelTurnResult(await (await call('turn', token, planner)).json());
  expect(turn?.proposal.kind).toBe('image-edit');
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
  expect((await call('cancel', token, { taskId: 'task' })).status).toBe(200);
  expect((await call('image-variants', token, variants)).status).toBe(409);
  const reconnected = await connect();
  expect((await call('status', reconnected)).status).toBe(200);
  expect((await call('status', token, undefined, 'http://unapproved.invalid')).status).toBe(403);
  expect((await call('shell', token, { command: 'anything' })).status).toBe(404);
});

it('binds an isolated port and still refuses a different Host header before discovery', async () => {
  service = createGeneralImageReplayService({ port: 0, origin });
  const actualPort = await service.listen();
  const response = await fetch(`http://127.0.0.1:${actualPort}/v1/discover`, { headers: { Origin: origin } });
  expect(response.status).toBe(200);
  await response.body?.cancel();
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const probe = request({ hostname: '127.0.0.1', port: actualPort, path: '/v1/discover', headers: { Origin: origin, Host: 'unapproved.invalid' } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
    probe.on('error', reject); probe.end();
  });
  expect(status).toBe(403);
});
