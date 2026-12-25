import { proposalDiagnosticFromDetail, type GeneralImageProposalDiagnostic } from './proposalDiagnostic';
import type { GeneralImageEngineProblem } from './engineProblem';
import { AGY_NO_ROOM_COPY, AGY_USED_UP_COPY, parseGeneralImageProviderRefusal, type GeneralImageProviderRefusal } from './imageProviderRefusal';
import { parseGeneralImageImageReceipt } from './imageReceipt';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { APP_NAME } from '@/lib/brand';
import { GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY } from './deliveryGateCopy';
import { formatGeneralImageMoney } from './money';
import type { GeneralImageImageReceipt, GeneralImageModelReceipt, GeneralImageSpendCallEntry, GeneralImageSpendLedgerSnapshot } from './types';
import type { GeneralImageRegionRefusalReason } from './regionTypes';
import type { GeneralImageWorkerSpendCapsRaise } from './spendLedgerProtocol';
export type GeneralImageModelTurnFailureReason = 'output-incomplete' | 'invalid-json' | 'invalid-proposal' | 'wrong-role' | 'provider-refused' | 'model-budget-exhausted' | 'model-allowance-unconfirmed' | 'model-repair-limit-reached' | 'routing-policy-changed' | 'model-provider-unavailable' | 'invalid-model-receipt';
export type GeneralImageModelTurnErrorReason = GeneralImageModelTurnFailureReason;

export const GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE = `${APP_NAME} built a request the image worker would not accept, so nothing was sent.`;

export const GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE = `The image worker runs a different engine version from ${APP_NAME}, so nothing was sent. Restart the worker from this version.`;

/** Local validation, or a worker refusing the image packet version before any work, leaves nothing spent; its model allowance can be released. */
export class GeneralImageUnsentModelRequestError extends Error {
  constructor(readonly reason: 'invalid-request' | 'transport-mismatch' = 'invalid-request', readonly detail: string | null = null) {
    super(reason === 'transport-mismatch' ? GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE : GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE);
    this.name = 'GeneralImageUnsentModelRequestError';
  }
}

/** HTTP identity stays separate from display text so compatibility cannot be inferred from a message. */
export class GeneralImageWorkerHttpError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`The local image worker refused the request (${status}${code ? ` ${code}` : ''}).`);
    this.name = 'GeneralImageWorkerHttpError';
  }
}

/** The engine answered a limits change without making it; `raise` is present when a person has to confirm it first. */
export class GeneralImageSpendCapsError extends Error {
  constructor(readonly code: string | null, readonly raise: GeneralImageWorkerSpendCapsRaise | null) {
    super(`The local image worker did not change its spending limits${code ? ` (${code})` : ''}.`);
    this.name = 'GeneralImageSpendCapsError';
  }
}

/** An indeterminate capability refuses pairing; a fresh probe may recover it. */
export class GeneralImageDeliveryGateStatusError extends Error {
  constructor(readonly reason: 'invalid-response' | 'http' | 'transport' | 'timeout', options?: ErrorOptions) {
    super(GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY, options);
    this.name = 'GeneralImageDeliveryGateStatusError';
  }
}

export function isRepairableGeneralImageModelTurnFailure(reason: GeneralImageModelTurnFailureReason): boolean {
  return reason === 'output-incomplete' || reason === 'invalid-json' || reason === 'invalid-proposal' || reason === 'wrong-role';
}

