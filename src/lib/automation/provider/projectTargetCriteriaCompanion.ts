import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
} from './aiTreatmentCompanion';
import {
  parseProjectTargetCriteriaPlanningRequest,
  parseProjectTargetCriteriaPlanningResult,
  type ProjectTargetCriteriaPlanningResult,
} from '@/lib/automation/project/projectTargetCriteriaPlanningContract';
import {
  LocalPlanningFailureError,
  isLocalPlanningFailureCode,
  localPlanningFailureErrorFromJsonWire,
} from './localPlanningFailure';

/** Development-only, metadata-only Project Mission planning endpoint. */
export const LOCAL_PROJECT_TARGET_CRITERIA_COMPANION_PATH = '/__gimpshop/local-ai/project-target-criteria-plan';
export const PROJECT_TARGET_CRITERIA_COMPANION_TIMEOUT_MS = 20_000;

export interface ProjectTargetCriteriaCompanionRequest {
  readonly allowRemoteContent: true;
  readonly criteriaText: string;
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (!Object.values(descriptors).every((descriptor) => descriptor.enumerable && 'value' in descriptor && !descriptor.get && !descriptor.set)) return null;
    return value as Record<string, unknown>;
  } catch { return null; }
}

/** The browser can grant only this exact, short, detached text envelope. */
export function parseProjectTargetCriteriaCompanionRequest(value: unknown): {
  readonly errors: readonly string[];
  readonly request: ProjectTargetCriteriaCompanionRequest | null;
} {
  const record = plainRecord(value);
  if (!record || Object.keys(record).length !== 2 || !Object.prototype.hasOwnProperty.call(record, 'allowRemoteContent') || !Object.prototype.hasOwnProperty.call(record, 'criteriaText')) {
    return Object.freeze({ errors: Object.freeze(['Project target criteria companion request must be a closed plain record.']), request: null });
  }
  if (record.allowRemoteContent !== true) return Object.freeze({ errors: Object.freeze(['Remote planning consent is required.']), request: null });
  const parsed = parseProjectTargetCriteriaPlanningRequest({ criteriaText: record.criteriaText });
  return parsed.request
    ? Object.freeze({ errors: Object.freeze([]), request: Object.freeze({ allowRemoteContent: true as const, criteriaText: parsed.request.criteriaText }) })
    : Object.freeze({ errors: parsed.errors, request: null });
}

function resultFromWire(request: ProjectTargetCriteriaCompanionRequest, value: unknown): ProjectTargetCriteriaPlanningResult | null {
  const record = plainRecord(value);
  if (!record || Object.keys(record).length !== 1 || !Object.prototype.hasOwnProperty.call(record, 'result')) return null;
  // The route has already locally compiled the provider DTO. Re-parse that
  // compiled, closed result instead of mistaking its `kind` discriminant for
  // the provider-only `outcome` discriminant.
  return parseProjectTargetCriteriaPlanningResult({ criteriaText: request.criteriaText }, record.result).result;
}

async function fetchWithAbort(fetcher: typeof fetch, input: RequestInfo | URL, init: RequestInit, signal: AbortSignal): Promise<Response> {
  if (signal.aborted) throw signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (callback: () => void) => { if (!settled) { settled = true; signal.removeEventListener('abort', onAbort); callback(); } };
    const onAbort = () => settle(() => reject(signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError')));
    signal.addEventListener('abort', onAbort, { once: true });
    void fetcher(input, { ...init, signal }).then((response) => settle(() => resolve(response)), (error: unknown) => settle(() => reject(error)));
  });
}

export async function requestProjectTargetCriteriaCompanion(request: ProjectTargetCriteriaCompanionRequest, options: {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  signal?: AbortSignal;
  timeoutMs?: number;
} = {}): Promise<ProjectTargetCriteriaPlanningResult> {
  const parsed = parseProjectTargetCriteriaCompanionRequest(request);
  if (!parsed.request) throw new Error(parsed.errors.join(' '));
  const nonce = localAiCompanionNonce(options.documentRef);
  if (!nonce) throw new Error('Local AI companion is not enabled for this development server.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('Local companion request timed out.', 'TimeoutError')), options.timeoutMs ?? PROJECT_TARGET_CRITERIA_COMPANION_TIMEOUT_MS);
  const abort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const origin = (options.locationRef ?? window.location).origin;
    const response = await fetchWithAbort(options.fetcher ?? fetch, new URL(LOCAL_PROJECT_TARGET_CRITERIA_COMPANION_PATH, origin), {
      body: JSON.stringify(parsed.request), credentials: 'same-origin', method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce },
    }, controller.signal);
    let value: unknown = null;
    try { value = await response.json() as unknown; } catch { /* closed failure below */ }
    const result = response.ok ? resultFromWire(parsed.request, value) : null;
    if (result) return result;
    const code = plainRecord(value)?.code;
    throw localPlanningFailureErrorFromJsonWire(value)
      ?? new LocalPlanningFailureError(isLocalPlanningFailureCode(code) ? code : 'invalid-plan');
  } catch (error) {
    if (error instanceof LocalPlanningFailureError) throw error;
    if (options.signal?.aborted) throw options.signal.reason ?? error;
    throw new LocalPlanningFailureError(controller.signal.aborted ? 'timeout' : 'provider-unavailable');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}
