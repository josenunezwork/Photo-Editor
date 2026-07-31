import {
  REGION_SUGGESTION_PLANNING_PROFILE,
  regionSuggestionArtifactCorrelates,
  verifyRegionSuggestionArtifactV1,
  type RegionSuggestionArtifactV1,
  type RegionSuggestionBindingV1,
} from '../spatial/regionSuggestion';
import {
  isLocalPlanningFailureCode,
  LocalPlanningFailureError,
  localPlanningFailureErrorFromJsonWire,
} from './localPlanningFailure';
import { isRegionSuggestionVisibleText } from '../spatial/regionSuggestionText';

export const LOCAL_REGION_SUGGESTION_COMPANION_PATH = '/__gimpshop/local-ai/region-suggestions';
export const LOCAL_REGION_SUGGESTION_COMPANION_REQUEST_VERSION = 1 as const;
export const LOCAL_REGION_SUGGESTION_MAX_QUERY_CHARS = 512;
export const LOCAL_REGION_SUGGESTION_MAX_PREVIEW_BYTES = 1024 * 1024;
export const LOCAL_REGION_SUGGESTION_MAX_PREVIEW_EDGE = 512;
const NONCE_META_NAME = 'gimpshop-local-ai-nonce';
const NONCE_HEADER = 'x-gimpshop-local-ai-nonce';
const DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;
const HASH = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export interface RegionSuggestionCompanionRequestV1 {
  /** Per-attempt user consent; requestId correlates this attempt only. */
  allowRemoteContent: true;
  binding: Omit<RegionSuggestionBindingV1, 'preview' | 'queryDigest' | 'planningProfile' | 'model' | 'providerFunctionCall'>;
  preview: { dataUrl: string; height: number; width: number };
  query: string;
  requestId: string;
  version: typeof LOCAL_REGION_SUGGESTION_COMPANION_REQUEST_VERSION;
}

type Plain = Record<string, unknown>;
type JsonPrimitive = boolean | number | string;
interface JsonWireObject { [key: string]: JsonPrimitive | JsonWireObject; }

/**
 * Promise resolution reads an inherited `then`. Return only frozen,
 * null-prototype records from async boundaries so an Object.prototype
 * pollution cannot replace validated local consent/evidence records. This is
 * an in-memory property; JSON wire objects remain ordinary JSON objects.
 */
function frozenAsyncRecord<T extends object>(value: T): T {
  return Object.freeze(Object.assign(Object.create(null), value) as T);
}

/**
 * Rebuild the only image-bearing wire payload from validated primitives.
 *
 * `JSON.stringify` consults an inherited `toJSON`, so serializing the parsed
 * request object directly would let a polluted `Object.prototype` rewrite the
 * consented image or query. Every object here intentionally has a null
 * prototype; none of its fields are getters or caller-owned references.
 */
function regionSuggestionCompanionWire(request: RegionSuggestionCompanionRequestV1): JsonWireObject {
  const source = Object.assign(Object.create(null), {
    kind: request.binding.source.kind,
    sha256: request.binding.source.sha256,
  }) as JsonWireObject;
  const sourceDimensions = Object.assign(Object.create(null), {
    height: request.binding.sourceDimensions.height,
    orientation: request.binding.sourceDimensions.orientation,
    width: request.binding.sourceDimensions.width,
  }) as JsonWireObject;
  const binding = Object.assign(Object.create(null), {
    documentRefId: request.binding.documentRefId,
    projectId: request.binding.projectId,
    projectUpdatedAt: request.binding.projectUpdatedAt,
    requestId: request.binding.requestId,
    source,
    sourceDimensions,
  }) as JsonWireObject;
  const preview = Object.assign(Object.create(null), {
    dataUrl: request.preview.dataUrl,
    height: request.preview.height,
    width: request.preview.width,
  }) as JsonWireObject;
  return Object.assign(Object.create(null), {
    allowRemoteContent: true,
    binding,
    preview,
    query: request.query,
    requestId: request.requestId,
    version: request.version,
  }) as JsonWireObject;
}

function serializeRegionSuggestionCompanionRequest(request: RegionSuggestionCompanionRequestV1): string {
  return JSON.stringify(regionSuggestionCompanionWire(request));
}

