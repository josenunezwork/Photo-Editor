/**
 * Local-only, revision-bound parameter preview candidates.
 *
 * This deliberately owns no canvas or document mutation authority. Callers
 * provide a reverted/isolation runner; only a human may consume the ephemeral
 * selection token returned after every candidate has rendered successfully.
 */
import {
  AUTOMATION_CORE_BUDGETS,
  canonicalStableJson,
  sha256Bytes,
} from '@/lib/automation/core';

export const PARAMETER_CANDIDATE_VERSION = 1 as const;
export const PARAMETER_CANDIDATE_MAX_EDGE = 512;
export const PARAMETER_CANDIDATE_MAX_TOTAL_BYTES = 1_000_000;
export const PARAMETER_CANDIDATE_MINIMUM = 2;
export const PARAMETER_CANDIDATE_MAXIMUM = 6;

const OWN = Object.prototype.hasOwnProperty;
const IDENTIFIER = /^[a-z][a-z0-9-]{0,63}$/u;

const PARAMETER_DEFINITIONS = {
  exposure: { kind: 'number', minimum: -5, maximum: 5 },
  contrast: { kind: 'number', minimum: -100, maximum: 100 },
  saturation: { kind: 'number', minimum: -100, maximum: 100 },
  strength: { kind: 'number', minimum: 0, maximum: 1 },
  opacity: { kind: 'number', minimum: 0, maximum: 1 },
  'blend-mode': {
    kind: 'enum',
    values: ['normal', 'multiply', 'screen', 'overlay', 'soft-light'],
  },
} as const;

export type ParameterCandidateIdentifier = keyof typeof PARAMETER_DEFINITIONS;
export type ParameterCandidateValue = number | 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light';

export interface ParameterCandidateRequestV1 {
  readonly kind: 'parameter-candidate-request';
  readonly version: typeof PARAMETER_CANDIDATE_VERSION;
  /** A closed operation label, used only to bind preview output. */
  readonly operation: string;
  readonly parameter: ParameterCandidateIdentifier;
  readonly values: readonly ParameterCandidateValue[];
}

export interface ParameterCandidateDocumentIdentity {
  readonly id: string;
  readonly revision: number;
  readonly generation: number;
}

/** Runtime-only exact document witness. It must never be serialized. */
export interface ParameterCandidateDocumentBinding {
  readonly document: object;
  readonly identity: ParameterCandidateDocumentIdentity;
  /** The currently live document object. Matching metadata is insufficient. */
  readonly readCurrentDocument: () => object | null;
  readonly readCurrentIdentity: () => ParameterCandidateDocumentIdentity | null;
}

export interface ParameterCandidateRenderedImage {
  readonly bytes: Uint8Array;
  readonly height: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly width: number;
}

export interface ParameterCandidatePreviewV1 {
  readonly byteLength: number;
  readonly digest: string;
  readonly height: number;
  readonly index: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly value: ParameterCandidateValue;
  readonly width: number;
}

export interface ParameterCandidateContactSheetV1 {
  readonly kind: 'parameter-candidate-contact-sheet';
  readonly operation: string;
  readonly parameter: ParameterCandidateIdentifier;
  readonly previews: readonly ParameterCandidatePreviewV1[];
  readonly totalByteLength: number;
  readonly version: typeof PARAMETER_CANDIDATE_VERSION;
}

/** An opaque, in-memory-only human-selection capability. */
export interface ParameterCandidateSelectionToken {
  readonly __parameterCandidateSelectionToken: unique symbol;
}

export interface RenderParameterCandidatesInput {
  readonly binding: ParameterCandidateDocumentBinding;
  readonly request: ParameterCandidateRequestV1;
  /**
   * Runs an individual candidate in an isolated branch and restores it even
   * when rendering throws. The callback must not resolve until restoration is
   * complete.
   */
  readonly withRevertedDocumentState: <T>(
    callback: () => Promise<T>,
  ) => Promise<T>;
  readonly renderPreview: (input: {
    readonly maxEdge: typeof PARAMETER_CANDIDATE_MAX_EDGE;
    readonly operation: string;
    readonly parameter: ParameterCandidateIdentifier;
    readonly value: ParameterCandidateValue;
  }) => Promise<ParameterCandidateRenderedImage>;
  readonly signal?: AbortSignal;
}

