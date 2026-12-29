import { GENERAL_IMAGE_LOCAL_SKILL_EVALUATION, GENERAL_IMAGE_LOCAL_SKILL_HEADER, GENERAL_IMAGE_LOCAL_SKILL_VERSION } from './operationSkillSupport';
import { GENERAL_IMAGE_OPERATION_PLAN, GENERAL_IMAGE_OPERATION_PLAN_HEADER, GENERAL_IMAGE_REMOVAL_PLAN, GENERAL_IMAGE_REMOVAL_PLAN_HEADER, GENERAL_IMAGE_TYPED_FAMILIES_HEADER, parseGeneralImageTypedFamilyList, type GeneralImageTypedCoverageFamily } from './operationRegistry';
import { GENERAL_IMAGE_LAYER_PROGRAM_FEATURE, GENERAL_IMAGE_LAYER_PROGRAM_HEADER, GENERAL_IMAGE_LAYER_RANK_FEATURE, GENERAL_IMAGE_LAYER_RANK_HEADER, GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE, GENERAL_IMAGE_REPAIR_FINDINGS_HEADER } from './layerProgramContract';
import {
  GENERAL_IMAGE_LAYER_SOURCES_HEADER,
  GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY_HEADER,
  parseGeneralImageWorkerLayerSourcesHeader,
  type GeneralImageWorkerLayerSourceKind,
} from './layerSourceProtocol';
import { GENERAL_IMAGE_MARKED_PHOTO_FEATURE, GENERAL_IMAGE_MARKED_PHOTO_HEADER, GENERAL_IMAGE_PASTE_ZONE_FEATURE, GENERAL_IMAGE_PASTE_ZONE_HEADER, GENERAL_IMAGE_NAMED_CONTINUATION_FEATURE, GENERAL_IMAGE_NAMED_CONTINUATION_HEADER, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER } from './types';
import { DIRECT_PICTURE_FEATURE, DIRECT_PICTURE_HEADER } from './directPicture';
import { isRecord } from '@/lib/guards';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from './protocol';
import { GENERAL_IMAGE_GLASS_RELIGHT_FEATURE, GENERAL_IMAGE_GLASS_RELIGHT_HEADER } from './glassContentsIntent';
import { GeneralImageModelTurnError, GeneralImageWorkerUpdateRequiredError } from './errors';
import { GENERAL_IMAGE_NEWER_MODELS_HEADER, GENERAL_IMAGE_PROVIDER_STATE_HEADER, parseGeneralImageNewerModelsHeader, parseGeneralImageProviderStateHeader, type GeneralImageProviderState } from './providerState';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, parseGeneralImageEngineProblemHeader, type GeneralImageEngineProblem } from './engineProblem';
import { COLLECTION_JOURNAL_PROBLEM_HEADER, parseCollectionJournalProblemHeader, type CollectionJournalProblem } from './collectionJournalProblem';

import { GENERAL_IMAGE_WORKER_ORIGIN as ORIGIN } from '@/lib/security/imageWorkerOrigin';
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET']);
function transientTransport(error: unknown, reading: boolean): boolean {
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return false;
  if (isRecord(error)) {
    const code = typeof error.code === 'string' ? error.code : isRecord(error.cause) ? error.cause.code : null;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
  }
  if (reading) return false;
  if (error instanceof DOMException && error.name === 'NetworkError') return true;
  if (!(error instanceof TypeError)) return false;
  const cause = isRecord(error.cause) ? error.cause : null;
  return (!cause || cause.code === undefined && cause.message !== 'unexpected redirect')
    && ['fetch failed', 'Failed to fetch', 'NetworkError when attempting to fetch resource.'].includes(error.message);
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const length = response.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > GENERAL_IMAGE_MAX_WIRE_BYTES)) {
    if (response.body) await abortable(response.body.cancel().catch(() => undefined), signal);
    throw new Error('The image worker response exceeds the limit.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The image worker returned an empty response.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await abortable(reader.read(), signal);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image worker response exceeds the limit.');
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    signal.throwIfAborted();
    return JSON.parse(text) as unknown;
  } finally {
    try { await abortable(reader.cancel().catch(() => undefined), signal); }
    finally { reader.releaseLock(); }
  }
}
function retryAfter(response: Response): number {
  const header = response.headers.get('Retry-After');
  if (!header || header.length > 128) return 0;
  const delay = /^\d+(?:\.\d+)?$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, Math.ceil(delay)) : 0;
}

