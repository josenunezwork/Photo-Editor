import { createServer, type IncomingMessage } from 'node:http';
import {
  decodeImagePacket,
  encodeImagePacket,
  hasRgbaBase64,
  ImagePacketCache,
  IMAGE_PACKET_HEADER,
  IMAGE_PACKET_RASTERS_HEADER,
  IMAGE_PACKET_TYPE,
  IMAGE_PACKET_VERSION,
} from '@/lib/automation/generalImage/binaryTransport';
import { createEnginePairing } from './pairing';
import { replyToRefusedDiscovery } from './discoveryRefusal';
import { candidateFixtureResult, candidateFixtureStatus, streamCandidateFixtureOutcomes } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageModelRequest, parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

export const REPLAY_ENGINE_ID = 'replay-engine';
export const REPLAY_ENGINE_LABEL = 'Replay engine — no real generation';

/** A separate, credential-free HTTP peer reuses the recorded e2e scenario; it has no provider or sandbox dispatch. */
export function createGeneralImageReplayService(options: Readonly<{ port: number; origin: string }>) {
  const pairing = createEnginePairing();
  const imageCache = new ImagePacketCache();
  const tasks = new Map<string, { planner: GeneralImageModelRequest; expires: number; cancelled: boolean }>();
  const server = createServer((request, response) => {
    const release = pairing.hold(request.headers.authorization ?? '');
    const commonHeaders = {
      [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION,
      'Access-Control-Expose-Headers': `${IMAGE_PACKET_HEADER}, ${IMAGE_PACKET_RASTERS_HEADER}`,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': options.origin,
      Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
    };
    const reply = (status: number, value: unknown) => {
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(status, { 'Content-Type': 'application/json', ...commonHeaders });
      response.end(JSON.stringify(value));
    };
    const replyPacketOrJson = async (status: number, value: unknown) => {
      if (response.destroyed || response.writableEnded) return;
      if (status === 200 && typeof request.headers.accept === 'string' && request.headers.accept.includes(IMAGE_PACKET_TYPE) && hasRgbaBase64(value)) {
        const packet = await encodeImagePacket(value);
        response.writeHead(200, { 'Content-Type': IMAGE_PACKET_TYPE, 'Content-Length': String(packet.bytes.byteLength), ...commonHeaders });
        response.end(Buffer.from(packet.bytes.buffer, packet.bytes.byteOffset, packet.bytes.byteLength));
        return;
      }
      reply(status, value);
    };
    async function handle() {
      const local = ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '');
      const address = server.address();
      if (address && typeof address !== 'string' && replyToRefusedDiscovery(request, response, options.origin, `127.0.0.1:${address.port}`)) return;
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
      const body = await readReplayBody(request, imageCache);
      if (path === '/v1/turn') {
        const turn = parseGeneralImageModelRequest(body);
        if (!turn) { reply(400, { code: 'invalid-request' }); return; }
        if (turn.role === 'critic') {
          const reqIds = turn.requirements.map(item => item.id);
          const sourceFull = turn.qualityEvidence?.views.find(v => v.role === 'source' && v.kind === 'individual-full')?.viewId ?? 'source-full';
          const candFull = turn.qualityEvidence?.views.find(v => v.role === 'candidate' && v.kind === 'individual-full')?.viewId ?? 'candidate-full';
          reply(200, generalImageTestTurn(turn, {
            kind: 'critique',
            verdict: 'accept',
            summary: REPLAY_ENGINE_LABEL,
            issues: [],
            metRequirementIds: reqIds,
            unmetRequirementIds: [],
            ...(turn.qualityEvidence && reqIds[0]
              ? {
                  qualityEvidence: {
                    version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
                    viewSetDigest: turn.qualityEvidence.viewSetDigest,
                    findings: [{
                      requirementId: reqIds[0],
                      viewIds: [sourceFull, candFull],
                      bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
                      category: 'lighting',
                      sourceObservation: 'Original tones.',
                      candidateObservation: 'Replay warm tones.',
                      origin: 'intentional-or-valid',
                      disposition: 'nonissue',
                      severity: 'none',
                      confidence: 'high',
                      suggestedIntervention: 'none',
                    } as const],
                  },
                }
              : {}),
          }));
          return;
        }
        if (!turn.imageServicesAllowed || !turn.shareEvidence) { reply(400, { code: 'invalid-request' }); return; }
        if (!tasks.has(turn.taskId) && tasks.size >= 32) { reply(409, { code: 'replay-capacity' }); return; }
        tasks.set(turn.taskId, { planner: turn, expires: Date.now() + 15 * 60_000, cancelled: false });
        reply(200, generalImageTestTurn(turn, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Make the photo warmer', explanation: REPLAY_ENGINE_LABEL })); return;
      }
      if (path === '/v1/image-edit') {
        const parsed = parseGeneralImageServiceRequest(body), task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task || task.cancelled || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        const rgba = new Uint8Array(decodeGeneralImagePixels(parsed.source)!);
        for (let offset = 0; offset < rgba.length; offset += 4) rgba[offset] = Math.min(255, rgba[offset]! + 25);
        const pixels = encodeGeneralImagePixels(parsed.source.width, parsed.source.height, rgba)!;
        if (task.cancelled || task.expires <= Date.now()) { reply(409, { code: 'task-cancelled' }); return; }
        await replyPacketOrJson(200, { pixels, summary: REPLAY_ENGINE_LABEL, measurements: {}, chargedMicros: parsed.maxCostMicros, costStatus: 'upper-bound' });
        return;
      }
      if (path === '/v1/image-variants') {
        const parsed = parseGeneralImageImageVariantsRequest(body), task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task || task.cancelled || !parsed.humanSelection || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        if (task.expires <= Date.now()) { reply(409, { code: 'task-cancelled' }); return; }
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson', ...commonHeaders });
        const outcomes = await streamCandidateFixtureOutcomes(parsed, task.planner, outcome => {
          if (!response.destroyed && !response.writableEnded && !task.cancelled) {
            response.write(JSON.stringify({ outcome }) + '\n');
          }
        });
        if (!response.destroyed && !response.writableEnded) {
          response.end(JSON.stringify({ result: candidateFixtureResult(parsed, outcomes) }) + '\n');
        }
        return;
      }
      if (body && typeof body === 'object' && 'taskId' in body && typeof body.taskId === 'string') {
        const task = tasks.get(body.taskId);
        if (path === '/v1/cancel') { if (task) task.cancelled = true; tasks.delete(body.taskId); reply(200, { cancelled: true }); return; }
        if (path === '/v1/image-variants/finish' && task) { reply(200, { ...body, finished: true }); return; }
      }
      reply(404, { code: 'replay-route-unavailable' });
    }
    void handle().catch(error => {
      if (error instanceof Error && error.message === 'image-transport-mismatch') { reply(415, { code: 'image-transport-mismatch' }); return; }
      if (error instanceof Error && error.message === 'image-cache-miss') { reply(409, { code: 'image-cache-miss' }); return; }
      reply(400, { code: 'invalid-request' });
    }).finally(release);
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

async function readReplayBody(request: IncomingMessage, imageCache: ImagePacketCache): Promise<unknown> {
  const binary = request.headers['content-type'] === IMAGE_PACKET_TYPE;
  if (!binary && request.headers['content-type']?.startsWith('application/vnd.gimpshop.image-packet')) throw new Error('image-transport-mismatch');
  if (!binary && request.headers['content-type'] !== 'application/json') throw new Error('invalid-content-type');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk as Uint8Array); size += bytes.length;
    if (size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('request-too-large');
    chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks);
  return binary ? await decodeImagePacket(bytes, imageCache) : JSON.parse(bytes.toString('utf8')) as unknown;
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
