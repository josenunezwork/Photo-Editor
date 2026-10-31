import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Sam2CleanupUncertainError } from './sam2Runner';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposalForRole, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, type Sam2Request, type Sam2Response, type Sam2Status } from '@/lib/segmentation/sam2Protocol';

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
export interface GeneralImageWorkerServiceOptions { readonly backend: GeneralImageWorkerBackend; readonly runner: GeneralImageComputeRunner; readonly sam2?: Sam2WorkerRunner; readonly origin?: string; readonly port?: number; readonly token?: string; readonly workerId?: string }
export interface GeneralImageWorkerService { readonly pairUri: string; readonly token: string; listen(): Promise<void>; close(): Promise<void> }
const HOST = '127.0.0.1'; const PORT = 48732; const MAX_TASKS = 128;
interface TaskGrant { readonly expires: number; readonly maxCost: number; readonly identity: string; readonly images: boolean; calls: number; experiments: number; imageCalls: number; cost: number; revoked: boolean }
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

/** Pairing grants access to this local broker; each task has independently spent, non-renewable limits. */
export function createGeneralImageWorkerService(options: GeneralImageWorkerServiceOptions): GeneralImageWorkerService {
  const port = options.port ?? PORT; const origin = options.origin ?? 'http://127.0.0.1:5173'; const token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token) || !allowedOrigin(origin) || !Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid local worker pairing configuration.');
  const grants = new Map<string, TaskGrant>(); const revokedUnknown = new Set<string>();
  let active: Operation | null = null; let controls = 0; let closing = false;
  const cleanup = (operation: Operation): Promise<void> => {
    if (!operation.cleanup) operation.cleanup = operation.taskId ? options.runner.cancel(operation.taskId) : Promise.resolve();
    return operation.cleanup;
  };
  const cancel = async (id: string): Promise<void> => {
    const grant = grants.get(id);
    if (grant) grant.revoked = true;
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
    return grant && !grant.revoked && grant.expires > Date.now() ? grant : null;
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => send(response, 500, { code: 'worker-failed' }, origin));
  });
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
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
      const isOperation = request.method === 'POST' && ['/v1/turn', '/v1/experiment', '/v1/image-edit', '/v1/sam/segment'].includes(path);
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
        if (!controller.signal.aborted) send(response, 200, { ...status, runtime: ready ? 'ready' : 'unavailable' }, origin);
        return;
      }
      if (path === '/v1/sam/status') {
        const status = options.sam2 ? await options.sam2.status(controller.signal) : { version: SAM2_VERSION, state: 'unavailable' as const, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: null };
        if (!controller.signal.aborted) send(response, 200, status, origin);
        return;
      }
      const value = await readBody(request, isControl ? 256 : GENERAL_IMAGE_MAX_WIRE_BYTES, controller.signal);
      if (controller.signal.aborted) throw new Error('cancelled');
      if (isExactDataRecord(value) && (value.version === 'general-image-v1' || value.version === 'general-image-v2')) { send(response, 426, { code: 'worker-update-required' }, origin); return; }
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
          grant = { expires: Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs, maxCost: parsed.maxImageCostMicros, identity, images: parsed.imageServicesAllowed, calls: 0, experiments: 0, imageCalls: 0, cost: 0, revoked: false };
          grants.set(parsed.taskId, grant);
        }
        if (!grant || liveGrant(parsed.taskId) !== grant || grant.calls >= GENERAL_IMAGE_LIMITS.maxModelCalls || identity !== grant.identity || parsed.maxImageCostMicros !== grant.maxCost || (parsed.imageServicesAllowed && !grant.images)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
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
        grant.experiments += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const result = parseGeneralImageExperimentOutcome(await options.runner.experiment(parsed, controller.signal));
        if (!controller.signal.aborted) send(response, result ? 200 : 502, result ?? { code: 'invalid-worker-result' }, origin);
        return;
      }
      const parsed = parseGeneralImageServiceRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
      if (!parsed || !grant || !grant.images || grant.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const status = await options.backend.status(controller.signal); const ceiling = status.imageService?.maxCostMicrosPerCall ?? 0;
      if (controller.signal.aborted || liveGrant(parsed.taskId) !== grant || ceiling <= 0 || parsed.maxCostMicros !== ceiling || grant.maxCost - grant.cost < ceiling) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      grant.cost += ceiling; grant.imageCalls += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const result = parseGeneralImageServiceResult(await options.backend.imageEdit(parsed, controller.signal));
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
      const operation = active;
      operation?.controller.abort();
      let cleanupError: unknown;
      try { if (operation) { await cleanup(operation); await operation.settled; } await options.sam2?.close(); await options.runner.drain?.(); }
      catch (error) { cleanupError = error; }
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (cleanupError) throw cleanupError;
    },
  };
}