/** Why a model turn was refused, in terms the person can act on; a closed set, never provider text. */
export const GENERAL_IMAGE_MODEL_REFUSAL_CAUSES = Object.freeze(['request-too-large', 'call-over-limit', 'allowance-exhausted', 'schema-rejected', 'provider-rejected', 'provider-auth', 'provider-rate-limited', 'provider-quota', 'provider-unavailable', 'turn-deadline', 'model-replaced'] as const);
export type GeneralImageModelRefusalCause = typeof GENERAL_IMAGE_MODEL_REFUSAL_CAUSES[number];
export const isGeneralImageModelRefusalCause = (value: unknown): value is GeneralImageModelRefusalCause => (GENERAL_IMAGE_MODEL_REFUSAL_CAUSES as readonly unknown[]).includes(value);
/** The cause a model service's HTTP status names, or null for a status that names none. */
export function generalImageModelRefusalCauseForStatus(status: number | null): GeneralImageModelRefusalCause | null {
  if (status === null) return 'provider-unavailable';
  if (status === 400 || status === 404 || status === 422) return 'provider-rejected';
  if (status === 401 || status === 403) return 'provider-auth';
  if (status === 429) return 'provider-rate-limited';
  return status >= 500 && status <= 599 ? 'provider-unavailable' : null;
}

/** A closed provider outcome permits one bounded repair without exposing provider text. */
export class GeneralImageModelTurnError extends Error {
  readonly diagnostic: GeneralImageProposalDiagnostic | null;
  readonly reason: GeneralImageModelTurnFailureReason;
  readonly receipt: GeneralImageModelReceipt | null;
  /** Operator diagnostic naming the failed structural check; never carries provider text. */
  readonly detail: string | null;
  /** The person-facing cause when the source knows it; named apart from `Error.cause`. */
  readonly refusalCause: GeneralImageModelRefusalCause | null;
  /** What the person can fix, when the engine knows it (engineProblem.ts); closed, never provider text. */
  readonly problem: GeneralImageEngineProblem | null;

  constructor(reason: GeneralImageModelTurnFailureReason, receipt: GeneralImageModelReceipt | null = null, detail: string | null = null, refusalCause: GeneralImageModelRefusalCause | null = null, diagnostic?: GeneralImageProposalDiagnostic | null, problem: GeneralImageEngineProblem | null = null) {
    super('The model response could not be used.');
    this.name = 'GeneralImageModelTurnError';
    this.reason = reason;
    this.diagnostic = reason === 'invalid-proposal' ? diagnostic ?? proposalDiagnosticFromDetail(detail) : null;
    this.receipt = receipt;
    this.detail = detail;
    this.refusalCause = refusalCause;
    this.problem = problem;
  }
}

/** A recoverable task-local region refusal; `reason` is null when an older worker did not name one. */
export class GeneralImageRegionRefusedError extends Error {
  readonly reason: GeneralImageRegionRefusalReason | null;
  constructor(status: number, reason: GeneralImageRegionRefusalReason | null) {
    super(`The local image worker refused the request (${status} region-unavailable).`);
    this.name = 'GeneralImageRegionRefusedError';
    this.reason = reason;
  }
}

/** Incompatible peers cannot interpret the current routing and evidence contract. */
export class GeneralImageWorkerUpdateRequiredError extends Error {
  constructor() {
    super('Update the local image worker to use this version.');
    this.name = 'GeneralImageWorkerUpdateRequiredError';
  }
}

/** Worker refused a Start or setup request because the stored assignment allowance differs from the tab's stale value. */
export class GeneralImageAllowanceMismatchError extends Error {
  constructor(
    readonly assignment: GeneralImageSpendLedgerSnapshot | null,
    readonly unconfirmed: readonly GeneralImageSpendCallEntry[] = Object.freeze([]),
  ) {
    super(
      assignment
        ? `The spending limit for this request is now ${formatGeneralImageMoney(assignment.allowanceMicros)}. Review the updated limit before starting.`
        : 'The spending limit for this request changed in another tab. Review the updated limit before starting.',
    );
    this.name = 'GeneralImageAllowanceMismatchError';
  }
}

export type GeneralImageImageServiceFailureKind = 'billing' | 'auth' | 'model-unavailable' | 'input' | 'rate' | 'content' | 'invalid' | 'unknown';
export type GeneralImageDispatchState = 'sent' | 'notSent' | 'unknown';

