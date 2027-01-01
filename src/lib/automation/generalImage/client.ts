import type { QualityChoiceAnswer, QualityChoiceRequest } from '@/lib/run/quality/engine';
import { parseQualityChoiceAnswer, parseQualityChoiceRequest, QUALITY_CHOICE_PATH } from './qualityChoiceProtocol';
import { parseGeneralImageProposalDiagnostic } from './proposalDiagnostic';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, parseGeneralImageEngineProblemHeader } from './engineProblem';
import { generalImageOperationReplyAllowed, isMeasuredGlassPaneCount, resolveGeneralImageTypedFamilyAllowlist } from './operationRegistry';
import { describeLayerProgramRejection, parseGeneralImageLayerProgramContext, parseLayerProgram, generalImageLayerProgramReplyAllowed } from './layerProgramContract';
import {
  GeneralImageLayerSourceTransportError as LayerSourceTransportError,
  parseGeneralImageLayerSourceRequest,
  parseGeneralImageLayerSourceResult,
} from './layerSourceProtocol';
import {
  parseGeneralImageSceneSamRequest,
  parseGeneralImageSceneSamResult,
  SCENE_SAM_SOURCE_UNKNOWN,
  SceneSamAnswerCache,
  sceneSamRequestAnswerKey,
  sceneSamSourceRef,
  type GeneralImageSceneSamResult,
} from './sceneSamProtocol';
import { isProjectMethodAuthoringRunId, parseProjectMethodAuthoringProgress, parseProjectMethodAuthoringReceipt, parseProjectMethodAuthoringRequest, parseProjectMethodAuthoringResult, parseProjectMethodAuthoringStatus, PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest, type ProjectMethodAuthoringStatus } from './methodAuthoringProtocol';
import {
  isProjectCapabilityAuthoringRunId,
  parseProjectCapabilityAuthoringReceipt,
  parseProjectCapabilityAuthoringStatus,
  parseProjectCapabilityAuthoringTurnRequest,
  parseProjectCapabilityAuthoringTurnResult,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringTurnRequest,
} from './capabilityAuthoringProtocol';
import {
  clonePacketInput,
  decodeImagePacket,
  encodeEmptyImagePacket,
  hasRgbaBase64,
  ImagePacketCache,
  IMAGE_PACKET_CACHE_TTL_MS,
  IMAGE_PACKET_HEADER,
  IMAGE_PACKET_RASTERS_HEADER,
  IMAGE_PACKET_TYPE,
  IMAGE_PACKET_VERSION,
} from './binaryTransport';
import { canPreparePixelsInWorker, preparePixelsInWorker } from './pixelPreparationClient';
import { seedQuickGeneralImagePreviewUrl } from './pixels';
import { parseGeneralImagePhotoWarmupRequest, parseGeneralImagePhotoWarmupResult } from './photoWarmup';
import { parseGeneralImageWholePhotoGrantRequest, parseGeneralImageWholePhotoGrantResult } from './editScope';
import { createGeneralImageStatusRequest } from './statusRequest';
import { parseGeneralImagePairing } from './discovery';
import { readGeneralImageWorkerStatus } from './statusDiscovery';
export { parseGeneralImagePairing } from './discovery';
import { GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE, GeneralImageAllowanceMismatchError, GeneralImageSpendCapsError, GeneralImageUnsentModelRequestError, GeneralImageWorkerHttpError } from './errors';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from './originalReferenceTypes';
import { digestGeneralImagePixels, seedGeneralImagePixelDigest } from './pixelDigest';
import { generalImageQualityCoverage, validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from './qualityEvidenceProtocol';
import { createGeneralImageRepairInputClient } from './repairInputClient';
import { createGeneralImageDeliveryGateClient } from './deliveryGateClient';
import { createDirectPictureClient } from './directPictureClient';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { createGeneralImageNativeAdjustmentClient } from './nativeAdjustmentStepClient';
import { parseGeneralImageWorkingActivation, parseGeneralImageWorkingActivationRequest } from './workingInputProtocol';
import { parseGeneralImageMethodRegionPreparationResult, parseGeneralImageMethodRegionPreparationRequest } from './methodRegionPreparationProtocol';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from './modelRouting';
import { isExactDataRecord } from '@/lib/automation/guards';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, GeneralImageImageServiceError, parseGeneralImageImageServiceFailure, GeneralImageModelTurnError, GeneralImageRegionRefusedError, GeneralImageWorkerUpdateRequiredError, isGeneralImageModelRefusalCause, type GeneralImageModelTurnFailureReason } from './errors';
import { GENERAL_IMAGE_REGION_REFUSAL_REASONS, type GeneralImageRegionRefusalReason } from './regionTypes';
import { GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS, GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageClearUnconfirmedHoldResponse, parseGeneralImageResetUnreadableLedgerResponse, parseGeneralImageSetAllowanceResponse, parseGeneralImageSpendCallEntry, parseGeneralImageSpendLedgerSnapshot, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImageServiceResult, parseGeneralImageServiceRequest, parseGeneralImageServiceStreamEvent, parseGeneralImageWorkerSpendLedgerResponse } from './protocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageImageEditDispatchListener, type GeneralImagePartialPreviewListener, type GeneralImageWorkerPort } from './types';
import { parseGeneralImageWorkerSpendCaps, parseGeneralImageWorkerSpendCapsRaise, parseGeneralImageWorkerSpendCapsRequest, SPEND_LEDGER_LOCKED_MESSAGE, SPEND_LEDGER_UNREADABLE_MESSAGE, type GeneralImageWorkerSpendCaps, type GeneralImageWorkerSpendCapsRaise } from './spendLedgerProtocol';

export { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
export { GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE } from './errors';

const SHORT_REQUEST_TIMEOUT_MS = 90_000;
const LONG_REQUEST_TIMEOUT_MS = 15 * 60_000;
const MAX_BUSY_RETRIES = 6;
const REQUEST_ID_HEADER = 'X-Gimpshop-Request-Id';
const AUTHORING_RECEIPT_PATH = `${PROJECT_METHOD_AUTHORING.path}/receipt/`;
const CAPABILITY_AUTHORING_RECEIPT_PATH = `${PROJECT_CAPABILITY_AUTHORING.path}/receipt/`;
const IMAGE_EDIT_RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isShortControlPath(path: string, body: unknown): boolean {
  return body === null || path === 'cancel' || path === 'status' || path.startsWith('status?') || path.startsWith('spend/') || path.endsWith('/retire') || path.endsWith('/stop');
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/**
 * A layer-source failure the client never resends, still the transport class so a competition sets aside only this
 * candidate: the worker answered 5xx (it has answered), or the connection dropped on a worker without request
 * receipts (it cannot deduplicate a resend).
 */
class LayerSourceUnretriedError extends LayerSourceTransportError {}

/**
 * A scene-query refusal a source reference can cause: the worker does not hold the source (409
 * `scene-source-unknown`), or it predates source references and refuses the shape (400 `invalid-request`). The message
 * is the generic refusal's, so a caller that is not resending sees exactly what it saw before.
 */
class SceneSamSourceRefusedError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

/** Source digests a scene-query sent in full and the worker accepted; later questions name them instead. */
const SCENE_SOURCES_REMEMBERED = 16;

/**
 * Waits until a first upload of a scene source settles (it never rejects) or this question stops. A question that stops
 * while waiting leaves without sending anything.
 */
async function waitForSceneSourceUpload(upload: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  let onAbort = null as (() => void) | null;
  try {
    await new Promise<void>((resolve, reject) => {
      onAbort = () => reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      void upload.then(resolve);
    });
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/** One scene question on its way to the worker, shared by every identical question asked before it settles. */
interface SceneSamFlight {
  readonly answer: Promise<GeneralImageSceneSamResult>;
  readonly controller: AbortController;
  waiting: number;
}

/**
 * Waits for a shared scene question on this caller's own signal. A caller that stops waiting leaves the request running
 * for the others; only when no caller is left is the request itself cancelled and forgotten, so a later identical
 * question starts a fresh one instead of joining a cancelled one.
 */
async function waitForSceneSamFlight(
  flights: Map<string, SceneSamFlight>, key: string, flight: SceneSamFlight, signal: AbortSignal,
): Promise<GeneralImageSceneSamResult> {
  signal.throwIfAborted();
  flight.waiting += 1;
  let onAbort = null as (() => void) | null;
  try {
    return await new Promise<GeneralImageSceneSamResult>((resolve, reject) => {
      onAbort = () => reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      flight.answer.then(resolve, reject);
    });
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
    flight.waiting -= 1;
    if (signal.aborted && flight.waiting === 0) {
      if (flights.get(key) === flight) flights.delete(key);
      flight.controller.abort();
    }
  }
}

/** How a request's connection failure is typed: not a layer-source call, a receipted one (resent once), or one without receipts (never resent). */
type LocalFill = false | 'receipted' | 'unreceipted';

function createTransport(pairingUri: string, onTransportFailure?: () => void) {
  let requestReceiptsSupported = false;
  const taskRequestIds = new Map<string, string>();
  function correlationHeaders(body: unknown): Record<string, string> {
    if (!requestReceiptsSupported || !isExactDataRecord(body) || typeof body.taskId !== 'string') return {};
    const existing = taskRequestIds.get(body.taskId);
    if (existing) return { [REQUEST_ID_HEADER]: existing };
    const id = globalThis.crypto.randomUUID();
    if (taskRequestIds.size >= 64) taskRequestIds.delete(taskRequestIds.keys().next().value!);
    taskRequestIds.set(body.taskId, id);
    return { [REQUEST_ID_HEADER]: id };
  }
  function connectionFailed(error: unknown, signal: AbortSignal | null | undefined, requestLocal: LocalFill): never {
    if (requestLocal === 'receipted' && !signal?.aborted) throw new LayerSourceTransportError('The local fill connection was interrupted.', { cause: error });
    if (requestLocal !== 'receipted' && (!signal?.aborted || signal.reason?.name === 'TimeoutError')) onTransportFailure?.();
    if (requestLocal === 'unreceipted' && !signal?.aborted) throw new LayerSourceUnretriedError('The local fill connection was interrupted.', { cause: error });
    throw error;
  }
  async function connectedFetch(url: string, init: RequestInit, requestLocal: LocalFill = false): Promise<Response> {
    try { return await fetch(url, init); }
    catch (error) { return connectionFailed(error, init.signal, requestLocal); }
  }
  async function readPart(reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal, requestLocal: LocalFill = false) {
    try { return await reader.read(); }
    catch (error) { return connectionFailed(error, signal, requestLocal); }
  }
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) throw new Error('The optional image worker requires the agentic build.');
  let binaryTransport = false;
  const knownRasters = new Map<string, number>();
  const currentKnownRasters = (): string[] => {
    const now = Date.now();
    for (const [id, at] of knownRasters) {
      if (now - at > IMAGE_PACKET_CACHE_TTL_MS) knownRasters.delete(id);
    }
    return [...knownRasters.keys()];
  };
  const rememberRasters = (response: Response, ids: readonly string[] = [], streamAnnounced: readonly string[] = []) => {
    const now = Date.now();
    for (const [id, at] of knownRasters) {
      if (now - at > IMAGE_PACKET_CACHE_TTL_MS) knownRasters.delete(id);
    }
    // Sent ids that were already known went as references and did not reset the worker's TTL; only newly sent or worker-announced ids refresh `at`.
    for (const id of ids) {
      const trimmed = id.trim();
      if (/^[a-f0-9]{64}$/.test(trimmed) && !knownRasters.has(trimmed)) {
        knownRasters.set(trimmed, now);
      }
    }
    const announced = [...(response.headers.get(IMAGE_PACKET_RASTERS_HEADER)?.split(',') ?? []), ...streamAnnounced];
    for (const id of announced) {
      const trimmed = id.trim();
      if (/^[a-f0-9]{64}$/.test(trimmed)) {
        knownRasters.delete(trimmed);
        knownRasters.set(trimmed, now);
      }
    }
    while (knownRasters.size > 32) knownRasters.delete(knownRasters.keys().next().value!);
  };
  const pairing = parseGeneralImagePairing(pairingUri);
  if (!pairing) throw new Error('Enter the pairing address printed by the local image worker.');
  function throwResponseError(path: string, status: number, value: unknown, problemHeader: string | null = null): never {
    if (path.startsWith('chain/')) throw Object.assign(new GeneralImageWorkerHttpError(status, null), isExactDataRecord(value) ? { say: value.say, usd: value.usd, unusable: value.unusable, lost: value.lost, refusal: value.refusal, guess: value.guess, cut: value.cut, passing: value.passing } : {});
    if (path === 'delivery-gate/status' || (path === 'delivery-gate/prepare' && status === 400)
      || path.startsWith(AUTHORING_RECEIPT_PATH) || path.startsWith(CAPABILITY_AUTHORING_RECEIPT_PATH)) {
      const refusal = readExactDataRecord(value, { required: ['code'] });
      const code = typeof refusal?.code === 'string' && /^[a-z-]{1,64}$/.test(refusal.code) ? refusal.code : null;
      throw new GeneralImageWorkerHttpError(status, code);
    }
    if (path === 'spend/caps') {
      throw new GeneralImageSpendCapsError(isExactDataRecord(value) && typeof value.code === 'string' ? value.code : null, parseGeneralImageWorkerSpendCapsRaise(value));
    }
    // Exact keys: an unknown key or an unknown cause makes the body an unrecognised refusal, never a guessed one.
    const refusal = readExactDataRecord(value, { required: ['code', 'reason'], optional: ['receipt', 'cause', 'diagnostic'] });
    if (refusal && refusal.code === 'model-turn-refused' && typeof refusal.reason === 'string' && ['output-incomplete', 'invalid-json', 'invalid-proposal', 'wrong-role', 'provider-refused'].includes(refusal.reason) && (!Object.hasOwn(refusal, 'cause') || isGeneralImageModelRefusalCause(refusal.cause))) {
      const diagnostic = parseGeneralImageProposalDiagnostic(refusal.diagnostic);
      if (Object.hasOwn(refusal, 'diagnostic') && (!diagnostic || refusal.reason !== 'invalid-proposal')) throw new GeneralImageWorkerHttpError(status, 'model-turn-refused');
      const receipt = parseGeneralImageModelReceipt(refusal.receipt);
      if (refusal.receipt !== undefined && refusal.receipt !== null && receipt === null) throw new GeneralImageModelTurnError('invalid-model-receipt');
      throw new GeneralImageModelTurnError(refusal.reason as GeneralImageModelTurnFailureReason, receipt, null, isGeneralImageModelRefusalCause(refusal.cause) ? refusal.cause : null, diagnostic, parseGeneralImageEngineProblemHeader(problemHeader) ?? null);
    }
    if (isExactDataRecord(value) && (value.code === 'model-budget-exhausted' || value.code === 'model-allowance-unconfirmed' || value.code === 'model-repair-limit-reached' || value.code === 'routing-policy-changed' || value.code === 'model-provider-unavailable')) throw new GeneralImageModelTurnError(value.code, null, null, null, undefined, value.code === 'model-provider-unavailable' ? parseGeneralImageEngineProblemHeader(problemHeader) ?? null : null);
    const failure = parseGeneralImageImageServiceFailure(value);
    if (failure) throw new GeneralImageImageServiceError(failure.kind, failure.dispatch, failure.diagnostic, failure.reason, failure.receipt, failure.imageProviderRefusal, failure.detail);
    if (isExactDataRecord(value) && value.code === 'worker-update-required') throw new GeneralImageWorkerUpdateRequiredError();
    // The worker refuses the packet version while parsing the body, before any model or image work starts.
    if (status === 415 && readExactDataRecord(value, { required: ['code'] })?.code === 'image-transport-mismatch') throw new GeneralImageUnsentModelRequestError('transport-mismatch');
    if (isExactDataRecord(value) && value.code === 'people-check-failed') throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'people-check-failed');
    if (status === 409 && isExactDataRecord(value) && value.code === 'allowance-mismatch') {
      const assignment = value.assignment === null || value.assignment === undefined
        ? null
        : parseGeneralImageSpendLedgerSnapshot(value.assignment);
      const rawUnconfirmed = Array.isArray(value.unconfirmed) ? value.unconfirmed : [];
      const unconfirmed = rawUnconfirmed
        .map(parseGeneralImageSpendCallEntry)
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
      throw new GeneralImageAllowanceMismatchError(assignment, Object.freeze(unconfirmed));
    }
    if (status === 409 && isExactDataRecord(value) && (value.code === 'spend-ledger-locked' || value.code === 'spend-ledger-unreadable')) {
      const message = typeof value.message === 'string' && value.message.length > 0
        ? value.message
        : value.code === 'spend-ledger-locked'
          ? SPEND_LEDGER_LOCKED_MESSAGE
          : SPEND_LEDGER_UNREADABLE_MESSAGE;
      throw new Error(message);
    }
    if (isExactDataRecord(value) && value.code === 'region-unavailable') throw new GeneralImageRegionRefusedError(status, (GENERAL_IMAGE_REGION_REFUSAL_REASONS as readonly unknown[]).includes(value.reason) ? value.reason as GeneralImageRegionRefusalReason : null);
    if (status === 409 && (path.startsWith('image-edit') || path.startsWith('direct-picture')) && isExactDataRecord(value) && value.code === 'task-unavailable') {
      throw new GeneralImageImageServiceError('input', 'notSent');
    }
    const named = isExactDataRecord(value) && typeof value.code === 'string' && /^[a-z-]{1,64}$/.test(value.code) ? value.code : null;
    const code = named ? ` (${status} ${named})` : ` (${status})`;
    if (path === 'sam/scene-query' && (status === 409 && named === SCENE_SAM_SOURCE_UNKNOWN || status === 400 && named === 'invalid-request')) {
      throw new SceneSamSourceRefusedError(`The local image worker refused the request${code}.`, status, named);
    }
    // A worker whose compute failed has answered: this candidate failed, not the request or the connection.
    if (path === 'layer-source' && status >= 500) throw new LayerSourceUnretriedError(`The local fill worker failed${code}.`, { cause: { status, code: named } });
    throw new Error(`The local image worker refused the request${code}.`);
  }
  const fallbackResponseCache = new ImagePacketCache();
  async function prepareOutgoingPacket(packetInput: unknown, known: readonly string[]) {
    if (packetInput === null || !binaryTransport || !canPreparePixelsInWorker()) return null;
    if (!hasRgbaBase64(packetInput)) return encodeEmptyImagePacket(packetInput);
    return preparePixelsInWorker({ kind: 'packet', body: packetInput, known });
  }
  async function readBinaryPacketBody(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    maxBytes: number,
    requestSignal: AbortSignal,
    requestLocal: LocalFill = false,
  ): Promise<unknown> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await readPart(reader, requestSignal, requestLocal);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) throw new Error('The image worker response exceeds the limit.');
      chunks.push(part.value);
    }
    let packetBytes: Uint8Array;
    if (chunks.length === 1 && chunks[0]!.byteOffset === 0 && chunks[0]!.byteLength === chunks[0]!.buffer.byteLength) {
      packetBytes = chunks[0]!;
    } else {
      packetBytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        packetBytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    if (canPreparePixelsInWorker()) {
      const transfer = packetBytes.byteOffset === 0
        && packetBytes.byteLength === packetBytes.buffer.byteLength
        && packetBytes.buffer instanceof ArrayBuffer
        ? [packetBytes.buffer]
        : undefined;
      const decoded = await preparePixelsInWorker({ kind: 'decodePacket', bytes: packetBytes }, transfer);
      for (const preview of decoded.previews) {
        seedQuickGeneralImagePreviewUrl(preview.width, preview.height, preview.rgbaBase64, preview.dataUrl);
        seedGeneralImagePixelDigest({ width: preview.width, height: preview.height, rgbaBase64: preview.rgbaBase64 }, preview.id);
      }
      return decoded.body;
    }
    return decodeImagePacket(packetBytes, fallbackResponseCache);
  }
  async function request(path: string, body: unknown, signal: AbortSignal, timeoutMs = isShortControlPath(path, body) ? SHORT_REQUEST_TIMEOUT_MS : LONG_REQUEST_TIMEOUT_MS, onEvent?: (value: unknown) => Promise<void>, acceptProfile?: string): Promise<unknown> {
    // Only a worker that deduplicates by request receipt may be resent a dropped layer-source call.
    const requestLocal: LocalFill = path !== 'layer-source' ? false : requestReceiptsSupported ? 'receipted' : 'unreceipted';
    const packetInput = body !== null && binaryTransport ? clonePacketInput(body) : body;
    let packet = await prepareOutgoingPacket(packetInput, currentKnownRasters());
    let payload = body === null ? null : packet ? new Blob([packet.bytes as Uint8Array<ArrayBuffer>]) : JSON.stringify(body);
    if (payload && (typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.size) > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const headers = {
      Authorization: `Bearer ${pairing!.token}`,
      ...correlationHeaders(body),
      ...(payload === null ? {} : { 'Content-Type': packet ? IMAGE_PACKET_TYPE : 'application/json' }),
      ...(acceptProfile || packet && !onEvent
        ? { Accept: [packet && IMAGE_PACKET_TYPE, acceptProfile, 'application/json'].filter(Boolean).join(', ') } : {}),
    };
    for (let attempt = 0; ; attempt += 1) {
      const response = await connectedFetch(`${pairing!.origin}/v1/${path}`, {
        method: payload === null ? 'GET' : 'POST',
        headers, body: payload, credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: requestSignal,
      }, requestLocal);
      if (response.headers.get(IMAGE_PACKET_HEADER) === IMAGE_PACKET_VERSION) binaryTransport = true;
      const contentType = (response.headers.get('Content-Type') ?? '').toLowerCase();
      const binaryResponse = response.ok && contentType.startsWith(IMAGE_PACKET_TYPE);
      const streaming = response.ok && contentType.startsWith('application/x-ndjson');
      const maxResponseBytes = GENERAL_IMAGE_MAX_WIRE_BYTES * (streaming ? GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS + 2 : 1);
      const length = response.headers.get('Content-Length');
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) throw new Error('The image worker response exceeds the limit.');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('The image worker returned an empty response.');
      let value: unknown;
      if (binaryResponse) {
        try {
          value = await readBinaryResponseChecked(reader, maxResponseBytes, requestSignal, requestLocal);
        } finally { await reader.cancel().catch(() => undefined); }
      } else {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let size = 0; let content = '';
        try {
          for (;;) {
            const part = await readPart(reader, requestSignal, requestLocal);
            if (part.done) break;
            size += part.value.byteLength;
            if (size > maxResponseBytes) throw new Error('The image worker response exceeds the limit.');
            content += decoder.decode(part.value, { stream: true });
            if (streaming) {
              let newline: number;
              while ((newline = content.indexOf('\n')) >= 0) {
                const event: unknown = JSON.parse(content.slice(0, newline)); content = content.slice(newline + 1);
                const completion = readExactDataRecord(event, { required: ['result'] });
                if (value !== undefined) throw new Error('Unexpected candidate stream event after completion.');
                if (completion) value = completion.result;
                else if (onEvent) await onEvent(event);
                else throw new Error('Unexpected candidate stream.');
              }
            }
          }
          content += decoder.decode();
          if (!streaming) value = JSON.parse(content) as unknown;
          else if (content.trim() || value === undefined) throw new Error('Incomplete candidate stream.');
        } finally { await reader.cancel().catch(() => undefined); }
      }
      if (response.ok) {
        rememberRasters(response, packet?.ids);
        return value;
      }
      if (packet && attempt === 0 && response.status === 409 && isExactDataRecord(value) && value.code === 'image-cache-miss') {
        knownRasters.clear();
        packet = await prepareOutgoingPacket(packetInput, []);
        payload = new Blob([packet!.bytes as Uint8Array<ArrayBuffer>]);
        if (payload.size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
        continue;
      }
      // Authoring confirmation is single-use, and the receipt view owns its polling schedule.
      if (attempt < MAX_BUSY_RETRIES && path !== PROJECT_METHOD_AUTHORING.path && !path.startsWith(AUTHORING_RECEIPT_PATH)
        && path !== PROJECT_CAPABILITY_AUTHORING.path && !path.startsWith(CAPABILITY_AUTHORING_RECEIPT_PATH)
        && response.status === 429 && readExactDataRecord(value, { required: ['code'] })?.code === 'busy') {
        const base = Math.min(4_000, 250 * 2 ** Math.min(attempt, 4));
        await wait(Math.round(base * (0.75 + Math.random() * 0.25)), requestSignal);
        continue;
      }
      throwResponseError(path, response.status, value, response.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER));
    }
  }
  async function readBinaryResponseChecked(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    maxBytes: number,
    requestSignal: AbortSignal,
    requestLocal: LocalFill = false,
  ): Promise<unknown> {
    try {
      return await readBinaryPacketBody(reader, maxBytes, requestSignal, requestLocal);
    } catch (error) {
      if (error instanceof LayerSourceTransportError) throw error;
      if (error instanceof Error && error.message === 'The image worker response exceeds the limit.') throw error;
      if (requestSignal.aborted) throw error;
      throw new Error('The image worker returned an invalid response.');
    }
  }
  async function requestImageEdit(path: string, body: unknown, expected: Readonly<{ width: number; height: number }>, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener, onDispatch?: GeneralImageImageEditDispatchListener, options?: Readonly<{ refuseRepeat?: true; run?: string; showDoubts?: true }>): Promise<unknown> {
    const refuseRepeat = options?.refuseRepeat === true;
    const run = options?.run;
    // The media parameters ask for the dispatch fact, the caller's run id, for a repeated body in that run to be refused
    // and for a doubted picture to come back with its doubt; an older worker matches the bare types and ignores them. All
    // but the first ride on the plain JSON type, so they never ask for a stream the caller did not want.
    const jsonParams = [refuseRepeat ? 'repeats=refused' : null, run ? `run=${run}` : null, options?.showDoubts ? 'doubts=shown' : null].filter(Boolean).join('; ');
    const jsonType = jsonParams ? `application/json; ${jsonParams}` : 'application/json';
    if (!onPartial && !onDispatch) return request(path, body, signal, undefined, undefined, jsonParams ? jsonType : undefined);
    const ndjsonType = onDispatch ? 'application/x-ndjson; events=dispatched' : 'application/x-ndjson';
    const packetInput = binaryTransport ? clonePacketInput(body) : body;
    let packet = await prepareOutgoingPacket(packetInput, currentKnownRasters());
    let payload = packet ? new Blob([packet.bytes as Uint8Array<ArrayBuffer>]) : JSON.stringify(body);
    if ((typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.size) > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(LONG_REQUEST_TIMEOUT_MS)]);
    const headers = {
      Authorization: `Bearer ${pairing!.token}`,
      ...correlationHeaders(body),
      'Content-Type': packet ? IMAGE_PACKET_TYPE : 'application/json',
      Accept: packet ? `${IMAGE_PACKET_TYPE}, ${ndjsonType}, ${jsonType}` : `${ndjsonType}, ${jsonType}`,
    };
    const maxStreamBytes = GENERAL_IMAGE_MAX_WIRE_BYTES * (GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS + 1);
    for (let attempt = 0; ; attempt += 1) {
      const response = await connectedFetch(`${pairing!.origin}/v1/${path}`, {
        method: 'POST', headers, body: payload, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: requestSignal,
      });
      const contentType = (response.headers.get('Content-Type') ?? '').toLowerCase();
      const binaryResponse = response.ok && contentType.startsWith(IMAGE_PACKET_TYPE);
      const ndjson = response.ok && contentType.startsWith('application/x-ndjson');
      const maxBytes = ndjson ? maxStreamBytes : GENERAL_IMAGE_MAX_WIRE_BYTES;
      const length = response.headers.get('Content-Length');
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new Error('The image worker response exceeds the limit.');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('The image worker returned an empty response.');
      if (!ndjson) {
        let value: unknown;
        if (binaryResponse) {
          try {
            value = await readBinaryResponseChecked(reader, GENERAL_IMAGE_MAX_WIRE_BYTES, requestSignal);
          } finally { await reader.cancel().catch(() => undefined); }
        } else {
          const decoder = new TextDecoder('utf-8', { fatal: true });
          let size = 0; let content = '';
          try {
            for (;;) {
              const part = await readPart(reader, requestSignal);
              if (part.done) break;
              size += part.value.byteLength;
              if (size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image worker response exceeds the limit.');
              content += decoder.decode(part.value, { stream: true });
            }
            content += decoder.decode();
            value = JSON.parse(content) as unknown;
          } finally { await reader.cancel().catch(() => undefined); }
        }
        if (response.ok) {
          rememberRasters(response, packet?.ids);
          return value;
        }
        if (packet && attempt === 0 && response.status === 409 && isExactDataRecord(value) && value.code === 'image-cache-miss') {
          knownRasters.clear();
          packet = await prepareOutgoingPacket(packetInput, []);
          payload = new Blob([packet!.bytes as Uint8Array<ArrayBuffer>]);
          if (payload.size > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
          continue;
        }
        if (attempt < MAX_BUSY_RETRIES && response.status === 429 && readExactDataRecord(value, { required: ['code'] })?.code === 'busy') {
          const base = Math.min(4_000, 250 * 2 ** Math.min(attempt, 4));
          await wait(Math.round(base * (0.75 + Math.random() * 0.25)), requestSignal);
          continue;
        }
        throwResponseError(path, response.status, value, response.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER));
      }
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0; let buffer = ''; let nextPartialIndex = 0; let finalResult: unknown; let hasResult = false; let dispatchSeen = false; let resultRasters: readonly string[] = [];
      const consumeLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        if (line.length > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image worker response exceeds the limit.');
        const raw = JSON.parse(line) as unknown;
        const event = parseGeneralImageServiceStreamEvent(raw, expected);
        // The dispatch fact is display-only and arrives after the upload began: a malformed, late or repeated one is
        // dropped, never turned into a failure that would lose the paid result.
        if (!event && isExactDataRecord(raw) && raw.kind === 'dispatched') return;
        if (!event) throw new Error('The image worker returned an invalid response.');
        if (event.kind === 'dispatched') {
          if (dispatchSeen || hasResult || nextPartialIndex > 0) return;
          dispatchSeen = true;
          if (!requestSignal.aborted) onDispatch?.(event.dispatch);
          return;
        }
        if (event.kind === 'partial') {
          if (hasResult || event.partial.index < nextPartialIndex || event.partial.index >= GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) throw new Error('The image worker returned an invalid response.');
          nextPartialIndex = event.partial.index + 1;
          if (!requestSignal.aborted) onPartial?.(event.partial);
          return;
        }
        if (event.kind === 'error') throwResponseError(path, event.status, event.body);
        if (hasResult) throw new Error('The image worker returned an invalid response.');
        hasResult = true;
        finalResult = event.result;
        resultRasters = event.rasters ?? [];
      };
      try {
        for (;;) {
          const part = await readPart(reader, requestSignal);
          if (part.done) break;
          size += part.value.byteLength;
          if (size > maxStreamBytes) throw new Error('The image worker response exceeds the limit.');
          buffer += decoder.decode(part.value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            consumeLine(line);
            newline = buffer.indexOf('\n');
          }
          if (buffer.length > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image worker response exceeds the limit.');
        }
        buffer += decoder.decode();
        if (buffer.trim()) consumeLine(buffer);
      } finally { await reader.cancel().catch(() => undefined); }
      if (!hasResult) throw new Error('The image worker returned an invalid response.');
      rememberRasters(response, packet?.ids, resultRasters);
      return finalResult;
    }
  }
  function admitted<T>(value: T | null): T {
    if (value === null) throw new Error('The image worker returned an invalid response.');
    return value;
  }
  /** Parses the browser's own outgoing body before `request`; a refusal here means nothing reached the worker. */
  function sendable<T>(value: T | null): T {
    if (value === null) throw new Error(GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE);
    return value;
  }
  return { request, requestImageEdit, admitted, sendable, statusRequest: (signal: AbortSignal) => createGeneralImageStatusRequest(pairing!, signal, onTransportFailure, response => {
    if (response.headers.get(IMAGE_PACKET_HEADER) === IMAGE_PACKET_VERSION) binaryTransport = true;
    requestReceiptsSupported = response.headers.has(REQUEST_ID_HEADER);
    rememberRasters(response);
  }) };
}

export function createProjectMethodAuthoringClient(pairingAddress: string) {
  const { request, admitted } = createTransport(pairingAddress);
  return {
    /** Whether the engine can author a look, and the recipient its previews would go to; null when it cannot. */
    async status(signal: AbortSignal): Promise<ProjectMethodAuthoringStatus | null> {
      const status = parseProjectMethodAuthoringStatus(await request(PROJECT_METHOD_AUTHORING.path, null, signal, SHORT_REQUEST_TIMEOUT_MS));
      return status?.ready ? status : null;
    },
    async ready(signal: AbortSignal): Promise<boolean> {
      return await this.status(signal) !== null;
    },
    async receipt(runId: string, signal: AbortSignal) {
      if (!isProjectMethodAuthoringRunId(runId)) throw new Error('The method authoring run ID is invalid.');
      try {
        return admitted(parseProjectMethodAuthoringReceipt(await request(`${AUTHORING_RECEIPT_PATH}${runId}`, null, signal, SHORT_REQUEST_TIMEOUT_MS)));
      } catch (error) {
        if (error instanceof GeneralImageWorkerHttpError && error.status === 404 && error.code === 'not-found') return null;
        throw error;
      }
    },
    async author(input: ProjectMethodAuthoringRequest, signal: AbortSignal, onCall: (call: number) => void) {
      const admitted = parseProjectMethodAuthoringRequest(input);
      if (!admitted) throw new Error('The sample sharing choice is incomplete.');
      let attempts = 0;
      const value = await request(PROJECT_METHOD_AUTHORING.path, admitted, signal, PROJECT_METHOD_AUTHORING.milliseconds + SHORT_REQUEST_TIMEOUT_MS, async event => {
        const call = parseProjectMethodAuthoringProgress(event);
        if (call !== attempts + 1) throw new Error('The engine returned invalid authoring progress.');
        attempts = call;
        onCall(call);
      });
      const result = parseProjectMethodAuthoringResult(value);
      if (!result || result.spend.calls !== attempts || (result.status === 'authored' && result.spend.actualMicros > admitted.capMicros)) throw new Error('The engine returned an invalid authoring receipt.');
      return result;
    },
  };
}

export function createProjectCapabilityAuthoringClient(pairingAddress: string) {
  const { request, admitted } = createTransport(pairingAddress);
  return {
    async status(signal: AbortSignal) {
      return parseProjectCapabilityAuthoringStatus(
        await request(PROJECT_CAPABILITY_AUTHORING.path, null, signal, SHORT_REQUEST_TIMEOUT_MS),
      );
    },
    async receipt(runId: string, signal: AbortSignal) {
      if (!isProjectCapabilityAuthoringRunId(runId)) throw new Error('The step authoring run ID is invalid.');
      try {
        return admitted(
          parseProjectCapabilityAuthoringReceipt(
            await request(`${CAPABILITY_AUTHORING_RECEIPT_PATH}${runId}`, null, signal, SHORT_REQUEST_TIMEOUT_MS),
          ),
        );
      } catch (error) {
        if (error instanceof GeneralImageWorkerHttpError && error.status === 404 && error.code === 'not-found') return null;
        throw error;
      }
    },
    async authorTurn(input: ProjectCapabilityAuthoringTurnRequest, signal: AbortSignal) {
      const checked = parseProjectCapabilityAuthoringTurnRequest(input);
      if (!checked) throw new Error('The step sharing choice is incomplete or invalid.');
      const value = await request(
        PROJECT_CAPABILITY_AUTHORING.path,
        checked,
        signal,
        PROJECT_CAPABILITY_AUTHORING.milliseconds + SHORT_REQUEST_TIMEOUT_MS,
      );
      const result = parseProjectCapabilityAuthoringTurnResult(value);
      if (!result || (result.status === 'proposed' && result.spend.actualMicros > checked.capMicros)) {
        throw new Error('The engine returned an invalid step authoring receipt.');
      }
      return result;
    },
  };
}

export function createGeneralImageWorkerCapsClient(pairingUri: string) {
  const { request, admitted, sendable } = createTransport(pairingUri);
  return {
    async read(signal: AbortSignal) {
      return admitted(parseGeneralImageWorkerSpendCaps(await request('spend/caps', null, signal)));
    },
    /**
     * Resolves to null once saved, or to the raise a person must confirm, with nothing changed yet. `confirmation` is null
     * for a known raise, the engine's own answer once a person said yes, and absent when nothing goes up.
     */
    async save(caps: GeneralImageWorkerSpendCaps, signal: AbortSignal, confirmation?: string | null): Promise<GeneralImageWorkerSpendCapsRaise | null> {
      const body = confirmation === undefined ? caps : { ...caps, confirmation };
      const sent = sendable(parseGeneralImageWorkerSpendCapsRequest(body)).caps;
      const same = (other: GeneralImageWorkerSpendCaps) => other.sessionMicros === sent.sessionMicros && other.dailyMicros === sent.dailyMicros;
      try {
        const saved = admitted(parseGeneralImageWorkerSpendCaps(await request('spend/caps', body, signal)));
        if (!same(saved)) throw new Error('The image worker returned different spending limits.');
        return null;
      } catch (error) {
        if (error instanceof GeneralImageSpendCapsError && error.raise && same(error.raise.to)) return error.raise;
        throw error;
      }
    },
  };
}

/** Reads or saves the quality choice of one project (`qualityChoiceProtocol.ts`). An older engine, or one with the choice off, refuses. */
export function createQualityChoiceClient(pairingUri: string) {
  const { request, admitted, sendable } = createTransport(pairingUri);
  return async (asked: QualityChoiceRequest, signal: AbortSignal): Promise<QualityChoiceAnswer> =>
    admitted(parseQualityChoiceAnswer(await request(QUALITY_CHOICE_PATH, sendable(parseQualityChoiceRequest(asked)), signal, SHORT_REQUEST_TIMEOUT_MS)));
}

/** Pairing remains memory-only and cannot select a remote recipient or follow a redirect. */
export function createGeneralImageWorkerClient(pairingUri: string, onTransportFailure?: () => void): GeneralImageWorkerPort {
  const { request, requestImageEdit, admitted, sendable, statusRequest } = createTransport(pairingUri, onTransportFailure);
  // Scene questions: the worker keeps a source it was sent in full, so a repeat names it by digest; answers already
  // received are reused without a request. Both are per pairing, like the worker's own memo and source store.
  const sceneSamAnswers = new SceneSamAnswerCache();
  const sceneSourcesSent = new Set<string>();
  const rememberSceneSource = (sourceSha256: string) => {
    sceneSourcesSent.delete(sourceSha256);
    if (sceneSourcesSent.size >= SCENE_SOURCES_REMEMBERED) sceneSourcesSent.delete(sceneSourcesSent.values().next().value!);
    sceneSourcesSent.add(sourceSha256);
  };
  // Identical mask questions asked while one is already on its way share that request (keyed as the answer cache is).
  const sceneSamInFlight = new Map<string, SceneSamFlight>();
  // A source being sent in full for the first time: other questions about it wait, then name it (or, if that upload
  // failed or stopped, the next of them sends it). Settles, never rejects, once the upload answers or fails.
  const sceneSourceUploads = new Map<string, Promise<void>>();
  let sceneSourceRefs = true;
  let localCriticAdvertised = false;
  return {
    ...createGeneralImageNativeAdjustmentClient(request),
    ...createGeneralImageRepairInputClient(request),
    ...createGeneralImageDeliveryGateClient(request),
    ...createDirectPictureClient(request),
    async glassPaneCount(source, signal) {
      const input = sendable(parseGeneralImagePhotoWarmupRequest({ version: GENERAL_IMAGE_PROTOCOL, source: { ...source, id: 'source' } }));
      const digest = await digestGeneralImagePixels(input.source);
      const answer = readExactDataRecord(await request('sam/glass-pane-count', input, signal), { required: ['sourceSha256', 'panes'] });
      if (!answer || answer.sourceSha256 !== digest || !(answer.panes === null || isMeasuredGlassPaneCount(answer.panes))) {
        throw new Error('The image worker returned an invalid glass measurement.');
      }
      return answer.panes;
    },
    async prewarmPhoto(source, signal) {
      const warmup = sendable(parseGeneralImagePhotoWarmupRequest({ version: GENERAL_IMAGE_PROTOCOL, source }));
      const [value, digest] = await Promise.all([request('sam/prewarm', warmup, signal, SHORT_REQUEST_TIMEOUT_MS), digestGeneralImagePixels(warmup.source)]);
      const result = admitted(parseGeneralImagePhotoWarmupResult(value, warmup.source));
      if (result.sourceSha256 !== digest) throw new Error('The image worker warmed a different photo.');
      // The worker keeps the warmed photo for scene questions, so the first one names it too; a worker that does not
      // (older, restarted, evicted) answers the reference with a named miss and the question sends the source once.
      rememberSceneSource(digest);
      return result;
    },
    // Only a worker whose status advertised the local critic is sent its feature: an older worker matches image-edit features exactly.
    status: async signal => { const status = await readGeneralImageWorkerStatus(statusRequest(signal), signal); localCriticAdvertised = status.localCritic?.ready === true; return status; },
    async activateWorkingInput(input, signal) { const sent = sendable(parseGeneralImageWorkingActivationRequest(input)); const result = admitted(parseGeneralImageWorkingActivation(await request('working-input/activate', sent, signal))); for (const key of Object.keys(sent) as (keyof typeof sent)[]) { if (JSON.stringify(sent[key]) !== JSON.stringify(result[key])) throw new Error('The image worker returned an invalid activation.'); } return result; },
    async propose(input, signal) {
      const sent = input.actionAdmission !== undefined || input.operationScene !== undefined || input.layerProgram !== undefined || input.imageVariants !== undefined || input.modelCallCapacity !== undefined || input.originalReference !== undefined || input.originalReferenceAdmission !== undefined || input.originalReferenceEligible !== undefined || input.currentRegionInput !== undefined || input.localRepairInput !== undefined || input.repairReviewVersion !== undefined || input.repairInput !== undefined || input.qualityEvidence !== undefined || input.browserGeometry !== undefined ? parseGeneralImageModelRequest(input) : input;
      if (!sent) {
        const context = input.layerProgram;
        const program = context?.currentProgram ?? context?.startingProgram;
        const detail = program && !parseLayerProgram(program)
          ? describeLayerProgramRejection(program)
          : context && !parseGeneralImageLayerProgramContext(context)
            ? 'Invalid layer program context.'
            : 'Invalid model request fields.';
        throw new GeneralImageUnsentModelRequestError('invalid-request', detail);
      }
      try {
        if (sent.qualityEvidence && !await verifyGeneralImageQualityReviewContext(sent.qualityEvidence, sent.previews, sent.qualityEvidence, () => !signal.aborted)) {
          throw new GeneralImageUnsentModelRequestError('invalid-request', 'Invalid review evidence.');
        }
        if (new TextEncoder().encode(JSON.stringify(sent)).length > GENERAL_IMAGE_MAX_WIRE_BYTES) {
          throw new GeneralImageUnsentModelRequestError('invalid-request', 'Request exceeds the wire size limit.');
        }
      } catch (error) {
        if (error instanceof GeneralImageUnsentModelRequestError) throw error;
        throw new GeneralImageUnsentModelRequestError('invalid-request', 'Request could not be encoded or its evidence could not be verified.');
      }
      let wire: unknown;
      try {
        wire = await request('turn', sent, signal);
      }
      catch (error) { if (error instanceof SyntaxError) throw new GeneralImageModelTurnError('invalid-model-receipt'); throw error; }
      const result = parseGeneralImageModelTurnResult(wire, sent.methodPreparedReference, sent.methodSupportSet);
      if (!result || result.workingAcceptedReview && (!sent.workingReview || result.workingAcceptedReview.outputId !== sent.workingReview.outputId || result.workingAcceptedReview.scopeDigest !== sent.workingReview.scopeDigest || result.workingAcceptedReview.taskId !== sent.taskId || result.workingAcceptedReview.intentEpoch !== sent.intentEpoch)) throw new GeneralImageModelTurnError('invalid-model-receipt');
      if (!generalImageOperationReplyAllowed(result.proposal, sent.operationScene, sent.goal,
        resolveGeneralImageTypedFamilyAllowlist(sent.operationScene?.enabledTypedFamilies))) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      if (!generalImageLayerProgramReplyAllowed(result.proposal, sent.layerProgram, sent.imageServicesAllowed)) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      const proposedChain = result.proposal.kind === 'chain' ? result.proposal : result.proposal.kind === 'plan' && result.proposal.initialAction?.kind === 'chain' ? result.proposal.initialAction : null;
      if (proposedChain || result.proposal.kind === 'region' || result.proposal.kind === 'image-edit-variants'
        || result.proposal.kind === 'plan' && result.proposal.initialAction?.kind === 'region') {
        throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      }
      if (result.proposal.kind === 'critique') {
        const evidence = result.proposal.qualityEvidence;
        if (evidence ? !sent.qualityEvidence || !validateGeneralImageQualityEvidence(evidence, sent.qualityEvidence, sent.requirements) : sent.qualityEvidence !== undefined) throw new GeneralImageModelTurnError('invalid-model-receipt');
        if (sent.qualityEvidence && result.proposal.verdict === 'accept' && !generalImageQualityCoverage(sent.qualityEvidence).individualFullView) throw new GeneralImageModelTurnError('invalid-model-receipt');
      }
      if (result.workingRepairReview) {
        const review = result.workingRepairReview;
        const visualIds = sent.requirements.filter(item => !item.proof || item.proof.kind === 'visual').map(item => item.id).sort();
        const covered = [...review.metRequirementIds, ...review.unmetRequirementIds].sort();
        if (sent.repairReviewVersion !== GENERAL_IMAGE_REPAIR_INPUT_SCHEMA || !sent.workingReview || review.outputId !== sent.workingReview.outputId || review.scopeDigest !== sent.workingReview.scopeDigest || review.taskId !== sent.taskId || review.intentEpoch !== sent.intentEpoch || JSON.stringify(visualIds) !== JSON.stringify(covered)) throw new GeneralImageModelTurnError('invalid-model-receipt');
      }
      return result;
    },
    async experiment(input, signal) { if (input.localRepairInput !== undefined || input.currentRegionInput !== undefined) sendable(parseGeneralImageExperimentRequest(input)); const result = admitted(parseGeneralImageExperimentOutcome(await request('experiment', input, signal))); if (result.kind === 'candidate' && result.workingOutput && (input.method || input.collectionBinding || result.workingOutput.taskId !== input.taskId || result.workingOutput.intentEpoch !== input.intentEpoch)) throw new Error('The image worker returned an invalid output proof.'); return result; },
    async runLayerSource(input, signal) {
      const sent = sendable(parseGeneralImageLayerSourceRequest(input));
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(GENERAL_IMAGE_LIMITS.taskTimeoutMs)]);
      const execute = () => request('layer-source', sent, deadline, GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      const result = await execute().catch(error => {
        if (!(error instanceof LayerSourceTransportError) || error instanceof LayerSourceUnretriedError || deadline.aborted) throw error;
        return execute();
      });
      return admitted(parseGeneralImageLayerSourceResult(result));
    },
    async sceneSamQuery(input, signal) {
      const sent = sendable(parseGeneralImageSceneSamRequest(input));
      signal.throwIfAborted();
      const key = sceneSamRequestAnswerKey(sent);
      const known = key === null ? undefined : sceneSamAnswers.get(key);
      if (known) return known;
      const askScene = async (askSignal: AbortSignal) => {
        const ask = async (body: unknown) => admitted(parseGeneralImageSceneSamResult(await request('sam/scene-query', body, askSignal)));
        const remember = (result: GeneralImageSceneSamResult) => {
          if (key !== null) sceneSamAnswers.set(key, result);
          return result;
        };
        for (let upload = sceneSourceUploads.get(sent.sourceSha256);
          upload && sceneSourceRefs && !sceneSourcesSent.has(sent.sourceSha256);
          upload = sceneSourceUploads.get(sent.sourceSha256)) {
          await waitForSceneSourceUpload(upload, askSignal);
        }
        if (sceneSourceRefs && sceneSourcesSent.has(sent.sourceSha256)) {
          try {
            return remember(await ask(sceneSamSourceRef(sent)));
          } catch (error) {
            if (!(error instanceof SceneSamSourceRefusedError)) throw error;
            // A named miss (evicted, or a restarted worker): send the source once. A worker without references: stop naming.
            sceneSourcesSent.delete(sent.sourceSha256);
            if (error.status === 400) sceneSourceRefs = false;
          }
        }
        // Claimed with no await since the wait above, so one question per source holds the upload at a time.
        let settleUpload = () => {};
        const upload = sceneSourceRefs && !sceneSourceUploads.has(sent.sourceSha256)
          ? new Promise<void>(resolve => { settleUpload = resolve; })
          : null;
        if (upload) sceneSourceUploads.set(sent.sourceSha256, upload);
        try {
          const result = await ask(sent);
          rememberSceneSource(sent.sourceSha256);
          return remember(result);
        } finally {
          if (upload && sceneSourceUploads.get(sent.sourceSha256) === upload) sceneSourceUploads.delete(sent.sourceSha256);
          settleUpload();
        }
      };
      if (key === null) return askScene(signal);
      let flight = sceneSamInFlight.get(key);
      if (!flight) {
        const controller = new AbortController();
        const answer = askScene(controller.signal);
        const created: SceneSamFlight = { answer, controller, waiting: 0 };
        flight = created;
        sceneSamInFlight.set(key, created);
        // Settled: later identical questions are answered by the cache (or asked again after a failure).
        answer.then(() => undefined, () => undefined).finally(() => { if (sceneSamInFlight.get(key) === created) sceneSamInFlight.delete(key); });
      }
      return await waitForSceneSamFlight(sceneSamInFlight, key, flight, signal);
    },
    async imageEdit(input, signal, onPartial, onDispatch, options) {
      const sent = input.framedInput === undefined && input.surgicalCheckpoint === undefined && input.reference === undefined
        && input.approvedReference === undefined && input.approvedReferences === undefined
        && input.approvedReferenceDigests === undefined && input.samePhotoReference === undefined
        && input.cropOnly === undefined && input.quality === undefined
        && input.patchKind === undefined ? input : parseGeneralImageServiceRequest(input);
      if (!sent || (options?.run !== undefined && !IMAGE_EDIT_RUN_ID.test(options.run))) throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'invalid-request');
      const features = [GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION,
        ...(sent.reference ? [GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA] : []),
        ...(localCriticAdvertised ? [GENERAL_IMAGE_LOCAL_CRITIC_FEATURE] : [])];
      const result = admitted(parseGeneralImageServiceResult(await requestImageEdit(
        `image-edit?features=${features.join(',')}`, sent, sent.framedInput?.transform.output ?? sent.source, signal, onPartial, onDispatch, options,
      )));
      if (result.workingOutput && (input.method || input.collectionBinding || result.workingOutput.taskId !== input.taskId || result.workingOutput.intentEpoch !== input.intentEpoch)) throw new Error('The image worker returned an invalid output proof.');
      return result;
    },
    async authorizeWholePhoto(input, signal) {
      const sent = sendable(parseGeneralImageWholePhotoGrantRequest(input));
      const result = admitted(parseGeneralImageWholePhotoGrantResult(await request('edit-scope/whole-photo', sent, signal, SHORT_REQUEST_TIMEOUT_MS)));
      if (result.taskId !== sent.taskId || result.turnId !== sent.turnId) throw new Error('The image worker returned an invalid whole-photo grant.');
      return result;
    },
    async prepareMethodRegion(input, signal, preparedReferenceCapability, supportSetCapability) { if (input.method.definition.schema === 'general-image-method-v4' || input.method.definition.schema === 'general-image-method-v5') sendable(parseGeneralImageMethodRegionPreparationRequest(input, preparedReferenceCapability, supportSetCapability)); const result = admitted(parseGeneralImageMethodRegionPreparationResult(await request('method/region-prepare', input, signal), preparedReferenceCapability, supportSetCapability)); if (result.receipt.taskId !== input.taskId || result.receipt.intentEpoch !== input.intentEpoch || result.receipt.methodContentDigest !== input.method.contentDigest || result.receipt.originalInvocationDigest !== input.invocationDigest) throw new Error('The image worker returned an invalid response.'); return result; },
    async spendLedger(assignmentId, signal) {
      const path = assignmentId ? `spend/ledger?assignmentId=${encodeURIComponent(assignmentId)}` : 'spend/ledger';
      return admitted(parseGeneralImageWorkerSpendLedgerResponse(await request(path, null, signal, SHORT_REQUEST_TIMEOUT_MS)));
    },
    async clearUnconfirmedHold(reservationId, assignmentId, signal) {
      if (!assignmentId.trim() || !reservationId.trim()) throw new Error('Exact assignment and reservation ids are required to clear an unconfirmed hold.');
      const body = { version: GENERAL_IMAGE_PROTOCOL, reservationId, assignmentId };
      return admitted(parseGeneralImageClearUnconfirmedHoldResponse(await request('spend/clear-unconfirmed', body, signal, SHORT_REQUEST_TIMEOUT_MS)));
    },
    async setSpendAllowance(assignmentId, allowanceMicros, signal, options) {
      if (!assignmentId.trim() || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0) throw new Error('Valid assignment id and allowance are required.');
      const body = {
        version: GENERAL_IMAGE_PROTOCOL,
        assignmentId,
        allowanceMicros,
        ...(options?.createOnly ? { createOnly: true } : {}),
      };
      return admitted(parseGeneralImageSetAllowanceResponse(await request('spend/allowance', body, signal, SHORT_REQUEST_TIMEOUT_MS)));
    },
    async resetUnreadableSpendLedger(signal) {
      const body = { version: GENERAL_IMAGE_PROTOCOL };
      return admitted(parseGeneralImageResetUnreadableLedgerResponse(await request('spend/reset-unreadable', body, signal, SHORT_REQUEST_TIMEOUT_MS)));
    },
    async cancel(taskId) { await request('cancel', { taskId }, AbortSignal.timeout(5000)); },
  };
}

export { createTransport as createGeneralImageWorkerTransport };
