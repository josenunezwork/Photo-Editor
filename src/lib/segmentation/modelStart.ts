// How the page learns that an on-device model could not start. Every start ends ready, failed with a reason, or timed
// out (createLiteRtWorker.ts); a failed or timed-out start reaches callers as an Error whose message begins with
// MODEL_START_FAILED. Only the message survives a worker's reply, so the message is the mark, not the class.
//
// No DOM, React or worker imports: the workers and the screens both read it.

export const MODEL_START_FAILED = 'An on-device model could not start';

export type ModelStartEnd = 'failed' | 'timed-out';

export function modelStartError(end: ModelStartEnd, reason: string): Error {
  return new Error(`${MODEL_START_FAILED} (${end}): ${reason}`);
}

/** True for an Error, or a reply's error text, that says an on-device model could not start. */
export function isModelStartFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message.startsWith(MODEL_START_FAILED);
}

/** The reason a start failed, for an error that is already one, or as one: a script, runtime or model that did not load. */
export function asModelStartFailure(error: unknown): Error {
  if (isModelStartFailure(error)) return error instanceof Error ? error : new Error(String(error));
  return modelStartError('failed', error instanceof Error ? error.message : String(error));
}