export const GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION = 'general-image-response-diagnostic-v1' as const;
export const GENERAL_IMAGE_RESPONSE_FINISH_REASONS = Object.freeze([
  'STOP',
  'MAX_TOKENS',
  'SAFETY',
  'RECITATION',
  'LANGUAGE',
  'OTHER',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'MALFORMED_FUNCTION_CALL',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
  'IMAGE_OTHER',
  'NO_IMAGE',
  'UNEXPECTED_TOOL_CALL',
  'TOO_MANY_TOOL_CALLS',
  'CONTENT_FILTER',
  'CONTENT_BLOCKED',
  'CUSTOM',
  'COMPLETED',
  'INCOMPLETE',
  'FAILED',
  'CANCELLED',
  'IN_PROGRESS',
  'REQUIRES_ACTION',
  'UNKNOWN',
] as const);
export type GeneralImageResponseFinishReason = (typeof GENERAL_IMAGE_RESPONSE_FINISH_REASONS)[number];

const PLAIN_RESPONSE_DIAGNOSTIC_REASONS: ReadonlySet<string> = new Set([
  'response-json',
  'image-mime',
  'image-encoding',
  'jpeg-profile',
  'image-decode',
]);
const ENVELOPE_RESPONSE_DIAGNOSTIC_REASONS: ReadonlySet<string> = new Set(['response-envelope', 'image-count']);
const RESPONSE_FINISH_REASON_SET: ReadonlySet<string> = new Set(GENERAL_IMAGE_RESPONSE_FINISH_REASONS);
const RESPONSE_STEP_SUMMARY_RE = /^[a-z0-9_:,;()=[\]-]{1,160}$/;

export type GeneralImageImageResponseDiagnostic =
  | Readonly<{ revision: typeof GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION; reason: 'response-json' | 'image-mime' | 'image-encoding' | 'jpeg-profile' | 'image-decode' }>
  | Readonly<{ revision: typeof GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION; reason: 'response-envelope' | 'image-count'; finishReason?: GeneralImageResponseFinishReason; stepSummary?: string }>
  | Readonly<{ revision: typeof GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION; reason: 'image-geometry'; expectedWidth: number; expectedHeight: number; observedWidth: number; observedHeight: number }>;

/** Diagnostics retain only closed decode stages, closed finish reasons, bounded step summaries and dimensions, never provider text or image content. */
export function parseGeneralImageImageResponseDiagnostic(value: unknown): GeneralImageImageResponseDiagnostic | null {
  const plain = readExactDataRecord(value, { required: ['revision', 'reason'] });
  if (plain?.revision === GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION && typeof plain.reason === 'string' && (PLAIN_RESPONSE_DIAGNOSTIC_REASONS.has(plain.reason) || ENVELOPE_RESPONSE_DIAGNOSTIC_REASONS.has(plain.reason))) {
    return Object.freeze({ revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: plain.reason }) as GeneralImageImageResponseDiagnostic;
  }
  const envelope = readExactDataRecord(value, { required: ['revision', 'reason'], optional: ['finishReason', 'stepSummary'] });
  if (envelope?.revision === GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION && typeof envelope.reason === 'string' && ENVELOPE_RESPONSE_DIAGNOSTIC_REASONS.has(envelope.reason)) {
    const hasFinish = Object.hasOwn(envelope, 'finishReason');
    const hasSummary = Object.hasOwn(envelope, 'stepSummary');
    if (hasFinish && (typeof envelope.finishReason !== 'string' || !RESPONSE_FINISH_REASON_SET.has(envelope.finishReason))) return null;
    if (hasSummary && (typeof envelope.stepSummary !== 'string' || !RESPONSE_STEP_SUMMARY_RE.test(envelope.stepSummary))) return null;
    return Object.freeze({
      revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION,
      reason: envelope.reason as 'response-envelope' | 'image-count',
      ...(hasFinish ? { finishReason: envelope.finishReason as GeneralImageResponseFinishReason } : {}),
      ...(hasSummary ? { stepSummary: envelope.stepSummary as string } : {}),
    });
  }
  const geometry = readExactDataRecord(value, { required: ['revision', 'reason', 'expectedWidth', 'expectedHeight', 'observedWidth', 'observedHeight'] });
  if (!geometry || geometry.revision !== GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION || geometry.reason !== 'image-geometry' || ![geometry.expectedWidth, geometry.expectedHeight, geometry.observedWidth, geometry.observedHeight].every(dimension => typeof dimension === 'number' && Number.isSafeInteger(dimension) && dimension >= 1 && dimension <= 65535)) return null;
  return Object.freeze({ revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'image-geometry', expectedWidth: geometry.expectedWidth as number, expectedHeight: geometry.expectedHeight as number, observedWidth: geometry.observedWidth as number, observedHeight: geometry.observedHeight as number });
}

