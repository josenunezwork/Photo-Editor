import { afterEach, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_RASTERS_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from '@/lib/automation/generalImage/binaryTransport';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

async function v1Method(program: string) {
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Binary test', purpose: 'Local copy', appliesWhen: 'Always', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program } };
  const invocation: GeneralImageMethodInvocation = { parameters: [], referenceBindings: [] };
  return { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
}

let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });
it('authenticates versioned binary requests and refuses misses or mismatches before compute', async () => {
  const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([200, 100, 37, 1]))!, id: 'source', name: 'Photo', role: 'source' as const };
  const run = vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, report: { summary: 'Exact bytes', measurements: {} } }));
  const origin = 'http://127.0.0.1:36900';
  service = createGeneralImageWorkerService({ origin, port: 36902, token: 'a'.repeat(64), backend: {
    status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Ready?', options: [] }),
    imageEdit: async () => { throw new Error('No provider calls'); },
  }, runner: { available: async () => true, experiment: run, cancel: async () => {} } });
  await service.listen();
  const headers = { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}`, 'Content-Type': IMAGE_PACKET_TYPE };
  const request = (path: string, body: Uint8Array, authorization = headers.Authorization) => fetch(`http://127.0.0.1:36902/v1/${path}`, { method: 'POST', headers: { ...headers, Authorization: authorization }, body: new Blob([body as Uint8Array<ArrayBuffer>]) });
  const status = await fetch('http://127.0.0.1:36902/v1/status', { headers });
  expect(status.headers.get(IMAGE_PACKET_HEADER)).toBe(IMAGE_PACKET_VERSION);
  const planner: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'binary-task', intentEpoch: 0, role: 'planner', routingPolicyId: candidateFixtureStatus.modelRouting.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1_500_000, planAllowed: true, goal: 'Local edit', assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Local edit', status: 'open' }], step: 1 };
  const turn = await encodeImagePacket(planner);
  expect((await request('turn', turn.bytes)).status).toBe(200);
  const program = 'def edit(images, context): return images["source"]';
  const execution = { version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, program, assets: [source], method: await v1Method(program) };
  const packet = await encodeImagePacket(execution);
  const references = await encodeImagePacket(execution, packet.ids);
  expect((await request('experiment', packet.bytes, 'Bearer invalid')).status).toBe(403);
  const miss = await request('experiment', references.bytes);
  expect(miss.status).toBe(409); expect(await miss.json()).toEqual({ code: 'image-cache-miss' }); expect(run).not.toHaveBeenCalled();
  const result = await request('experiment', packet.bytes);
  expect(result.status).toBe(200); expect(run).toHaveBeenCalledOnce();
  expect(result.headers.get(IMAGE_PACKET_RASTERS_HEADER)).toBe(packet.ids[0]);
  expect((await result.json()).pixels.rgbaBase64).toBe(source.rgbaBase64);
  expect((await request('experiment', references.bytes)).status).toBe(200); expect(run).toHaveBeenCalledTimes(2);
  const binaryResult = await fetch('http://127.0.0.1:36902/v1/experiment', {
    method: 'POST',
    headers: { ...headers, Accept: `${IMAGE_PACKET_TYPE}, application/json` },
    body: new Blob([references.bytes as Uint8Array<ArrayBuffer>]),
  });
  expect(binaryResult.status).toBe(200);
  expect(binaryResult.headers.get('content-type')).toBe(IMAGE_PACKET_TYPE);
  const decodedResult = await decodeImagePacket(new Uint8Array(await binaryResult.arrayBuffer()), new ImagePacketCache()) as { pixels: { rgbaBase64: string } };
  expect(decodedResult.pixels.rgbaBase64).toBe(source.rgbaBase64);
  const mismatch = await fetch('http://127.0.0.1:36902/v1/experiment', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/vnd.gimpshop.image-packet-v99' }, body: 'x' });
  expect(mismatch.status).toBe(415); expect(await mismatch.json()).toEqual({ code: 'image-transport-mismatch' }); expect(run).toHaveBeenCalledTimes(3);
});

it('primes the raster cache via /v1/cache-asset so digest-only binary requests succeed without a 409 round-trip', async () => {
  const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([42, 84, 126, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
  const run = vi.fn(async () => ({ kind: 'candidate' as const, pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, report: { summary: 'Cached', measurements: {} } }));
  const origin = 'http://127.0.0.1:36900';
  service = createGeneralImageWorkerService({ origin, port: 36903, token: 'a'.repeat(64), backend: {
    status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Ready?', options: [] }),
    imageEdit: async () => { throw new Error('No provider calls'); },
  }, runner: { available: async () => true, experiment: run, cancel: async () => {} } });
  await service.listen();
  const authHeaders = { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}` };

  // Refuses malformed/non-source payloads before touching cache.
  const bad = await fetch('http://127.0.0.1:36903/v1/cache-asset', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, source: { ...source, role: 'reference' } }),
  });
  expect(bad.status).toBe(400);

  // Prime cache via /v1/cache-asset without opening a task or requiring SAM.
  const primed = await fetch('http://127.0.0.1:36903/v1/cache-asset', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, source }),
  });
  expect(primed.status).toBe(200);
  const primedJson = await primed.json() as { cached: boolean; sourceSha256: string; width: number; height: number };
  expect(primedJson).toMatchObject({ version: GENERAL_IMAGE_PROTOCOL, cached: true, width: 1, height: 1 });
  expect(primed.headers.get(IMAGE_PACKET_RASTERS_HEADER)).toBe(primedJson.sourceSha256);

  // Open task and send a digest-only binary experiment packet immediately — zero 409 image-cache-miss!
  const planner: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'primed-task', intentEpoch: 0, role: 'planner', routingPolicyId: candidateFixtureStatus.modelRouting.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1_500_000, planAllowed: true, goal: 'Local edit', assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Local edit', status: 'open' }], step: 1 };
  const turn = await encodeImagePacket(planner);
  expect((await fetch('http://127.0.0.1:36903/v1/turn', { method: 'POST', headers: { ...authHeaders, 'Content-Type': IMAGE_PACKET_TYPE }, body: new Blob([turn.bytes as Uint8Array<ArrayBuffer>]) })).status).toBe(200);

  const program = 'def edit(images, context): return images["source"]';
  const execution = { version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, program, assets: [source], method: await v1Method(program) };
  const referenceOnly = await encodeImagePacket(execution, [primedJson.sourceSha256]);
  const hit = await fetch('http://127.0.0.1:36903/v1/experiment', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': IMAGE_PACKET_TYPE },
    body: new Blob([referenceOnly.bytes as Uint8Array<ArrayBuffer>]),
  });
  expect(hit.status).toBe(200);
  expect(run).toHaveBeenCalledOnce();
});
