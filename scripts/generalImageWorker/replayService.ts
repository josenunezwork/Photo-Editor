import { createHash } from 'node:crypto';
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
import { GENERAL_IMAGE_MAX_WIRE_BYTES, generalImageRegionChainProposalAllowed, parseGeneralImageRegionChainRequest, parseGeneralImageModelRequest, parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import {
  isAdmittedImageEditScope,
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  parseGeneralImageWholePhotoGrantRequest,
  resolveGeneralImageAreaOrigin,
} from '@/lib/automation/generalImage/editScope';
import { parseGeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REGION_CHAIN_FEATURE, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS, type GeneralImageModelRequest, type GeneralImageRegionChainProposal } from '@/lib/automation/generalImage/types';

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { executeGeneralImageRegionChain, GeneralImageTaskRegionRegistry, regionChainAllowsImage, type GeneralImageRegionChainAdmission } from './taskRegionRegistry';

const replayRegionCapabilities = [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] as const;
function replayChain(sourceAssetId: string): GeneralImageRegionChainProposal {
  return {
    kind: 'chain',
    steps: [
      { id: '$1', operation: { kind: 'segment', modelId: SAM31_MODEL_ID, sourceAssetId, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, minCoverage: 0.05, maxCoverage: 0.6, minScore: 0.8, scoreKind: 'predicted-iou' },
      { id: '$2', operation: { kind: 'derive', operation: 'invert', regionIds: ['$1'] }, minCoverage: 0.4, maxCoverage: 0.95, minScore: null, scoreKind: null },
    ],
    edit: { stepId: '$2', prompt: 'Place the bottle in a sunlit kitchen while preserving the bottle.' },
    explanation: 'Protect the bottle, then edit the background.',
  };
}
export const REPLAY_ENGINE_ID = 'replay-engine';
export const REPLAY_ENGINE_LABEL = 'Replay engine — no real generation';

/** A separate, credential-free HTTP peer reuses the recorded e2e scenario; it has no provider or sandbox dispatch. */
export function createGeneralImageReplayService(options: Readonly<{ port: number; origin: string; regionChain?: boolean; criticVerdict?: 'accept' | 'revise'; criticSummary?: string }>) {
  const pairing = createEnginePairing();
  const imageCache = new ImagePacketCache();
  const tasks = new Map<string, { planner: GeneralImageModelRequest; expires: number; cancelled: boolean; wholePhotoGrant?: Readonly<{ turnId: number; expiresAt: number }>; chain?: GeneralImageRegionChainAdmission; registry?: GeneralImageTaskRegionRegistry }>();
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
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      if (request.method === 'GET' && path === '/v1/status') { reply(200, { ...candidateFixtureStatus, workerId: REPLAY_ENGINE_ID, ...(options.regionChain ? { regionCapabilities: replayRegionCapabilities } : {}) }); return; }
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
          const revise = options.criticVerdict === 'revise';
          const summary = revise ? (options.criticSummary ?? 'The locker tops still had a hard cut-out edge.') : REPLAY_ENGINE_LABEL;
          reply(200, generalImageTestTurn(turn, {
            kind: 'critique',
            verdict: revise ? 'revise' : 'accept',
            summary,
            issues: revise ? [summary] : [],
            metRequirementIds: revise ? [] : reqIds,
            unmetRequirementIds: revise ? reqIds : [],
            ...(turn.qualityEvidence && reqIds[0]
              ? {
                  qualityEvidence: {
                    version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
                    viewSetDigest: turn.qualityEvidence.viewSetDigest,
                    findings: [{
                      requirementId: reqIds[0],
                      viewIds: [sourceFull, candFull],
                      bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
                      category: revise ? 'matte-edge' : 'lighting',
                      sourceObservation: revise ? 'Hard edge.' : 'Original tones.',
                      candidateObservation: revise ? summary : 'Replay warm tones.',
                      origin: revise ? 'inherited' : 'intentional-or-valid',
                      disposition: revise ? 'defect' : 'nonissue',
                      severity: revise ? 'minor' : 'none',
                      confidence: 'high',
                      suggestedIntervention: revise ? 'local-compositing' : 'none',
                    } as const],
                  },
                }
              : {}),
          }));
          return;
        }
        if (!turn.imageServicesAllowed || !turn.shareEvidence) { reply(400, { code: 'invalid-request' }); return; }
        if (!tasks.has(turn.taskId) && tasks.size >= 32) { reply(409, { code: 'replay-capacity' }); return; }
        const source = turn.assets.find(asset => asset.role === 'source');
        const chain = options.regionChain && url.searchParams.get('features') === GENERAL_IMAGE_REGION_CHAIN_FEATURE && source && replayChain(source.id);
        if (chain && generalImageRegionChainProposalAllowed({ ...turn, regionChainMaxSteps: GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS }, chain)) {
          tasks.set(turn.taskId, { planner: turn, expires: Date.now() + 15 * 60_000, cancelled: false, chain: { proposal: chain, executed: false, targetRegionId: null } });
          reply(200, generalImageTestTurn(turn, chain)); return;
        }
        tasks.set(turn.taskId, { planner: turn, expires: Date.now() + 15 * 60_000, cancelled: false });
        reply(200, generalImageTestTurn(turn, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Make the photo warmer', explanation: REPLAY_ENGINE_LABEL })); return;
      }
      if (path === '/v1/region-chain') {
        const parsed = parseGeneralImageRegionChainRequest(body);
        const task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task?.chain || task.chain.executed || task.cancelled || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        const registry = new GeneralImageTaskRegionRegistry(parsed.taskId, parsed.assets);
        const source = registry.sourceAsset();
        registry.useIntentEpoch(parsed.intentEpoch);
        task.registry = registry;
        task.chain.executed = true;
        const result = await executeGeneralImageRegionChain(task.chain.proposal, registry, async operation => {
          if (operation.kind === 'derive') return { regions: [registry.derive(operation)], outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false } };
          if (operation.kind !== 'segment') return null;
          const alpha = new Uint8Array(source.width * source.height);
          for (let y = Math.floor(source.height / 4); y < Math.ceil(source.height * 3 / 4); y += 1) {
            const row = y * source.width;
            alpha.fill(255, row + Math.floor(source.width / 3), row + Math.ceil(source.width * 2 / 3));
          }
          const regions = registry.admitNative([{
            id: 'replay-bottle', taskId: parsed.taskId, intentEpoch: parsed.intentEpoch, sourceAssetId: source.id,
            sourceSha256: createHash('sha256').update(decodeGeneralImagePixels(source)!).digest('hex'),
            maskSha256: createHash('sha256').update(alpha).digest('hex'),
            width: source.width, height: source.height, version: 1, provenance: 'model', modelId: SAM31_MODEL_ID,
            checkpointSha256: SAM31_CHECKPOINT_SHA256, score: 0.9, scoreKind: 'predicted-iou', coverage: 1,
            bounds: { x: 0, y: 0, width: source.width, height: source.height }, parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64'),
          }]);
          return { regions, outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } };
        }, new AbortController().signal);
        if (task.cancelled) { reply(409, { code: 'task-cancelled' }); return; }
        task.chain.targetRegionId = result.targetRegionId;
        await replyPacketOrJson(200, result); return;
      }
      if (path === '/v1/edit-scope/whole-photo') {
        // Security boundary mirrors the real worker: same-origin paired app code is the app itself; boundary is one
        // production click-handler caller and zero planner/body/restore/retry/effect reachability. Bound to exact current turn.
        const parsed = parseGeneralImageWholePhotoGrantRequest(body);
        const task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed) { reply(400, { code: 'invalid-request' }); return; }
        if (!task || task.cancelled || parsed.turnId !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        task.wholePhotoGrant = Object.freeze({ turnId: parsed.turnId, expiresAt: task.expires });
        reply(200, { version: parsed.version, taskId: parsed.taskId, turnId: parsed.turnId, grantedBy: 'user-click', expiresAt: task.expires });
        return;
      }
      if (path === '/v1/image-edit') {
        const parsed = parseGeneralImageServiceRequest(body), task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task || task.cancelled || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        if (!regionChainAllowsImage(task.chain, parsed)) { reply(422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }); return; }
        const effective = task.chain?.targetRegionId && task.registry?.matchesAssets([parsed.source, ...(parsed.mask ? [parsed.mask] : [])])
          ? task.registry.getEffectiveMask(task.chain.targetRegionId) : null;
        if (task.chain && !effective) { reply(409, { code: 'task-unavailable' }); return; }
        const hasWorkerWholePhotoGrant = Boolean(
          task.wholePhotoGrant
          && task.wholePhotoGrant.turnId === parsed.intentEpoch
          && task.wholePhotoGrant.turnId === task.planner.intentEpoch
          && task.wholePhotoGrant.expiresAt > Date.now(),
        );
        const maskOrigin = resolveGeneralImageAreaOrigin(parsed.maskOrigin);
        const effectiveMaskIsWholePhotoEngineRegion = Boolean(
          effective !== null
            ? isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(effective, parsed.source.width * parsed.source.height))
            : parsed.mask !== null && maskOrigin !== 'person' && (() => {
              const decoded = decodeGeneralImagePixels(parsed.mask);
              if (!decoded) return true;
              return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, parsed.mask.width * parsed.mask.height));
            })(),
        );
        if (!isAdmittedImageEditScope({
          taskId: parsed.taskId,
          intentEpoch: parsed.intentEpoch,
          hasEffectiveMask: parsed.mask !== null || Boolean(effective),
          effectiveMaskIsWholePhotoEngineRegion,
          hasWorkerWholePhotoGrant,
          editScope: parsed.editScope,
        })) {
          reply(422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' });
          return;
        }
        if (task.chain) task.chain.targetRegionId = null;
        const rgba = new Uint8Array(decodeGeneralImagePixels(parsed.source)!);
        for (let offset = 0; offset < rgba.length; offset += 4) if (!effective || effective[offset / 4]) rgba[offset] = Math.min(255, rgba[offset]! + 25);
        const pixels = encodeGeneralImagePixels(parsed.source.width, parsed.source.height, rgba)!;
        if (task.cancelled || task.expires <= Date.now()) { reply(409, { code: 'task-cancelled' }); return; }
        await replyPacketOrJson(200, { pixels, summary: REPLAY_ENGINE_LABEL, measurements: {}, chargedMicros: parsed.maxCostMicros, costStatus: 'upper-bound' });
        return;
      }
      if (path === '/v1/image-variants') {
        const parsed = parseGeneralImageImageVariantsRequest(body), task = parsed ? tasks.get(parsed.taskId) : undefined;
        if (!parsed || !task || task.cancelled || !parsed.humanSelection || parsed.intentEpoch !== task.planner.intentEpoch) { reply(409, { code: 'task-unavailable' }); return; }
        if (task.expires <= Date.now()) { reply(409, { code: 'task-cancelled' }); return; }
        const hasWorkerWholePhotoGrant = Boolean(
          task.wholePhotoGrant
          && task.wholePhotoGrant.turnId === parsed.intentEpoch
          && task.wholePhotoGrant.turnId === task.planner.intentEpoch
          && task.wholePhotoGrant.expiresAt > Date.now(),
        );
        const variantMaskOrigin = resolveGeneralImageAreaOrigin(parsed.maskOrigin);
        const variantMaskIsWholePhotoEngine = parsed.mask !== null && variantMaskOrigin !== 'person' && (() => {
          const decoded = decodeGeneralImagePixels(parsed.mask);
          if (!decoded) return true;
          return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, parsed.mask.width * parsed.mask.height));
        })();
        if (!isAdmittedImageEditScope({
          taskId: parsed.taskId,
          intentEpoch: parsed.intentEpoch,
          hasEffectiveMask: parsed.mask !== null,
          effectiveMaskIsWholePhotoEngineRegion: variantMaskIsWholePhotoEngine,
          hasWorkerWholePhotoGrant,
          editScope: parsed.editScope,
        })) {
          reply(422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' });
          return;
        }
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
  const criticVerdict = value('--critic-verdict', 'accept') === 'revise' ? 'revise' : 'accept';
  const criticSummary = value('--critic-summary', '') || undefined;
  const url = new URL(origin);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid replay listener configuration.');
  const service = createGeneralImageReplayService({ port, origin, criticVerdict, ...(criticSummary ? { criticSummary } : {}) });
  await service.listen();
  process.stdout.write(`${REPLAY_ENGINE_LABEL}. Listening on 127.0.0.1:${String(port)}. No credentials are read and no provider requests are made.\n`);
  const stop = () => { void service.close().then(() => process.exit(0), () => process.exit(1)); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
