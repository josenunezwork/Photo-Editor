/**
 * A provider may propose a few document-normalized rectangles, but this
 * module deliberately grants no editing authority.  The only handoff is one
 * reviewed rectangle for the local-region-cleanup UI to render or edit.
 */

import { isRegionSuggestionVisibleText } from './regionSuggestionText';

export const REGION_SUGGESTION_ARTIFACT_VERSION = 1 as const;
export const REGION_SUGGESTION_MAX_SUGGESTIONS = 4;
export const REGION_SUGGESTION_MAX_COVERAGE_BP_SQUARED = 25_000_000;
export const REGION_SUGGESTION_PLANNING_PROFILE = 'region-suggestion-v1' as const;

export interface LocalRegionCleanupRect {
  id: string;
  leftBp: number;
  topBp: number;
  rightBp: number;
  bottomBp: number;
}

export interface RegionSuggestionBindingV1 {
  requestId: string;
  projectId: string;
  projectUpdatedAt: string;
  documentRefId: string;
  source: { kind: 'handle' | 'snapshot-content-v1'; sha256: string };
  sourceDimensions: { width: number; height: number; orientation: 'decoded-upright-v1' };
  preview: { mimeType: 'image/png'; sha256: string; byteLength: number; width: number; height: number };
  queryDigest: string;
  planningProfile: typeof REGION_SUGGESTION_PLANNING_PROFILE;
  model: string;
  /**
   * This is route evidence captured by the trusted same-origin Node boundary
   * after a Gemini Interactions function call. It establishes local lineage,
   * not independent provider authentication of the artifact.
   */
  providerFunctionCall: { id: string; responseId: string | null; transport: 'gemini-interactions-v1'; idOrigin: 'provider' };
}

export interface RegionSuggestion {
  label: string;
  confidenceBps: number;
  leftBp: number;
  topBp: number;
  rightBp: number;
  bottomBp: number;
}

export type RegionSuggestionProviderDto =
  | { outcome: 'suggestions'; suggestions: readonly RegionSuggestion[] }
  | { outcome: 'no-match' }
  | { outcome: 'ambiguous' };

export interface RegionSuggestionArtifactV1 {
  kind: 'region-suggestion-artifact';
  version: typeof REGION_SUGGESTION_ARTIFACT_VERSION;
  binding: RegionSuggestionBindingV1;
  outcome: RegionSuggestionProviderDto;
  createdAt: string;
  artifactFingerprint: string;
}

export interface CreateRegionSuggestionArtifactV1Input extends Omit<RegionSuggestionBindingV1, 'planningProfile'> {
  providerOutcome: RegionSuggestionProviderDto;
  createdAt: string;
}

type Plain = Record<string, unknown>;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(message: string): never { throw new Error(`Invalid region suggestion: ${message}`); }
function own(object: Plain, key: string): boolean { return Object.prototype.hasOwnProperty.call(object, key); }

/** Reads only data-property descriptors after rejecting hostile object shapes. */
function strictObject(value: unknown, keys: readonly string[], required: readonly string[] = keys): Plain {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected plain object');
    const proto = Object.getPrototypeOf(value);
    if ((proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(value).length > 0) fail('object shape');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const snapshot = Object.create(null) as Plain;
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (!keys.includes(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`key ${key}`);
      snapshot[key] = descriptor.value;
    }
    for (const key of required) if (!own(snapshot, key)) fail(`missing key ${key}`);
    return snapshot;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid region suggestion:')) throw error;
    fail('object inspection');
  }
}

function strictArray(value: unknown, label: string, maximum: number): unknown[] {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length) fail(`${label} shape`);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
    if (!Number.isSafeInteger(length) || length < 0 || length > maximum) fail(`${label} count`);
    const values: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = descriptors[String(index)];
      if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`${label} sparse`);
      values.push(descriptor.value);
    }
    const expected = new Set(['length', ...values.map((_, index) => String(index))]);
    for (const [key, descriptor] of Object.entries(descriptors)) if (!expected.has(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`${label} shape`);
    return values;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid region suggestion:')) throw error;
    fail(`${label} inspection`);
  }
}