export interface RenderedParameterCandidates {
  readonly contactSheet: ParameterCandidateContactSheetV1;
  readonly selectionToken: ParameterCandidateSelectionToken;
}

export interface ParameterCandidateSelection {
  readonly digest: string;
  readonly index: number;
  readonly operation: string;
  readonly parameter: ParameterCandidateIdentifier;
  readonly value: ParameterCandidateValue;
}

interface SelectionCapability {
  readonly binding: ParameterCandidateDocumentBinding;
  readonly contactSheet: ParameterCandidateContactSheetV1;
  bytes: Uint8Array[];
  used: boolean;
}

const selections = new WeakMap<object, SelectionCapability>();

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function strictRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Object.values(descriptors).every((descriptor) => descriptor.enumerable && OWN.call(descriptor, 'value'))
    ? (value as Record<string, unknown>)
    : null;
}

function own(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}

function exactKeys(record: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(record);
  return keys.length === expected.length && expected.every((key) => OWN.call(record, key));
}

function strictDenseArray(value: unknown): readonly unknown[] | null {
  if (!Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Array.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
  const length = Object.getOwnPropertyDescriptor(value, 'length');
  if (!length || !OWN.call(length, 'value') || !Number.isSafeInteger(length.value) || length.value < 0 || Object.getOwnPropertyNames(value).length !== length.value + 1) return null;
  for (let index = 0; index < length.value; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null;
  }
  return value;
}

function validIdentity(value: unknown): value is ParameterCandidateDocumentIdentity {
  const record = strictRecord(value);
  return !!record
    && exactKeys(record, ['id', 'revision', 'generation'])
    && typeof own(record, 'id') === 'string'
    && (own(record, 'id') as string).length > 0
    && (own(record, 'id') as string).length <= 256
    && !/[\u0000-\u001f\u007f]/u.test(own(record, 'id') as string)
    && Number.isSafeInteger(own(record, 'revision')) && (own(record, 'revision') as number) >= 0
    && Number.isSafeInteger(own(record, 'generation')) && (own(record, 'generation') as number) >= 0;
}

function sameIdentity(left: ParameterCandidateDocumentIdentity, right: ParameterCandidateDocumentIdentity | null): boolean {
  return right !== null && left.id === right.id && left.revision === right.revision && left.generation === right.generation;
}

function assertLiveBinding(binding: ParameterCandidateDocumentBinding): void {
  if (!binding.document || typeof binding.document !== 'object' || binding.readCurrentDocument() !== binding.document || !validIdentity(binding.identity) || !sameIdentity(binding.identity, binding.readCurrentIdentity())) {
    throw new Error('Parameter candidates no longer match the current document.');
  }
}

function candidateValue(parameter: ParameterCandidateIdentifier, value: unknown): ParameterCandidateValue | null {
  const definition = PARAMETER_DEFINITIONS[parameter];
  if (definition.kind === 'number') {
    return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0) && value >= definition.minimum && value <= definition.maximum
      ? value
      : null;
  }
  return typeof value === 'string' && (definition.values as readonly string[]).includes(value)
    ? (value as ParameterCandidateValue)
    : null;
}

