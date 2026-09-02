import { parseAiTreatmentPlanArtifact, type AiTreatmentPlanArtifact } from './aiTreatmentPlan';
import type { SourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';

/** Integrity/correlation handoff only: this is deliberately not an authorization signature. */
export const AI_TREATMENT_RUN_APPROVAL_KIND = 'gimpshop-external-ai-treatment-approval' as const;
export const AI_TREATMENT_RUN_APPROVAL_VERSION = 1 as const;
export const AI_TREATMENT_RUN_APPROVAL_MAX_BYTES = 2 * 1024 * 1024;
/** Matches the strict external runner's per-source input ceiling. */
export const AI_TREATMENT_RUN_APPROVAL_MAX_SOURCE_BYTES = 25 * 1024 * 1024;
/** Matches the runner's bounded canary screenshot/export evidence reads. */
export const AI_TREATMENT_RUN_APPROVAL_MAX_EVIDENCE_BYTES = 50 * 1024 * 1024;

export type AiTreatmentApprovalMediaType = 'image/png' | 'image/jpeg' | 'image/webp';
export interface AiTreatmentRunApprovalTarget { ordinal: number; mediaType: AiTreatmentApprovalMediaType; sourceWitness: SourceFileContentWitness; }
export interface AiTreatmentApprovalEvidenceWitness { relativePath: 'evidence/canary.png' | 'exports/canary.png'; byteLength: number; sha256: string; }
export interface AiTreatmentRunApprovalArtifact {
  artifactKind: typeof AI_TREATMENT_RUN_APPROVAL_KIND;
  version: typeof AI_TREATMENT_RUN_APPROVAL_VERSION;
  createdAt: string;
  planningMode: 'mock' | 'live';
  plan: AiTreatmentPlanArtifact;
  targets: AiTreatmentRunApprovalTarget[];
  canary: { targetOrdinal: 1; screenshot: AiTreatmentApprovalEvidenceWitness & { relativePath: 'evidence/canary.png' }; export: AiTreatmentApprovalEvidenceWitness & { relativePath: 'exports/canary.png' }; };
  approvalFingerprint: string;
}
export interface AiTreatmentRunApprovalInput { createdAt?: string; planningMode: 'mock' | 'live'; plan: AiTreatmentPlanArtifact; targets: readonly AiTreatmentRunApprovalTarget[]; canary: AiTreatmentRunApprovalArtifact['canary']; }
export interface AiTreatmentRunApprovalParseResult { artifact: AiTreatmentRunApprovalArtifact | null; errors: readonly string[]; }
type ApprovalUnsigned = Omit<AiTreatmentRunApprovalArtifact, 'approvalFingerprint'>;

const ROOT_KEYS = new Set(['artifactKind', 'version', 'createdAt', 'planningMode', 'plan', 'targets', 'canary', 'approvalFingerprint']);
const TARGET_KEYS = new Set(['ordinal', 'mediaType', 'sourceWitness']);
const TARGET_COMPARISON_KEYS = new Set(['mediaType', 'sourceWitness']);
const CANARY_KEYS = new Set(['targetOrdinal', 'screenshot', 'export']);
const WITNESS_KEYS = new Set(['kind', 'byteLength', 'lastModified', 'sha256']);
const EVIDENCE_KEYS = new Set(['relativePath', 'byteLength', 'sha256']);
const MEDIA_TYPES = new Set<AiTreatmentApprovalMediaType>(['image/png', 'image/jpeg', 'image/webp']);
const SHA256 = /^[a-f0-9]{64}$/;
// U+061C/LRM/RLM and embedding/isolate controls can visually reorder reviewed content.
const BIDI_OR_FORMAT = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const UNSAFE_WRAPPER_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const MAX_DEPTH = 64;
const MAX_NODES = 12_000;
const MAX_STRING_CHARS = AI_TREATMENT_RUN_APPROVAL_MAX_BYTES;
const INVALID = Symbol('invalid');
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Runtime brand: comparison is allowed only for an artifact produced by canonical parse/create in this module. */
const verifiedApprovals = new WeakMap<object, string>();
type SafeValue = null | boolean | number | string | SafeValue[] | { [key: string]: SafeValue };

function closedError(): AiTreatmentRunApprovalParseResult { return { artifact: null, errors: ['AI treatment approval is invalid.'] }; }
function sealVerified<T extends object>(artifact: T, fingerprintValue: string): T {
  const seen = new WeakSet<object>();
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) freeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  };
  freeze(artifact); verifiedApprovals.set(artifact, fingerprintValue); return artifact;
}
function isVerifiedApproval(artifact: object): boolean { return verifiedApprovals.get(artifact) === (artifact as { approvalFingerprint?: unknown }).approvalFingerprint; }
function isCanonicalUtcIso(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value); return !Number.isNaN(time) && new Date(time).toISOString() === value;
}
/**
 * Deliberately stricter than `isPlainRecord` in `@/lib/automation/guards`, and kept
 * local for that reason (IMP56 B1). The shared tier accepts a null prototype
 * (`Object.create(null)`, this codebase's opaque-DTO idiom); this one requires
 * `Object.prototype` **exactly**, so a null-prototype bag is rejected. That matches
 * the prototype rule `copySafe` already enforces one branch below
 * (`Object.getPrototypeOf(value) !== Object.prototype` ⇒ `INVALID`): an approval
 * artifact is a canonical JSON document, and one module cannot hold two answers to
 * "is this a record". Repointing this at the shared tier would split them.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
function exactKeys(value: Record<string, unknown>, expected: Set<string>): boolean {
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.size && keys.every((key) => typeof key === 'string' && expected.has(key) && (() => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key); return Boolean(descriptor?.enumerable && 'value' in descriptor);
  })());
}

/** Copies only ordinary JSON records/arrays. It inspects every own descriptor before reading it. */
function copySafe(value: unknown, allowPlanText: boolean, state = { nodes: 0, textBytes: 0, seen: new WeakSet<object>() }, depth = 0): SafeValue | typeof INVALID {
  if (++state.nodes > MAX_NODES || depth > MAX_DEPTH) return INVALID;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : INVALID;
  if (typeof value === 'string') {
    if (value.length > MAX_STRING_CHARS || (state.textBytes += utf8Bytes(value)) > AI_TREATMENT_RUN_APPROVAL_MAX_BYTES || BIDI_OR_FORMAT.test(value) || (!allowPlanText && UNSAFE_WRAPPER_TEXT.test(value))) return INVALID;
    return value;
  }
  if (!value || typeof value !== 'object' || state.seen.has(value)) return INVALID;
  state.seen.add(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return INVALID;
    const own = Reflect.ownKeys(value);
    if (own.length !== value.length + 1 || !own.includes('length')) return INVALID;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (!lengthDescriptor || lengthDescriptor.enumerable || !('value' in lengthDescriptor) || lengthDescriptor.value !== value.length) return INVALID;
    const copy: SafeValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const key = String(index); const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) return INVALID;
      const child = copySafe(descriptor.value, allowPlanText, state, depth + 1);
      if (child === INVALID) return INVALID;
      copy.push(child);
    }
    return copy;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return INVALID;
  const copy: { [key: string]: SafeValue } = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || key === 'toJSON' || UNSAFE_OBJECT_KEYS.has(key) || UNSAFE_WRAPPER_TEXT.test(key)) return INVALID;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return INVALID;
    const child = copySafe(descriptor.value, allowPlanText || key === 'plan', state, depth + 1);
    if (child === INVALID) return INVALID;
    copy[key] = child;
  }
  return copy;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}