function text(value: unknown, label: string, maximum = 512): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) fail(label);
  return value;
}
/** Bounded protocol text must be visibly stable across route and artifact hops. */
function visibleText(value: unknown, label: string, maximum = 512): string {
  const result = text(value, label, maximum);
  if (!isRegionSuggestionVisibleText(result, maximum)) fail(label);
  return result;
}
function id(value: unknown, label: string): string { const result = text(value, label, 128); return ID.test(result) ? result : fail(label); }
function digest(value: unknown, label: string): string { const result = text(value, label, 64); return HASH.test(result) ? result : fail(label); }
function integer(value: unknown, label: string, minimum: number, maximum: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fail(label);
}
function iso(value: unknown, label: string): string {
  const result = text(value, label, 40);
  return !Number.isNaN(Date.parse(result)) && new Date(result).toISOString() === result ? result : fail(label);
}
function frozen<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Async functions must never resolve an ordinary object. If a hostile page
 * adds Object.prototype.then, Promise resolution would otherwise treat the
 * result as a thenable and allow it to substitute a validated artifact.
 *
 * The wire/artifact schema remains JSON-object compatible: the null prototype
 * is an in-memory safety property only and is not serialized.
 */
function frozenAsyncRecord<T extends object>(value: T): T {
  return frozen(Object.assign(Object.create(null), value) as T);
}

function sourceDimensions(value: unknown): RegionSuggestionBindingV1['sourceDimensions'] {
  const object = strictObject(value, ['width', 'height', 'orientation']);
  const width = integer(object.width, 'sourceDimensions.width', 1, 32_768);
  const height = integer(object.height, 'sourceDimensions.height', 1, 32_768);
  if (object.orientation !== 'decoded-upright-v1') fail('sourceDimensions.orientation');
  return frozen({ width, height, orientation: 'decoded-upright-v1' });
}
function preview(value: unknown): RegionSuggestionBindingV1['preview'] {
  const object = strictObject(value, ['mimeType', 'sha256', 'byteLength', 'width', 'height']);
  const width = integer(object.width, 'preview.width', 1, 512);
  const height = integer(object.height, 'preview.height', 1, 512);
  if (object.mimeType !== 'image/png') fail('preview.mimeType');
  return frozen({ mimeType: 'image/png', sha256: digest(object.sha256, 'preview.sha256'), byteLength: integer(object.byteLength, 'preview.byteLength', 1, 1024 * 1024), width, height });
}

function parseBinding(value: unknown, includeProfile = true): RegionSuggestionBindingV1 {
  const keys = ['requestId', 'projectId', 'projectUpdatedAt', 'documentRefId', 'source', 'sourceDimensions', 'preview', 'queryDigest', 'model', 'providerFunctionCall', ...(includeProfile ? ['planningProfile'] : [])];
  const object = strictObject(value, keys);
  const source = strictObject(object.source, ['kind', 'sha256']);
  if (source.kind !== 'handle' && source.kind !== 'snapshot-content-v1') fail('source.kind');
  const call = strictObject(object.providerFunctionCall, ['id', 'responseId', 'transport', 'idOrigin']);
  const callId = visibleText(call.id, 'provider function call id', 256);
  // Interactions responses may omit their optional root ID. Preserve that
  // absence as null; never manufacture a local correlation value.
  const responseId = call.responseId === null ? null : visibleText(call.responseId, 'provider response id', 256);
  if (call.transport !== 'gemini-interactions-v1' || call.idOrigin !== 'provider') fail('provider function call provenance');
  if (includeProfile && object.planningProfile !== REGION_SUGGESTION_PLANNING_PROFILE) fail('planning profile');
  return frozen({
    requestId: id(object.requestId, 'requestId'), projectId: id(object.projectId, 'projectId'), projectUpdatedAt: iso(object.projectUpdatedAt, 'projectUpdatedAt'), documentRefId: id(object.documentRefId, 'documentRefId'),
    source: frozen({ kind: source.kind, sha256: digest(source.sha256, 'source.sha256') }) as RegionSuggestionBindingV1['source'],
    sourceDimensions: sourceDimensions(object.sourceDimensions), preview: preview(object.preview), queryDigest: digest(object.queryDigest, 'queryDigest'),
    planningProfile: REGION_SUGGESTION_PLANNING_PROFILE, model: visibleText(object.model, 'model', 256), providerFunctionCall: frozen({ id: callId, responseId, transport: 'gemini-interactions-v1', idOrigin: 'provider' }),
  });
}

export type RegionSuggestionProviderNormalizationCode =
  | 'region-provider-label-normalized'
  | 'region-provider-empty-suggestions-removed'
  | 'region-provider-invalid-rectangle-discarded';