/** Parses only the small portable request DTO; it intentionally has no document identity. */
export function parseParameterCandidateRequestV1(value: unknown): ParameterCandidateRequestV1 | null {
  const record = strictRecord(value);
  if (!record || !exactKeys(record, ['kind', 'version', 'operation', 'parameter', 'values'])) return null;
  const operation = own(record, 'operation');
  const parameter = own(record, 'parameter');
  const values = strictDenseArray(own(record, 'values'));
  if (own(record, 'kind') !== 'parameter-candidate-request' || own(record, 'version') !== PARAMETER_CANDIDATE_VERSION || typeof operation !== 'string' || !IDENTIFIER.test(operation) || typeof parameter !== 'string' || !OWN.call(PARAMETER_DEFINITIONS, parameter) || !values || values.length < PARAMETER_CANDIDATE_MINIMUM || values.length > PARAMETER_CANDIDATE_MAXIMUM) return null;
  const parsed = values.map((entry) => candidateValue(parameter as ParameterCandidateIdentifier, entry));
  if (parsed.some((entry) => entry === null)) return null;
  const unique = new Set(parsed.map((entry) => `${typeof entry}:${String(entry)}`));
  if (unique.size !== parsed.length) return null;
  return freeze({ kind: 'parameter-candidate-request', version: PARAMETER_CANDIDATE_VERSION, operation, parameter: parameter as ParameterCandidateIdentifier, values: freeze([...parsed] as ParameterCandidateValue[]) });
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Parameter candidate rendering was cancelled.', 'AbortError');
}

function validateRenderedImage(value: ParameterCandidateRenderedImage, remainingBytes: number): ParameterCandidateRenderedImage {
  if (!value || !(value.bytes instanceof Uint8Array) || value.bytes.byteLength === 0 || value.bytes.byteLength > remainingBytes || !Number.isSafeInteger(value.width) || !Number.isSafeInteger(value.height) || value.width < 1 || value.height < 1 || value.width > PARAMETER_CANDIDATE_MAX_EDGE || value.height > PARAMETER_CANDIDATE_MAX_EDGE || (value.mimeType !== 'image/jpeg' && value.mimeType !== 'image/png' && value.mimeType !== 'image/webp')) {
    throw new Error('Parameter candidate preview exceeds its bounded image budget.');
  }
  return { ...value, bytes: new Uint8Array(value.bytes) };
}

async function previewDigest(input: {
  readonly binding: ParameterCandidateDocumentBinding;
  readonly request: ParameterCandidateRequestV1;
  readonly value: ParameterCandidateValue;
  readonly image: ParameterCandidateRenderedImage;
}): Promise<string> {
  const metadata = new TextEncoder().encode(canonicalStableJson({
    document: input.binding.identity,
    operation: input.request.operation,
    parameter: input.request.parameter,
    value: input.value,
    width: input.image.width,
    height: input.image.height,
    mimeType: input.image.mimeType,
    byteLength: input.image.bytes.byteLength,
  }, AUTOMATION_CORE_BUDGETS.parser));
  const payload = new Uint8Array(metadata.byteLength + 1 + input.image.bytes.byteLength);
  payload.set(metadata);
  payload[metadata.byteLength] = 0;
  payload.set(input.image.bytes, metadata.byteLength + 1);
  return sha256Bytes(payload, { domain: 'gimpshop-web:parameter-candidate-preview:v1' });
}

/**
 * Renders each candidate under the caller-supplied revert boundary. The live
 * document is checked before and after every branch; a failed/cancelled run
 * never produces a selection capability.
 */
