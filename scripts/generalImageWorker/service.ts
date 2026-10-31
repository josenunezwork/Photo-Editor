import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Sam2CleanupUncertainError } from './sam2Runner';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposalForRole, parseGeneralImageRegionRequest, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageRegionCapability, GeneralImageRegionOutcome, GeneralImageRegionResource, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, type Sam2Request, type Sam2Response, type Sam2Status } from '@/lib/segmentation/sam2Protocol';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response, type Sam31Status } from '@/lib/segmentation/sam31Protocol';

export interface GeneralImageWorkerBackend {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageProposal>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}
export interface GeneralImageComputeRunner {
  available(): Promise<boolean>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  cancel(taskId: string): Promise<void>;
  drain?(): Promise<void>;
}
export interface Sam2WorkerRunner { status(signal: AbortSignal): Promise<Sam2Status>; segment(request: Sam2Request, signal: AbortSignal): Promise<Sam2Response>; close(): Promise<void> }
export interface Sam31WorkerRunner { status(signal: AbortSignal): Promise<Sam31Status>; segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>; close(): Promise<void> }
export interface GeneralImageWorkerServiceOptions { readonly backend: GeneralImageWorkerBackend; readonly runner: GeneralImageComputeRunner; readonly sam2?: Sam2WorkerRunner; readonly sam31?: Sam31WorkerRunner; readonly origin?: string; readonly port?: number; readonly token?: string; readonly workerId?: string }
export interface GeneralImageWorkerService { readonly pairUri: string; readonly token: string; listen(): Promise<void>; close(): Promise<void> }
const HOST = '127.0.0.1'; const PORT = 48732; const MAX_TASKS = 128;
interface TaskGrant { readonly expires: number; readonly maxCost: number; readonly identity: string; readonly assets: GeneralImageModelRequest['assets']; readonly images: boolean; calls: number; experiments: number; imageCalls: number; regionCalls: number; cost: number; intentEpoch: number | null; revoked: boolean; regions: GeneralImageTaskRegionRegistry | null }
interface Operation { taskId: string | null; readonly controller: AbortController; readonly settled: Promise<void>; settle(): void; cleanup: Promise<void> | null }
function allowedOrigin(origin: string): boolean {
  try { const u = new URL(origin); return u.origin === origin && !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === HOST)); }
  catch { return false; }
}
function local(address: string | undefined): boolean { return address === HOST || address === '::1' || address === '::ffff:127.0.0.1'; }
function send(response: ServerResponse, status: number, value: unknown, origin?: string): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
  response.end(JSON.stringify(value));
}
async function readBody(request: IncomingMessage, maximum: number, signal: AbortSignal): Promise<unknown> {
  if (request.headers['content-type'] !== 'application/json') throw new Error('invalid-content-type');
  const declared = request.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new Error('body-too-large');
  const chunks: Buffer[] = []; let size = 0;
  const stop = () => request.destroy();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 10_000);
  try {
    for await (const part of request) {
      if (signal.aborted) throw new Error('cancelled');
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      size += chunk.length; if (size > maximum) throw new Error('body-too-large'); chunks.push(chunk);
    }
    if (signal.aborted) throw new Error('cancelled');
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
}

function regionAssets(assets: readonly GeneralImageAsset[]): readonly GeneralImageAsset[] | null {
  const source = assets.find(asset => asset.role === 'source');
  const masks = assets.filter(asset => asset.role === 'mask');
  return source && assets.filter(asset => asset.role === 'source').length === 1 && masks.length <= 1 ? [source, ...masks] : null;
}

/** The first pixel-bearing request pins the source and original protection asset. */
function taskRegions(grant: TaskGrant, taskId: string, assets: readonly GeneralImageAsset[]): GeneralImageTaskRegionRegistry | null {
  const admitted = regionAssets(assets);
  if (!admitted) return null;
  const declared = grant.assets.filter(asset => asset.role === 'source' || asset.role === 'mask');
  if (declared.length !== admitted.length || !admitted.every((asset, index) => {
    const expected = declared[index]!;
    return asset.id === expected.id && asset.name === expected.name && asset.role === expected.role && asset.width === expected.width && asset.height === expected.height;
  })) return null;
  if (grant.regions === null) {
    try { grant.regions = new GeneralImageTaskRegionRegistry(taskId, admitted); }
    catch { return null; }
  }
  return grant.regions.matchesAssets(admitted) ? grant.regions : null;
}