export interface NormalizedRegionSuggestionProviderDto {
  readonly diagnosticCodes: readonly RegionSuggestionProviderNormalizationCode[];
  readonly value: unknown;
}

/**
 * Applies only lossless-to-the-user provider compatibility repairs before the
 * artifact parser. Unknown keys and malformed structures intentionally remain
 * untouched so the strict artifact contract still rejects them.
 */
export function normalizeRegionSuggestionProviderDto(value: unknown): NormalizedRegionSuggestionProviderDto {
  const plainDataObject = (candidate: unknown): Record<string, unknown> | null => {
    try {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || Object.getPrototypeOf(candidate) !== Object.prototype || Object.getOwnPropertySymbols(candidate).length) return null;
      const descriptors = Object.getOwnPropertyDescriptors(candidate);
      const copy: Record<string, unknown> = Object.create(null);
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (!descriptor.enumerable || !('value' in descriptor) || descriptor.get || descriptor.set) return null;
        copy[key] = descriptor.value;
      }
      return copy;
    } catch { return null; }
  };
  const exactArray = (candidate: unknown): unknown[] | null => {
    try {
      if (!Array.isArray(candidate) || Object.getPrototypeOf(candidate) !== Array.prototype || Object.getOwnPropertySymbols(candidate).length) return null;
      const descriptors = Object.getOwnPropertyDescriptors(candidate);
      if (Object.keys(descriptors).length !== candidate.length + 1 || !Object.prototype.hasOwnProperty.call(descriptors, 'length')) return null;
      const copy: unknown[] = [];
      for (let index = 0; index < candidate.length; index += 1) {
        const descriptor = descriptors[index.toString()];
        if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set) return null;
        copy.push(descriptor.value);
      }
      return copy;
    } catch { return null; }
  };
  const root = plainDataObject(value);
  if (!root || typeof root.outcome !== 'string') return { diagnosticCodes: frozen([]), value };
  const codes: RegionSuggestionProviderNormalizationCode[] = [];
  if ((root.outcome === 'no-match' || root.outcome === 'ambiguous') && Object.prototype.hasOwnProperty.call(root, 'suggestions')) {
    const suggestions = exactArray(root.suggestions);
    if (suggestions && suggestions.length === 0) {
      const { suggestions: _discarded, ...withoutSuggestions } = root;
      codes.push('region-provider-empty-suggestions-removed');
      return frozen({ diagnosticCodes: frozen(codes), value: frozen(withoutSuggestions) });
    }
    return { diagnosticCodes: frozen(codes), value };
  }
  if (root.outcome !== 'suggestions' || !Object.prototype.hasOwnProperty.call(root, 'suggestions')) return { diagnosticCodes: frozen(codes), value };
  const suggestions = exactArray(root.suggestions);
  if (!suggestions || suggestions.length === 0 || suggestions.length > REGION_SUGGESTION_MAX_SUGGESTIONS) return { diagnosticCodes: frozen(codes), value };
  const normalized: unknown[] = [];
  let discardedRectangle = false;
  let nonRectangleInvalid = false;
  let normalizedLabel = false;
  for (const candidate of suggestions) {
    const suggestion = plainDataObject(candidate);
    const expectedKeys = ['label', 'confidenceBps', 'leftBp', 'topBp', 'rightBp', 'bottomBp'];
    if (!suggestion || Object.keys(suggestion).length !== expectedKeys.length || Object.keys(suggestion).some((key) => !expectedKeys.includes(key))) {
      nonRectangleInvalid = true;
      normalized.push(candidate);
      continue;
    }
    const numeric = [suggestion.leftBp, suggestion.topBp, suggestion.rightBp, suggestion.bottomBp];
    const validRectangle = numeric.every((item) => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 && item <= 10_000)
      && (suggestion.leftBp as number) < (suggestion.rightBp as number)
      && (suggestion.topBp as number) < (suggestion.bottomBp as number);
    if (!validRectangle) { discardedRectangle = true; continue; }
    const label = typeof suggestion.label === 'string'
      ? Array.from(suggestion.label.normalize('NFKC').trim()).slice(0, 64).join('')
      : suggestion.label;
    if (label !== suggestion.label) normalizedLabel = true;
    normalized.push({ ...suggestion, label });
  }
  // Do not erase malformed/unknown suggestion objects, and do not turn an
  // all-invalid provider result into an empty valid suggestion list.
  if (nonRectangleInvalid || normalized.length === 0 || (!discardedRectangle && !normalizedLabel)) return { diagnosticCodes: frozen(codes), value };
  if (normalizedLabel) codes.push('region-provider-label-normalized');
  if (discardedRectangle) codes.push('region-provider-invalid-rectangle-discarded');
  return frozen({ diagnosticCodes: frozen([...new Set(codes)]), value: frozen({ ...root, suggestions: frozen(normalized) }) });
}

