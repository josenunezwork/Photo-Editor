import { parseAgentDocumentGraphV1, type AgentDocumentGraphV1 } from './agentDocumentGraph';
import {
  MAX_AGENT_PREVIEW_EDGE_V1,
  parseAgentPreviewManifestV1,
  type AgentObservationV1,
  type AgentPreviewManifestV1,
} from './agentRunProtocol';
import type { AutomationEditorStatus } from '../recipe/status';

const MAX_PREVIEW_BYTES = 1024 * 1024;
// ADR 0033: preview fidelity ceiling raised 768 → 1024 (single source in the protocol).
const MAX_PREVIEW_EDGE = MAX_AGENT_PREVIEW_EDGE_V1;
const SHA256 = /^[a-f0-9]{64}$/;
const own = Object.prototype.hasOwnProperty;

export interface AgentObservationSnapshotInput {
  readonly dataUrl: string;
  readonly documentId: string;
  readonly documentRevision: number;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly sha256: string;
}

export type AgentObservationStaleReason = 'document-missing' | 'document-id-changed' | 'document-revision-changed' | 'command-catalog-changed';

type UnknownRecord = Record<string, unknown>;
type PreviewSnapshot = Readonly<{
  dataUrl: string;
  documentId: string;
  documentRevision: number;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
}>;

const PREVIEW_SNAPSHOT_KEYS = ['dataUrl', 'documentId', 'documentRevision', 'width', 'height', 'byteLength', 'sha256'] as const;

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' ? value as UnknownRecord : null;
}

