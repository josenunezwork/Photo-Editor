import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { createGeneralImageWorkerClient, GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/client';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL as version, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { askSetEngineWorker } from '@/ui/automation/agentRun/creative/partner/askSetEngineCanvas';
import { GENERAL_IMAGE_TEST_POLICY as policy, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { attemptsOf, REGIONAL, replay, syntheticScene } from '@/test/secondTryReplay';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

// Every way an automatic second draft can start, from the real flow and spend ledger over HTTP to the real engine and provider
// adapter. Only the provider is a fake, and it keeps what it is sent. The device's own repeat check is given its weakest
// setting (`zone`), so what stops a repeat here is the engine.
const origin = 'http://127.0.0.1:38483';
const token = 'e'.repeat(64);
const TASK = 'near-miss-replay';
const MODEL = 'gemini-nano-banana-3';
const signal = new AbortController().signal;

let service: GeneralImageWorkerService | null = null;
let directory: string | null = null;
afterEach(async () => {
  await service?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
  service = null;
  directory = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject(new Error('No port.')));
  });
});

/** The photo the provider was sent with the white cable painted over, so the reply passes the engine's checks and the flow can judge it. */
async function cleanReply({ mime_type, data }: Readonly<{ mime_type: string; data: string }>, as: 'jpeg' | 'png'): Promise<string> {
  const bytes = Buffer.from(data, 'base64');
  const { width, height, data: pixels } = mime_type === 'image/jpeg' ? jpeg.decode(bytes) : await decodeRgba8Png(bytes);
  const clean = Uint8Array.from(pixels);
  for (let at = 0; at < clean.length; at += 4) if (clean[at]! > 156 || clean[at]! < 100) clean.set([133, 136, 128, 255], at);
  return Buffer.from(as === 'jpeg' ? jpeg.encode({ width, height, data: clean }, 95).data : encodeRgba8Png({ width, height, data: clean })).toString('base64');
}

/** What decides the picture in a posted request, written out here on its own terms (everything except how it is delivered), and the photo sent. */
async function pictureOf(init: RequestInit): Promise<{ key: string; photo: Readonly<{ mime_type: string; data: string }> }> {
  if (typeof init.body === 'string') {
    const { input } = JSON.parse(init.body) as { input: readonly { type: string; mime_type: string; data: string }[] };
    return { key: init.body, photo: input.find(part => part.type === 'image')! };
  }
  const form = await new Response(init.body, { headers: init.body instanceof Blob ? { 'Content-Type': init.body.type } : {} }).formData();
  let key = '';
  for (const [name, value] of form.entries()) {
    if (name === 'stream' || name === 'partial_images') continue;
    key += `${name}=${typeof value === 'string' ? value : Buffer.from(await value.arrayBuffer()).toString('base64')}|`;
  }
  const photo = form.get('image[]') as File;
  return { key, photo: { mime_type: photo.type, data: Buffer.from(await photo.arrayBuffer()).toString('base64') } };
}

async function engine(provider: 'gemini' | 'openai', source: GeneralImageServiceRequest['source'], marked: boolean) {
  const pictures: string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${MODEL}` }], data: [{ id: 'gpt-image-1' }] });
    const { key, photo } = await pictureOf(init);
    pictures.push(key);
    return Response.json(provider === 'openai' ? { data: [{ b64_json: await cleanReply(photo, 'png') }], usage: { input_tokens: 400, output_tokens: 1120, input_tokens_details: { text_tokens: 100, image_tokens: 300 }, output_tokens_details: { image_tokens: 1120 } } }
      : { status: 'completed', model: MODEL, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: await cleanReply(photo, 'jpeg') }] }], usage: { total_input_tokens: 400, total_output_tokens: 1120,
        input_tokens_by_modality: [{ modality: 'text', tokens: 142 }, { modality: 'image', tokens: 258 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }] } });
  };
  const adapter = provider === 'openai' ? createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 })
    : createGeminiFullFrameImageService({ model: MODEL, apiKey: 'fixture-key', maxCostMicrosPerCall: 1_500_000, fetcher });
  const imageService = (await adapter.status(signal))!;
  const port = await freePort();
  directory = await mkdtemp(join(tmpdir(), 'second-try-routes-'));
  const unexpected = async () => { throw new Error('Unexpected compute'); };
  service = createGeneralImageWorkerService({
    port, origin, token, reservationLedgerPath: join(directory, 'ledger.json'),
    backend: {
      status: async () => ({ version, workerId: 'routes', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService }),
      imageEdit: (request, editSignal, onPartial) => adapter.imageEdit(request, editSignal, onPartial),
      propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Ready?', options: [] }),
    },
    runner: { available: async () => true, experiment: unexpected, cancel: async () => undefined },
  });
  await service.listen();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    return realFetch(String(input).replace(GENERAL_IMAGE_WORKER_ORIGIN, `http://127.0.0.1:${port}`), { ...init, headers });
  });
  const client = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);
  const { width, height } = source;
  const permission = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(255))! };
  await client.propose({
    version, taskId: TASK, assignmentId: 'assignment-1', assignmentAllowanceMicros: 9_000_000, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' }, goal: 'Remove the cable.', maxModelCostMicros: 500_000, maxImageCostMicros: 9_000_000,
    assets: [source, permission].map(({ id, name, role }) => ({ id, name, role, width, height })), journal: [], previews: [], planAllowed: true, feedback: '',
    previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
    imageServicesAllowed: true, imageService, requirements: [{ id: 'req-1', text: 'Remove the cable.', status: 'open' }], step: 1,
  }, signal);
  // Every request names the area as the person's, which keeps the engine's separate people check out of this test.
  const fields: Partial<GeneralImageServiceRequest> = { source, imageService, maskOrigin: 'person', quality: 'low', ...(marked ? { framedInput: {
    transform: { source: { width, height }, output: { width, height }, centerX: width / 2, centerY: height / 2, scale: 1, rotation: 0 },
    padding: null, expandsCanvas: false, permission,
  } as GeneralImageServiceRequest['framedInput'] } : {}) };
  return { client, pictures, fields };
}

