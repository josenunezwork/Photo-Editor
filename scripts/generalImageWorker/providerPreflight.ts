import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';

export type ProviderPreflightOperation = Readonly<{ kind: 'catalog'; key: string } | { kind: 'input-token-count'; key: string; body: string }>;
export interface ProviderPreflightAttempt {
  readonly operation: ProviderPreflightOperation['kind'];
  readonly attempt: number;
  readonly elapsedMs: number;
  readonly remainingMs: number;
  readonly requestSha256: string | null;
  readonly httpStatus: number | null;
  readonly stage: 'complete' | 'retry' | 'failed';
  readonly errorName: 'Error' | 'TypeError' | 'AbortError' | 'TimeoutError' | 'SyntaxError' | 'other' | null;
  readonly causeCode: string | null;
}
export interface ProviderPreflightOptions {
  readonly operation: ProviderPreflightOperation;
  readonly fetcher: typeof fetch;
  readonly signal: AbortSignal;
  readonly deadlineAt?: number;
  readonly maximumResponseBytes: number;
  readonly observe?: (event: ProviderPreflightAttempt) => void;
}

const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET']);
const errorCode = (error: unknown): string | null => {
  if (!isRecord(error)) return null;
  const code = typeof error.code === 'string' ? error.code : isRecord(error.cause) && typeof error.cause.code === 'string' ? error.cause.code : null;
  return code && NETWORK_CODES.has(code) ? code : null;
};
function transientNetwork(error: unknown, bodyRead: boolean): boolean {
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return false;
  if (errorCode(error)) return true;
  if (!(error instanceof TypeError)) return false;
  if (bodyRead) return false;
  const cause = isRecord(error.cause) ? error.cause : null;
  if (cause && (cause.code !== undefined || cause.message === 'unexpected redirect')) return false;
  return error.message === 'fetch failed' || error.message === 'Failed to fetch' || error.message === 'NetworkError when attempting to fetch resource.';
}
function safeErrorName(error: unknown): ProviderPreflightAttempt['errorName'] {
  if (!(error instanceof Error)) return 'other';
  return ['Error', 'TypeError', 'AbortError', 'TimeoutError', 'SyntaxError'].includes(error.name) ? error.name as Exclude<ProviderPreflightAttempt['errorName'], null | 'other'> : 'other';
}
function active(signal: AbortSignal): void { signal.throwIfAborted(); }
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void work.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
function backoff(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
function retryAfter(response: Response, now: number): number {
  const value = response.headers.get('Retry-After');
  if (!value || value.length > 128) return 0;
  const delayMs = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(delayMs) ? Math.max(0, Math.ceil(delayMs)) : 0;
}
async function responseText(response: Response, maximum: number, signal: AbortSignal): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Provider preflight response is unavailable.');
  const parts: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      active(signal);
      const next = await abortable(reader.read(), signal);
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maximum) throw new Error('Provider preflight response exceeds its bound.');
      parts.push(next.value);
    }
    active(signal);
    const bytes = new Uint8Array(length); let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    try { await abortable(reader.cancel().catch(() => undefined), signal); }
    finally { reader.releaseLock(); }
  }
}

/** Only catalog reads and token counts may retry; each invocation retains one deadline and exact request body. */
export async function requestProviderPreflight(options: ProviderPreflightOptions): Promise<unknown> {
  const { operation, fetcher, observe, signal: callerSignal, maximumResponseBytes } = options;
  if (operation.kind !== 'catalog' && operation.kind !== 'input-token-count' || typeof operation.key !== 'string' || !operation.key
    || operation.kind === 'input-token-count' && (typeof operation.body !== 'string' || !operation.body)
    || !Number.isSafeInteger(maximumResponseBytes) || maximumResponseBytes < 1 || maximumResponseBytes > 1024 * 1024
    || options.deadlineAt !== undefined && (!Number.isSafeInteger(options.deadlineAt) || options.deadlineAt < 0)) throw new TypeError('Invalid provider preflight.');
  const startedAt = Date.now(), deadlineAt = Math.min(startedAt + 60_000, options.deadlineAt ?? Number.MAX_SAFE_INTEGER);
  const controller = new AbortController();
  const callerAbort = () => controller.abort(callerSignal.reason);
  callerSignal.addEventListener('abort', callerAbort, { once: true });
  if (callerSignal.aborted) callerAbort();
  const timeout = setTimeout(() => controller.abort(new DOMException('Provider preflight deadline expired.', 'TimeoutError')), Math.max(0, deadlineAt - Date.now()));
  const signal = controller.signal;
  const endpoint = operation.kind === 'catalog' ? 'https://api.openai.com/v1/models' : 'https://api.openai.com/v1/responses/input_tokens';
  const body = operation.kind === 'input-token-count' ? operation.body : undefined;
  const headers = Object.freeze({ Authorization: `Bearer ${operation.key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) });
  const requestSha256 = body === undefined ? null : createHash('sha256').update(body).digest('hex');
  const emit = (attempt: number, stage: ProviderPreflightAttempt['stage'], httpStatus: number | null, error: unknown = null) => {
    const event: ProviderPreflightAttempt = { operation: body === undefined ? 'catalog' : 'input-token-count', attempt, elapsedMs: Math.max(0, Date.now() - startedAt), remainingMs: Math.max(0, deadlineAt - Date.now()), requestSha256, httpStatus, stage, errorName: error === null ? null : safeErrorName(error), causeCode: errorCode(error) };
    try { observe?.(Object.freeze(event)); } catch { /* Diagnostics cannot alter preflight admission. */ }
  };
  const requireActive = () => {
    if (Date.now() >= deadlineAt && !signal.aborted) controller.abort(new DOMException('Provider preflight deadline expired.', 'TimeoutError'));
    active(signal);
  };
  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      let status: number | null = null, delay = 0, bodyRead = false;
      try {
        requireActive();
        const pending = fetcher(endpoint, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body }), redirect: 'error', signal });
        void pending.then(response => { if (signal.aborted) void response.body?.cancel().catch(() => undefined); }, () => undefined);
        const response = await abortable(pending, signal);
        status = response.status;
        requireActive();
        if (!response.ok) {
          const transient = [408, 429, 500, 502, 503, 504].includes(response.status);
          delay = retryAfter(response, Date.now());
          if (response.body) await abortable(response.body.cancel().catch(() => undefined), signal);
          if (!transient || attempt === 3 || Math.max(attempt === 1 ? 250 : 1000, delay) >= deadlineAt - Date.now()) throw new Error('Provider preflight HTTP request refused.');
          emit(attempt, 'retry', status);
        } else {
          bodyRead = true;
          const raw = await responseText(response, maximumResponseBytes, signal);
          requireActive();
          const value: unknown = JSON.parse(raw);
          requireActive();
          emit(attempt, 'complete', status);
          return value;
        }
      } catch (error) {
        const retryable = !signal.aborted && (status === null || bodyRead) && transientNetwork(error, bodyRead);
        if (!retryable || attempt === 3) { emit(attempt, 'failed', status, error); throw error; }
        emit(attempt, 'retry', status, error);
      }
      try {
        requireActive();
        await backoff(Math.max(attempt === 1 ? 250 : 1000, delay), signal);
        requireActive();
      } catch (error) { emit(attempt, 'failed', status, error); throw error; }
    }
    throw new Error('Provider preflight attempts exhausted.');
  } finally {
    clearTimeout(timeout);
    callerSignal.removeEventListener('abort', callerAbort);
  }
}