function parseSuggestion(value: unknown): RegionSuggestion {
  const object = strictObject(value, ['label', 'confidenceBps', 'leftBp', 'topBp', 'rightBp', 'bottomBp']);
  const label = visibleText(object.label, 'label', 256);
  if (Array.from(label).length > 64) fail('label');
  const leftBp = integer(object.leftBp, 'leftBp', 0, 10_000), topBp = integer(object.topBp, 'topBp', 0, 10_000);
  const rightBp = integer(object.rightBp, 'rightBp', 0, 10_000), bottomBp = integer(object.bottomBp, 'bottomBp', 0, 10_000);
  if (leftBp >= rightBp || topBp >= bottomBp) fail('empty rectangle');
  return frozen({ label, confidenceBps: integer(object.confidenceBps, 'confidenceBps', 0, 10_000), leftBp, topBp, rightBp, bottomBp });
}

function unionCoverage(suggestions: readonly RegionSuggestion[]): number {
  const xs = [...new Set(suggestions.flatMap((item) => [item.leftBp, item.rightBp]))].sort((a, b) => a - b);
  let area = 0;
  for (let index = 0; index < xs.length - 1; index += 1) {
    const left = xs[index]!, right = xs[index + 1]!;
    const spans = suggestions.filter((item) => item.leftBp < right && item.rightBp > left).map((item) => [item.topBp, item.bottomBp] as const).sort((a, b) => a[0] - b[0]);
    let covered = 0, end = -1;
    for (const [top, bottom] of spans) { if (top > end) { covered += bottom - top; end = bottom; } else if (bottom > end) { covered += bottom - end; end = bottom; } }
    area += (right - left) * covered;
  }
  return area;
}

export function parseRegionSuggestionProviderDto(value: unknown): RegionSuggestionProviderDto {
  const raw = strictObject(value, ['outcome', 'suggestions'], ['outcome']);
  if (raw.outcome === 'suggestions') {
    if (!own(raw, 'suggestions')) fail('missing suggestions');
    const suggestions = strictArray(raw.suggestions, 'suggestions', REGION_SUGGESTION_MAX_SUGGESTIONS).map(parseSuggestion);
    if (suggestions.length === 0 || unionCoverage(suggestions) > REGION_SUGGESTION_MAX_COVERAGE_BP_SQUARED) fail('suggestion coverage');
    return frozen({ outcome: 'suggestions', suggestions: frozen(suggestions.slice()) });
  }
  if ((raw.outcome === 'no-match' || raw.outcome === 'ambiguous') && !own(raw, 'suggestions')) return frozen({ outcome: raw.outcome });
  return fail('outcome');
}

