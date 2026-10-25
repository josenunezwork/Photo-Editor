import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageExperimentResult, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';

export interface GeneralImageWorkerBackend {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageProposal>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}
export interface GeneralImageComputeRunner {
  available(): Promise<boolean>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentResult>;
  cancel(taskId: string): Promise<void>;
}
export interface GeneralImageWorkerServiceOptions { readonly backend: GeneralImageWorkerBackend; readonly runner: GeneralImageComputeRunner; readonly origin?: string; readonly port?: number; readonly token?: string; readonly workerId?: string }
export interface GeneralImageWorkerService { readonly pairUri: string; readonly token: string; listen(): Promise<void>; close(): Promise<void> }

const LOOPBACK = '127.0.0.1';
const DEFAULT_PORT = 48732;
function loopback(remote: string | undefined): boolean { return remote === LOOPBACK || remote === '::1' || remote === '::ffff:127.0.0.1'; }
function json(response: ServerResponse, status: number, value: unknown, origin?: string): void {
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) }); response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage): Promise<unknown> {
  const declared = Number(request.headers['content-length'] ?? 0); if (!Number.isFinite(declared) || declared > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('body-too-large');
  const chunks: Buffer[] = []; let length = 0;
  for await (const part of request) { const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part); length += chunk.length; if (length > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('body-too-large'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; } catch { throw new Error('invalid-json'); }
}
function authorized(request: IncomingMessage, origin: string, token: string, port: number): boolean {
  if (!loopback(request.socket.remoteAddress) || request.headers.host !== LOOPBACK + ':' + String(port) || request.headers.origin !== origin) return false;
  return request.headers.authorization === 'Bearer ' + token;
}

export function createGeneralImageWorkerService(options: GeneralImageWorkerServiceOptions): GeneralImageWorkerService {
  const port = options.port ?? DEFAULT_PORT; const origin = options.origin ?? 'http://127.0.0.1:5173'; const token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token) || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new TypeError('Invalid local worker pairing configuration.');
  const controllers = new Map<string, AbortController>();
  const server: Server = createServer(async (request, response) => {
    const exactLocalOrigin = loopback(request.socket.remoteAddress) && request.headers.host === LOOPBACK + ':' + String(port) && request.headers.origin === origin;
    if (request.method === 'OPTIONS' && exactLocalOrigin) { response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' }); response.end(); return; }
    if (!authorized(request, origin, token, port)) { json(response, 403, { code: 'forbidden' }); return; }
    const path = new URL(request.url ?? '/', 'http://' + LOOPBACK).pathname;
    const controller = new AbortController();
    request.once('aborted', () => controller.abort());
    try {
      if (request.method === 'GET' && path === '/v1/status') { const status = await options.backend.status(controller.signal); json(response, 200, { ...status, runtime: (await options.runner.available()) ? 'ready' : 'unavailable' }, origin); return; }
      if (request.method !== 'POST') { json(response, 405, { code: 'method-not-allowed' }, origin); return; }
      const value = await body(request);
      if (path === '/v1/turn') { const parsed = parseGeneralImageModelRequest(value); if (!parsed) { json(response, 400, { code: 'invalid-request' }, origin); return; } controllers.set(parsed.taskId, controller); const proposal = parseGeneralImageProposal(await options.backend.propose(parsed, controller.signal)); controllers.delete(parsed.taskId); json(response, proposal ? 200 : 502, proposal ? { proposal } : { code: 'invalid-provider-result' }, origin); return; }
      if (path === '/v1/experiment') { const parsed = parseGeneralImageExperimentRequest(value); if (!parsed) { json(response, 400, { code: 'invalid-request' }, origin); return; } controllers.set(parsed.taskId, controller); const result = await options.runner.experiment(parsed, controller.signal); controllers.delete(parsed.taskId); json(response, 200, result, origin); return; }
      if (path === '/v1/image-edit') { const parsed = parseGeneralImageServiceRequest(value); if (!parsed) { json(response, 400, { code: 'invalid-request' }, origin); return; } controllers.set(parsed.taskId, controller); const result = parseGeneralImageServiceResult(await options.backend.imageEdit(parsed, controller.signal)); controllers.delete(parsed.taskId); json(response, result ? 200 : 502, result ?? { code: 'invalid-provider-result' }, origin); return; }
      if (path === '/v1/cancel') { const valueRecord = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null; const taskId = valueRecord?.taskId; if (typeof taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(taskId)) { json(response, 400, { code: 'invalid-request' }, origin); return; } controllers.get(taskId)?.abort(); controllers.delete(taskId); await options.runner.cancel(taskId); json(response, 200, { cancelled: true }, origin); return; }
      json(response, 404, { code: 'not-found' }, origin);
    } catch { json(response, 502, { code: 'worker-failed' }, origin); }
  });
  return {
    pairUri: 'http://' + LOOPBACK + ':' + String(port) + '#' + token, token,
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, LOOPBACK, () => { server.off('error', reject); resolve(); }); }),
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