/** Closed provider failure information never contains raw provider messages. No spread here: it would put the whole table into every bundle that imports this file. */
export const GENERAL_IMAGE_SERVICE_FAILURE_COPY = Object.freeze({
  'invalid-request': GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE,
  'invalid-input': 'The image service could not read this photo or mask. Choose New Request and try another photo or selection.',
  'names-local-file': 'This request names a file on this Mac, so it was not sent through Antigravity.',
  'agy-used-up': AGY_USED_UP_COPY,
  'agy-no-room': AGY_NO_ROOM_COPY,
  'agy-no-picture': 'Google sent back no picture after several tries. Try again in a few minutes.',
  'agy-too-soft': 'This edit is too large for Antigravity: the new part would come back softer than your photo, so nothing was sent. Choose a smaller area or another image service.',
  'unchecked-send': 'A picture may have been sent without the usual check, so the result was thrown away.',
  'token-count-unavailable': 'The image request could not be priced because token counting is unavailable. Check the engine’s provider connection before starting another request.',
  'token-count-rejected': 'The provider refused the image pricing preflight. Update the engine’s image-provider setup before starting another request.',
  'price-unavailable': 'This image model has no verified price bound. Update the engine’s image-provider setup before starting another request.',
  'model-replaced': `The image provider answered with a different model from the one the engine has a price for, so the engine stopped calling it. Restart the engine with a different image model, or update ${APP_NAME}.`,
  'upstream-temporary': 'The image service is temporarily unavailable. Continue with another method or try again later.',
  'allowance-insufficient': 'The image request exceeds its per-image allowance. Choose New Request and review the image spending limit.',
  'repeated-request': 'A second try would send the same request again, so nothing was sent.',
  'overlay-structure-changed': 'The image service changed original details such as seams, hardware, or labels.',
  'overlay-strokes-unavailable': 'I couldn’t isolate the remaining lettering for the image service. Nothing was sent.',
  'local-mask-required': 'Show me the area to edit before sending this local request to the image service.',
  'boundary-spill-rejected': 'This draft spilled across the area edge and left a visible cut when locked to the area. Try again or adjust the area.',
  'misaligned-candidate': 'The result did not line up with your photo.',
  'people-check-failed': "Couldn't check this photo for people, so nothing was sent.",
  'protected-product-check-failed': 'I couldn’t separate the mark from the product. Nothing was sent to the image service.',
  'cancel-timeout': 'The image service did not reply after stopping, so the hold was released.',
});
export type GeneralImageServiceFailureReason = keyof typeof GENERAL_IMAGE_SERVICE_FAILURE_COPY;
export function isGeneralImageServiceFailureReason(value: unknown): value is GeneralImageServiceFailureReason {
  return typeof value === 'string' && Object.hasOwn(GENERAL_IMAGE_SERVICE_FAILURE_COPY, value);
}