/** Feature fallbacks share one 90-second deadline and two extra transport attempts; only paired status GETs enter this session. */
export function createGeneralImageStatusRequest(pairing: Readonly<{ origin: string; token: string }>, callerSignal: AbortSignal, onTransportFailure?: () => void, onHeaders?: (response: Response) => void): Readonly<{
  read: (features: string) => Promise<Readonly<{ value: unknown; glassRelight: boolean; preservationReview: boolean; namedContinuation: boolean; operationPlan: boolean; layerProgram: boolean; layerCandidateRanking: boolean; layerRepairFindings: boolean; layerSources?: readonly GeneralImageWorkerLayerSourceKind[]; layerSourceConcurrency?: number; markRemoval: boolean; localSkills?: 'evaluation' | 'qualified'; enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[]; providerState?: GeneralImageProviderState; engineProblem?: GeneralImageEngineProblem; collectionJournalProblem?: CollectionJournalProblem; newerModels?: readonly string[] }>>;
  assertActive: () => void;
  close: () => void;
  /** Whether the last accepted status announced `pasteZone`. */
  pasteZone: () => boolean;
  /** The same for `markedPhoto`. */
  markedPhoto: () => boolean;
  /** The same for `directPicture`. */
  directPicture: () => boolean;
}> {
  const { origin, token } = pairing;
  if (origin !== ORIGIN || !/^[a-f0-9]{64}$/.test(token)) throw new TypeError('Invalid paired status recipient.');
  const headers = Object.freeze({ Authorization: `Bearer ${token}` });
  const deadlineAt = Date.now() + 90_000;
  const controller = new AbortController();
  const abort = () => controller.abort(callerSignal.reason);
  callerSignal.addEventListener('abort', abort, { once: true });
  if (callerSignal.aborted) abort();
  const timer = setTimeout(() => controller.abort(new DOMException('The worker status deadline expired.', 'TimeoutError')), 90_000);
  const signal = controller.signal;
  let retries = 0, closed = false, pasteZone = false, markedPhoto = false, directPicture = false;
  const assertActive = () => {
    if (closed) throw new DOMException('The status request is closed.', 'AbortError');
    if (Date.now() >= deadlineAt && !signal.aborted) controller.abort(new DOMException('The worker status deadline expired.', 'TimeoutError'));
    signal.throwIfAborted();
  };
  return Object.freeze({
    assertActive,
    pasteZone: () => pasteZone,
    markedPhoto: () => markedPhoto,
    directPicture: () => directPicture,
    close: () => { closed = true; clearTimeout(timer); callerSignal.removeEventListener('abort', abort); },
    async read(features: string) {
      if (features.length > 2000 || !/^[a-z0-9-]+(?:,[a-z0-9-]+)*$/.test(features)) throw new TypeError('Invalid status features.');
      for (;;) {
        assertActive();
        let reading = false, response: Response | null = null, busy = false, delay = 0;
        try {
          const pending = fetch(`${origin}/v1/status?features=${features}`, { method: 'GET', headers, body: null, credentials: 'omit', redirect: 'error', cache: 'no-store', signal });
          void pending.then(result => { if (signal.aborted) void result.body?.cancel().catch(() => undefined); }, () => undefined);
          response = await abortable(pending, signal);
          assertActive();
          reading = true;
          const value = await readJson(response, signal);
          assertActive();
          if (response.ok) {
            onHeaders?.(response);
            pasteZone = response.headers.get(GENERAL_IMAGE_PASTE_ZONE_HEADER) === GENERAL_IMAGE_PASTE_ZONE_FEATURE;
            markedPhoto = response.headers.get(GENERAL_IMAGE_MARKED_PHOTO_HEADER) === GENERAL_IMAGE_MARKED_PHOTO_FEATURE;
            directPicture = response.headers.get(DIRECT_PICTURE_HEADER) === DIRECT_PICTURE_FEATURE;
            const skillHeader = response.headers.get(GENERAL_IMAGE_LOCAL_SKILL_HEADER);
            const localSkills = skillHeader === GENERAL_IMAGE_LOCAL_SKILL_EVALUATION ? 'evaluation' as const
              : skillHeader === GENERAL_IMAGE_LOCAL_SKILL_VERSION ? 'qualified' as const : undefined;
            const parsedTypedFamilies = parseGeneralImageTypedFamilyList(response.headers.get(GENERAL_IMAGE_TYPED_FAMILIES_HEADER));
            const enabledTypedFamilies = parsedTypedFamilies?.length ? parsedTypedFamilies : undefined;
            const parsedLayerSources = parseGeneralImageWorkerLayerSourcesHeader(response.headers.get(GENERAL_IMAGE_LAYER_SOURCES_HEADER));
            const layerSources = parsedLayerSources?.length ? parsedLayerSources : undefined;
            const concurrencyHeader = response.headers.get(GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY_HEADER);
            const layerSourceConcurrency = layerSources && concurrencyHeader && /^[1-9]$/.test(concurrencyHeader)
              ? Number(concurrencyHeader) : undefined;
            const providerState = parseGeneralImageProviderStateHeader(response.headers.get(GENERAL_IMAGE_PROVIDER_STATE_HEADER));
            const newerModels = parseGeneralImageNewerModelsHeader(response.headers.get(GENERAL_IMAGE_NEWER_MODELS_HEADER));
            const engineProblem = parseGeneralImageEngineProblemHeader(response.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER));
            const collectionJournalProblem = parseCollectionJournalProblemHeader(response.headers.get(COLLECTION_JOURNAL_PROBLEM_HEADER));
            return { value, ...(providerState ? { providerState } : {}), ...(engineProblem ? { engineProblem } : {}), ...(collectionJournalProblem ? { collectionJournalProblem } : {}), ...(newerModels ? { newerModels } : {}), ...(layerSourceConcurrency === undefined ? {} : { layerSourceConcurrency }), ...(localSkills ? { localSkills } : {}), ...(enabledTypedFamilies ? { enabledTypedFamilies } : {}), ...(layerSources ? { layerSources } : {}), markRemoval: response.headers.get(GENERAL_IMAGE_REMOVAL_PLAN_HEADER) === GENERAL_IMAGE_REMOVAL_PLAN,
              operationPlan: response.headers.get(GENERAL_IMAGE_OPERATION_PLAN_HEADER) === GENERAL_IMAGE_OPERATION_PLAN,
              layerProgram: response.headers.get(GENERAL_IMAGE_LAYER_PROGRAM_HEADER) === GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
              layerCandidateRanking: response.headers.get(GENERAL_IMAGE_LAYER_RANK_HEADER) === GENERAL_IMAGE_LAYER_RANK_FEATURE,
              layerRepairFindings: response.headers.get(GENERAL_IMAGE_REPAIR_FINDINGS_HEADER) === GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE,
              glassRelight: response.headers.get(GENERAL_IMAGE_GLASS_RELIGHT_HEADER) === GENERAL_IMAGE_GLASS_RELIGHT_FEATURE,
              namedContinuation: response.headers.get(GENERAL_IMAGE_NAMED_CONTINUATION_HEADER) === GENERAL_IMAGE_NAMED_CONTINUATION_FEATURE,
              preservationReview: response.headers.get(GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER) === GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE };
          }
          const refusal = readExactDataRecord(value, { required: ['code'] });
          if (response.status === 429 && refusal?.code === 'busy') { busy = true; delay = retryAfter(response); }
          else if (refusal?.code === 'worker-update-required') throw new GeneralImageWorkerUpdateRequiredError();
          else if (refusal?.code === 'routing-policy-changed' || refusal?.code === 'model-provider-unavailable') throw new GeneralImageModelTurnError(refusal.code);
          throw new Error('The local image worker refused the request.');
        } catch (error) {
          if (!callerSignal.aborted && (transientTransport(error, reading) || error instanceof Error && error.name === 'TimeoutError')) onTransportFailure?.();
          assertActive();
          const retryable = busy || (response === null || response.ok) && transientTransport(error, reading);
          if (!retryable || retries >= 2) throw error;
          const backoff = Math.max(retries === 0 ? 250 : 1000, delay);
          if (backoff >= deadlineAt - Date.now()) throw error;
          retries += 1;
          await wait(backoff, signal);
          assertActive();
        }
      }
    },
  });
}