function advanceIntent(grant: TaskGrant, epoch: number): boolean {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || (grant.intentEpoch !== null && epoch < grant.intentEpoch)) return false;
  grant.intentEpoch = epoch;
  return grant.regions === null || grant.regions.useIntentEpoch(epoch);
}

function sourceDigest(asset: GeneralImageAsset): string | null {
  const rgba = decodeGeneralImagePixels(asset);
  return rgba ? createHash('sha256').update(rgba).digest('hex') : null;
}

function enforceEffectiveMask(outcome: GeneralImageExperimentOutcome, source: GeneralImageAsset, mask: GeneralImageAsset): GeneralImageExperimentOutcome | null {
  if (outcome.kind !== 'candidate') return outcome;
  const before = decodeGeneralImagePixels(source); const candidate = decodeGeneralImagePixels(outcome.pixels); const support = decodeGeneralImagePixels(mask);
  if (!before || !candidate || !support || before.length !== candidate.length || before.length !== support.length) return null;
  const clamped = candidate.slice();
  for (let offset = 0; offset < clamped.length; offset += 4) if (support[offset + 3] === 0) clamped.set(before.subarray(offset, offset + 4), offset);
  const pixels = encodeGeneralImagePixels(source.width, source.height, clamped);
  return pixels ? { ...outcome, pixels } : null;
}