export class GeneralImageImageServiceError extends Error {
  declare readonly diagnostic?: GeneralImageImageResponseDiagnostic;
  constructor(readonly kind: GeneralImageImageServiceFailureKind, readonly dispatch: GeneralImageDispatchState, diagnostic?: GeneralImageImageResponseDiagnostic, readonly reason?: GeneralImageServiceFailureReason, readonly receipt?: GeneralImageImageReceipt, readonly imageProviderRefusal?: GeneralImageProviderRefusal, readonly detail?: string) {
    super(reason && isGeneralImageServiceFailureReason(reason) ? GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason] : 'The image service could not complete the request.');
    if (reason !== undefined && !isGeneralImageServiceFailureReason(reason)) throw new TypeError('Invalid image service failure reason.');
    this.name = 'GeneralImageImageServiceError';
    if (diagnostic !== undefined) {
      const parsed = parseGeneralImageImageResponseDiagnostic(diagnostic);
      if (!parsed) throw new TypeError('Invalid image response diagnostic.');
      this.diagnostic = parsed;
    }
  }
}

export interface GeneralImageImageServiceFailure { readonly code: 'image-service-failed'; readonly kind: GeneralImageImageServiceFailureKind; readonly dispatch: GeneralImageDispatchState; readonly diagnostic?: GeneralImageImageResponseDiagnostic; readonly reason?: GeneralImageServiceFailureReason; readonly receipt?: GeneralImageImageReceipt; readonly imageProviderRefusal?: GeneralImageProviderRefusal; /** Which worker check refused and its measured values (at most 300 characters); only beside a fixed reason. */ readonly detail?: string }
export function parseGeneralImageImageServiceFailure(value: unknown): GeneralImageImageServiceFailure | null {
  const v = readExactDataRecord(value, { required: ['code', 'kind', 'dispatch'], optional: ['diagnostic', 'reason', 'receipt', 'imageProviderRefusal', 'detail'] });
  if (v && Object.hasOwn(v, 'reason') && !isGeneralImageServiceFailureReason(v.reason)) return null;
  if (v && Object.hasOwn(v, 'detail') && (typeof v.detail !== 'string' || v.detail.length === 0 || v.detail.length > 300 || !Object.hasOwn(v, 'reason') || v.dispatch === 'notSent')) return null;
  const receipt = v?.receipt === undefined ? null : parseGeneralImageImageReceipt(v.receipt);
  if (v?.receipt !== undefined && (!receipt || v.dispatch === 'notSent')) return null;
  const imageProviderRefusal = v?.imageProviderRefusal === undefined ? null : parseGeneralImageProviderRefusal(v.imageProviderRefusal);
  if (v && Object.hasOwn(v, 'imageProviderRefusal') && (!imageProviderRefusal || v.dispatch !== 'sent')) return null;
  const hasDiagnostic = v !== null && Object.hasOwn(v, 'diagnostic');
  const diagnostic = hasDiagnostic ? parseGeneralImageImageResponseDiagnostic(v!.diagnostic) : null;
  return v && (!hasDiagnostic || diagnostic !== null) && v.code === 'image-service-failed' && typeof v.kind === 'string' && ['billing', 'auth', 'model-unavailable', 'input', 'rate', 'content', 'invalid', 'unknown'].includes(v.kind) && (v.dispatch === 'sent' || v.dispatch === 'notSent' || v.dispatch === 'unknown') ? { code: 'image-service-failed', kind: v.kind as GeneralImageImageServiceFailureKind, dispatch: v.dispatch, ...(receipt ? { receipt } : {}), ...(imageProviderRefusal ? { imageProviderRefusal } : {}), ...(diagnostic ? { diagnostic } : {}), ...(isGeneralImageServiceFailureReason(v.reason) ? { reason: v.reason } : {}), ...(typeof v.detail === 'string' ? { detail: v.detail } : {}) } : null;
}
