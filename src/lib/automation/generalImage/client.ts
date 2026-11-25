import { generalImageOperationReplyAllowed, isMeasuredGlassPaneCount, resolveGeneralImageTypedFamilyAllowlist } from './operationRegistry';
import { generalImageLayerProgramReplyAllowed } from './layerProgramContract';
import { generalImageVerificationProposalAllowed } from './boundedVerification';
import { isProjectMethodAuthoringRunId, parseProjectMethodAuthoringProgress, parseProjectMethodAuthoringReceipt, parseProjectMethodAuthoringRequest, parseProjectMethodAuthoringResult, PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from './methodAuthoringProtocol';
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
import { GeneralImageAllowanceMismatchError, GeneralImageUnsentModelRequestError, GeneralImageWorkerHttpError } from './errors';
import { parseGeneralImageImageVariantOutcome, parseGeneralImageImageVariantsRequest, parseGeneralImageImageVariantsResult, parseGeneralImageImageVariantsSelectRequest, parseGeneralImageImageVariantsSelectResult, parseGeneralImageImageVariantsFinishRequest, parseGeneralImageImageVariantsFinishResult, parseGeneralImageImageVariantsRevokeRequest, parseGeneralImageImageVariantsRevokeResult } from './imageVariantProtocol';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from './originalReferenceTypes';
import { createGeneralImageDiagnosticCandidateClient } from './diagnosticCandidateClient';
import { parseGeneralImageDiagnosticRasterRequest, parseGeneralImageDiagnosticRasterResult, digestGeneralImageDiagnosticRaster, parseGeneralImageDiagnosticRasterRetireRequest, parseGeneralImageDiagnosticRasterRetireResult } from './diagnosticRasterProtocol';
import { digestGeneralImagePixels, seedGeneralImagePixelDigest } from './pixelDigest';
import { generalImageQualityCoverage, validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from './qualityEvidenceProtocol';
import { createGeneralImageRepairInputClient } from './repairInputClient';
import { createGeneralImageDeliveryGateClient } from './deliveryGateClient';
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
import { GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS, GENERAL_IMAGE_MAX_WIRE_BYTES, generalImageRegionChainProposalAllowed, parseGeneralImageClearUnconfirmedHoldResponse, parseGeneralImageResetUnreadableLedgerResponse, parseGeneralImageSetAllowanceResponse, parseGeneralImageSpendCallEntry, parseGeneralImageSpendLedgerSnapshot, parseGeneralImageRegionChainRequest, parseGeneralImageRegionChainResult, packGeneralImageExperimentBatchRequest, parseGeneralImageExperimentBatchRequest, parseGeneralImageExperimentBatchResult, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImagePartialPreview, parseGeneralImageRegionRequest, parseGeneralImageRegionResult, parseGeneralImageServiceResult, parseGeneralImageServiceRequest, parseGeneralImageServiceStreamEvent, parseGeneralImageWorkerSpendLedgerResponse } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT, GENERAL_IMAGE_REGION_CHAIN_FEATURE, type GeneralImagePartialPreviewListener, type GeneralImageWorkerPort } from './types';
import { SPEND_LEDGER_LOCKED_MESSAGE, SPEND_LEDGER_UNREADABLE_MESSAGE } from './spendLedgerProtocol';

export { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
/** Thrown when the browser's own request fails the protocol parser, so it is never sent; distinct from a worker's invalid response. */
export const GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE = 'GIMPshop Web built a request the image worker would not accept, so nothing was sent.';

const SHORT_REQUEST_TIMEOUT_MS = 90_000;
const LONG_REQUEST_TIMEOUT_MS = 15 * 60_000;
const AUTHORING_RECEIPT_PATH = `${PROJECT_METHOD_AUTHORING.path}/receipt/`;
const CAPABILITY_AUTHORING_RECEIPT_PATH = `${PROJECT_CAPABILITY_AUTHORING.path}/receipt/`;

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

function createTransport(pairingUri: string, onTransportFailure?: () => void) {
  async function connectedFetch(url: string, init: RequestInit): Promise<Response> {
    try { return await fetch(url, init); }
    catch (error) { if (!init.signal?.aborted || init.signal.reason?.name === 'TimeoutError') onTransportFailure?.(); throw error; }
  }
  async function readPart(reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal) {
    try { return await reader.read(); }
    catch (error) { if (!signal.aborted || signal.reason?.name === 'TimeoutError') onTransportFailure?.(); throw error; }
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
  const rememberRasters = (response: Response, ids: readonly string[] = []) => {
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
    const announced = response.headers.get(IMAGE_PACKET_RASTERS_HEADER)?.split(',') ?? [];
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
  function throwResponseError(path: string, status: number, value: unknown): never {
    if (path === 'delivery-gate/status' || path.startsWith(AUTHORING_RECEIPT_PATH) || path.startsWith(CAPABILITY_AUTHORING_RECEIPT_PATH)) {
      const refusal = readExactDataRecord(value, { required: ['code'] });
      const code = typeof refusal?.code === 'string' && /^[a-z-]{1,64}$/.test(refusal.code) ? refusal.code : null;
      throw new GeneralImageWorkerHttpError(status, code);
    }
    // Exact keys: an unknown key or an unknown cause makes the body an unrecognised refusal, never a guessed one.
    const refusal = readExactDataRecord(value, { required: ['code', 'reason'], optional: ['receipt', 'cause'] });
    if (refusal && refusal.code === 'model-turn-refused' && typeof refusal.reason === 'string' && ['output-incomplete', 'invalid-json', 'invalid-proposal', 'wrong-role', 'provider-refused'].includes(refusal.reason) && (!Object.hasOwn(refusal, 'cause') || isGeneralImageModelRefusalCause(refusal.cause))) {
      const receipt = parseGeneralImageModelReceipt(refusal.receipt);
      if (refusal.receipt !== undefined && refusal.receipt !== null && receipt === null) throw new GeneralImageModelTurnError('invalid-model-receipt');
      throw new GeneralImageModelTurnError(refusal.reason as GeneralImageModelTurnFailureReason, receipt, null, isGeneralImageModelRefusalCause(refusal.cause) ? refusal.cause : null);
    }
    if (isExactDataRecord(value) && (value.code === 'model-budget-exhausted' || value.code === 'model-repair-limit-reached' || value.code === 'routing-policy-changed' || value.code === 'model-provider-unavailable')) throw new GeneralImageModelTurnError(value.code);
    const failure = parseGeneralImageImageServiceFailure(value);
    if (failure) throw new GeneralImageImageServiceError(failure.kind, failure.dispatch, failure.diagnostic, failure.reason, failure.receipt, failure.imageProviderRefusal);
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
    const code = isExactDataRecord(value) && typeof value.code === 'string' && /^[a-z-]{1,64}$/.test(value.code) ? ` (${status} ${value.code})` : ` (${status})`;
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
  ): Promise<unknown> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await readPart(reader, requestSignal);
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
    const packetInput = body !== null && binaryTransport ? clonePacketInput(body) : body;
    let packet = await prepareOutgoingPacket(packetInput, currentKnownRasters());
    let payload = body === null ? null : packet ? new Blob([packet.bytes as Uint8Array<ArrayBuffer>]) : JSON.stringify(body);
    if (payload && (typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.size) > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const headers = {
      Authorization: `Bearer ${pairing!.token}`,
      ...(payload === null ? {} : { 'Content-Type': packet ? IMAGE_PACKET_TYPE : 'application/json' }),
      ...(acceptProfile || packet && !onEvent
        ? { Accept: [packet && IMAGE_PACKET_TYPE, acceptProfile, 'application/json'].filter(Boolean).join(', ') } : {}),
    };
    for (let attempt = 0; ; attempt += 1) {
      const response = await connectedFetch(`${pairing!.origin}/v1/${path}`, {
        method: payload === null ? 'GET' : 'POST',
        headers, body: payload, credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: requestSignal,
      });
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
          value = await readBinaryResponseChecked(reader, maxResponseBytes, requestSignal);
        } finally { await reader.cancel().catch(() => undefined); }
      } else {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let size = 0; let content = '';
        try {
          for (;;) {
            const part = await readPart(reader, requestSignal);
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
      if (path !== PROJECT_METHOD_AUTHORING.path && !path.startsWith(AUTHORING_RECEIPT_PATH)
        && path !== PROJECT_CAPABILITY_AUTHORING.path && !path.startsWith(CAPABILITY_AUTHORING_RECEIPT_PATH)
        && response.status === 429 && readExactDataRecord(value, { required: ['code'] })?.code === 'busy') {
        const base = Math.min(4_000, 250 * 2 ** Math.min(attempt, 4));
        await wait(Math.round(base * (0.75 + Math.random() * 0.25)), requestSignal);
        continue;
      }
      throwResponseError(path, response.status, value);
    }
  }
  async function readBinaryResponseChecked(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    maxBytes: number,
    requestSignal: AbortSignal,
  ): Promise<unknown> {
    try {
      return await readBinaryPacketBody(reader, maxBytes, requestSignal);
    } catch (error) {
      if (error instanceof Error && error.message === 'The image worker response exceeds the limit.') throw error;
      if (requestSignal.aborted) throw error;
      throw new Error('The image worker returned an invalid response.');
    }
  }
  async function requestImageEdit(path: string, body: unknown, expected: Readonly<{ width: number; height: number }>, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<unknown> {
    if (!onPartial) return request(path, body, signal);
    const packetInput = binaryTransport ? clonePacketInput(body) : body;
    let packet = await prepareOutgoingPacket(packetInput, currentKnownRasters());
    let payload = packet ? new Blob([packet.bytes as Uint8Array<ArrayBuffer>]) : JSON.stringify(body);
    if ((typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.size) > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image request exceeds the worker limit.');
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(LONG_REQUEST_TIMEOUT_MS)]);
    const headers = {
      Authorization: `Bearer ${pairing!.token}`,
      'Content-Type': packet ? IMAGE_PACKET_TYPE : 'application/json',
      Accept: packet ? `${IMAGE_PACKET_TYPE}, application/x-ndjson, application/json` : 'application/x-ndjson, application/json',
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
        if (response.status === 429 && readExactDataRecord(value, { required: ['code'] })?.code === 'busy') {
          const base = Math.min(4_000, 250 * 2 ** Math.min(attempt, 4));
          await wait(Math.round(base * (0.75 + Math.random() * 0.25)), requestSignal);
          continue;
        }
        throwResponseError(path, response.status, value);
      }
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0; let buffer = ''; let nextPartialIndex = 0; let finalResult: unknown; let hasResult = false;
      const consumeLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        if (line.length > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('The image worker response exceeds the limit.');
        const event = parseGeneralImageServiceStreamEvent(JSON.parse(line) as unknown, expected);
        if (!event) throw new Error('The image worker returned an invalid response.');
        if (event.kind === 'partial') {
          if (hasResult || event.partial.index < nextPartialIndex || event.partial.index >= GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) throw new Error('The image worker returned an invalid response.');
          nextPartialIndex = event.partial.index + 1;
          if (!requestSignal.aborted) onPartial(event.partial);
          return;
        }
        if (event.kind === 'error') throwResponseError(path, event.status, event.body);
        if (hasResult) throw new Error('The image worker returned an invalid response.');
        hasResult = true;
        finalResult = event.result;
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
      rememberRasters(response, packet?.ids);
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
  return { request, requestImageEdit, admitted, sendable, statusRequest: (signal: AbortSignal) => createGeneralImageStatusRequest(pairing!, signal, onTransportFailure, response => { if (response.headers.get(IMAGE_PACKET_HEADER) === IMAGE_PACKET_VERSION) binaryTransport = true; rememberRasters(response); }) };
}

export function createProjectMethodAuthoringClient(pairingAddress: string) {
  const { request, admitted } = createTransport(pairingAddress);
  return {
    async ready(signal: AbortSignal): Promise<boolean> {
      const value = readExactDataRecord(await request(PROJECT_METHOD_AUTHORING.path, null, signal, SHORT_REQUEST_TIMEOUT_MS), { required: ['version', 'ready'] });
      return value?.version === PROJECT_METHOD_AUTHORING.version && value.ready === true;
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

/** Pairing remains memory-only and cannot select a remote recipient or follow a redirect. */
export function createGeneralImageWorkerClient(pairingUri: string, onTransportFailure?: () => void): GeneralImageWorkerPort {
  const { request, requestImageEdit, admitted, sendable, statusRequest } = createTransport(pairingUri, onTransportFailure);
  let localCriticAdvertised = false;
  return {
    ...createGeneralImageDiagnosticCandidateClient(request),
    ...createGeneralImageNativeAdjustmentClient(request),
    ...createGeneralImageRepairInputClient(request),
    ...createGeneralImageDeliveryGateClient(request),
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
      return result;
    },
    // Only a worker whose status advertised the local critic is sent its feature: an older worker matches image-edit features exactly.
    status: async signal => { const status = await readGeneralImageWorkerStatus(statusRequest(signal), signal); localCriticAdvertised = status.localCritic?.ready === true; return status; },
    async activateWorkingInput(input, signal) { const sent = sendable(parseGeneralImageWorkingActivationRequest(input)); const result = admitted(parseGeneralImageWorkingActivation(await request('working-input/activate', sent, signal))); for (const key of Object.keys(sent) as (keyof typeof sent)[]) { if (JSON.stringify(sent[key]) !== JSON.stringify(result[key])) throw new Error('The image worker returned an invalid activation.'); } return result; },
    async propose({ regionChainMaxSteps, regionChainExperiment, ...input }, signal) {
      let sent: typeof input;
      try { sent = input.actionAdmission !== undefined || input.roundForecast !== undefined || input.operationScene !== undefined || input.layerProgram !== undefined || input.verification !== undefined || input.preservationReview !== undefined || input.glassFallbackPending !== undefined || input.multiPlan !== undefined || input.batchReview !== undefined || input.imageVariants !== undefined || input.modelCallCapacity !== undefined || input.originalReference !== undefined || input.originalReferenceAdmission !== undefined || input.originalReferenceEligible !== undefined || input.diagnosticCandidate !== undefined || input.diagnosticCandidateSelection !== undefined || input.diagnosticCandidateTarget !== undefined || input.diagnosticCandidates !== undefined || input.currentRegionInput !== undefined || input.localRepairInput !== undefined || input.repairReviewVersion !== undefined || input.repairInput !== undefined || input.qualityEvidence !== undefined || input.browserGeometry !== undefined ? sendable(parseGeneralImageModelRequest(input)) : input; } catch { throw new GeneralImageUnsentModelRequestError(); }
      try {
        if (sent.qualityEvidence && !await verifyGeneralImageQualityReviewContext(sent.qualityEvidence, sent.previews, sent.qualityEvidence, () => !signal.aborted)) throw new GeneralImageUnsentModelRequestError();
        if (new TextEncoder().encode(JSON.stringify(sent)).length > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new GeneralImageUnsentModelRequestError();
      } catch { throw new GeneralImageUnsentModelRequestError(); }
      let wire: unknown;
      try {
        wire = await request(regionChainMaxSteps ? `turn?features=${GENERAL_IMAGE_REGION_CHAIN_FEATURE}` : 'turn', sent, signal,
          undefined, undefined, regionChainExperiment ? GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT : undefined);
      }
      catch (error) { if (error instanceof SyntaxError) throw new GeneralImageModelTurnError('invalid-model-receipt'); throw error; }
      const result = parseGeneralImageModelTurnResult(wire, sent.methodPreparedReference, sent.methodSupportSet);
      if (!result || result.workingAcceptedReview && (!sent.workingReview || result.workingAcceptedReview.outputId !== sent.workingReview.outputId || result.workingAcceptedReview.scopeDigest !== sent.workingReview.scopeDigest || result.workingAcceptedReview.taskId !== sent.taskId || result.workingAcceptedReview.intentEpoch !== sent.intentEpoch)) throw new GeneralImageModelTurnError('invalid-model-receipt');
      if (!generalImageOperationReplyAllowed(result.proposal, sent.operationScene, sent.goal,
        resolveGeneralImageTypedFamilyAllowlist(sent.operationScene?.enabledTypedFamilies))) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      if (!generalImageLayerProgramReplyAllowed(result.proposal, sent.layerProgram, sent.imageServicesAllowed)) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      if (!generalImageVerificationProposalAllowed(result.proposal, sent)) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt);
      const proposedChain = result.proposal.kind === 'chain' ? result.proposal : result.proposal.kind === 'plan' && result.proposal.initialAction?.kind === 'chain' ? result.proposal.initialAction : null;
      if (proposedChain && !generalImageRegionChainProposalAllowed({ ...sent, regionChainMaxSteps, regionChainExperiment }, proposedChain)) throw new GeneralImageModelTurnError('invalid-model-receipt');
      if (result.proposal.kind === 'image-edit-variants' && (sent.role !== 'planner' || !sent.imageVariants || result.proposal.variants.length > sent.imageVariants.maxVariantsNow || result.proposal.maskAssetId !== (sent.assets.find(asset => asset.role === 'mask')?.id ?? null))) throw new GeneralImageModelTurnError('invalid-model-receipt');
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
    async retireDiagnosticRasters(input, signal) {
      const sent = sendable(parseGeneralImageDiagnosticRasterRetireRequest(input));
      signal.throwIfAborted();
      const result = admitted(parseGeneralImageDiagnosticRasterRetireResult(await request('diagnostic-raster/retire', sent, signal)));
      signal.throwIfAborted();
      if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.sourceDigest !== sent.sourceDigest) throw new Error('The diagnostic retirement binding is invalid.');
      return result;
    },
    async diagnosticRaster(input, signal) {
      const sent = sendable(parseGeneralImageDiagnosticRasterRequest(input));
      signal.throwIfAborted();
      const source = sent.assets[0]!;
      const sourceDigest = await digestGeneralImagePixels(source);
      const permissionDigest = sent.assets[1] ? await digestGeneralImagePixels(sent.assets[1]) : null;
      signal.throwIfAborted();
      if (sourceDigest !== sent.sourceDigest) throw new Error('The diagnostic source binding is invalid.');
      const result = admitted(parseGeneralImageDiagnosticRasterResult(await request('diagnostic-raster', sent, signal)));
      signal.throwIfAborted();
      if (result.kind === 'diagnostic-raster') {
        const record = result.record;
        if (record.taskId !== sent.taskId || record.intentEpoch !== sent.intentEpoch || record.sourceDigest !== sourceDigest || record.permissionDigest !== permissionDigest || record.sourceWidth !== source.width || record.sourceHeight !== source.height
          || record.rect.x !== sent.rect.x || record.rect.y !== sent.rect.y || record.rect.width !== sent.rect.width || record.rect.height !== sent.rect.height || record.label !== sent.label || record.encoding !== sent.encoding
          || await digestGeneralImageDiagnosticRaster(record) !== record.rasterDigest) throw new Error('The image worker substituted the diagnostic raster.');
        signal.throwIfAborted();
      }
      return result;
    },
    async experiment(input, signal) { if (input.localRepairInput !== undefined || input.currentRegionInput !== undefined) sendable(parseGeneralImageExperimentRequest(input)); const result = admitted(parseGeneralImageExperimentOutcome(await request('experiment', input, signal))); if (result.kind === 'candidate' && result.workingOutput && (input.method || input.collectionBinding || result.workingOutput.taskId !== input.taskId || result.workingOutput.intentEpoch !== input.intentEpoch)) throw new Error('The image worker returned an invalid output proof.'); return result; },
    async experimentBatch(input, signal, onBranch) {
      const sent = sendable(parseGeneralImageExperimentBatchRequest(input));
      const source = sent.experiments[0]!.assets.find(asset => asset.role === 'source')!;
      const validateProof = (outcome: import('./types').GeneralImageExperimentOutcome) => {
        if (outcome.kind === 'candidate' && outcome.workingOutput && (outcome.workingOutput.taskId !== sent.taskId || outcome.workingOutput.intentEpoch !== sent.intentEpoch)) {
          throw new Error('The image worker returned an invalid output proof.');
        }
      };
      const batchId = onBranch ? crypto.randomUUID() : null;
      const branches = new Map<number, import('./types').GeneralImageExperimentOutcome>();
      let exclusions: string | null = null;
      let stopping: Promise<void> | null = null;
      const stop = () => stopping ??= request('experiment-batch/stop', {
        taskId: sent.taskId, intentEpoch: sent.intentEpoch, batchId,
      }, signal).then(value => {
        if (readExactDataRecord(value, { required: ['drained'] })?.drained !== true) throw new Error('The image worker did not drain the experiment batch.');
      });
      const raw = await request(batchId ? `experiment-batch?stream=${batchId}` : 'experiment-batch',
        packGeneralImageExperimentBatchRequest(sent), signal, undefined, onBranch ? async value => {
          const event = readExactDataRecord(value, { required: ['index', 'outcomes', 'subjectExclusions'] });
          const index = event?.index;
          const result = event && parseGeneralImageExperimentBatchResult({ outcomes: event.outcomes, subjectExclusions: event.subjectExclusions }, source.width * source.height);
          if (!result || result.outcomes.length !== 1 || typeof index !== 'number' || !Number.isInteger(index)
            || index < 0 || index >= sent.experiments.length || branches.has(index)
            || (branches.size > 0 && result.subjectExclusions !== exclusions)) throw new Error('The image worker returned an invalid experiment branch.');
          const outcome = result.outcomes[0]!;
          validateProof(outcome);
          branches.set(index, outcome);
          exclusions = result.subjectExclusions;
          if (!signal.aborted && !stopping) onBranch(index, outcome, exclusions, stop);
        } : undefined);
      if (raw === true && onBranch) {
        if (stopping) {
          await stopping;
          return { outcomes: [], subjectExclusions: exclusions };
        }
        if (branches.size !== sent.experiments.length) throw new Error('The image worker returned an incomplete experiment batch.');
        return { outcomes: sent.experiments.map((_, index) => branches.get(index)!), subjectExclusions: exclusions };
      }
      if (branches.size > 0) throw new Error('The image worker returned an invalid experiment batch.');
      const result = admitted(parseGeneralImageExperimentBatchResult(raw, source.width * source.height));
      if (result.outcomes.length !== sent.experiments.length) throw new Error('The image worker returned an invalid experiment batch.');
      for (const outcome of result.outcomes) validateProof(outcome);
      return result;
    },
    async imageVariants(input, signal, onOutcome, onPartial) {
      const sent = sendable(parseGeneralImageImageVariantsRequest(input));
      const sourceDigest = await digestGeneralImagePixels(sent.source);
      const maskDigest = sent.mask ? await digestGeneralImagePixels(sent.mask) : null;
      signal.throwIfAborted();
      const fitsImageCeiling = (arm: import('./imageVariantTypes').GeneralImageImageVariantOutcome) => arm.receipt.reservedMicros <= sent.maxCostMicrosPerCall
        && (arm.receipt.reservedMicros === sent.maxCostMicrosPerCall || arm.kind === 'candidate' && arm.result.costStatus === 'upper-bound' && arm.result.chargedMicros === arm.receipt.reservedMicros);
      let nextPartialIndex = 0;
      let outcomeSeen = false;
      const result = admitted(parseGeneralImageImageVariantsResult(await request('image-variants', sent, signal, LONG_REQUEST_TIMEOUT_MS, async value => {
        const partialEvent = readExactDataRecord(value, { required: ['partial'] });
        if (partialEvent) {
          if (!sent.humanSelection || outcomeSeen) throw new Error('Invalid candidate stream.');
          const partial = admitted(parseGeneralImagePartialPreview(partialEvent.partial, { width: sent.source.width, height: sent.source.height }));
          if (partial.index < nextPartialIndex || partial.index >= GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) throw new Error('Invalid candidate stream.');
          nextPartialIndex = partial.index + 1;
          signal.throwIfAborted();
          onPartial?.(partial);
          return;
        }
        const event = readExactDataRecord(value, { required: ['outcome'] });
        const arm = admitted(parseGeneralImageImageVariantOutcome(event?.outcome));
        if (!sent.humanSelection || arm.receipt.taskId !== sent.taskId || arm.receipt.intentEpoch !== sent.intentEpoch || arm.receipt.ordinal >= sent.variants.length || !fitsImageCeiling(arm)) throw new Error('Invalid candidate stream.');
        if (arm.kind === 'candidate' && (arm.result.workingOutput?.sourceSha256 !== sourceDigest || arm.result.workingOutput.protectionMaskSha256 !== maskDigest || arm.result.workingOutput.effectiveMaskSha256 !== maskDigest || await digestGeneralImagePixels(arm.result.pixels) !== arm.result.workingOutput.candidatePixelDigest)) throw new Error('Invalid streamed pixels.');
        outcomeSeen = true;
        signal.throwIfAborted();
        await onOutcome?.(arm);
      })));
      signal.throwIfAborted();
      if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.requestId !== sent.requestId || result.outcomes.length !== sent.variants.length || result.humanSelection !== sent.humanSelection || result.selectorHoldMicros !== (sent.humanSelection ? 0 : sent.selectorCeilingMicros)
        || result.outcomes.some(outcome => !fitsImageCeiling(outcome) || outcome.kind === 'candidate' && (outcome.result.pixels.width !== sent.source.width || outcome.result.pixels.height !== sent.source.height || outcome.result.workingOutput?.sourceSha256 !== sourceDigest || outcome.result.workingOutput?.protectionMaskSha256 !== maskDigest || outcome.result.workingOutput?.effectiveMaskSha256 !== maskDigest))
        || result.reviewHolds.some(hold => hold.ceilingMicros !== sent.reviewCeilingMicros)) throw new Error('The image worker returned an invalid variant binding.');
      for (const outcome of result.outcomes) {
        if (outcome.kind === 'candidate' && await digestGeneralImagePixels(outcome.result.pixels) !== outcome.result.workingOutput?.candidatePixelDigest) throw new Error('The image worker returned substituted variant pixels.');
        signal.throwIfAborted();
      }
      return result;
    },
    async selectImageVariants(input, signal) {
      const sent = sendable(parseGeneralImageImageVariantsSelectRequest(input));
      const result = admitted(parseGeneralImageImageVariantsSelectResult(await request('image-variants/select', sent, signal)));
      signal.throwIfAborted();
      if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.batchId !== sent.batchId || result.selectedVariantId !== null && !sent.candidates.some(candidate => candidate.variantId === result.selectedVariantId)) throw new Error('The image worker returned an invalid variant selection.');
      return result;
    },
    async finishImageVariants(input, signal) {
      const sent = sendable(parseGeneralImageImageVariantsFinishRequest(input));
      const result = admitted(parseGeneralImageImageVariantsFinishResult(await request('image-variants/finish', sent, signal)));
      signal.throwIfAborted();
      if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.batchId !== sent.batchId) throw new Error('The image worker returned an invalid variant completion.');
      return result;
    },
    async revokeImageVariants(input, signal) {
      const sent = sendable(parseGeneralImageImageVariantsRevokeRequest(input));
      const result = admitted(parseGeneralImageImageVariantsRevokeResult(await request('image-variants/revoke', sent, signal)));
      signal.throwIfAborted();
      if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.requestId !== sent.requestId) throw new Error('The image worker returned an invalid variant revocation.');
      return result;
    },
    async imageEdit(input, signal, onPartial) { const sent = input.reference === undefined && input.approvedReference === undefined && input.approvedReferences === undefined && input.approvedReferenceDigests === undefined ? input : sendable(parseGeneralImageServiceRequest(input)); const result = admitted(parseGeneralImageServiceResult(await requestImageEdit(`image-edit?features=${GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION}${sent.reference ? `,${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA}` : ''}${localCriticAdvertised ? `,${GENERAL_IMAGE_LOCAL_CRITIC_FEATURE}` : ''}`, sent, { width: sent.source.width, height: sent.source.height }, signal, onPartial))); if (result.workingOutput && (input.method || input.collectionBinding || result.workingOutput.taskId !== input.taskId || result.workingOutput.intentEpoch !== input.intentEpoch)) throw new Error('The image worker returned an invalid output proof.'); return result; },
    async authorizeWholePhoto(input, signal) {
      const sent = sendable(parseGeneralImageWholePhotoGrantRequest(input));
      const result = admitted(parseGeneralImageWholePhotoGrantResult(await request('edit-scope/whole-photo', sent, signal, SHORT_REQUEST_TIMEOUT_MS)));
      if (result.taskId !== sent.taskId || result.turnId !== sent.turnId) throw new Error('The image worker returned an invalid whole-photo grant.');
      return result;
    },
    async prepareMethodRegion(input, signal, preparedReferenceCapability, supportSetCapability) { if (input.method.definition.schema === 'general-image-method-v4' || input.method.definition.schema === 'general-image-method-v5') sendable(parseGeneralImageMethodRegionPreparationRequest(input, preparedReferenceCapability, supportSetCapability)); const result = admitted(parseGeneralImageMethodRegionPreparationResult(await request('method/region-prepare', input, signal), preparedReferenceCapability, supportSetCapability)); if (result.receipt.taskId !== input.taskId || result.receipt.intentEpoch !== input.intentEpoch || result.receipt.methodContentDigest !== input.method.contentDigest || result.receipt.originalInvocationDigest !== input.invocationDigest) throw new Error('The image worker returned an invalid response.'); return result; },
    async regionChain(input, signal) {
      const assets = input.assets.filter(asset => asset.role !== 'reference');
      const sent = sendable(parseGeneralImageRegionChainRequest({ ...input, assets }));
      return admitted(parseGeneralImageRegionChainResult(await request('region-chain', sent, signal)));
    },
    async region(input, signal) { if (input.currentRegionInput !== undefined || input.operation.kind === 'segment' && input.operation.sourceAssetId === 'CURRENT') sendable(parseGeneralImageRegionRequest(input)); return admitted(parseGeneralImageRegionResult(await request('region', input, signal))); },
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