function utf8Bytes(text: string): number { return new TextEncoder().encode(text).byteLength; }
function hex(bytes: Uint8Array): string { return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''); }
async function fingerprint(unsigned: ApprovalUnsigned): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 unavailable');
  return 'sha256:' + hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(unsigned)))));
}
function validWitness(value: unknown): value is SourceFileContentWitness {
  if (!isPlainRecord(value) || !exactKeys(value, WITNESS_KEYS)) return false;
  const candidate = value as Partial<SourceFileContentWitness>;
  const bytes = candidate.byteLength; const modified = candidate.lastModified;
  return candidate.kind === 'file-content-v2' && Number.isSafeInteger(bytes) && typeof bytes === 'number' && bytes > 0 && bytes <= AI_TREATMENT_RUN_APPROVAL_MAX_SOURCE_BYTES
    && Number.isSafeInteger(modified) && typeof modified === 'number' && modified >= 0 && typeof candidate.sha256 === 'string' && SHA256.test(candidate.sha256);
}
function validEvidence(value: unknown, path: AiTreatmentApprovalEvidenceWitness['relativePath']): value is AiTreatmentApprovalEvidenceWitness {
  if (!isPlainRecord(value) || !exactKeys(value, EVIDENCE_KEYS)) return false;
  const candidate = value as Partial<AiTreatmentApprovalEvidenceWitness>; const bytes = candidate.byteLength;
  return candidate.relativePath === path && Number.isSafeInteger(bytes) && typeof bytes === 'number' && bytes > 0 && bytes <= AI_TREATMENT_RUN_APPROVAL_MAX_EVIDENCE_BYTES && typeof candidate.sha256 === 'string' && SHA256.test(candidate.sha256);
}
function normalize(value: unknown): ApprovalUnsigned | null {
  const safe = copySafe(value, false);
  if (safe === INVALID || !isPlainRecord(safe) || !exactKeys(safe, ROOT_KEYS)) return null;
  if (safe.artifactKind !== AI_TREATMENT_RUN_APPROVAL_KIND || safe.version !== 1 || !isCanonicalUtcIso(safe.createdAt) || (safe.planningMode !== 'mock' && safe.planningMode !== 'live') || !Array.isArray(safe.targets) || safe.targets.length < 1 || safe.targets.length > 1000) return null;
  const parsedPlan = parseAiTreatmentPlanArtifact(JSON.stringify(safe.plan));
  // Timestamps bind review chronology only; they grant no authority and never expire an approval.
  if (!parsedPlan.artifact || safe.createdAt < parsedPlan.artifact.createdAt) return null;
  const targets: AiTreatmentRunApprovalTarget[] = [];
  for (let index = 0; index < safe.targets.length; index += 1) {
    const target = safe.targets[index];
    if (!isPlainRecord(target) || !exactKeys(target, TARGET_KEYS) || target.ordinal !== index + 1 || typeof target.mediaType !== 'string' || !MEDIA_TYPES.has(target.mediaType as AiTreatmentApprovalMediaType)) return null;
    const sourceWitness = target.sourceWitness;
    if (!validWitness(sourceWitness)) return null;
    targets.push({ ordinal: target.ordinal, mediaType: target.mediaType as AiTreatmentApprovalMediaType, sourceWitness: { ...sourceWitness as SourceFileContentWitness } });
  }
  if (!isPlainRecord(safe.canary) || !exactKeys(safe.canary, CANARY_KEYS) || safe.canary.targetOrdinal !== 1 || !validEvidence(safe.canary.screenshot, 'evidence/canary.png') || !validEvidence(safe.canary.export, 'exports/canary.png')) return null;
  return { artifactKind: AI_TREATMENT_RUN_APPROVAL_KIND, version: 1, createdAt: safe.createdAt, planningMode: safe.planningMode, plan: parsedPlan.artifact, targets, canary: { targetOrdinal: 1, screenshot: { relativePath: 'evidence/canary.png', byteLength: safe.canary.screenshot.byteLength, sha256: safe.canary.screenshot.sha256 }, export: { relativePath: 'exports/canary.png', byteLength: safe.canary.export.byteLength, sha256: safe.canary.export.sha256 } } };
}
async function parseObject(value: unknown): Promise<AiTreatmentRunApprovalParseResult> {
  try {
    const unsigned = normalize(value);
    if (!unsigned || !isPlainRecord(value) || !exactKeys(value, ROOT_KEYS) || typeof value.approvalFingerprint !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value.approvalFingerprint)) return closedError();
    const artifact: AiTreatmentRunApprovalArtifact = { ...unsigned, approvalFingerprint: await fingerprint(unsigned) };
    return artifact.approvalFingerprint === value.approvalFingerprint && utf8Bytes(canonicalJson(artifact)) <= AI_TREATMENT_RUN_APPROVAL_MAX_BYTES ? { artifact: sealVerified(artifact, artifact.approvalFingerprint), errors: [] } : closedError();
  } catch { return closedError(); }
}
export async function createAiTreatmentRunApproval(input: AiTreatmentRunApprovalInput): Promise<AiTreatmentRunApprovalArtifact> {
  try {
    const root = { artifactKind: AI_TREATMENT_RUN_APPROVAL_KIND, version: 1, createdAt: input.createdAt ?? new Date().toISOString(), planningMode: input.planningMode, plan: input.plan, targets: input.targets, canary: input.canary, approvalFingerprint: 'sha256:' + '0'.repeat(64) };
    const unsigned = normalize(root); if (!unsigned) throw new Error('AI treatment approval is invalid.');
    const artifact = { ...unsigned, approvalFingerprint: await fingerprint(unsigned) };
    if (utf8Bytes(canonicalJson(artifact)) > AI_TREATMENT_RUN_APPROVAL_MAX_BYTES) throw new Error('AI treatment approval is too large.');
    return sealVerified(artifact, artifact.approvalFingerprint);
  } catch { throw new Error('AI treatment approval is invalid.'); }
}
/** String imports are intentionally canonical-byte-only: whitespace, key-order changes, and duplicate-key JSON are rejected. */
export async function parseAiTreatmentRunApproval(value: unknown): Promise<AiTreatmentRunApprovalParseResult> {
  try {
    if (typeof value === 'string') {
      if (utf8Bytes(value) > AI_TREATMENT_RUN_APPROVAL_MAX_BYTES) return closedError();
      const parsed = await parseObject(JSON.parse(value));
      return parsed.artifact && value === canonicalJson(parsed.artifact) ? parsed : closedError();
    }
    return await parseObject(value);
  } catch { return closedError(); }
}
export async function serializeAiTreatmentRunApproval(artifact: AiTreatmentRunApprovalArtifact): Promise<string> {
  const parsed = await parseAiTreatmentRunApproval(artifact); if (!parsed.artifact) throw new Error('AI treatment approval is invalid.'); return canonicalJson(parsed.artifact);
}
export function aiTreatmentRunApprovalTargetsMatch(artifact: AiTreatmentRunApprovalArtifact, actual: readonly Pick<AiTreatmentRunApprovalTarget, 'mediaType' | 'sourceWitness'>[]): boolean {
  try {
    if (!isVerifiedApproval(artifact)) return false;
    const parsed = normalize(artifact); const safeActual = copySafe(actual, false);
    if (!parsed || safeActual === INVALID || !Array.isArray(safeActual) || parsed.targets.length !== safeActual.length) return false;
    return parsed.targets.every((target, index) => { const candidate = safeActual[index]; return isPlainRecord(candidate) && exactKeys(candidate, TARGET_COMPARISON_KEYS) && candidate.mediaType === target.mediaType && validWitness(candidate.sourceWitness) && candidate.sourceWitness.byteLength === target.sourceWitness.byteLength && candidate.sourceWitness.lastModified === target.sourceWitness.lastModified && candidate.sourceWitness.sha256 === target.sourceWitness.sha256; });
  } catch { return false; }
}
export function aiTreatmentRunApprovalCanaryMatches(artifact: AiTreatmentRunApprovalArtifact, canary: AiTreatmentRunApprovalArtifact['canary']): boolean {
  try {
    if (!isVerifiedApproval(artifact)) return false;
    const parsed = normalize(artifact); const safe = copySafe(canary, false);
    return Boolean(parsed && isPlainRecord(safe) && exactKeys(safe, CANARY_KEYS) && safe.targetOrdinal === 1 && validEvidence(safe.screenshot, 'evidence/canary.png') && validEvidence(safe.export, 'exports/canary.png') && parsed.canary.screenshot.byteLength === safe.screenshot.byteLength && parsed.canary.screenshot.sha256 === safe.screenshot.sha256 && parsed.canary.export.byteLength === safe.export.byteLength && parsed.canary.export.sha256 === safe.export.sha256);
  } catch { return false; }
}