function own(value: Plain, key: string): boolean { return Object.prototype.hasOwnProperty.call(value, key); }
function plain(value: unknown, keys: readonly string[]): Plain | null {
  try {
    const prototype = value && typeof value === 'object' && !Array.isArray(value) ? Object.getPrototypeOf(value) : undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value) || (prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length) return null;
    const result = Object.create(null) as Plain;
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!keys.includes(key) || !('value' in descriptor) || descriptor.get || descriptor.set) return null;
      result[key] = descriptor.value;
    }
    return result;
  } catch { return null; }
}
function boundedText(value: unknown, maximum: number): string | null {
  return isRegionSuggestionVisibleText(value, maximum) ? value : null;
}
function safeId(value: unknown): string | null { const text = boundedText(value, 128); return text && SAFE_ID.test(text) ? text : null; }
function hash(value: unknown): string | null { return typeof value === 'string' && HASH.test(value) ? value : null; }
function integer(value: unknown, maximum: number): number | null { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum ? value : null; }
function pngDimensions(bytes: Uint8Array): { height: number; width: number } | null {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false), height = view.getUint32(20, false);
  return width > 0 && height > 0 && width <= 512 && height <= 512 ? { height, width } : null;
}
function decodePreview(value: unknown): { bytes: Uint8Array; dataUrl: string; height: number; width: number } | null {
  const dataUrl = typeof value === 'string' ? value : '';
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[1]!); if (binary.length < 1 || binary.length > LOCAL_REGION_SUGGESTION_MAX_PREVIEW_BYTES) return null;
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const dimensions = pngDimensions(bytes);
    return dimensions ? { bytes, dataUrl, ...dimensions } : null;
  } catch { return null; }
}
async function sha256(bytes: Uint8Array | string): Promise<string> {
  const source = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const exact = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', exact);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Snapshots and recomputes browser-controlled preview/query evidence before fetch. */
export async function parseRegionSuggestionCompanionRequest(value: unknown): Promise<RegionSuggestionCompanionRequestV1 | null> {
  const input = plain(value, ['allowRemoteContent', 'binding', 'preview', 'query', 'requestId', 'version']);
  if (!input || input.version !== LOCAL_REGION_SUGGESTION_COMPANION_REQUEST_VERSION) return null;
  if (input.allowRemoteContent !== true) return null;
  const requestId = safeId(input.requestId); const query = boundedText(input.query, LOCAL_REGION_SUGGESTION_MAX_QUERY_CHARS);
  const previewInput = plain(input.preview, ['dataUrl', 'height', 'width']); const preview = previewInput && decodePreview(previewInput.dataUrl);
  const binding = plain(input.binding, ['requestId', 'projectId', 'projectUpdatedAt', 'documentRefId', 'source', 'sourceDimensions']);
  if (!requestId || !query || !preview || !previewInput || integer(previewInput.width, 512) !== preview.width || integer(previewInput.height, 512) !== preview.height || !binding || binding.requestId !== requestId) return null;
  const source = plain(binding.source, ['kind', 'sha256']); const dimensions = plain(binding.sourceDimensions, ['width', 'height', 'orientation']);
  if (!safeId(binding.projectId) || typeof binding.projectUpdatedAt !== 'string' || !safeId(binding.documentRefId) || !source || (source.kind !== 'handle' && source.kind !== 'snapshot-content-v1') || !hash(source.sha256) || !dimensions || !integer(dimensions.width, 32768) || !integer(dimensions.height, 32768) || dimensions.orientation !== 'decoded-upright-v1') return null;
  // Date normalization is also enforced in the artifact creator; fail early so
  // no image can reach the dev route with an invalid identity binding.
  if (Number.isNaN(Date.parse(binding.projectUpdatedAt)) || new Date(binding.projectUpdatedAt as string).toISOString() !== binding.projectUpdatedAt) return null;
  return frozenAsyncRecord<RegionSuggestionCompanionRequestV1>({
    allowRemoteContent: true, binding: { requestId, projectId: binding.projectId as string, projectUpdatedAt: binding.projectUpdatedAt as string, documentRefId: binding.documentRefId as string, source: { kind: source.kind, sha256: source.sha256 as string }, sourceDimensions: { width: dimensions.width as number, height: dimensions.height as number, orientation: 'decoded-upright-v1' } },
    preview: { dataUrl: preview.dataUrl, height: preview.height, width: preview.width }, query, requestId, version: 1,
  });
}

export async function regionSuggestionCompanionEvidence(request: RegionSuggestionCompanionRequestV1): Promise<{ preview: RegionSuggestionBindingV1['preview']; queryDigest: string }> {
  const preview = decodePreview(request.preview.dataUrl); if (!preview) throw new Error('Invalid local region preview.');
  // Copy every caller-controlled primitive before the first await. decodePreview
  // already creates fresh bytes from the data URL rather than retaining it.
  const query = request.query;
  const previewByteLength = preview.bytes.byteLength;
  const previewWidth = preview.width;
  const previewHeight = preview.height;
  const previewHash = await sha256(preview.bytes);
  const queryDigest = await sha256(query);
  return frozenAsyncRecord({ preview: Object.freeze({ mimeType: 'image/png' as const, sha256: previewHash, byteLength: previewByteLength, width: previewWidth, height: previewHeight }), queryDigest });
}

function nonce(documentRef: Pick<Document, 'querySelector'>): string | null {
  return documentRef.querySelector('meta[name="' + NONCE_META_NAME + '"]')?.getAttribute('content')?.trim() || null;
}

function ownEnumerableDataValue(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function exactFailureWire(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    const keys = Object.getOwnPropertyNames(value);
    if (Object.getOwnPropertySymbols(value).length !== 0 || keys.length !== 3
      || !['code', 'providerDispatch', 'ready'].every((key) => keys.includes(key))) return null;
    const wire = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (!property?.enumerable || !('value' in property)) return null;
      wire[key] = property.value;
    }
    return wire;
  } catch {
    return null;
  }
}