function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : fail('nonfinite canonical value');
  if (Array.isArray(value)) {
    const values = strictArray(value, 'canonical array', 1_000);
    return `[${values.map(canonical).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const object = strictObject(value, Object.keys(value as Plain));
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
  }
  return fail('canonical value');
}
async function sha256(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable');
  const bytes = new TextEncoder().encode(value);
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function fingerprintRegionSuggestionArtifactV1(value: unknown): Promise<string> { return sha256(canonical(value)); }

/** Snapshots and validates every caller-controlled field before its first await. */
export async function createRegionSuggestionArtifactV1(value: unknown): Promise<RegionSuggestionArtifactV1> {
  const input = strictObject(value, ['requestId', 'projectId', 'projectUpdatedAt', 'documentRefId', 'source', 'sourceDimensions', 'preview', 'queryDigest', 'model', 'providerFunctionCall', 'providerOutcome', 'createdAt']);
  const binding = parseBinding({
    requestId: input.requestId, projectId: input.projectId, projectUpdatedAt: input.projectUpdatedAt, documentRefId: input.documentRefId,
    source: input.source, sourceDimensions: input.sourceDimensions, preview: input.preview, queryDigest: input.queryDigest,
    planningProfile: REGION_SUGGESTION_PLANNING_PROFILE, model: input.model, providerFunctionCall: input.providerFunctionCall,
  });
  const outcome = parseRegionSuggestionProviderDto(input.providerOutcome);
  const createdAt = iso(input.createdAt, 'createdAt');
  const unsigned = frozen({ kind: 'region-suggestion-artifact' as const, version: REGION_SUGGESTION_ARTIFACT_VERSION, binding, outcome, createdAt });
  const artifactFingerprint = await fingerprintRegionSuggestionArtifactV1(unsigned);
  return frozenAsyncRecord({ ...unsigned, artifactFingerprint });
}

export async function verifyRegionSuggestionArtifactV1(value: unknown): Promise<RegionSuggestionArtifactV1> {
  const object = strictObject(value, ['kind', 'version', 'binding', 'outcome', 'createdAt', 'artifactFingerprint']);
  if (object.kind !== 'region-suggestion-artifact' || object.version !== REGION_SUGGESTION_ARTIFACT_VERSION) fail('artifact version');
  const binding = parseBinding(object.binding), outcome = parseRegionSuggestionProviderDto(object.outcome), createdAt = iso(object.createdAt, 'createdAt');
  const artifactFingerprint = digest(object.artifactFingerprint, 'artifactFingerprint');
  const unsigned = frozen({ kind: 'region-suggestion-artifact' as const, version: REGION_SUGGESTION_ARTIFACT_VERSION, binding, outcome, createdAt });
  if (artifactFingerprint !== await fingerprintRegionSuggestionArtifactV1(unsigned)) fail('artifact fingerprint');
  return frozenAsyncRecord({ ...unsigned, artifactFingerprint });
}

/** Returns false on malformed current state; a suggestion must bind exactly. */
export function regionSuggestionArtifactCorrelates(artifactValue: unknown, currentBindingValue: unknown): boolean {
  try {
    const artifact = strictObject(artifactValue, ['kind', 'version', 'binding', 'outcome', 'createdAt', 'artifactFingerprint']);
    if (artifact.kind !== 'region-suggestion-artifact' || artifact.version !== REGION_SUGGESTION_ARTIFACT_VERSION) return false;
    const binding = parseBinding(artifact.binding), current = parseBinding(currentBindingValue);
    return canonical(binding) === canonical(current);
  } catch { return false; }
}

export function isRegionSuggestionArtifactExpired(artifactValue: unknown, nowValue: unknown, maxAgeMs = 10 * 60 * 1000): boolean {
  try {
    const artifact = strictObject(artifactValue, ['kind', 'version', 'binding', 'outcome', 'createdAt', 'artifactFingerprint']);
    const createdAt = Date.parse(iso(artifact.createdAt, 'createdAt'));
    const now = Date.parse(iso(nowValue, 'now'));
    if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) fail('maxAgeMs');
    return now < createdAt || now - createdAt > maxAgeMs;
  } catch { return true; }
}

/**
 * This is intentionally a one-rectangle conversion only. It neither makes a
 * mask nor starts cleanup; callers still require their normal local review.
 */
export async function acceptRegionSuggestionAsLocalRegion(
  artifactValue: unknown,
  indexValue: unknown,
  currentBindingValue: unknown,
  newRegionIdValue: unknown,
  trustedNowValue: unknown,
  maxAgeMs: unknown,
): Promise<LocalRegionCleanupRect> {
  // Snapshot all non-artifact inputs before verification can yield.
  const currentBinding = parseBinding(currentBindingValue);
  const index = integer(indexValue, 'suggestion index', 0, REGION_SUGGESTION_MAX_SUGGESTIONS - 1);
  const newRegionId = id(newRegionIdValue, 'newRegionId');
  const trustedNow = iso(trustedNowValue, 'now');
  const maximumAge = integer(maxAgeMs, 'maxAgeMs', 0, Number.MAX_SAFE_INTEGER);
  const artifact = await verifyRegionSuggestionArtifactV1(artifactValue);
  if (Date.parse(trustedNow) < Date.parse(artifact.createdAt) || Date.parse(trustedNow) - Date.parse(artifact.createdAt) > maximumAge) fail('expired artifact');
  if (canonical(artifact.binding) !== canonical(currentBinding)) fail('current binding');
  const outcome = artifact.outcome;
  if (outcome.outcome !== 'suggestions' || index >= outcome.suggestions.length) fail('suggestion index');
  const suggestion = outcome.suggestions[index]!;
  return frozenAsyncRecord({ id: newRegionId, leftBp: suggestion.leftBp, topBp: suggestion.topBp, rightBp: suggestion.rightBp, bottomBp: suggestion.bottomBp });
}