export async function renderParameterCandidates(input: RenderParameterCandidatesInput): Promise<RenderedParameterCandidates> {
  const request = parseParameterCandidateRequestV1(input.request);
  if (!request) throw new TypeError('Invalid parameter candidate request.');
  if (typeof input.withRevertedDocumentState !== 'function' || typeof input.renderPreview !== 'function') throw new TypeError('Parameter candidate renderer is incomplete.');
  assertLiveBinding(input.binding);
  const previews: ParameterCandidatePreviewV1[] = [];
  const previewBytes: Uint8Array[] = [];
  let totalByteLength = 0;
  for (let index = 0; index < request.values.length; index += 1) {
    assertNotAborted(input.signal);
    const value = request.values[index]!;
    const rendered = await input.withRevertedDocumentState(async () => {
      assertLiveBinding(input.binding);
      assertNotAborted(input.signal);
      const image = validateRenderedImage(await input.renderPreview({ maxEdge: PARAMETER_CANDIDATE_MAX_EDGE, operation: request.operation, parameter: request.parameter, value }), PARAMETER_CANDIDATE_MAX_TOTAL_BYTES - totalByteLength);
      assertNotAborted(input.signal);
      assertLiveBinding(input.binding);
      return {
        bytes: image.bytes,
        preview: freeze({
          byteLength: image.bytes.byteLength,
          digest: await previewDigest({ binding: input.binding, request, value, image }),
          height: image.height,
          index,
          mimeType: image.mimeType,
          value,
          width: image.width,
        }),
      };
    });
    assertLiveBinding(input.binding);
    const preview = rendered.preview;
    totalByteLength += preview.byteLength;
    previews.push(preview);
    previewBytes.push(rendered.bytes);
  }
  assertNotAborted(input.signal);
  assertLiveBinding(input.binding);
  const contactSheet = freeze({
    kind: 'parameter-candidate-contact-sheet' as const,
    operation: request.operation,
    parameter: request.parameter,
    previews: freeze(previews),
    totalByteLength,
    version: PARAMETER_CANDIDATE_VERSION,
  });
  const token = Object.freeze({}) as ParameterCandidateSelectionToken;
  selections.set(token, { binding: input.binding, contactSheet, bytes: previewBytes, used: false });
  return freeze({ contactSheet, selectionToken: token });
}

/** Provider/model order can annotate the view, but it never consumes authority. */
export function parseAdvisoryParameterCandidateRanking(value: unknown, contactSheet: ParameterCandidateContactSheetV1): readonly number[] | null {
  if (!Array.isArray(value) || value.length !== contactSheet.previews.length) return null;
  const rankings: number[] = [];
  for (const index of value) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= contactSheet.previews.length || rankings.includes(index)) return null;
    rankings.push(index);
  }
  return freeze(rankings);
}

/** Consumes one human click, rechecking the exact object and its revision. */
export function selectParameterCandidate(token: ParameterCandidateSelectionToken, index: number): ParameterCandidateSelection | null {
  const capability = selections.get(token as object);
  if (!capability || capability.used || !Number.isSafeInteger(index) || index < 0 || index >= capability.contactSheet.previews.length) return null;
  capability.used = true;
  const matchingDocument = capability.binding.readCurrentDocument() === capability.binding.document;
  capability.bytes = [];
  selections.delete(token as object);
  if (!matchingDocument || !sameIdentity(capability.binding.identity, capability.binding.readCurrentIdentity())) return null;
  const preview = capability.contactSheet.previews[index]!;
  return freeze({ digest: preview.digest, index, operation: capability.contactSheet.operation, parameter: capability.contactSheet.parameter, value: preview.value });
}

/**
 * Gets a defensive copy of a local preview for display. The bytes are never
 * serialized into the contact sheet, and disappear when the token is used or
 * explicitly revoked.
 */
export function readParameterCandidatePreviewBytes(token: ParameterCandidateSelectionToken, index: number): Uint8Array | null {
  const capability = selections.get(token as object);
  if (!capability || capability.used || !Number.isSafeInteger(index) || index < 0 || index >= capability.bytes.length) return null;
  if (capability.binding.readCurrentDocument() !== capability.binding.document || !sameIdentity(capability.binding.identity, capability.binding.readCurrentIdentity())) return null;
  const bytes = capability.bytes[index];
  return bytes ? new Uint8Array(bytes) : null;
}

/** Removes a pending candidate set and eagerly releases its in-memory pixels. */
export function revokeParameterCandidateSelection(token: ParameterCandidateSelectionToken): boolean {
  const capability = selections.get(token as object);
  if (!capability || capability.used) return false;
  capability.used = true;
  capability.bytes = [];
  return selections.delete(token as object);
}
