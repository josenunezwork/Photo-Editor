// How the page learns that an on-device model could not start. Every start ends ready, failed with a reason, or timed
// out (createLiteRtWorker.ts); a failed or timed-out start reaches callers as an Error whose message begins with
// MODEL_START_FAILED. Only the message survives a worker's reply, so the message is the mark, not the class.
//
// A download is never timed and never ends a start while it may still move: only a fetch that errors does, and it says
// whether this device lacked a connection (`offline`) or the file itself was missing, damaged or refused (`failed`).
//
// No DOM, React or worker imports: the workers and the screens both read it.

export const MODEL_START_FAILED = 'An on-device model could not start';

/** `offline`: a file could not be fetched because the server could not be reached. Only this one asks for a connection. */
export type ModelStartEnd = 'offline' | 'failed' | 'timed-out';

export function modelStartError(end: ModelStartEnd, reason: string): Error {
  return new Error(`${MODEL_START_FAILED} (${end}): ${reason}`);
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : typeof error === 'string' ? error : '';

/** True for an Error, or a reply's error text, that says an on-device model could not start. */
export function isModelStartFailure(error: unknown): boolean {
  return messageOf(error).startsWith(MODEL_START_FAILED);
}

/** True only when a model could not start because its files could not be fetched without a connection. */
export function needsConnection(error: unknown): boolean {
  return messageOf(error).startsWith(`${MODEL_START_FAILED} (offline)`);
}

/**
 * The reason a start failed, for an error that is already one, or as one: a script, runtime or model that did not load.
 * It is `offline` only when the browser itself says it has no connection; nothing else is taken for one.
 */
export function asModelStartFailure(error: unknown): Error {
  if (isModelStartFailure(error)) return error instanceof Error ? error : new Error(String(error));
  const offline = (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false;
  return modelStartError(offline ? 'offline' : 'failed', error instanceof Error ? error.message : String(error));
}

/**
 * A model's code that failed to load in the page itself, as a model-start failure that says whether the server could be
 * reached. It asks about the file the error names, or else the app's own address; an error that is already one is kept.
 */
export async function asLoadFailure(error: unknown): Promise<Error> {
  if (isModelStartFailure(error)) return asModelStartFailure(error);
  const page = (globalThis as { location?: { href: string } }).location?.href;
  const url = /https?:\/\/[^\s'"]+/.exec(messageOf(error))?.[0] ?? (page ? new URL('./', page).href : undefined);
  if (!url) return asModelStartFailure(error);
  const { offline, reason } = await describeLoadFailure(url, error);
  return modelStartError(offline ? 'offline' : 'failed', reason);
}

/**
 * Why a file did not load, for a fetch or import that errored. HEAD is never answered from the service worker's store
 * (it handles GET only), so it asks the server itself: no answer means no connection; an answer means the file is
 * missing (its status) or arrived damaged or refused. A server that has not answered after 5 s is not known to be
 * unreachable, so that ends as an ordinary failure, and the request is cancelled. Run from its source text in a
 * worker's start code, so it names nothing from this module.
 */
export async function describeLoadFailure(url: string, error: unknown): Promise<{ readonly offline: boolean; readonly reason: string }> {
  const said = (error instanceof Error ? error.message || error.name : String(error)) || 'The file did not load.';
  if ((globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false) return { offline: true, reason: said };
  const cancel = typeof AbortController === 'function' ? new AbortController() : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Settled before the cancel, so the cancelled request's own error never reads as no connection.
  const silence = new Promise<undefined>((done) => { timer = setTimeout(() => { done(undefined); cancel?.abort(); }, 5_000); });
  try {
    const response = await Promise.race([fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: cancel?.signal }), silence]);
    if (!response) return { offline: false, reason: `${said} (the server did not answer in time)` };
    return { offline: false, reason: response.ok ? `${said} (the file arrived damaged or was refused)` : `${said} (HTTP ${response.status})` };
  } catch {
    return { offline: true, reason: said };
  } finally {
    clearTimeout(timer);
  }
}