/** Reads only own data properties, so inherited getters, then, and toJSON cannot influence a fence. */
function value(object: unknown, key: string): unknown {
  const candidate = record(object);
  if (!candidate || !own.call(candidate, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
  return descriptor && own.call(descriptor, 'value') ? descriptor.value : undefined;
}

function text(object: unknown, key: string, fallback = ''): string {
  const candidate = value(object, key);
  return typeof candidate === 'string' ? candidate : fallback;
}

function number(object: unknown, key: string, fallback = 0): number {
  const candidate = value(object, key);
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : fallback;
}

function boolean(object: unknown, key: string, fallback = false): boolean {
  const candidate = value(object, key);
  return typeof candidate === 'boolean' ? candidate : fallback;
}

function nullRecord<T extends object>(properties: T): T {
  return Object.freeze(Object.assign(Object.create(null), properties)) as T;
}

function nullArray<T>(items: readonly T[]): readonly T[] {
  const copy = items.slice();
  Object.setPrototypeOf(copy, null);
  return Object.freeze(copy);
}

/**
 * Takes the preview declaration across the trust boundary exactly once. The
 * provider later receives the returned data URL, so it must be the same value
 * whose decoded bytes are verified below. Reflection also keeps accessors and
 * hidden state out of this narrow, data-only input protocol.
 */
function copyPreviewSnapshot(input: AgentObservationSnapshotInput): PreviewSnapshot {
  const candidate = record(input);
  if (!candidate || Array.isArray(candidate) || Object.getPrototypeOf(candidate) !== Object.prototype) {
    throw new Error('Observation preview snapshot must be a plain data record.');
  }
  const names = Object.getOwnPropertyNames(candidate);
  if (names.length !== PREVIEW_SNAPSHOT_KEYS.length
    || names.some((key) => !PREVIEW_SNAPSHOT_KEYS.includes(key as typeof PREVIEW_SNAPSHOT_KEYS[number]))
    || Object.getOwnPropertySymbols(candidate).length !== 0) {
    throw new Error('Observation preview snapshot contains unsupported properties.');
  }
  const descriptors = Object.getOwnPropertyDescriptors(candidate);
  const copied: Record<string, unknown> = Object.create(null);
  for (const key of PREVIEW_SNAPSHOT_KEYS) {
    const descriptor = descriptors[key];
    if (!descriptor || !own.call(descriptor, 'value') || descriptor.get !== undefined || descriptor.set !== undefined || !descriptor.enumerable) {
      throw new Error('Observation preview snapshot must use own enumerable data properties.');
    }
    copied[key] = descriptor.value;
  }
  // The structured-clone algorithm rejects Proxy objects. Run it only after
  // descriptor validation, so it cannot invoke an accessor while detecting
  // that otherwise-transparent wrapper.
  try {
    structuredClone(candidate);
  } catch {
    throw new Error('Observation preview snapshot must not be a proxy or contain unsupported values.');
  }
  if (typeof copied.dataUrl !== 'string' || typeof copied.documentId !== 'string'
    || !Number.isFinite(copied.documentRevision) || !Number.isFinite(copied.width)
    || !Number.isFinite(copied.height) || !Number.isFinite(copied.byteLength)
    || typeof copied.sha256 !== 'string') {
    throw new Error('Observation preview snapshot has invalid field types.');
  }
  return nullRecord(copied as PreviewSnapshot);
}

function canonical(valueToEncode: unknown): string {
  if (valueToEncode === null) return 'null';
  if (typeof valueToEncode === 'string') return JSON.stringify(valueToEncode);
  if (typeof valueToEncode === 'boolean') return valueToEncode ? 'true' : 'false';
  if (typeof valueToEncode === 'number') return Number.isFinite(valueToEncode) ? JSON.stringify(valueToEncode) : 'null';
  if (Array.isArray(valueToEncode)) return '[' + Array.prototype.map.call(valueToEncode, canonical).join(',') + ']';
  const object = record(valueToEncode);
  if (!object) throw new Error('Observation canonicalization received an unsupported value.');
  const keys = Object.keys(object).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonical(value(object, key))).join(',') + '}';
}

async function sha256(valueToHash: string | Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable.');
  const input = typeof valueToHash === 'string' ? new TextEncoder().encode(valueToHash) : valueToHash;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input.slice());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The V1 provider never receives generic editor-command metadata. Keep its
 * catalog generation field as a stable protocol fence, derived only from this
 * empty provider-safe list so user labels and command catalog changes cannot
 * influence a provider request.
 */
const PROVIDER_SAFE_COMMAND_DESCRIPTORS: readonly UnknownRecord[] = Object.freeze([]);

function binding(status: AutomationEditorStatus): AgentObservationV1['localBinding'] {
  const document = value(status, 'document');
  if (!record(document)) return null;
  const id = text(document, 'id');
  if (!id) return null;
  return nullRecord({ documentId: id, revision: number(document, 'revision'), height: number(document, 'height'), width: number(document, 'width') });
}

function layerType(value: string): 'raster' | 'group' | 'adjustment' | 'unknown' {
  return value === 'raster' || value === 'group' || value === 'adjustment' ? value : 'unknown';
}

function providerSummary(status: AutomationEditorStatus): AgentObservationV1['summary'] {
  const document = value(status, 'document');
  const activeLayer = value(status, 'activeLayer');
  const selection = value(status, 'selection');
  const bounds = selection ? value(selection, 'bounds') : null;
  const structure = value(status, 'structure');
  const active = record(activeLayer)
    ? nullRecord({
        effectCount: number(activeLayer, 'effectCount'),
        locked: boolean(activeLayer, 'locked'),
        maskCount: boolean(activeLayer, 'hasMask') ? 1 : 0,
        styleCount: number(activeLayer, 'styleCount'),
        type: layerType(text(activeLayer, 'type')),
        visible: boolean(activeLayer, 'visible'),
      })
    : null;
  // ADR 0031: harness-computed selection coverage rides only when the host
  // status carries a valid basis-point integer; it is never guessed here.
  const coverageCandidate = selection ? value(selection, 'coverageBps') : undefined;
  const coverageBps = typeof coverageCandidate === 'number' && Number.isSafeInteger(coverageCandidate) && coverageCandidate >= 0 && coverageCandidate <= 10_000
    ? coverageCandidate
    : null;
  const selectionBounds = record(bounds)
    ? nullRecord({
        feather: number(selection, 'feather'),
        height: number(bounds, 'h'),
        width: number(bounds, 'w'),
        x: number(bounds, 'x'),
        y: number(bounds, 'y'),
        ...(coverageBps === null ? {} : { coverageBps }),
      })
    : null;
  return nullRecord({
    activeLayer: active,
    document: record(document) ? nullRecord({ height: number(document, 'height'), revision: number(document, 'revision'), width: number(document, 'width') }) : null,
    selection: selectionBounds,
    structure: nullRecord({
      groupCount: number(structure, 'groupCount'),
      layerCount: number(structure, 'layerCount'),
      visibleLayerCount: number(structure, 'visibleLayerCount'),
    }),
  });
}

function decodePng(dataUrl: string): Uint8Array {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/i.exec(dataUrl);
  if (!match || match[1].length % 4 !== 0) throw new Error('Observation preview must be a base64 PNG data URL.');
  let decoded = '';
  try { decoded = atob(match[1]); } catch { throw new Error('Observation preview is not valid base64.'); }
  if (decoded.length > MAX_PREVIEW_BYTES) throw new Error('Observation preview exceeds 1 MiB.');
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index);
  return bytes;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 24 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71 || bytes[4] !== 13 || bytes[5] !== 10 || bytes[6] !== 26 || bytes[7] !== 10 || bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) throw new Error('Observation preview is not a PNG with an IHDR header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16); const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > MAX_PREVIEW_EDGE || height > MAX_PREVIEW_EDGE) throw new Error(`Observation preview dimensions exceed ${MAX_PREVIEW_EDGE} px.`);
  return { width, height };
}

