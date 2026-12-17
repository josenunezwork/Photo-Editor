import { setTimeout as delay } from 'node:timers/promises';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { isRecord } from '@/lib/guards';

export type EvalModelRefusal = 'quota' | 'transient' | 'refused';

export function classifyEvalModelRefusal(error: unknown): EvalModelRefusal | null {
  if (error instanceof GeneralImageModelTurnError) {
    if (error.refusalCause === 'provider-rate-limited' || error.refusalCause === 'provider-quota') return 'quota';
    if (error.reason !== 'provider-refused' && error.reason !== 'model-provider-unavailable') return null;
    if (error.refusalCause === 'provider-unavailable' || error.refusalCause === 'turn-deadline'
      || error.reason === 'model-provider-unavailable') return 'transient';
    return error.refusalCause === 'allowance-exhausted' || error.refusalCause === 'call-over-limit'
      || error.refusalCause === 'request-too-large' ? null : 'refused';
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || (isRecord(error)
    && ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE'].some(code => error.code === code)))) return 'transient';
  return null;
}

export const EVAL_MODEL_RETRY_BACKOFF_MS = 1_000;

export async function runEvalModelTurn<T>(input: {
  readonly call: () => Promise<T>;
  readonly retry: boolean;
  readonly signal: AbortSignal;
  readonly onFailure: (error: unknown, refusal: EvalModelRefusal | null, willRetry: boolean) => void;
}): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    input.signal.throwIfAborted();
    try {
      return await input.call();
    } catch (error) {
      if (input.signal.aborted) throw error;
      const refusal = classifyEvalModelRefusal(error);
      const willRetry = input.retry && attempt === 0 && refusal === 'transient';
      input.onFailure(error, refusal, willRetry);
      if (!willRetry) throw error;
      await delay(EVAL_MODEL_RETRY_BACKOFF_MS, undefined, { signal: input.signal });
    }
  }
}