function sam2Capabilities(status: Sam2Status | null): readonly GeneralImageRegionCapability[] {
  return status?.state === 'ready' ? [{ modelId: status.modelId, checkpointSha256: status.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] : [];
}
function sam31Capabilities(status: Sam31Status | null): readonly GeneralImageRegionCapability[] {
  return status?.state === 'ready' ? [{ modelId: status.modelId, checkpointSha256: status.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }] : [];
}

/** Pairing grants access to this local broker; each task has independently spent, non-renewable limits. */
export function createGeneralImageWorkerService(options: GeneralImageWorkerServiceOptions): GeneralImageWorkerService {
  const port = options.port ?? PORT; const origin = options.origin ?? 'http://127.0.0.1:5173'; const token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token) || !allowedOrigin(origin) || !Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid local worker pairing configuration.');
  const grants = new Map<string, TaskGrant>(); const revokedUnknown = new Set<string>();
  let active: Operation | null = null; let controls = 0; let closing = false;
  const retireGrant = (grant: TaskGrant): void => { grant.revoked = true; grant.regions = null; };
  /** The fixed-size grant map is swept even while its task is idle, so expired pixel pins cannot linger. */
  const sweepExpired = (): void => { const now = Date.now(); for (const grant of grants.values()) if (!grant.revoked && grant.expires <= now) retireGrant(grant); };
  const expirySweep = setInterval(sweepExpired, Math.min(30_000, GENERAL_IMAGE_LIMITS.taskTimeoutMs));
  expirySweep.unref();
  const cleanup = (operation: Operation): Promise<void> => {
    if (!operation.cleanup) operation.cleanup = operation.taskId ? options.runner.cancel(operation.taskId) : Promise.resolve();
    return operation.cleanup;
  };
  const cancel = async (id: string): Promise<void> => {
    const grant = grants.get(id);
    if (grant) retireGrant(grant);
    else { if (revokedUnknown.size >= MAX_TASKS && !revokedUnknown.has(id)) throw new Error('task-limit'); revokedUnknown.add(id); }
    const operation = active?.taskId === id ? active : null;
    if (operation) {
      operation.controller.abort();
      await cleanup(operation);
      await operation.settled;
    }
  };
  const liveGrant = (id: string): TaskGrant | null => {
    const grant = grants.get(id);
    if (!grant || grant.revoked) return null;
    if (grant.expires <= Date.now()) { retireGrant(grant); return null; }
    return grant;
  };
  const region = async (request: NonNullable<ReturnType<typeof parseGeneralImageRegionRequest>>, grant: TaskGrant, signal: AbortSignal): Promise<GeneralImageRegionResult | null> => {
    if (grant.regionCalls >= 8) return null;
    const registry = taskRegions(grant, request.taskId, request.assets);
    if (!registry || !advanceIntent(grant, request.intentEpoch)) return null;
    grant.regionCalls += 1;
    if (request.operation.kind === 'derive') {
      try { const regions = [registry.derive(request.operation)]; return { regions, outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false } }; }
      catch { return null; }
    }
    const parent = request.operation.kind === 'refine' ? registry.reference(request.operation.regionId) : null;
    const modelId = request.operation.kind === 'segment' ? request.operation.modelId : parent?.modelId;
    if (!modelId || (request.operation.kind === 'refine' && (!parent || !registry.reserveRefine(request.operation.regionId) || request.operation.prompt.kind !== 'geometric'))) return null;
    const source = registry.sourceAsset(); const sourceSha256 = sourceDigest(source);
    if (!sourceSha256) return null;
    const prompt = request.operation.prompt;
    const input = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 };
    let resources: GeneralImageRegionResource[]; let outcome: GeneralImageRegionOutcome;
    if (modelId === SAM2_MODEL_ID && options.sam2 && prompt.kind === 'geometric') {
      const response = await options.sam2.segment({ version: SAM2_VERSION, requestId: `region_${grant.regionCalls}`, source: input, prompts: { foreground: prompt.foreground, background: prompt.background, box: prompt.box } }, signal);
      if (response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height || response.modelId !== SAM2_MODEL_ID || response.checkpointSha256 !== SAM2_CHECKPOINT_SHA256) return null;
      resources = response.masks.map((mask, index) => ({ id: `region_${grant.regionCalls}_${index + 1}`, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: source.id, sourceSha256, maskSha256: createHash('sha256').update(Buffer.from(mask.alpha8Base64, 'base64')).digest('hex'), width: source.width, height: source.height, provenance: 'model', modelId: response.modelId, checkpointSha256: response.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: source.width, height: source.height }, coverage: 1, score: mask.confidence, scoreKind: 'predicted-iou', parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, alpha8Base64: mask.alpha8Base64 }));
      outcome = { kind: 'alternatives', matchedCount: resources.length, returnedCount: resources.length, hasMore: false };
    } else if (modelId === SAM31_MODEL_ID && options.sam31 && !(prompt.kind === 'text' && prompt.exemplarBox !== null)) {
      const response = await options.sam31.segment(prompt.kind === 'geometric'
        ? { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'interactive', prompts: { foreground: prompt.foreground, background: prompt.background, box: prompt.box } }
        : { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'text', text: prompt.text }, signal);
      if (response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
      resources = response.masks.map((mask, index) => ({ id: `region_${grant.regionCalls}_${index + 1}`, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: source.id, sourceSha256, maskSha256: createHash('sha256').update(Buffer.from(mask.alpha8Base64, 'base64')).digest('hex'), width: source.width, height: source.height, provenance: 'model', modelId: response.modelId, checkpointSha256: response.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: source.width, height: source.height }, coverage: 1, score: mask.score, scoreKind: mask.scoreKind, parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, alpha8Base64: mask.alpha8Base64 }));
      const discovered = response as Sam31Response & Readonly<{ detectedCount?: number; hasMore?: boolean }>;
      outcome = { kind: prompt.kind === 'text' ? 'instances' : 'alternatives', matchedCount: discovered.detectedCount ?? resources.length, returnedCount: resources.length, hasMore: discovered.hasMore ?? false };
    } else return null;
    if (resources.length === 0) return outcome.matchedCount === 0 && !outcome.hasMore ? { regions: [], outcome } : null;
    try { const regions = registry.admitNative(resources); return regions.length === outcome.returnedCount ? { regions, outcome } : null; }
    catch { return null; }
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => send(response, 500, { code: 'worker-failed' }, origin));
  });
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    sweepExpired();
    const exactOrigin = local(request.socket.remoteAddress) && request.headers.host === `${HOST}:${port}` && request.headers.origin === origin;
    if (request.method === 'OPTIONS' && exactOrigin) {
      response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' }); response.end(); return;
    }
    const credential = Buffer.from(request.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${token}`);
    if (!exactOrigin || credential.length !== expected.length || !timingSafeEqual(credential, expected)) { send(response, 403, { code: 'forbidden' }); return; }
    if (closing) { send(response, 503, { code: 'worker-closing' }, origin); return; }
    let operation: Operation | null = null; let control = false; let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();
    const disconnect = () => {
      if (response.writableEnded) return;
      controller.abort();
      if (operation?.taskId) {
        const grant = grants.get(operation.taskId); if (grant) grant.revoked = true;
        void cleanup(operation).catch(() => undefined);
      }
    };
    request.once('aborted', disconnect); response.once('close', disconnect);
    try {
      const path = new URL(request.url ?? '/', `http://${HOST}`).pathname;
      const isControl = (request.method === 'GET' && ['/v1/status', '/v1/sam/status'].includes(path)) || (request.method === 'POST' && path === '/v1/cancel');
      const isOperation = request.method === 'POST' && ['/v1/turn', '/v1/experiment', '/v1/image-edit', '/v1/region', '/v1/sam/segment'].includes(path);
      if (!isControl && !isOperation) { send(response, 404, { code: 'not-found' }, origin); return; }
      if (isControl) { if (controls >= 2) { send(response, 429, { code: 'busy' }, origin); return; } controls += 1; control = true; }
      else {
        if (active) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        let settle!: () => void;
        operation = { taskId: null, controller, cleanup: null, settled: new Promise<void>(resolve => { settle = resolve; }), settle: () => settle() };
        active = operation;
      }
      timer = setTimeout(() => { controller.abort(); if (operation) void cleanup(operation).catch(() => undefined); }, 90_000);
      if (path === '/v1/status') {
        const status = await options.backend.status(controller.signal);
        const ready = await options.runner.available();
        const samStatus = options.sam2 ? await options.sam2.status(controller.signal) : null;
        const sam31Status = options.sam31 ? await options.sam31.status(controller.signal) : null;
        if (!controller.signal.aborted) send(response, 200, { ...status, runtime: ready ? 'ready' : 'unavailable', regionCapabilities: [...sam2Capabilities(samStatus), ...sam31Capabilities(sam31Status)] }, origin);
        return;
      }
      if (path === '/v1/sam/status') {
        const status = options.sam2 ? await options.sam2.status(controller.signal) : { version: SAM2_VERSION, state: 'unavailable' as const, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: null };
        if (!controller.signal.aborted) send(response, 200, status, origin);
        return;
      }
      const value = await readBody(request, isControl ? 256 : GENERAL_IMAGE_MAX_WIRE_BYTES, controller.signal);
      if (controller.signal.aborted) throw new Error('cancelled');
      if (isExactDataRecord(value) && (value.version === 'general-image-v1' || value.version === 'general-image-v2' || value.version === 'general-image-v3' || value.version === 'general-image-v4')) { send(response, 426, { code: 'worker-update-required' }, origin); return; }
      if (path === '/v1/cancel') {
        const record = readExactDataRecord(value, { required: ['taskId'] });
        if (!record || typeof record.taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(record.taskId)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        await cancel(record.taskId); send(response, 200, { cancelled: true }, origin); return;
      }
      if (path === '/v1/turn') {
        const parsed = parseGeneralImageModelRequest(value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        let grant = grants.get(parsed.taskId);
        const identity = JSON.stringify({ goal: parsed.goal, assets: parsed.assets });
        if (!grant && parsed.role === 'planner' && !revokedUnknown.has(parsed.taskId) && grants.size < MAX_TASKS) {
        grant = { expires: Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs, maxCost: parsed.maxImageCostMicros, identity, assets: parsed.assets, images: parsed.imageServicesAllowed, calls: 0, experiments: 0, imageCalls: 0, regionCalls: 0, cost: 0, intentEpoch: null, revoked: false, regions: null };
          grants.set(parsed.taskId, grant);
        }
        if (!grant || liveGrant(parsed.taskId) !== grant || !advanceIntent(grant, parsed.intentEpoch) || grant.calls >= GENERAL_IMAGE_LIMITS.maxModelCalls || identity !== grant.identity || parsed.maxImageCostMicros !== grant.maxCost || (parsed.imageServicesAllowed && !grant.images)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        grant.calls += 1; operation!.taskId = parsed.taskId;
        armTaskDeadline(grant);
        try {
          const result = parseGeneralImageProposalForRole(await options.backend.propose(parsed, controller.signal), parsed.role);
          if (!controller.signal.aborted) send(response, result ? 200 : 502, result ?? { code: 'invalid-provider-result' }, origin);
        } catch (error) {
          if (!controller.signal.aborted && error instanceof GeneralImageModelTurnError) send(response, 422, { code: 'model-turn-refused', reason: error.reason }, origin);
          else if (!controller.signal.aborted) send(response, 502, { code: 'worker-failed' }, origin);
        }
        return;
      }
      if (path === '/v1/region') {
        const parsed = parseGeneralImageRegionRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const result = await region(parsed, grant, controller.signal);
        if (!controller.signal.aborted) send(response, result ? 200 : 409, result ?? { code: 'region-unavailable' }, origin);
        return;
      }
      if (path === '/v1/sam/segment') {
        const parsed = parseSam2Request(value);
        if (!parsed || !options.sam2) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const result = await options.sam2.segment(parsed, controller.signal);
        if (!controller.signal.aborted) send(response, 200, result, origin);
        return;
      }
      if (path === '/v1/experiment') {
        const parsed = parseGeneralImageExperimentRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant || grant.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const registry = taskRegions(grant, parsed.taskId, parsed.assets);
        if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const targetMask = parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
        if (!registry || (parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        grant.experiments += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const assets = targetMask === null ? parsed.assets : [...parsed.assets.filter(asset => asset.role !== 'mask'), targetMask];
        const result = parseGeneralImageExperimentOutcome(await options.runner.experiment({ ...parsed, assets }, controller.signal));
        const enforced = result && targetMask ? enforceEffectiveMask(result, registry.sourceAsset(), targetMask) : result;
        if (!controller.signal.aborted) send(response, enforced ? 200 : 502, enforced ?? { code: 'invalid-worker-result' }, origin);
        return;
      }
      const parsed = parseGeneralImageServiceRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
      if (!parsed || !grant || !grant.images || grant.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const registry = taskRegions(grant, parsed.taskId, [parsed.source, ...(parsed.mask ? [parsed.mask] : [])]);
      if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const targetMask = parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
      if (!registry || (parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const status = await options.backend.status(controller.signal); const ceiling = status.imageService?.maxCostMicrosPerCall ?? 0;
      if (controller.signal.aborted || liveGrant(parsed.taskId) !== grant || ceiling <= 0 || parsed.maxCostMicros !== ceiling || grant.maxCost - grant.cost < ceiling) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      grant.cost += ceiling; grant.imageCalls += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const result = parseGeneralImageServiceResult(await options.backend.imageEdit({ ...parsed, mask: targetMask ?? parsed.mask }, controller.signal));
      if (!controller.signal.aborted) send(response, result ? 200 : 502, result ?? { code: 'invalid-provider-result' }, origin);
      function armTaskDeadline(granted: TaskGrant): void {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { granted.revoked = true; controller.abort(); if (operation) void cleanup(operation).catch(() => undefined); }, Math.max(1, Math.min(90_000, granted.expires - Date.now())));
      }
    } catch (error) {
      if (error instanceof Sam2CleanupUncertainError) closing = true;
      send(response, controller.signal.aborted ? 409 : 502, { code: controller.signal.aborted ? 'task-cancelled' : 'worker-failed' }, origin);
    }
    finally {
      if (controller.signal.aborted) send(response, 409, { code: 'task-cancelled' }, origin);
      if (timer) clearTimeout(timer); request.off('aborted', disconnect); response.off('close', disconnect);
      if (operation) {
        try { if (controller.signal.aborted || operation.cleanup) await cleanup(operation); }
        finally { if (active === operation) active = null; operation.settle(); }
      }
      if (control) controls -= 1;
    }
  }
  server.headersTimeout = 10_000; server.requestTimeout = 35_000; server.keepAliveTimeout = 5_000; server.maxConnections = 8;
  return {
    pairUri: `http://${HOST}:${port}#${token}`, token,
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, HOST, () => { server.off('error', reject); resolve(); }); }),
    async close() {
      closing = true;
      clearInterval(expirySweep);
      const operation = active;
      operation?.controller.abort();
      let cleanupError: unknown;
      try { if (operation) { await cleanup(operation); await operation.settled; } }
      catch (error) { cleanupError = error; }
      const shutdown = await Promise.allSettled([options.sam2?.close() ?? Promise.resolve(), options.sam31?.close() ?? Promise.resolve(), options.runner.drain?.() ?? Promise.resolve()]);
      if (!cleanupError) cleanupError = shutdown.find(result => result.status === 'rejected')?.status === 'rejected' ? (shutdown.find(result => result.status === 'rejected') as PromiseRejectedResult).reason : undefined;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (cleanupError) throw cleanupError;
    },
  };
}