async function preview(snapshot: AgentObservationSnapshotInput | undefined, current: AgentObservationV1['localBinding']): Promise<AgentObservationV1['preview'] | undefined> {
  if (!snapshot) return undefined;
  const copied = copyPreviewSnapshot(snapshot);
  const { dataUrl, documentId, documentRevision, width: declaredWidth, height: declaredHeight, byteLength: declaredLength, sha256: declaredSha } = copied;
  if (!current || documentId !== current.documentId || documentRevision !== current.revision) throw new Error('Observation preview is stale for the current document revision.');
  if (!SHA256.test(declaredSha)) throw new Error('Observation preview SHA-256 is invalid.');
  const bytes = decodePng(dataUrl).slice(); // copy before crypto awaits
  const dimensions = pngDimensions(bytes);
  if (dimensions.width !== declaredWidth || dimensions.height !== declaredHeight || bytes.byteLength !== declaredLength) throw new Error('Observation preview metadata does not match its PNG bytes.');
  const actualSha = await sha256(bytes);
  if (actualSha !== declaredSha) throw new Error('Observation preview SHA-256 does not match its PNG bytes.');
  return nullRecord({ byteLength: bytes.byteLength, dataUrl, height: dimensions.height, sha256: actualSha, width: dimensions.width });
}

export async function buildAgentObservationV1(
  status: AutomationEditorStatus,
  _catalog: unknown,
  snapshot?: AgentObservationSnapshotInput,
  documentGraphInput?: AgentDocumentGraphV1 | unknown,
  previewManifestInput?: AgentPreviewManifestV1 | unknown,
): Promise<AgentObservationV1> {
  const localBinding = binding(status);
  const summary = providerSummary(status);
  const documentGraph = documentGraphInput === undefined ? undefined : parseAgentDocumentGraphV1(documentGraphInput);
  if (documentGraphInput !== undefined && !documentGraph) throw new Error('Agent document graph is invalid.');
  // ADR 0033: the manifest is harness-assembled; re-validate it here and fence
  // its stated document mapping against the live binding.
  const previewManifest = previewManifestInput === undefined ? undefined : parseAgentPreviewManifestV1(previewManifestInput);
  if (previewManifestInput !== undefined && !previewManifest) throw new Error('Agent preview manifest is invalid.');
  if (previewManifest && localBinding && (previewManifest.document.width !== localBinding.width || previewManifest.document.height !== localBinding.height)) {
    throw new Error('Agent preview manifest is stale for the current document.');
  }
  if (documentGraph && (!localBinding
    || documentGraph.document.width !== localBinding.width
    || documentGraph.document.height !== localBinding.height
    || documentGraph.document.revision !== localBinding.revision
    || documentGraph.layers.length !== summary.structure.layerCount)) {
    throw new Error('Agent document graph is stale for the current document revision.');
  }
  // Start validation now: preview bytes and their declaration are copied before
  // any digest await can let an untrusted caller mutate the input object.
  const previewPromise = preview(snapshot, localBinding).then(
    (result) => nullRecord({ result, error: null as Error | null }),
    (error: unknown) => nullRecord({ result: null, error: error instanceof Error ? error : new Error('Observation preview validation failed.') }),
  );
  const commandCatalogGeneration = await sha256(canonical(PROVIDER_SAFE_COMMAND_DESCRIPTORS));
  const previewResult = await previewPromise;
  if (previewResult.error) throw previewResult.error;
  const validatedPreview = previewResult.result;
  const previewMetadata = validatedPreview
    ? nullRecord({ byteLength: validatedPreview.byteLength, height: validatedPreview.height, sha256: validatedPreview.sha256, width: validatedPreview.width })
    : null;
  // The provider-visible digest is derived only from provider-visible data.
  // Local document identity remains a separate browser/companion execution fence.
  // ADR 0033: the manifest binds into the digest only when present, matching
  // `fingerprintAgentObservationV1` so manifest-free digests are unchanged.
  const observationDigest = await sha256(canonical(nullRecord({ commandCatalogGeneration, documentGraph: documentGraph ?? null, preview: previewMetadata, summary, ...(previewManifest ? { previewManifest } : {}) })));
  return nullRecord(validatedPreview
    ? { localBinding, summary, commandCatalogGeneration, ...(documentGraph ? { documentGraph } : {}), preview: validatedPreview, ...(previewManifest ? { previewManifest } : {}), observationDigest }
    : { localBinding, summary, commandCatalogGeneration, ...(documentGraph ? { documentGraph } : {}), ...(previewManifest ? { previewManifest } : {}), observationDigest });
}

export async function agentObservationFenceStaleness(observation: Pick<AgentObservationV1, 'localBinding' | 'commandCatalogGeneration'>, status: AutomationEditorStatus, _catalog: unknown): Promise<AgentObservationStaleReason | null> {
  const current = binding(status);
  if (!current) return 'document-missing';
  if (!observation.localBinding || observation.localBinding.documentId !== current.documentId) return 'document-id-changed';
  if (observation.localBinding.revision !== current.revision) return 'document-revision-changed';
  const generation = await sha256(canonical(PROVIDER_SAFE_COMMAND_DESCRIPTORS));
  return generation === observation.commandCatalogGeneration ? null : 'command-catalog-changed';
}
