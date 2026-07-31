/**
 * Small, fail-closed JSON body reader for untrusted HTTP responses.
 *
 * A Content-Length is only a fast rejection hint; streaming accounting is the
 * authority.  The no-stream fallback is cancellation-aware, but a platform
 * Response without a body stream can only be checked after its implementation
 * has buffered the text.
 */
export class BoundedJsonResponseError extends Error {
  readonly code: 'body-too-large' | 'body-unavailable';

  constructor(code: BoundedJsonResponseError['code']) {
    super(code === 'body-too-large' ? 'Response body exceeds its allowed size.' : 'Response body could not be read.');
    this.code = code;
    this.name = 'BoundedJsonResponseError';
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The response body read was aborted.', 'AbortError');
}

function parseDeclaredLength(response: Response): number | null {
  const value = response.headers.get('content-length');
  if (value === null || !/^(0|[1-9][0-9]*)$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(
      (value) => { signal.removeEventListener('abort', abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}

/** Reads UTF-8 JSON source without allowing a chunked response to exceed maxBytes. */
export async function readBoundedJsonResponseText(
  response: Response,
  options: { readonly maxBytes: number; readonly signal?: AbortSignal },
): Promise<string> {
  const { maxBytes, signal } = options;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('maxBytes must be a non-negative safe integer.');
  const declaredLength = parseDeclaredLength(response);
  if (declaredLength !== null && declaredLength > maxBytes) throw new BoundedJsonResponseError('body-too-large');
  if (signal?.aborted) throw abortReason(signal);

  if (!response.body) {
    // Some test/platform Response implementations expose no stream. This is
    // cancellable but cannot promise a pre-allocation byte ceiling.
    const text = await raceAbort(response.text(), signal);
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new BoundedJsonResponseError('body-too-large');
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let completed = false;
  const cancel = () => { void reader.cancel(abortReason(signal!)).catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const next = await raceAbort(reader.read(), signal);
      if (next.done) { completed = true; break; }
      const chunk = next.value;
      if (chunk.byteLength > maxBytes - total) throw new BoundedJsonResponseError('body-too-large');
      total += chunk.byteLength;
      chunks.push(chunk);
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    // Cancellation is best-effort. A hostile/custom stream may leave cancel()
    // pending forever; never let that defeat the caller's abort/deadline.
    if (!completed) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}