function closedError(value: unknown): LocalPlanningFailureError {
  // Response text normally becomes an ordinary JSON object, but injected
  // response readers can return hostile objects. Never read their properties
  // directly: accessors must not influence which closed error reaches the UI.
  const provenNoDispatch = localPlanningFailureErrorFromJsonWire(exactFailureWire(value));
  if (provenNoDispatch) return provenNoDispatch;
  const code = ownEnumerableDataValue(value, 'code');
  // An HTTP response proves the request reached the local companion, but not
  // whether its provider work completed. Keep any recognized outcome for the
  // fixed recovery UI while retaining the default sent-or-may-have-been-sent
  // transfer state. Only the exact busy/rate-limit wire shape above can prove
  // that the provider was not contacted.
  return new LocalPlanningFailureError(
    isLocalPlanningFailureCode(code) ? code : 'provider-request-failed',
  );
}

export async function requestRegionSuggestions(request: RegionSuggestionCompanionRequestV1, options: { documentRef?: Pick<Document, 'querySelector'>; fetcher?: typeof fetch; locationRef?: Pick<Location, 'origin'>; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<RegionSuggestionArtifactV1> {
  const parsed = await parseRegionSuggestionCompanionRequest(request); if (!parsed) throw new LocalPlanningFailureError('invalid-plan');
  const documentRef = options.documentRef ?? document; const token = nonce(documentRef); if (!token) throw new LocalPlanningFailureError('provider-unavailable');
  if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Local companion request was cancelled.', 'AbortError');
  const controller = new AbortController();
  let timeoutExpired = false;
  let endReason: unknown;
  let settleRequest: ((reason: unknown) => void) | null = null;
  // Resolve a tagged result instead of rejecting a standalone promise. The
  // timer can fire while an injected fetch is still in its first microtask;
  // a standalone rejection in that gap would be reported as unhandled.
  const requestEnded = new Promise<{ readonly ended: true; readonly reason: unknown }>((resolve) => {
    settleRequest = (reason) => resolve({ ended: true, reason });
  });
  const endRequest = (reason: unknown) => {
    if (endReason !== undefined) return;
    endReason = reason;
    settleRequest?.(reason);
  };
  const timeout = () => {
    timeoutExpired = true;
    controller.abort();
    endRequest(new LocalPlanningFailureError('timeout'));
  };
  const timer = setTimeout(timeout, options.timeoutMs ?? 45_000);
  const abort = () => {
    controller.abort();
    endRequest(options.signal?.reason ?? new DOMException('Local companion request was cancelled.', 'AbortError'));
  };
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const origin = (options.locationRef ?? window.location).origin;
    // An AbortSignal only asks a transport (or body reader) to stop. Injected
    // fetchers may ignore it at either stage, so every await before authority
    // is granted races against one shared deadline/cancellation boundary.
    // Promise.race installs rejection handlers on the losing work, preventing
    // a late ignored transport/body rejection from becoming unhandled.
    const raceWhileActive = async <T>(work: Promise<T>): Promise<T> => {
      const result = await Promise.race([
        work.then((value) => ({ ended: false as const, value })),
        requestEnded,
      ]);
      if (result.ended) throw result.reason;
      return result.value;
    };
    const response = await raceWhileActive(Promise.resolve().then(() => (options.fetcher ?? fetch)(new URL(LOCAL_REGION_SUGGESTION_COMPANION_PATH, origin), { method: 'POST', credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json', 'Content-Type': 'application/json', [NONCE_HEADER]: token }, body: serializeRegionSuggestionCompanionRequest(parsed) })));
    // Awaiting Response.json() could assimilate an inherited Object.prototype.then
    // before we can validate it. Text is primitive; parse its JSON synchronously.
    let value: unknown = null;
    const text = await raceWhileActive(Promise.resolve().then(() => response.text()));
    try { value = JSON.parse(text); } catch { /* closed error below */ }
    if (!response.ok) throw closedError(value);
    if (endReason !== undefined) throw endReason;
    const artifact = await raceWhileActive(verifyRegionSuggestionArtifactV1(plain(value, ['artifact'])?.artifact));
    const evidence = await raceWhileActive(regionSuggestionCompanionEvidence(parsed));
    const currentBinding = { ...parsed.binding, preview: evidence.preview, queryDigest: evidence.queryDigest, planningProfile: REGION_SUGGESTION_PLANNING_PROFILE, model: artifact.binding.model, providerFunctionCall: artifact.binding.providerFunctionCall };
    if (!regionSuggestionArtifactCorrelates(artifact, currentBinding)) throw new LocalPlanningFailureError('invalid-plan');
    return artifact;
  } catch (error) {
    if (error instanceof LocalPlanningFailureError) throw error;
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Local companion request was cancelled.', 'AbortError');
    if (timeoutExpired) throw new LocalPlanningFailureError('timeout');
    throw new LocalPlanningFailureError('provider-request-failed');
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}