interface Route { readonly name: string; readonly size?: { width: number; height: number }; readonly graphic?: boolean; readonly allowance?: number; readonly marked?: boolean; readonly set?: boolean; readonly seeThrough?: boolean }
const ROUTES: readonly Route[] = [
  { name: 'ordinary' },
  { name: 'approved graphic', graphic: true, marked: true },
  { name: 'approved graphic, allowance for one extra call', graphic: true, marked: true, allowance: 2 * REGIONAL + 50_000 },
  { name: 'marked area', marked: true },
  { name: 'set', marked: true, set: true, size: { width: 1024, height: 480 } },
  { name: 'small photo', marked: true, size: { width: 1024, height: 480 } },
  { name: 'approved graphic, small photo', graphic: true, marked: true, size: { width: 1024, height: 480 } },
  { name: 'approved graphic, small photo, allowance for one extra call', graphic: true, marked: true, size: { width: 1024, height: 480 }, allowance: 2 * REGIONAL + 50_000 },
  { name: 'see-through patch', marked: true, seeThrough: true },
];

describe('no automatic second draft buys the same picture twice, and Try Again always goes out', () => {
  it.each(ROUTES.flatMap(route => (['gemini', 'openai'] as const).flatMap(provider => [true, false].map(partials => [route.name, provider, partials, route] as const))))(
    '%s, %s, partial pictures %s', async (_name, provider, partials, route) => {
      const size = route.size ?? { width: 1024, height: 1024 };
      const mark = { x: (size.width >> 1) - 20, y: (size.height >> 1) - 12, width: 40, height: 24 };
      const scene = syntheticScene(size, mark);
      if (route.seeThrough) for (let y = mark.y + 2; y < mark.y + 12; y++) for (let x = mark.x + 2; x < mark.x + 12; x++) scene.source.data[(y * size.width + x) * 4 + 3] = 0;
      const { client, pictures, fields } = await engine(provider, { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! }, route.marked === true);
      const worker = route.set ? askSetEngineWorker(client, async () => true) : client;
      const listener = () => undefined;
      const edit = (request: GeneralImageServiceRequest, shown: boolean, options?: Parameters<GeneralImageWorkerPort['imageEdit']>[4]) =>
        worker.imageEdit(request, signal, shown ? listener : undefined, shown ? listener : undefined, options);
      const { outcome, requests, imageEdit } = await replay(scene, {
        first: 'lost', secondLoses: true, ...(route.graphic ? { graphic: true } : {}), ...(route.allowance ? { allowance: route.allowance } : {}),
        ...(route.marked ? { permission: new Uint8Array(size.width * size.height).fill(255) } : {}),
        engine: { fields, imageEdit: (request, _signal, _partial, _dispatch, options) => edit(request, partials, options) },
      });
      expect(requests, attemptsOf(outcome)).toHaveLength(2);
      expect(imageEdit.mock.calls.map(call => call[4])).toEqual([undefined, { refuseRepeat: true }]);
      expect(pictures.length).toBeGreaterThan(0);
      expect(new Set(pictures).size).toBe(pictures.length);

      // The same request as a second try is refused although the other setting for partial pictures would change its body.
      const sent = pictures.length, again = { ...requests[0]!, maxCostMicros: 500_000 };
      for (const shown of [partials, !partials]) {
        await expect(edit(again, shown, { refuseRepeat: true })).rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
      }
      expect(pictures).toHaveLength(sent);
      // Try Again: the same request without the mark is sent each time.
      for (const shown of [partials, !partials]) await edit(again, shown);
      expect(pictures).toHaveLength(sent + 2);
    }, 60_000);
});
