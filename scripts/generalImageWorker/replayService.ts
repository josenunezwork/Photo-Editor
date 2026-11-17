import { createServer, type IncomingMessage } from 'node:http';
import { createEnginePairing } from './pairing';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantProtocol';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

export const REPLAY_ENGINE_ID = 'replay-engine';
export const REPLAY_ENGINE_LABEL = 'Replay engine — no real generation';

/** A separate, credential-free HTTP peer reuses the recorded e2e scenario; it has no provider or sandbox dispatch. */
export function createGeneralImageReplayService(options: Readonly<{ port: number; origin: string }>) {
  const pairing = createEnginePairing();
  const tasks = new Map<string, { planner: GeneralImageModelRequest; expires: number; cancelled: boolean }>();
  const server = createServer((request, response) => {
    const release = pairing.hold(request.headers.authorization ?? '');
    const reply = (status: number, value: unknown) => {
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': options.origin, Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' });
      response.end(JSON.stringify(value));
    };
    async function handle() {
      const local = ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '');
      const address = server.address();
      if (!local || !address || typeof address === 'string' || request.headers.host !== `127.0.0.1:${address.port}` || request.headers.origin !== options.origin) { reply(403, { code: 'forbidden' }); return; }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'Access-Control-Allow-Origin': options.origin, 'Access-Control-Allow-Headers': 'authorization, content-type, accept', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' }); response.end(); return;
      }
      if (await pairing.handle(request, response, options.origin)) return;
      if (!pairing.authorizes(request.headers.authorization ?? '')) { reply(403, { code: 'forbidden' }); return; }
      const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      if (request.method === 'GET' && path === '/v1/status') { reply(200, { ...candidateFixtureStatus, workerId: REPLAY_ENGINE_ID }); return; }
      if (request.method === 'GET' && path === '/v1/delivery-gate/status') { reply(200, { version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 }); return; }
      if (request.method !== 'POST') { reply(404, { code: 'replay-route-unavailable' }); return; }
      for (const [id, task] of tasks) if (task.expires <= Date.now()) { task.cancelled = true; tasks.delete(id); }
      const body = await readReplayBody(request);
      if (path === '/v1/turn') {
        const planner = parseGeneralImageModelRequest(body);
        if (!planner || planner.role !== 'planner' || !planner.imageServicesAllowed || !planner.shareEvidence) { reply(400, { code: 'invalid-request' }); return; }
        if (!tasks.has(planner.taskId) && tasks.size >= 32) { reply(409, { code: 'replay-capacity' }); return; }
        tasks.set(planner.taskId, { planner, expires: Date.now() + 15 * 60_000, cancelled: false });
        reply(200, generalImageTestTurn(planner, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Make the photo warmer', explanation: REPLAY_ENGINE_LABEL })); return;
      }
      if (path === '/v1/image-variants') {
        const parsed = parseGeneralImageImageVariantsRequest(body), task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task || task.cancelled || !parsed.humanSelection || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        const outcomes = await candidateFixtureOutcomes(parsed, task.planner);
        if (task.cancelled || task.expires <= Date.now()) { reply(409, { code: 'task-cancelled' }); return; }
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': options.origin, Vary: 'Origin' });
        for (const outcome of outcomes) response.write(JSON.stringify({ outcome }) + '\n');
        response.end(JSON.stringify({ result: candidateFixtureResult(parsed, outcomes) }) + '\n'); return;
      }
      if (body && typeof body === 'object' && 'taskId' in body && typeof body.taskId === 'string') {
        const task = tasks.get(body.taskId);
        if (path === '/v1/cancel') { if (task) task.cancelled = true; tasks.delete(body.taskId); reply(200, { cancelled: true }); return; }
        if (path === '/v1/image-variants/finish' && task) { reply(200, { ...body, finished: true }); return; }
      }
      reply(404, { code: 'replay-route-unavailable' });
    }
    void handle().catch(() => reply(400, { code: 'invalid-request' })).finally(release);
  });
  server.requestTimeout = 35_000; server.headersTimeout = 10_000; server.maxConnections = 64;
  return {
    listen: () => new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port, '127.0.0.1', () => {
        server.off('error', reject);
        const address = server.address();
        if (address && typeof address !== 'string') resolve(address.port);
        else reject(new Error('Replay listener unavailable.'));
      });
    }),
    close: () => new Promise<void>((resolve, reject) => { for (const task of tasks.values()) task.cancelled = true; tasks.clear(); server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }),
  };
}

async function readReplayBody(request: IncomingMessage): Promise<unknown> {
  if (request.headers['content-type'] !== 'application/json') throw new Error('invalid-content-type');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk as Uint8Array); size += bytes.length;
    if (size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('request-too-large');
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export async function runGeneralImageReplay(args: readonly string[]): Promise<void> {
  const value = (flag: string, fallback: string) => { const at = args.indexOf(flag); return at < 0 ? fallback : args[at + 1] ?? ''; };
  const port = Number(value('--port', '48732')), origin = value('--origin', 'http://127.0.0.1:5173');
  const url = new URL(origin);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid replay listener configuration.');
  const service = createGeneralImageReplayService({ port, origin });
  await service.listen();
  process.stdout.write(`${REPLAY_ENGINE_LABEL}. Listening on 127.0.0.1:${String(port)}. No credentials are read and no provider requests are made.\n`);
  const stop = () => { void service.close().then(() => process.exit(0), () => process.exit(1)); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
