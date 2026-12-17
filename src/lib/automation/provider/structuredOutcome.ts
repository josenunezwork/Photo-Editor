/**
 * Structured-output enforcement for propose-only provider turns (DT5).
 *
 * A council answer is only useful if it parses under a closed grammar, and the
 * tempting thing to do when it does not is to *fix it*: strip the code fence,
 * grab the text between the first `{` and the last `}`, fill in the field the
 * model forgot. Every one of those is a value channel — the harness would be
 * authoring design values on the model's behalf, which is exactly what ADR 0041
 * forbids and what "refusal, never repair" exists to prevent.
 *
 * So this helper does none of it. It parses, or it refuses. The only recovery
 * is to *ask again*, once, with a fixed corrective instruction the harness
 * wrote — and the second ask carries **no part of the rejected reply**: not its
 * text, not its ids, not its prose. That is the same stateless-repair rule the
 * Responses harness already enforces ("a rejected call is untrusted: never echo
 * its output, arguments, IDs, or prose into the next provider request") and the
 * shape of `agentRetryRegistry.ts`.
 */
import { isPlainRecord } from '@/lib/automation/guards';

export const STRUCTURED_OUTPUT_REFUSALS_V1 = [
  'empty-output',
  'oversize-output',
  'unparsable-json',
  'not-an-object',
  'grammar-refused',
  'retry-exhausted',
] as const;
export type StructuredOutputRefusalV1 = (typeof STRUCTURED_OUTPUT_REFUSALS_V1)[number];

export const STRUCTURED_OUTPUT_CORRECTION_CODES_V1 = [
  'return-one-json-object',
  'match-declared-schema',
  'shorten-to-schema',
] as const;
export type StructuredOutputCorrectionCodeV1 = (typeof STRUCTURED_OUTPUT_CORRECTION_CODES_V1)[number];

export interface StructuredOutputCorrectionV1 {
  readonly code: StructuredOutputCorrectionCodeV1;
  readonly text: string;
}

/**
 * The complete set of corrective instructions, authored here and frozen.
 *
 * They are fixed strings on purpose: an instruction assembled from the rejected
 * reply would carry provider-authored text back into the next request, which is
 * the free-text channel this lane is built to keep closed.
 */
export const STRUCTURED_OUTPUT_CORRECTIONS_V1: Readonly<Record<StructuredOutputCorrectionCodeV1, StructuredOutputCorrectionV1>> = Object.freeze({
  'return-one-json-object': Object.freeze({
    code: 'return-one-json-object',
    text: 'Reply with exactly one JSON object and nothing else: no prose, no explanation, and no code fence.',
  } as const),
  'match-declared-schema': Object.freeze({
    code: 'match-declared-schema',
    text: 'Reply with exactly one JSON object that matches the declared schema exactly. Use only the declared fields and the declared value sets, and omit anything the schema does not declare.',
  } as const),
  'shorten-to-schema': Object.freeze({
    code: 'shorten-to-schema',
    text: 'Reply with exactly one JSON object that matches the declared schema and nothing else. The previous reply was larger than the allowed size.',
  } as const),
});

/** Which correction a given refusal earns. `retry-exhausted` is terminal. */
const CORRECTION_FOR_REFUSAL: Readonly<Record<Exclude<StructuredOutputRefusalV1, 'retry-exhausted'>, StructuredOutputCorrectionCodeV1>> = Object.freeze({
  'empty-output': 'return-one-json-object',
  'grammar-refused': 'match-declared-schema',
  'not-an-object': 'return-one-json-object',
  'oversize-output': 'shorten-to-schema',
  'unparsable-json': 'return-one-json-object',
});

export class StructuredOutputRefusedError extends Error {
  readonly code: StructuredOutputRefusalV1;
  /** For `retry-exhausted`, why the *second* attempt failed. Otherwise equal to `code`. */
  readonly lastRefusal: StructuredOutputRefusalV1;
  readonly attempts: number;

  constructor(code: StructuredOutputRefusalV1, lastRefusal: StructuredOutputRefusalV1, attempts: number) {
    super('Structured provider output refused: ' + code);
    this.name = 'StructuredOutputRefusedError';
    this.code = code;
    this.lastRefusal = lastRefusal;
    this.attempts = attempts;
  }
}

