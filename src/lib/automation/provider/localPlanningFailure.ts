/**
 * The browser-facing result of a local planning attempt.  This module is
 * deliberately provider, endpoint, prompt, and workspace agnostic: callers
 * receive a closed outcome rather than error text or request-derived data.
 */
export const LOCAL_PLANNING_FAILURE_CODES = [
  'busy',
  'cancelled',
  'invalid-plan',
  'malformed-ndjson',
  'provider-request-failed',
  'provider-unavailable',
  'rate-limited',
  'timeout',
] as const;

export type LocalPlanningFailureCode = typeof LOCAL_PLANNING_FAILURE_CODES[number];
export type LocalPlanningFailurePhase = 'pre-provider' | 'provider-or-transport';
export type LocalPlanningFailureTransfer = 'provider-not-contacted' | 'sent-or-may-have-been-sent';
export type LocalPlanningRecoveryAction = 'check-connection' | 'review-preview' | 'import-plan';

export interface LocalPlanningRecoveryPolicy {
  readonly actions: readonly LocalPlanningRecoveryAction[];
  readonly freshConsent: true;
  readonly neverAutoRetry: true;
  readonly preserveCurrentPreview: true;
}

export interface LocalPlanningFailure {
  readonly code: LocalPlanningFailureCode;
  readonly phase: LocalPlanningFailurePhase;
  readonly reason: string;
  readonly recovery: LocalPlanningRecoveryPolicy;
  readonly transfer: LocalPlanningFailureTransfer;
}

const REASONS: Record<LocalPlanningFailureCode, string> = {
  busy: 'Local AI planning is already in progress. Try again when the current plan finishes.',
  cancelled: 'Local AI planning was canceled.',
  'invalid-plan': 'Local AI returned a plan that is not safe to replay.',
  'malformed-ndjson': 'Local AI returned an incomplete planning response. Try again.',
  'provider-request-failed': 'The local AI provider could not process this planning request. Try again.',
  'provider-unavailable': 'The local AI provider is unavailable. Check the local provider and try again.',
  'rate-limited': 'Local AI planning is temporarily rate-limited. Try again shortly.',
  timeout: 'Local AI planning timed out. Try again.',
};

const RECOVERY: LocalPlanningRecoveryPolicy = Object.freeze({
  actions: Object.freeze(['check-connection', 'review-preview', 'import-plan'] as const),
  freshConsent: true,
  neverAutoRetry: true,
  preserveCurrentPreview: true,
});

export function isLocalPlanningFailureCode(value: unknown): value is LocalPlanningFailureCode {
  return typeof value === 'string' && (LOCAL_PLANNING_FAILURE_CODES as readonly string[]).includes(value);
}

/** A closed failure never retains request, provider, or transport values. */
export function localPlanningFailure(
  code: LocalPlanningFailureCode,
  // Retained only for source compatibility. Caller assertions never change
  // transfer certainty; validated wire evidence is the sole upgrade path.
  _ignoredTransfer?: LocalPlanningFailureTransfer,
): LocalPlanningFailure {
  return createLocalPlanningFailure(code, 'sent-or-may-have-been-sent');
}

/** Only this module's exact wire validator may create a no-dispatch result. */
function createLocalPlanningFailure(
  code: LocalPlanningFailureCode,
  transfer: LocalPlanningFailureTransfer,
): LocalPlanningFailure {
  const providerNotContacted = transfer === 'provider-not-contacted';
  return Object.freeze({
    code,
    phase: providerNotContacted ? 'pre-provider' : 'provider-or-transport',
    reason: REASONS[code],
    recovery: RECOVERY,
    transfer,
  });
}

/**
 * A server can prove no provider dispatch only with this exact primitive pair.
 * Absence of activity, an HTTP status, NDJSON, malformed JSON, and provider
 * errors are intentionally insufficient evidence.
 */
export function localPlanningFailureFromJsonWire(value: unknown): LocalPlanningFailure | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const wire = value as Record<string, unknown>;
  const ownKeys = Object.getOwnPropertyNames(wire);
  if (Object.getOwnPropertySymbols(wire).length !== 0 || ownKeys.length !== 3
    || !['code', 'providerDispatch', 'ready'].every((key) => ownKeys.includes(key))) return null;
  if ((wire.code !== 'busy' && wire.code !== 'rate-limited') || wire.providerDispatch !== 'not-started' || wire.ready !== true) return null;
  return createLocalPlanningFailure(wire.code, 'provider-not-contacted');
}

export class LocalPlanningFailureError extends Error implements LocalPlanningFailure {
  readonly code: LocalPlanningFailureCode;
  readonly phase: LocalPlanningFailurePhase;
  readonly reason: string;
  readonly recovery: LocalPlanningRecoveryPolicy;
  readonly transfer: LocalPlanningFailureTransfer;

  constructor(code: LocalPlanningFailureCode, _ignoredTransfer?: LocalPlanningFailureTransfer) {
    const failure = localPlanningFailure(code);
    super(failure.reason);
    this.code = failure.code;
    this.phase = failure.phase;
    this.reason = failure.reason;
    this.recovery = failure.recovery;
    this.transfer = failure.transfer;
    this.name = 'LocalPlanningFailureError';
  }
}

/** The only public error factory allowed to represent confirmed no-dispatch. */
export function localPlanningFailureErrorFromJsonWire(value: unknown): LocalPlanningFailureError | null {
  const failure = localPlanningFailureFromJsonWire(value);
  if (!failure) return null;
  const error = new LocalPlanningFailureError(failure.code);
  Object.defineProperties(error, {
    phase: { configurable: false, enumerable: true, value: failure.phase, writable: false },
    recovery: { configurable: false, enumerable: true, value: failure.recovery, writable: false },
    reason: { configurable: false, enumerable: true, value: failure.reason, writable: false },
    transfer: { configurable: false, enumerable: true, value: failure.transfer, writable: false },
  });
  return error;
}