export interface StructuredOutputAttemptV1 {
  readonly attempt: 1 | 2;
  /** `null` on the first attempt. Never contains any part of a rejected reply. */
  readonly correction: StructuredOutputCorrectionV1 | null;
}

export interface StructuredOutputRequestV1<TResult> {
  /** Performs one provider turn and returns its raw reply text. */
  readonly ask: (attempt: StructuredOutputAttemptV1) => Promise<string>;
  /** A closed parser. It MUST throw on anything it does not fully admit. */
  readonly parse: (value: unknown) => TResult;
  /** UTF-8 ceiling for one reply. Default 256 KiB. */
  readonly maxBytes?: number;
  /** Opt out of the single corrective re-ask. Default: one retry is allowed. */
  readonly allowRetry?: boolean;
}

export interface StructuredOutputResultV1<TResult> {
  readonly value: TResult;
  readonly attempts: 1 | 2;
  readonly correctedWith: StructuredOutputCorrectionCodeV1 | null;
}

export const STRUCTURED_OUTPUT_DEFAULT_MAX_BYTES_V1 = 256 * 1024;

type Classification<TResult> = { ok: true; value: TResult } | { ok: false; code: Exclude<StructuredOutputRefusalV1, 'retry-exhausted'> };

/**
 * Classifies one reply. Note what is absent: no fence stripping, no substring
 * extraction, no key renaming, no defaulting. `JSON.parse` already tolerates
 * insignificant surrounding whitespace, so even trimming is unnecessary — and
 * anything beyond that would be repair.
 */
function classifyReply<TResult>(
  text: string,
  maxBytes: number,
  parse: (value: unknown) => TResult,
): Classification<TResult> {
  if (text.trim().length === 0) return { code: 'empty-output', ok: false };
  if (new TextEncoder().encode(text).byteLength > maxBytes) return { code: 'oversize-output', ok: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { code: 'unparsable-json', ok: false };
  }
  // A bare array or scalar is refused rather than wrapped: the closed grammars
  // this guards are all records, and wrapping would be the caller inventing the
  // shape the model failed to produce.
  //
  // The tier is `isPlainRecord`, not `isRecord`, so the name means what it says.
  // `JSON.parse` cannot itself hand back an inherited-key object, so this is a
  // guarantee for whatever reaches this line next rather than a live refusal —
  // which is exactly how the old local copy came to have no prototype check at
  // all without anyone noticing (IMP56).
  if (!isPlainRecord(parsed)) return { code: 'not-an-object', ok: false };

  try {
    return { ok: true, value: parse(parsed) };
  } catch {
    return { code: 'grammar-refused', ok: false };
  }
}

/**
 * Requires one provider reply to parse under `parse`, with at most one
 * corrective re-ask. Throws `StructuredOutputRefusedError` otherwise.
 */
export async function requireStructuredOutputV1<TResult>(
  request: StructuredOutputRequestV1<TResult>,
): Promise<StructuredOutputResultV1<TResult>> {
  const maxBytes = request.maxBytes ?? STRUCTURED_OUTPUT_DEFAULT_MAX_BYTES_V1;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError('Structured output byte ceiling must be a positive integer.');
  }

  const first = classifyReply(await request.ask({ attempt: 1, correction: null }), maxBytes, request.parse);
  if (first.ok) return Object.freeze({ attempts: 1 as const, correctedWith: null, value: first.value });

  if (request.allowRetry === false) {
    throw new StructuredOutputRefusedError(first.code, first.code, 1);
  }

  const correction = STRUCTURED_OUTPUT_CORRECTIONS_V1[CORRECTION_FOR_REFUSAL[first.code]];
  const second = classifyReply(await request.ask({ attempt: 2, correction }), maxBytes, request.parse);
  if (second.ok) return Object.freeze({ attempts: 2 as const, correctedWith: correction.code, value: second.value });

  throw new StructuredOutputRefusedError('retry-exhausted', second.code, 2);
}
