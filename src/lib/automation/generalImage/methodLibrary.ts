import { isIssuedMethodSampleProof, parseStoredMethodSampleProof, verifyMethodSampleProof, type MethodProofContext, type MethodSampleProof } from './methodSampleProof';
import { OPTIONAL_METHOD_ROW_KEYS, lookHasUnreadableVersion, readUnavailableMethodRow, verifyUnavailableMethodRow, type GeneralImageUnavailableMethod, type GeneralImageUnavailableMethodRow } from './methodUnavailable';
import { isRecord } from '@/lib/guards';
import { AutomationCoreValidationError, canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET } from './methodJsonBudgets';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord, type ExactDataRecord } from '@/lib/automation/core/exactData';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import { publishLibraryChange } from '@/lib/library/libraryNotifications';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryProject } from '@/lib/library/types';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageMethodEvidence, type GeneralImageSelectedMethodEvidence, type GeneralImageSelectedMethodLearning } from './methodTypes';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { GENERAL_IMAGE_METHOD_LEARNING_LIMITS, parseGeneralImageMethodLearningObservations, retainGeneralImageMethodLearningObservation, type GeneralImageMethodLearningObservation } from './methodLearning';
import { methodLibraryBaseBytes, readMethodLibrarySidecar, type GeneralImageMethodLearningSidecar } from './methodLibrarySidecar';
import { isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodRegionPreparationSummary, parseStoredGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodPreparedReferenceCapability, matchesGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { matchesGeneralImageMethodSupportSetSummary, parseGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import { isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification, parseGeneralImageMethodQualification, parseStoredGeneralImageMethodQualification } from './methodQualification';
import { verifyMethodCapabilityBindingDigests } from './methodRecipeProtocol';
import { MAX_METHOD_CAPABILITIES, type GeneralImageMethodCapabilityBinding } from './methodRecipeTypes';
import type { SavedCapability } from './capability/capabilityProof';
import type {
  CapabilityMaskBox,
  CapabilityMaskBoxTargetMode,
  CapabilityMaskThresholds,
} from './capability/capabilityScoring';

export type { GeneralImageMethodEvidence } from './methodTypes';
export interface GeneralImageMethodFence { readonly incarnation: string; readonly epoch: string }
type LibraryFailure = 'stale' | 'invalid' | 'project-missing' | 'quota' | 'corrupt' | 'unavailable';
export interface GeneralImageReadOnlyMethodHistory { readonly version: GeneralImageMethodVersion; readonly evidence: GeneralImageMethodEvidence; readonly reason: 'requires-prepared-reference-support' | 'requires-support-set-support' }
/** Lightweight box/measure/verdict expected answer stored without duplicating image blobs. */
export type StoredCapabilityExpectedAnswer =
  | Readonly<{
      readonly kind: 'mask';
      readonly expectEmpty?: boolean;
      readonly mustCoverBoxes?: readonly CapabilityMaskBox[];
      readonly mustStayClearBoxes?: readonly CapabilityMaskBox[];
    }>
  | Readonly<{
      readonly kind: 'measure';
      readonly expectedMin: readonly number[];
      readonly expectedMax: readonly number[];
    }>
  | Readonly<{
      readonly kind: 'verdict';
      readonly pass: boolean;
      readonly allowedReasonCodes?: readonly number[];
    }>;
export interface StoredCapabilityVerificationBinding {
  readonly documentRefId: string;
  readonly expected: StoredCapabilityExpectedAnswer;
}
export interface StoredCapabilityVerificationTask {
  readonly kind: 'mask' | 'measure' | 'verdict';
  readonly capabilityId?: string;
  readonly name?: string;
  readonly sentence?: string;
  readonly maskKind?: 'exclusion-mask' | 'subject-mask';
  readonly regionBound?: GeneralImageMethodCapabilityBinding['regionBound'];
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  readonly maskMustStayNearCover?: boolean;
  readonly negativesMustBeEmpty?: boolean;
  readonly measurementSpec?: GeneralImageMethodCapabilityBinding['measurementSpec'];
  readonly thresholdPolicyName?: string | null;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
}
export interface StoredCapabilityVerificationBundle {
  readonly task: StoredCapabilityVerificationTask;
  readonly sampleBindings: readonly StoredCapabilityVerificationBinding[];
  readonly heldOutBindings: readonly StoredCapabilityVerificationBinding[];
}
export interface GeneralImageRecipeMethodMeta {
  readonly methodId: string;
  readonly contentDigest: string;
  readonly sourceProjectName?: string;
  readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
  /** Non-digest local save timestamp (ms since Unix epoch). */
  readonly savedAt?: number;
  /** Non-digest per-capability last-change timestamps (ms since Unix epoch). */
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
}
export interface GeneralImageRecipeSaveOptions {
  readonly sourceProjectName?: string;
  readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
  readonly savedAt?: number;
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
  /** Operational pruning guard (not persisted): version content digests still needed by a staged job or kept photo's Undo. */
  readonly protectedContentDigests?: readonly string[];
}
/**
 * `unreadableMethodIds`: looks with a stored row that failed its checks. The row is left out of every list here and
 * stays in storage as it was. Only that look refuses a new version; the others save as usual.
 */
export type GeneralImageMethodList = Readonly<{ status: 'ready'; unreadableMethodIds?: readonly string[]; unavailableMethods?: readonly GeneralImageUnavailableMethod[]; readOnlyHistory?: readonly GeneralImageReadOnlyMethodHistory[]; learning: readonly GeneralImageProjectMethodLearning[]; selectedLearning: readonly GeneralImageSelectedMethodLearning[]; methods: readonly GeneralImageMethodVersion[]; evidence: readonly Readonly<{ methodId: string; contentDigest: string; summary: GeneralImageMethodEvidence }>[]; recipeMeta?: readonly GeneralImageRecipeMethodMeta[]; selectedEvidence: readonly GeneralImageSelectedMethodEvidence[]; fence: GeneralImageMethodFence }> | Readonly<{ status: 'unavailable' | 'project-missing' | 'corrupt' }>;
export type GeneralImageMethodSave = Readonly<{ status: 'saved' | 'existing' | LibraryFailure }>;
export type GeneralImageMethodDelete = Readonly<{ status: 'deleted' | 'missing' | 'invalid' | 'stale' | 'project-missing' | 'unavailable' }>;
declare const learningRecordBrand: unique symbol;
/** Issued by a checked list read; an index mutation is bound to this exact saved-version snapshot. */
export interface GeneralImageProjectMethodLearning extends GeneralImageSelectedMethodLearning {
  readonly [learningRecordBrand]: true;
  readonly warning: 'invalid-observations' | null;
  readonly qualified: boolean;
}
export type GeneralImageMethodLearningWrite = Readonly<{ status: 'appended' | 'removed' | 'full' | 'missing' | 'unqualified' | LibraryFailure }>;
interface IssuedLearningSnapshot {
  readonly projectId: string; readonly fence: GeneralImageMethodFence; readonly baseBytes: string; readonly signature: string | null;
}
const unavailableSnapshots = new WeakMap<object, readonly GeneralImageUnavailableMethodRow[]>();
/** Storage key to look, for the rows a list found unreadable. */
const unreadableSnapshots = new WeakMap<object, ReadonlyMap<string, string>>();
const issuedLearning = new WeakMap<object, IssuedLearningSnapshot>();
interface ParsedMethodRow {
  readonly version: GeneralImageMethodVersion; readonly evidence: GeneralImageMethodEvidence; readonly evidenceDigest: string | null;
  readonly sourceProjectName?: string; readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[]; readonly provedWithLearnedMarks?: true;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
  readonly savedAt?: number;
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
  readonly record: ExactDataRecord; readonly baseBytes: string; readonly learning: GeneralImageMethodLearningSidecar;
}
const MAX_MARK_LEARNING_IDS = 256;
const MAX_PROTECTED_CONTENT_DIGESTS = 64;
const CAPABILITY_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/;
const CAPABILITY_PROOF_EVIDENCE_BUDGET = { maxDepth: 12, maxNodes: 110_000, maxStringCodeUnits: 900_000, maxUtf8Bytes: 1_200_000 };
const CAPABILITY_BUNDLE_JSON_BUDGET = { maxDepth: 10, maxNodes: 8_000, maxStringCodeUnits: 64_000, maxUtf8Bytes: 96_000 };
const validDocumentRefId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value);
const validTimestamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
function parseCapabilityUpdatedAt(value: unknown): Readonly<Record<string, number>> | null {
  if (!isRecord(value) || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length < 1 || keys.length > MAX_METHOD_CAPABILITIES || Object.getOwnPropertySymbols(value).length > 0) return null;
  const record = readExactDataRecord(value, { required: keys });
  if (!record) return null;
  const out: Record<string, number> = {};
  for (const capId of keys) {
    if (!CAPABILITY_ID_PATTERN.test(capId) || !validTimestamp(record[capId])) return null;
    out[capId] = record[capId];
  }
  return Object.freeze(out);
}
function parseProtectedContentDigests(value: unknown): readonly string[] | null {
  const arr = readDenseDataArray(value, MAX_PROTECTED_CONTENT_DIGESTS);
  if (!arr || arr.some(entry => !digest(entry))) return null;
  return Object.freeze([...(arr as string[])]);
}
function parseMarkLearningDocumentIds(value: unknown): readonly string[] | null {
  const arr = readDenseDataArray(value, MAX_MARK_LEARNING_IDS);
  if (!arr?.length || arr.some(entry => !validDocumentRefId(entry))) return null;
  const ids = arr as string[];
  return new Set(ids).size === ids.length ? ids : null;
}
function parseStoredCapabilityBox(value: unknown): CapabilityMaskBox | null {
  const rec = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!rec
    || typeof rec.x !== 'number' || !Number.isSafeInteger(rec.x) || rec.x < 0 || rec.x > 16384
    || typeof rec.y !== 'number' || !Number.isSafeInteger(rec.y) || rec.y < 0 || rec.y > 16384
    || typeof rec.width !== 'number' || !Number.isSafeInteger(rec.width) || rec.width < 1 || rec.width > 16384
    || typeof rec.height !== 'number' || !Number.isSafeInteger(rec.height) || rec.height < 1 || rec.height > 16384) {
    return null;
  }
  return Object.freeze({ x: rec.x, y: rec.y, width: rec.width, height: rec.height });
}
function parseStoredCapabilityExpected(value: unknown, kind: 'mask' | 'measure' | 'verdict'): StoredCapabilityExpectedAnswer | null {
  if (kind === 'mask') {
    const rec = readExactDataRecord(value, { required: ['kind'], optional: ['expectEmpty', 'mustCoverBoxes', 'mustStayClearBoxes'] });
    if (!rec || rec.kind !== 'mask') return null;
    if (rec.expectEmpty !== undefined && typeof rec.expectEmpty !== 'boolean') return null;
    const parseBoxes = (raw: unknown): readonly CapabilityMaskBox[] | null => {
      const list = readDenseDataArray(raw, 64);
      if (!list) return null;
      const out: CapabilityMaskBox[] = [];
      for (const item of list) {
        const box = parseStoredCapabilityBox(item);
        if (!box) return null;
        out.push(box);
      }
      return Object.freeze(out);
    };
    const mustCoverBoxes = rec.mustCoverBoxes === undefined ? undefined : parseBoxes(rec.mustCoverBoxes);
    const mustStayClearBoxes = rec.mustStayClearBoxes === undefined ? undefined : parseBoxes(rec.mustStayClearBoxes);
    if (mustCoverBoxes === null || mustStayClearBoxes === null) return null;
    return Object.freeze({
      kind: 'mask',
      ...(rec.expectEmpty !== undefined ? { expectEmpty: rec.expectEmpty } : {}),
      ...(mustCoverBoxes !== undefined ? { mustCoverBoxes } : {}),
      ...(mustStayClearBoxes !== undefined ? { mustStayClearBoxes } : {}),
    });
  }
  if (kind === 'measure') {
    const rec = readExactDataRecord(value, { required: ['kind', 'expectedMin', 'expectedMax'] });
    if (!rec || rec.kind !== 'measure') return null;
    const expectedMin = readDenseDataArray(rec.expectedMin, 16);
    const expectedMax = readDenseDataArray(rec.expectedMax, 16);
    if (!expectedMin?.length || !expectedMax || expectedMin.length !== expectedMax.length) return null;
    for (let i = 0; i < expectedMin.length; i++) {
      const lo = expectedMin[i];
      const hi = expectedMax[i];
      if (typeof lo !== 'number' || !Number.isFinite(lo) || typeof hi !== 'number' || !Number.isFinite(hi) || lo > hi) return null;
    }
    return Object.freeze({
      kind: 'measure',
      expectedMin: Object.freeze([...(expectedMin as number[])]),
      expectedMax: Object.freeze([...(expectedMax as number[])]),
    });
  }
  const rec = readExactDataRecord(value, { required: ['kind', 'pass'], optional: ['allowedReasonCodes'] });
  if (!rec || rec.kind !== 'verdict' || typeof rec.pass !== 'boolean') return null;
  let allowedReasonCodes: readonly number[] | undefined;
  if (rec.allowedReasonCodes !== undefined) {
    const raw = readDenseDataArray(rec.allowedReasonCodes, 16);
    if (!raw?.length || raw.some(c => typeof c !== 'number' || !Number.isSafeInteger(c) || c < 0 || c > 15)) return null;
    allowedReasonCodes = Object.freeze([...(raw as number[])]);
  }
  return Object.freeze({
    kind: 'verdict',
    pass: rec.pass,
    ...(allowedReasonCodes !== undefined ? { allowedReasonCodes } : {}),
  });
}
function parseCapabilityVerificationBundles(
  value: unknown,
): Readonly<Record<string, StoredCapabilityVerificationBundle>> | null {
  try { canonicalStableJson(value, CAPABILITY_BUNDLE_JSON_BUDGET); } catch { return null; }
  if (!isRecord(value) || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length < 1 || keys.length > MAX_METHOD_CAPABILITIES || Object.getOwnPropertySymbols(value).length > 0) return null;
  const record = readExactDataRecord(value, { required: keys });
  if (!record) return null;
  const out: Record<string, StoredCapabilityVerificationBundle> = {};
  for (const capId of keys) {
    if (!CAPABILITY_ID_PATTERN.test(capId)) return null;
    const bundle = readExactDataRecord(record[capId], { required: ['task', 'sampleBindings', 'heldOutBindings'] });
    if (!bundle) return null;
    const task = readExactDataRecord(bundle.task, {
      required: ['kind'],
      optional: ['capabilityId', 'name', 'sentence', 'maskKind', 'regionBound', 'boxTargetMode', 'maskMustStayNearCover', 'negativesMustBeEmpty', 'measurementSpec', 'thresholdPolicyName', 'maskThresholds'],
    });
    if (!task || (task.kind !== 'mask' && task.kind !== 'measure' && task.kind !== 'verdict')) return null;
    const taskKind = task.kind;
    const parseBindings = (raw: unknown): readonly StoredCapabilityVerificationBinding[] | null => {
      const list = readDenseDataArray(raw, 256);
      if (!list?.length) return null;
      const entries: StoredCapabilityVerificationBinding[] = [];
      const seen = new Set<string>();
      for (const item of list) {
        const entry = readExactDataRecord(item, { required: ['documentRefId', 'expected'] });
        if (!entry || !validDocumentRefId(entry.documentRefId) || seen.has(entry.documentRefId)) return null;
        const expected = parseStoredCapabilityExpected(entry.expected, taskKind);
        if (!expected) return null;
        seen.add(entry.documentRefId);
        entries.push(Object.freeze({ documentRefId: entry.documentRefId, expected }));
      }
      return Object.freeze(entries);
    };
    const sampleBindings = parseBindings(bundle.sampleBindings);
    const heldOutBindings = parseBindings(bundle.heldOutBindings);
    if (!sampleBindings || !heldOutBindings) return null;
    const sampleIds = new Set(sampleBindings.map(b => b.documentRefId));
    if (heldOutBindings.some(b => sampleIds.has(b.documentRefId))) return null;
    out[capId] = Object.freeze({
      task: Object.freeze(JSON.parse(canonicalStableJson(task, CAPABILITY_BUNDLE_JSON_BUDGET)) as StoredCapabilityVerificationTask),
      sampleBindings,
      heldOutBindings,
    });
  }
  return Object.freeze(out);
}
function parseRawCapabilityProofsMap(value: unknown): Readonly<Record<string, SavedCapability>> | null {
  if (!isRecord(value) || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length < 1 || keys.length > MAX_METHOD_CAPABILITIES || Object.getOwnPropertySymbols(value).length > 0) return null;
  const record = readExactDataRecord(value, { required: keys });
  if (!record) return null;
  try { canonicalStableJson(record, CAPABILITY_PROOF_EVIDENCE_BUDGET); } catch { return null; }
  const out: Record<string, SavedCapability> = {};
  for (const capId of keys) {
    if (!CAPABILITY_ID_PATTERN.test(capId)) return null;
    out[capId] = JSON.parse(canonicalStableJson(record[capId], CAPABILITY_PROOF_EVIDENCE_BUDGET)) as SavedCapability;
  }
  return Object.freeze(out);
}
async function verifyVersionCapabilityProofs(
  version: GeneralImageMethodVersion,
  capabilityProofs: Readonly<Record<string, SavedCapability>> | undefined,
  bundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>,
): Promise<boolean> {
  const bindings = version.definition.schema === 'general-image-method-v6'
    ? (version.definition.artifact.capabilities ?? [])
    : [];
  if (bindings.length === 0) {
    return capabilityProofs === undefined && bundles === undefined;
  }
  if (!capabilityProofs) return false;
  const proofKeys = Object.keys(capabilityProofs);
  if (proofKeys.length !== bindings.length) return false;
  if (bundles !== undefined) {
    const bundleKeys = Object.keys(bundles);
    if (bundleKeys.some(k => !bindings.some(b => b.capabilityId === k))) return false;
  }
  const { parseSavedCapability } = await import('./capability/capabilityProof');
  for (const binding of bindings) {
    if (!await verifyMethodCapabilityBindingDigests(binding)) return false;
    const rawSaved = Object.hasOwn(capabilityProofs, binding.capabilityId) ? capabilityProofs[binding.capabilityId] : undefined;
    const saved = rawSaved ? parseSavedCapability(rawSaved) : null;
    if (!saved || saved.proof.status !== 'proven') return false;
    if (saved.source !== binding.source
      || saved.setReducerSource !== binding.setReducerSource
      || saved.sourceDigest !== binding.sourceDigest
      || saved.proof.sourceDigest !== binding.sourceDigest
      || saved.proof.proofDigest !== binding.proofDigest
      || saved.proof.runtimeDigest !== binding.runtimeDigest
      || saved.proof.stdRevision !== binding.stdRevision
      || saved.proof.stage !== binding.stage
      || saved.proof.inputKind !== binding.inputKind
      || saved.proof.outputKind !== binding.outputKind) {
      return false;
    }
    if (canonicalStableJson(saved.proof.limits, EVIDENCE_CANONICAL_BUDGET) !== canonicalStableJson(binding.limits, EVIDENCE_CANONICAL_BUDGET)) {
      return false;
    }
    if (canonicalStableJson(saved.proof.regionBound ?? null, EVIDENCE_CANONICAL_BUDGET) !== canonicalStableJson(binding.regionBound ?? null, EVIDENCE_CANONICAL_BUDGET)) {
      return false;
    }
    if (canonicalStableJson(saved.proof.measurementSpec ?? null, EVIDENCE_CANONICAL_BUDGET) !== canonicalStableJson(binding.measurementSpec ?? null, EVIDENCE_CANONICAL_BUDGET)) {
      return false;
    }
  }
  return true;
}
const validSourceProjectName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && value.trim() === value;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// The host's project selection binds intent; this registry only verifies that the prior-trial token came from a checked local record.
const issuedEvidence = new WeakMap<object, string>();
const EVIDENCE_CANONICAL_BUDGET = { maxDepth: 12, maxNodes: 5000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 };
const evidenceIdentity = (item: GeneralImageSelectedMethodEvidence) => canonicalStableJson({ methodId: item.methodId, contentDigest: item.contentDigest,
  sourceDigest: item.sourceDigest, serviceContextDigest: item.serviceContextDigest ?? null, qualification: item.qualification ?? null, ...(item.preparation ? { preparation: item.preparation } : {}) }, EVIDENCE_CANONICAL_BUDGET);
export function verifyProjectMethodEvidence(items: readonly GeneralImageSelectedMethodEvidence[]): boolean {
  try {
    return Array.isArray(items) && items.every(item => {
      if (typeof item !== 'object' || item === null) return false;
      const issued = issuedEvidence.get(item);
      return issued !== undefined && issued === evidenceIdentity(item)
        && (item.qualification === undefined || isIssuedGeneralImageMethodQualification(item.qualification))
        && (item.preparation === undefined || parseStoredGeneralImageMethodRegionPreparationSummary(item.preparation) !== null);
    });
  } catch { return false; }
}
const evidenceDigest = (version: Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'>, evidence: GeneralImageMethodEvidence) => evidence.sampleProof !== undefined
  ? evidence.capabilityProofs !== undefined
    ? sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sampleProof, evidence.capabilityProofs], CAPABILITY_PROOF_EVIDENCE_BUDGET), { domain: 'general-image-method-evidence-v6' })
    : sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sampleProof], EVIDENCE_CANONICAL_BUDGET), { domain: 'general-image-method-evidence-v5' })
  : evidence.preparation !== undefined
  ? sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null,
    evidence.serviceContextDigest ?? null, evidence.qualification ?? null, evidence.preparation], EVIDENCE_CANONICAL_BUDGET), { domain: 'general-image-method-evidence-v4' })
  : evidence.qualification !== undefined
  ? sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null,
    evidence.serviceContextDigest ?? null, evidence.qualification], EVIDENCE_CANONICAL_BUDGET), { domain: 'general-image-method-evidence-v3' })
  : evidence.serviceContextDigest === undefined
    ? sha256Text(JSON.stringify([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null]), { domain: 'general-image-method-evidence-v1' })
    : sha256Text(JSON.stringify([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null, evidence.serviceContextDigest]), { domain: 'general-image-method-evidence-v2' });
const key = (projectId: string, methodId: string, contentDigest: string) => JSON.stringify(['image-method', projectId, methodId, contentDigest]);
const fenceKey = (projectId: string) => JSON.stringify(['image-method-fence', projectId]);
const epochOf = (rows: readonly unknown[], projectId: string): string | null => {
  const matches = rows.filter(row => readExactDataRecord(row, { required: ['id', 'epoch'] })?.id === fenceKey(projectId));
  if (matches.length !== 1) return null;
  const row = readExactDataRecord(matches[0], { required: ['id', 'epoch'] });
  return row && validId(row.epoch) ? row.epoch : null;
};
const methodRows = (rows: readonly unknown[], projectId: string) => rows.filter(row => readExactDataRecord(row, { required: ['id', 'epoch'] })?.id !== fenceKey(projectId));

// Qualification retains its original example; sourceDigest may describe a later accepted reuse.
function parseEvidence(value: unknown, storageOnly = false, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodEvidence | null {
  const record = readExactDataRecord(value, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification', 'preparation', 'sampleProof', 'capabilityProofs'] });
  if (record?.sampleProof !== undefined) {
    const sampleProof = parseStoredMethodSampleProof(record.sampleProof);
    const capabilityProofs = record.capabilityProofs === undefined ? undefined : parseRawCapabilityProofsMap(record.capabilityProofs);
    const expectedKeyCount = record.capabilityProofs === undefined ? 3 : 4;
    if (!sampleProof || capabilityProofs === null || record.basis !== 'human' || record.requirementCount !== sampleProof.trials.length || Object.keys(record).length !== expectedKeyCount) {
      return null;
    }
    return {
      basis: 'human',
      requirementCount: sampleProof.trials.length,
      sampleProof,
      ...(capabilityProofs !== undefined ? { capabilityProofs } : {}),
    };
  }
  if (record?.capabilityProofs !== undefined) return null;
  const qualification = record?.qualification === undefined ? undefined : (storageOnly ? parseStoredGeneralImageMethodQualification(record.qualification) : parseGeneralImageMethodQualification(record.qualification, preparedReferenceCapability, supportSetCapability));
  const preparation = record?.preparation === undefined ? undefined : (storageOnly ? parseStoredGeneralImageMethodRegionPreparationSummary(record.preparation) : parseGeneralImageMethodRegionPreparationSummary(record.preparation, preparedReferenceCapability, supportSetCapability));
  if (!record || qualification === null || preparation === null ||
    preparation && preparation.sourceDigest !== record.sourceDigest || (record.basis !== 'model' && record.basis !== 'human')
    || typeof record.requirementCount !== 'number' || !Number.isSafeInteger(record.requirementCount) || record.requirementCount < 1 || record.requirementCount > 6
    || !(record.sourceDigest === undefined || digest(record.sourceDigest))
    || !(record.serviceContextDigest === undefined || digest(record.serviceContextDigest) && digest(record.sourceDigest))
    || qualification && (!digest(record.sourceDigest) || qualification.serviceContextDigest !== (record.serviceContextDigest ?? null)
      || record.basis === 'human' && qualification.basis !== 'human')) return null;
  return { basis: record.basis, requirementCount: record.requirementCount,
    ...(typeof record.sourceDigest === 'string' ? { sourceDigest: record.sourceDigest } : {}),
    ...(typeof record.serviceContextDigest === 'string' ? { serviceContextDigest: record.serviceContextDigest } : {}),
    ...(qualification ? { qualification } : {}), ...(preparation ? { preparation } : {}) };
}
function matchesEvidencePreparation(version: GeneralImageMethodVersion, preparation: GeneralImageMethodRegionPreparationSummary | undefined, sourceDigest: string | undefined): boolean {
  const recipe = version.definition.regionPreparation;
  if (version.definition.schema === 'general-image-method-v5') return !!preparation && preparation.proofRevision === 'sam-support-set-v1'
    && preparation.methodContentDigest === version.contentDigest && preparation.sourceDigest === sourceDigest && preparation.sourceSha256 === sourceDigest
    && matchesGeneralImageMethodSupportSetSummary(version.definition, preparation);
  if (preparation?.proofRevision === 'sam-support-set-v1' || recipe?.kind === 'sam-support-set') return false;
  if (!recipe) return preparation === undefined;
  const referencePrepared = preparation?.proofRevision === 'sam-source-reference-v1';
  if ((version.definition.schema === 'general-image-method-v4') !== referencePrepared) return false;
  if (referencePrepared && preparation.referenceWitness.slotName !== version.definition.referenceSlots[0]?.name) return false;
  const minimum = recipe.target === 'outside' ? 2 : 1;
  const maximum = minimum + (recipe.matches === 'all-complete' ? 1 : 0);
  const operations = preparation?.proofRevision ? preparation.logicalOperations : preparation?.completedOperations;
  return !!preparation && preparation.methodContentDigest === version.contentDigest && preparation.sourceDigest === sourceDigest && preparation.sourceSha256 === sourceDigest
    && preparation.model.modelId === recipe.model.modelId && preparation.model.checkpointSha256 === recipe.model.checkpointSha256
    && preparation.model.executionRevision === recipe.model.executionRevision && operations !== undefined && operations >= minimum && operations <= maximum;
}
function validPreparationEvidence(version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence): boolean {
  if (version.definition.schema === 'general-image-method-v4') {
    const current = evidence.preparation; const qualified = evidence.qualification?.preparation;
    if (current?.proofRevision !== 'sam-source-reference-v1' || qualified?.proofRevision !== 'sam-source-reference-v1'
      || current.referenceWitnessDigest !== qualified.referenceWitnessDigest
      || canonicalStableJson(current.referenceWitness, EVIDENCE_CANONICAL_BUDGET) !== canonicalStableJson(qualified.referenceWitness, EVIDENCE_CANONICAL_BUDGET)) return false;
  }
  return matchesEvidencePreparation(version, evidence.preparation, evidence.sourceDigest)
    && matchesEvidencePreparation(version, evidence.qualification?.preparation, evidence.qualification?.sourceDigest);
}
function parseRow(value: unknown, projectId: string): ParsedMethodRow | null {
  const row = readExactDataRecord(value, { required: ['id', 'projectId', 'version', 'evidence'], optional: OPTIONAL_METHOD_ROW_KEYS });
  const version = row ? parseStoredGeneralImageMethodVersion(row.version) : null;
  const evidence = row ? parseEvidence(row.evidence, true) : null;
  const markLearningDocumentIds = row?.markLearningDocumentIds === undefined ? undefined : parseMarkLearningDocumentIds(row.markLearningDocumentIds);
  const provedWithLearnedMarks = row?.provedWithLearnedMarks === true ? true as const : undefined;
  const capabilityVerificationBundles = row?.capabilityVerificationBundles === undefined
    ? undefined
    : parseCapabilityVerificationBundles(row.capabilityVerificationBundles);
  const savedAt = row?.savedAt === undefined ? undefined : (validTimestamp(row.savedAt) ? row.savedAt : null);
  const capabilityUpdatedAt = row?.capabilityUpdatedAt === undefined
    ? undefined
    : parseCapabilityUpdatedAt(row.capabilityUpdatedAt);
  const validRecipeMeta = row !== null
    && (row.sourceProjectName === undefined || validSourceProjectName(row.sourceProjectName))
    && (row.samplePreviewDataUrl === undefined || isBoundedLocalLibraryThumbnail(row.samplePreviewDataUrl))
    && (row.markLearningDocumentIds === undefined || markLearningDocumentIds !== null)
    && (row.provedWithLearnedMarks === undefined || row.provedWithLearnedMarks === true)
    && (row.capabilityVerificationBundles === undefined || capabilityVerificationBundles !== null)
    && (row.savedAt === undefined || savedAt !== null)
    && (row.capabilityUpdatedAt === undefined || capabilityUpdatedAt !== null);
  return row && validRecipeMeta && row.projectId === projectId && version && evidence && (evidence.sampleProof ? version.definition.schema === 'general-image-method-v6' && evidence.sampleProof.methodContentDigest === version.contentDigest && digest(row.evidenceDigest) : row.sourceProjectName === undefined && row.samplePreviewDataUrl === undefined && row.markLearningDocumentIds === undefined && row.provedWithLearnedMarks === undefined && row.capabilityVerificationBundles === undefined && row.savedAt === undefined && row.capabilityUpdatedAt === undefined && validPreparationEvidence(version, evidence)) && (version.definition.artifact.kind === 'image-service' || evidence.serviceContextDigest === undefined)
    && (!evidence.qualification || evidence.qualification.methodContentDigest === version.contentDigest
      && (version.definition.artifact.kind !== 'image-service' || evidence.serviceContextDigest !== undefined)) && (row.evidenceDigest === undefined || digest(row.evidenceDigest)) && (!evidence.sourceDigest || digest(row.evidenceDigest)) && row.id === key(projectId, version.methodId, version.contentDigest) ? { version, evidence, evidenceDigest: typeof row.evidenceDigest === 'string' ? row.evidenceDigest : null,
      ...(typeof row.sourceProjectName === 'string' ? { sourceProjectName: row.sourceProjectName } : {}),
      ...(typeof row.samplePreviewDataUrl === 'string' ? { samplePreviewDataUrl: row.samplePreviewDataUrl } : {}),
      ...(markLearningDocumentIds ? { markLearningDocumentIds } : {}),
      ...(provedWithLearnedMarks ? { provedWithLearnedMarks } : {}),
      ...(capabilityVerificationBundles ? { capabilityVerificationBundles } : {}),
      ...(typeof savedAt === 'number' ? { savedAt } : {}),
      ...(capabilityUpdatedAt ? { capabilityUpdatedAt } : {}),
      record: row, baseBytes: methodLibraryBaseBytes(row), learning: readMethodLibrarySidecar(row, version) } : null;
}

/** Whether this build can list the stored row. A row it cannot parse stays in storage and blocks saving a new version of its look. */
export function isListableProjectMethodRow(value: unknown, projectId: string): boolean {
  return readUnavailableMethodRow(value, projectId) !== null || readMethodRow(value, projectId) !== null;
}

/** `parseRow`, for a value that may hold a cycle or a BigInt, which serializing throws on. */
function readMethodRow(value: unknown, projectId: string): ParsedMethodRow | null {
  try { return parseRow(value, projectId); } catch { return null; }
}

async function verifyMethodRow({ version, evidence, evidenceDigest: storedDigest, capabilityVerificationBundles }: ParsedMethodRow): Promise<boolean> {
  if (await digestGeneralImageMethodDefinition(version.definition) !== version.contentDigest) return false;
  if (evidence.sampleProof && !await verifyMethodSampleProof(version, evidence.sampleProof)) return false;
  if (!await verifyVersionCapabilityProofs(version, evidence.capabilityProofs, capabilityVerificationBundles)) return false;
  if (storedDigest !== null && await evidenceDigest(version, evidence) !== storedDigest) return false;
  for (const preparation of [evidence.preparation, evidence.qualification?.preparation]) {
    if (preparation?.proofRevision === 'sam-source-reference-v1'
      && await digestGeneralImageMethodReferenceWitness(preparation.referenceWitness) !== preparation.referenceWitnessDigest) return false;
  }
  return true;
}

async function verifyUnavailableRow(row: GeneralImageUnavailableMethodRow): Promise<boolean> {
  const evidence = parseEvidence(row.record.evidence, true);
  return evidence !== null && (!evidence.qualification || evidence.qualification.methodContentDigest === row.summary.contentDigest)
    && (!evidence.preparation || evidence.preparation.methodContentDigest === row.summary.contentDigest)
    && (row.record.evidenceDigest === undefined ? !evidence.sourceDigest : digest(row.record.evidenceDigest) && await evidenceDigest(row.summary, evidence) === row.record.evidenceDigest)
    && await verifyUnavailableMethodRow(row);
}

/** False for a row over a JSON budget too. Any other throw is this device failing (a chunk, WebCrypto), not the row. */
async function rowPasses(check: Promise<boolean>): Promise<boolean> {
  try { return await check; } catch (error) {
    if (error instanceof AutomationCoreValidationError) return false;
    throw error;
  }
}

/** The look a stored row belongs to, from its key: a row that failed its checks says nothing else that can be used. */
function storedRowMethodId(row: unknown): string {
  try {
    const parts: unknown = isRecord(row) && typeof row.id === 'string' ? JSON.parse(row.id) : null;
    return Array.isArray(parts) && typeof parts[2] === 'string' ? parts[2] : '';
  } catch { return ''; }
}

/** One look with stored versions this build cannot use, and the storage keys of exactly those versions. */
export interface UnreadableProjectLook {
  readonly methodId: string;
  /** Known only for a version whose envelope a newer build wrote in a shape this one can still name. */
  readonly name: string | null;
  readonly rowIds: readonly string[];
  /** Versions of the same look this build reads. */
  readonly readableVersions: number;
}

/** The looks a checked list left out, for showing and removing them one at a time. Rows no key can attribute are not offered. */
export function unreadableProjectLooks(list: GeneralImageMethodList): readonly UnreadableProjectLook[] {
  if (list.status !== 'ready') return [];
  const looks = new Map<string, { name: string | null; rowIds: string[] }>();
  const add = (methodId: string, rowId: string, name: string | null) => {
    if (!methodId) return;
    const look = looks.get(methodId) ?? { name: null, rowIds: [] };
    look.rowIds.push(rowId);
    look.name ??= name;
    looks.set(methodId, look);
  };
  for (const [rowId, methodId] of unreadableSnapshots.get(list) ?? []) add(methodId, rowId, null);
  for (const { summary, record } of unavailableSnapshots.get(list) ?? []) add(summary.methodId, record.id as string, summary.name);
  return [...looks].map(([methodId, look]) => {
    const readable = list.methods.filter(version => version.methodId === methodId);
    return { methodId, name: look.name ?? readable.at(-1)?.definition.name ?? null, rowIds: look.rowIds, readableVersions: readable.length };
  });
}

type ReadProjectMethodsResult = GeneralImageMethodList | Readonly<{ status: 'empty' }>;

interface VerifiedProjectMethodRows {
  readonly projectId: string;
  readonly signature: string;
  readonly list: Extract<GeneralImageMethodList, { status: 'ready' }>;
}

function storedMethodRowsSignature(rows: readonly unknown[], projectId: string): string {
  return rows.map(value => {
    const unavailable = readUnavailableMethodRow(value, projectId);
    if (unavailable) return unavailable.bytes;
    const row = readMethodRow(value, projectId);
    return row ? `${row.baseBytes}\n${row.learning.signature ?? 'invalid-unreadable'}` : 'corrupt';
  }).sort().join('\n');
}

/** Read-only views must work even before the first Save initializes the write fence. */
export function readProjectMethods(projectId: string): Promise<ReadProjectMethodsResult> {
  return loadProjectMethods(projectId, false);
}

/** Reuse verified Look evidence within one bulk action after reading the exact rows and fence again. */
export function createProjectMethodReader(): typeof readProjectMethods {
  const reuse: { verified?: VerifiedProjectMethodRows } = {};
  return projectId => loadProjectMethods(projectId, false, undefined, undefined, reuse);
}

/** Prepares the project fence used by Save, Delete, and learning mutations. */
export async function listProjectMethods(projectId: string, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<GeneralImageMethodList> {
  const result = await loadProjectMethods(projectId, true, preparedReferenceCapability, supportSetCapability);
  return result.status === 'empty' ? { status: 'corrupt' } : result;
}

async function loadProjectMethods(projectId: string, initializeFence: boolean, preparedReferenceCapability?: unknown, supportSetCapability?: unknown,
  reuse?: { verified?: VerifiedProjectMethodRows }): Promise<ReadProjectMethodsResult> {
  const preparedReference = parseGeneralImageMethodPreparedReferenceCapability(preparedReferenceCapability);
  const supportSet = parseGeneralImageMethodSupportSetCapability(supportSetCapability);
  if (!validId(projectId)) return { status: 'project-missing' };
  try {
    const identity = initializeFence ? await readProjectIncarnationV1(projectId) : null;
    if (initializeFence && !identity) return { status: 'project-missing' };
    const result = await runImageMethodTransaction(projectId, initializeFence ? 'readwrite' : 'readonly', (incarnation, rows, store) => {
      if (initializeFence && incarnation !== identity) return null;
      let epoch = epochOf(rows, projectId);
      if (!epoch && initializeFence && !rows.some(row => isRecord(row) && row.id === fenceKey(projectId))) {
        epoch = crypto.randomUUID();
        store.put({ id: fenceKey(projectId), epoch });
      }
      if (incarnation && epoch) return { rows: methodRows(rows, projectId), fence: { incarnation, epoch } };
      return !initializeFence && rows.length === 0 ? 'empty' as const : null;
    });
    if (result === 'empty') return { status: 'empty' };
    if (!result) return { status: 'corrupt' };
    if (result.rows.length > GENERAL_IMAGE_METHOD_LIMITS.projectMethods * GENERAL_IMAGE_METHOD_LIMITS.projectVersions) return { status: 'corrupt' };
    const verified = reuse?.verified;
    if (verified?.projectId === projectId && verified.list.fence.incarnation === result.fence.incarnation
      && verified.list.fence.epoch === result.fence.epoch && storedMethodRowsSignature(result.rows, projectId) === verified.signature) {
      return verified.list;
    }
    const unavailable: GeneralImageUnavailableMethodRow[] = [];
    const checked: ParsedMethodRow[] = [];
    const unreadable = new Set<string>();
    const unreadableKeys = new Map<string, string>();
    const noteUnreadable = (id: unknown, methodId: string) => {
      unreadable.add(methodId);
      if (typeof id === 'string') unreadableKeys.set(id, methodId);
    };
    // Each row is checked alone: one that fails is left out and named, and never decides whether the others load.
    const read = await Promise.all(result.rows.map(async raw => {
      const unknown = readUnavailableMethodRow(raw, projectId);
      if (unknown) return await rowPasses(verifyUnavailableRow(unknown)) ? { unknown } : null;
      const row = readMethodRow(raw, projectId);
      return row && await rowPasses(verifyMethodRow(row)) ? { row } : null;
    }));
    read.forEach((item, index) => {
      const raw = result.rows[index];
      if (!item) noteUnreadable(isRecord(raw) ? raw.id : undefined, storedRowMethodId(raw));
      else if (item.unknown) unavailable.push(item.unknown);
      else checked.push(item.row);
    });
    const usable = checked.filter(row => row.version.definition.schema === 'general-image-method-v5'
      ? matchesGeneralImageMethodSupportSetCapability(row.version.definition, supportSet)
      : row.version.definition.schema !== 'general-image-method-v4' || matchesGeneralImageMethodPreparedReferenceCapability(row.version.definition, preparedReference));
    const snapshotRows = storedMethodRowsSignature(result.rows, projectId);
    const stillCurrent = await runImageMethodTransaction(projectId, 'readonly', (incarnation, rows) => incarnation === result.fence.incarnation
      && epochOf(rows, projectId) === result.fence.epoch && storedMethodRowsSignature(methodRows(rows, projectId), projectId) === snapshotRows);
    if (!stillCurrent) return { status: 'corrupt' };
    const hydrated = usable.flatMap(row => {
      const qualification = row.evidence.qualification ? issueGeneralImageMethodQualification(row.evidence.qualification, preparedReference, supportSet) : undefined;
      // A checked storage snapshot proves prior evidence, never a current preparation execution.
      const preparation = row.evidence.preparation ? parseGeneralImageMethodRegionPreparationSummary(row.evidence.preparation, preparedReference, supportSet) : undefined;
      if (qualification === null || preparation === null) { noteUnreadable(row.record.id, row.version.methodId); return []; }
      return [{ ...row, evidence: Object.freeze({ ...row.evidence, ...(qualification ? { qualification } : {}), ...(preparation ? { preparation } : {}) }) }];
    });
    // Versions without an exact ready capability stay outside live lists and qualification issuance.
    const readOnlyHistory = checked.filter(row => !usable.includes(row)).map(row => Object.freeze({ version: row.version, evidence: row.evidence, reason: row.version.definition.schema === 'general-image-method-v5' ? 'requires-support-set-support' as const : 'requires-prepared-reference-support' as const }));
    const methods = hydrated.map(row => row.version);
    const selectedEvidence = hydrated.flatMap(row => {
      if (!row.evidence.sourceDigest) return [];
      const item = Object.freeze({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, sourceDigest: row.evidence.sourceDigest,
        ...(row.evidence.serviceContextDigest ? { serviceContextDigest: row.evidence.serviceContextDigest } : {}),
        ...(row.evidence.qualification ? { qualification: row.evidence.qualification } : {}),
        ...(row.evidence.preparation ? { preparation: row.evidence.preparation } : {}) });
      issuedEvidence.set(item, evidenceIdentity(item)); return [item];
    });
    const learning = hydrated.map(row => {
      const item = Object.freeze({ methodId: row.version.methodId, contentDigest: row.version.contentDigest,
        observations: row.learning.observations, warning: row.learning.warning, qualified: row.evidence.qualification !== undefined }) as GeneralImageProjectMethodLearning;
      issuedLearning.set(item, { projectId, fence: Object.freeze({ ...result.fence }), baseBytes: row.baseBytes, signature: row.learning.signature });
      return item;
    });
    const selectedLearning = learning.flatMap(item => item.qualified && !item.warning && item.observations.length
      ? [Object.freeze({ methodId: item.methodId, contentDigest: item.contentDigest, observations: item.observations })] : []);
    const recipeMeta = hydrated.flatMap(row => row.sourceProjectName || row.samplePreviewDataUrl || row.markLearningDocumentIds || row.provedWithLearnedMarks || row.capabilityVerificationBundles || row.savedAt !== undefined || row.capabilityUpdatedAt ? [Object.freeze({
      methodId: row.version.methodId,
      contentDigest: row.version.contentDigest,
      ...(row.sourceProjectName ? { sourceProjectName: row.sourceProjectName } : {}),
      ...(row.samplePreviewDataUrl ? { samplePreviewDataUrl: row.samplePreviewDataUrl } : {}),
      ...(row.markLearningDocumentIds ? { markLearningDocumentIds: Object.freeze([...row.markLearningDocumentIds]) } : {}),
      ...(row.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
      ...(row.capabilityVerificationBundles ? { capabilityVerificationBundles: row.capabilityVerificationBundles } : {}),
      ...(row.savedAt !== undefined ? { savedAt: row.savedAt } : {}),
      ...(row.capabilityUpdatedAt ? { capabilityUpdatedAt: row.capabilityUpdatedAt } : {}),
    })] : []);
    const list: GeneralImageMethodList = { status: 'ready', ...(unreadable.size ? { unreadableMethodIds: Object.freeze([...unreadable].sort()) } : {}), ...(unavailable.length ? { unavailableMethods: Object.freeze(unavailable.map(row => row.summary)) } : {}), readOnlyHistory: Object.freeze(readOnlyHistory), learning: Object.freeze(learning), selectedLearning: Object.freeze(selectedLearning), methods: Object.freeze(methods), evidence: Object.freeze(hydrated.map(row => ({ methodId: row.version.methodId,
      contentDigest: row.version.contentDigest, summary: row.evidence }))), ...(recipeMeta.length ? { recipeMeta: Object.freeze(recipeMeta) } : {}), selectedEvidence: Object.freeze(selectedEvidence), fence: result.fence };
    unavailableSnapshots.set(list, unavailable);
    unreadableSnapshots.set(list, unreadableKeys);
    if (reuse) reuse.verified = { projectId, signature: snapshotRows, list };
    return list;
  } catch { return { status: 'unavailable' }; }
}

/** Caller admits only a method with a host-owned successful trial. */
export async function saveProjectMethod(projectId: string, fenceInput: GeneralImageMethodFence, value: GeneralImageMethodVersion, stillAuthorized: (project: Readonly<LibraryProject>) => boolean, valueEvidence: GeneralImageMethodEvidence, preparedReferenceCapability?: unknown, supportSetCapability?: unknown, recipeContext?: MethodProofContext, recipeSaveOptions?: GeneralImageRecipeSaveOptions): Promise<GeneralImageMethodSave> {
  const fence = { ...fenceInput };
  const preparedReference = parseGeneralImageMethodPreparedReferenceCapability(preparedReferenceCapability);
  const supportSet = parseGeneralImageMethodSupportSetCapability(supportSetCapability);
  if (value?.definition?.schema === 'general-image-method-v5' && !matchesGeneralImageMethodSupportSetCapability(value.definition, supportSet)) return { status: 'invalid' };
  if (value?.definition?.schema === 'general-image-method-v4' && !matchesGeneralImageMethodPreparedReferenceCapability(value.definition, preparedReference)) return { status: 'invalid' };
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch)) return { status: 'invalid' };
  // Parsing clones the qualification, so the original object must carry host-issued identity first.
  const originalEvidence = readExactDataRecord(valueEvidence, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification', 'preparation', 'sampleProof', 'capabilityProofs'] });
  const localRecipe = value?.definition?.schema === 'general-image-method-v6';
  const parsedOptions = recipeSaveOptions === undefined ? null : readExactDataRecord(recipeSaveOptions, {
    required: [],
    optional: [
      'sourceProjectName', 'samplePreviewDataUrl', 'markLearningDocumentIds', 'provedWithLearnedMarks',
      'capabilityProofs', 'capabilityVerificationBundles', 'savedAt', 'capabilityUpdatedAt', 'protectedContentDigests',
    ],
  });
  const parsedMarkLearningIds = parsedOptions?.markLearningDocumentIds === undefined ? undefined : parseMarkLearningDocumentIds(parsedOptions.markLearningDocumentIds);
  const parsedCapabilityBundles = parsedOptions?.capabilityVerificationBundles === undefined
    ? undefined
    : parseCapabilityVerificationBundles(parsedOptions.capabilityVerificationBundles);
  const parsedSavedAt = parsedOptions?.savedAt === undefined
    ? undefined
    : (validTimestamp(parsedOptions.savedAt) ? parsedOptions.savedAt : null);
  const parsedCapabilityUpdatedAt = parsedOptions?.capabilityUpdatedAt === undefined
    ? undefined
    : parseCapabilityUpdatedAt(parsedOptions.capabilityUpdatedAt);
  const parsedProtectedDigests = parsedOptions?.protectedContentDigests === undefined
    ? undefined
    : parseProtectedContentDigests(parsedOptions.protectedContentDigests);
  if (recipeSaveOptions !== undefined && (!localRecipe || !parsedOptions
    || (parsedOptions.sourceProjectName !== undefined && !validSourceProjectName(parsedOptions.sourceProjectName))
    || (parsedOptions.samplePreviewDataUrl !== undefined && !isBoundedLocalLibraryThumbnail(parsedOptions.samplePreviewDataUrl))
    || (parsedOptions.markLearningDocumentIds !== undefined && parsedMarkLearningIds === null)
    || (parsedOptions.provedWithLearnedMarks !== undefined && parsedOptions.provedWithLearnedMarks !== true)
    || (parsedOptions.capabilityVerificationBundles !== undefined && parsedCapabilityBundles === null)
    || (parsedOptions.savedAt !== undefined && parsedSavedAt === null)
    || (parsedOptions.capabilityUpdatedAt !== undefined && parsedCapabilityUpdatedAt === null)
    || (parsedOptions.protectedContentDigests !== undefined && parsedProtectedDigests === null))) return { status: 'invalid' };
  const sourceProjectName = typeof parsedOptions?.sourceProjectName === 'string' ? parsedOptions.sourceProjectName : undefined;
  const samplePreviewDataUrl = typeof parsedOptions?.samplePreviewDataUrl === 'string' ? parsedOptions.samplePreviewDataUrl : undefined;
  const markLearningDocumentIds = parsedMarkLearningIds ?? undefined;
  const provedWithLearnedMarks = parsedOptions?.provedWithLearnedMarks === true ? true as const : undefined;
  const capabilityVerificationBundles = parsedCapabilityBundles ?? undefined;
  const savedAt = typeof parsedSavedAt === 'number' ? parsedSavedAt : undefined;
  const capabilityUpdatedAt = parsedCapabilityUpdatedAt ?? undefined;
  const protectedContentDigests = parsedProtectedDigests ?? undefined;
  if (!originalEvidence || (localRecipe ? !recipeContext || !isIssuedMethodSampleProof(originalEvidence.sampleProof)
    : !isIssuedGeneralImageMethodQualification(originalEvidence.qualification))) return { status: 'invalid' };
  const version = localRecipe ? parseStoredGeneralImageMethodVersion(value) : parseGeneralImageMethodVersion(value, preparedReference, supportSet);
  const evidence = parseEvidence(valueEvidence, false, preparedReference, supportSet);
  if (!version || !evidence || (!localRecipe && (!evidence.sourceDigest || !evidence.qualification || !validPreparationEvidence(version, evidence)))
    || evidence.preparation !== undefined && !isIssuedGeneralImageMethodRegionPreparationSummary(originalEvidence.preparation)
    || typeof stillAuthorized !== 'function') return { status: 'invalid' };
  if (evidence.qualification && evidence.qualification.methodContentDigest !== version.contentDigest
    || version.definition.artifact.kind === 'image-service' && !evidence.serviceContextDigest
    || version.definition.artifact.kind !== 'image-service' && evidence.serviceContextDigest !== undefined) return { status: 'invalid' };
  try {
    const recipeContextBytes = recipeContext ? canonicalStableJson(recipeContext, GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET) : null;
    if (localRecipe && (!evidence.sampleProof || !recipeContextBytes
      || !await verifyMethodSampleProof(version, evidence.sampleProof, JSON.parse(recipeContextBytes) as MethodProofContext))) return { status: 'invalid' };
    if (localRecipe && !await verifyVersionCapabilityProofs(version, evidence.capabilityProofs, capabilityVerificationBundles)) return { status: 'invalid' };
    if (localRecipe && capabilityUpdatedAt !== undefined) {
      const boundIds = new Set((version.definition.schema === 'general-image-method-v6' ? version.definition.artifact.capabilities ?? [] : []).map(b => b.capabilityId));
      if (Object.keys(capabilityUpdatedAt).some(capId => !boundIds.has(capId))) return { status: 'invalid' };
    }
    if (await digestGeneralImageMethodDefinition(version.definition) !== version.contentDigest) return { status: 'invalid' };
    if ((await Promise.all([evidence.preparation, evidence.qualification?.preparation].map(async preparation => preparation?.proofRevision !== 'sam-source-reference-v1' || await digestGeneralImageMethodReferenceWitness(preparation.referenceWitness) === preparation.referenceWitnessDigest))).some(valid => !valid)) return { status: 'invalid' };
    // Check digests before the transaction and compare the exact snapshot inside it.
    const snapshot = await listProjectMethods(projectId, preparedReference, supportSet);
    if (snapshot.status !== 'ready') return { status: snapshot.status };
    // A new version's number and parent cannot be checked against a version of the same look that cannot be read.
    if (lookHasUnreadableVersion(snapshot, version.methodId)) return { status: 'corrupt' };
    if (snapshot.fence.incarnation !== fence.incarnation || snapshot.fence.epoch !== fence.epoch) return { status: 'stale' };
    const evidenceHash = await evidenceDigest(version, evidence);
    const snapshotVersions = [...snapshot.methods, ...(snapshot.readOnlyHistory ?? []).map(item => item.version)];
    const snapshotEvidenceRows = [...snapshot.evidence, ...(snapshot.readOnlyHistory ?? []).map(item => ({ methodId: item.version.methodId, contentDigest: item.version.contentDigest, summary: item.evidence }))];
    const snapshotHashes = await Promise.all(snapshotEvidenceRows.map(async item => item.summary.sourceDigest || item.summary.sampleProof ? `${item.methodId}:${item.contentDigest}:${await evidenceDigest(snapshotVersions.find(method => method.methodId === item.methodId && method.contentDigest === item.contentDigest)!, item.summary)}` : `${item.methodId}:${item.contentDigest}:legacy`));
    const snapshotBytes = snapshotVersions.map(item => JSON.stringify(item)).sort().join('\n');
    const snapshotEvidence = snapshotEvidenceRows.map(item => JSON.stringify(item)).sort().join('\n');
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store, project): GeneralImageMethodSave => {
      if (!incarnation || !project) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch || !stillAuthorized(project)) return { status: 'stale' };
      if (recipeContext && canonicalStableJson(recipeContext, GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET) !== recipeContextBytes) return { status: 'stale' };
      // Rows found unreadable above are other looks' and rows of their own: this write leaves them exactly as stored.
      const passedOver = unreadableSnapshots.get(snapshot);
      const usableRows = methodRows(rows, projectId).filter(row => !passedOver?.has((row as { id: string }).id));
      const retained = usableRows.map(row => readUnavailableMethodRow(row, projectId)).filter((row): row is GeneralImageUnavailableMethodRow => row !== null);
      if (retained.map(row => row.bytes).sort().join('\n') !== (unavailableSnapshots.get(snapshot) ?? []).map(row => row.bytes).sort().join('\n')) return { status: 'stale' };
      const current = usableRows.filter(row => !retained.some(item => item.record.id === (row as { id?: unknown }).id)).map(row => parseRow(row, projectId));
      if (current.some(item => !item)) return { status: 'corrupt' };
      const checked = current as readonly ParsedMethodRow[];
      const methods = checked.map(row => row.version);
      if (checked.map(row => `${row.version.methodId}:${row.version.contentDigest}:${row.evidenceDigest ?? 'legacy'}`).sort().join('\n') !== snapshotHashes.sort().join('\n')) return { status: 'corrupt' };
      if (checked.map(row => JSON.stringify({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, summary: row.evidence })).sort().join('\n') !== snapshotEvidence) return { status: 'corrupt' };
      if (methods.map(item => JSON.stringify(item)).sort().join('\n') !== snapshotBytes) return { status: 'corrupt' };
      const existing = checked.find(item => item.version.methodId === version.methodId && item.version.contentDigest === version.contentDigest);
      let replacingEarlierVersion = false;
      if (existing) {
        if (localRecipe) {
          if (canonicalStableJson(existing.version, GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET) === canonicalStableJson(version, GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET)) {
            return { status: 'existing' };
          }
          // Reverting a step toggle (e.g. Off -> On) or setting back to an earlier version's digest
          // produces a valid proven successor (`Version N+1`) that replaces the superseded row in place.
          const maxVersion = Math.max(0, ...methods.filter(item => item.methodId === version.methodId).map(item => item.version));
          const validSuccessorRevertingToDigest = version.version > existing.version.version
            && version.parentDigest !== null
            && existing.version.contentDigest !== version.parentDigest
            && version.version === maxVersion + 1
            && methods.some(item => item.methodId === version.methodId && item.contentDigest === version.parentDigest);
          if (!validSuccessorRevertingToDigest) return { status: 'invalid' };
          replacingEarlierVersion = true;
        } else {
          // A stored version keeps its metadata when only accepted evidence changes.
          store.put({ ...existing.record, evidence, evidenceDigest: evidenceHash });
          return { status: 'existing' };
        }
      }
      if (localRecipe && (version.version === 1 ? version.parentDigest !== null
        : !methods.some(item => item.methodId === version.methodId && item.contentDigest === version.parentDigest)
          || version.version !== Math.max(0, ...methods.filter(item => item.methodId === version.methodId).map(item => item.version)) + 1)) return { status: 'invalid' };
      if ([...methods, ...retained.map(row => row.summary)].some(item => item.methodId === version.methodId && item.version === version.version)) return { status: 'corrupt' };
      const identities = [...methods, ...retained.map(row => row.summary)];
      // An unreadable look still holds one of the project's places, so it stays under the limit when it becomes readable.
      const uniqueMethods = new Set([...identities.map(item => item.methodId), ...passedOver?.values() ?? []]);
      if (!uniqueMethods.has(version.methodId) && uniqueMethods.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) return { status: 'quota' };
      const methodCount = identities.filter(item => item.methodId === version.methodId).length;
      let pruneVictims: readonly ParsedMethodRow[] = [];
      if (!replacingEarlierVersion && methodCount >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions) {
        if (!localRecipe || version.version <= 1) return { status: 'quota' };
        // Prune only the oldest unreferenced stored version(s) of this look inside the same
        // readwrite transaction; never evict `parentDigest` or any version needed by a staged job
        // or a kept photo's Undo. A caller that did not say which versions are in use (no list, as
        // opposed to an empty one) drops nothing: an unchecked version may be what a kept photo needs.
        if (protectedContentDigests === undefined) return { status: 'quota' };
        const protectedSet = new Set<string>(protectedContentDigests);
        if (version.parentDigest) protectedSet.add(version.parentDigest);
        const needed = methodCount - GENERAL_IMAGE_METHOD_LIMITS.projectVersions + 1;
        const prunable = checked
          .filter(row => row.version.methodId === version.methodId && !protectedSet.has(row.version.contentDigest))
          .sort((a, b) => a.version.version - b.version.version);
        if (prunable.length < needed) return { status: 'quota' };
        pruneVictims = prunable.slice(0, needed);
      }
      for (const victim of pruneVictims) {
        store.delete(key(projectId, victim.version.methodId, victim.version.contentDigest));
      }
      store.put({
        id: key(projectId, version.methodId, version.contentDigest),
        projectId,
        version,
        evidence,
        evidenceDigest: evidenceHash,
        ...(sourceProjectName ? { sourceProjectName } : {}),
        ...(samplePreviewDataUrl ? { samplePreviewDataUrl } : {}),
        ...(markLearningDocumentIds ? { markLearningDocumentIds: [...markLearningDocumentIds] } : {}),
        ...(provedWithLearnedMarks ? { provedWithLearnedMarks } : {}),
        ...(capabilityVerificationBundles ? { capabilityVerificationBundles } : {}),
        ...(savedAt !== undefined ? { savedAt } : {}),
        ...(capabilityUpdatedAt ? { capabilityUpdatedAt } : {}),
      });
      return { status: 'saved' };
    });
    if (result.status === 'saved' || result.status === 'existing' && !localRecipe) publishLibraryChange({ kind: 'looks-changed', projectId });
    return result;
  } catch { return { status: 'unavailable' }; }
}

/** The selection is rechecked inside the storage transaction; acceptance alone never writes a method. */
export async function saveProjectRecipeMethod(projectId: string, fence: GeneralImageMethodFence, context: MethodProofContext, proof: MethodSampleProof, stillAuthorized: (project: Readonly<LibraryProject>) => boolean, options?: GeneralImageRecipeSaveOptions): Promise<GeneralImageMethodSave> {
  return saveProjectMethod(projectId, fence, context.version, stillAuthorized, {
    basis: 'human',
    requirementCount: proof.trials.length,
    sampleProof: proof,
    ...(options?.capabilityProofs !== undefined ? { capabilityProofs: options.capabilityProofs } : {}),
  }, undefined, undefined, context, options);
}

export async function deleteProjectMethod(projectId: string, fenceInput: GeneralImageMethodFence, methodId: string, contentDigest: string): Promise<GeneralImageMethodDelete> {
  const fence = { ...fenceInput };
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch) || !validId(methodId) || !digest(contentDigest)) return { status: 'invalid' };
  try {
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodDelete => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch) return { status: 'stale' };
      const rowKey = key(projectId, methodId, contentDigest);
      if (!rows.some(row => readExactDataRecord(row, { required: ['id', 'projectId', 'version', 'evidence'], optional: OPTIONAL_METHOD_ROW_KEYS })?.id === rowKey)) return { status: 'missing' };
      // Deletion revokes outstanding saves so an older task cannot recreate this version.
      store.put({ id: fenceKey(projectId), epoch: crypto.randomUUID() });
      store.delete(rowKey);
      return { status: 'deleted' };
    });
    if (result.status === 'deleted') publishLibraryChange({ kind: 'looks-changed', projectId });
    return result;
  } catch { return { status: 'unavailable' }; }
}

function learningWriteSnapshot(projectId: string, fence: GeneralImageMethodFence, record: GeneralImageProjectMethodLearning): IssuedLearningSnapshot | null {
  const issued = record && issuedLearning.get(record);
  return issued && issued.projectId === projectId && issued.fence.incarnation === fence.incarnation
    && issued.fence.epoch === fence.epoch ? issued : null;
}
async function writeProjectMethodLearning(projectId: string, fenceInput: GeneralImageMethodFence, record: GeneralImageProjectMethodLearning,
  observations: readonly GeneralImageMethodLearningObservation[] | null, stillAuthorized: () => boolean): Promise<GeneralImageMethodLearningWrite> {
  if (!validId(projectId) || !validId(fenceInput?.incarnation) || !validId(fenceInput?.epoch) || typeof stillAuthorized !== 'function') return { status: 'invalid' };
  const fence = { ...fenceInput };
  const issued = learningWriteSnapshot(projectId, fence, record);
  if (!issued) return { status: 'stale' };
  if (!record.qualified) return { status: 'unqualified' };
  try {
    return await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodLearningWrite => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch) return { status: 'stale' };
      const rowKey = key(projectId, record.methodId, record.contentDigest);
      const raw = rows.find(value => isRecord(value) && value.id === rowKey);
      if (!raw) return { status: 'missing' };
      const current = parseRow(raw, projectId);
      if (!current) return { status: 'corrupt' };
      if (current.learning.signature === null || issued.signature === null) return { status: 'corrupt' };
      if (current.baseBytes !== issued.baseBytes || current.learning.signature !== issued.signature) return { status: 'stale' };
      if (!current.evidence.qualification) return { status: 'unqualified' };
      if (!stillAuthorized()) return { status: 'stale' };
      if (observations === null) {
        const { learningObservations: _observations, ...base } = current.record;
        store.put(base);
        return { status: 'removed' };
      }
      store.put({ ...current.record, learningObservations: observations });
      return { status: observations.length > record.observations.length ? 'appended' : 'removed' };
    });
  } catch { return { status: 'unavailable' }; }
}

/** Four retained observations require explicit removal before another append; no history is silently evicted. */
export async function appendProjectMethodLearning(projectId: string, fence: GeneralImageMethodFence, record: GeneralImageProjectMethodLearning,
  observation: GeneralImageMethodLearningObservation, stillAuthorized: () => boolean): Promise<GeneralImageMethodLearningWrite> {
  if (!record || !issuedLearning.has(record)) return { status: 'invalid' };
  if (!record.qualified) return { status: 'unqualified' };
  if (record.warning) return { status: 'corrupt' };
  if (!parseGeneralImageMethodLearningObservations([observation], record)) return { status: 'invalid' };
  if (record.observations.length >= GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations) return { status: 'full' };
  const observations = retainGeneralImageMethodLearningObservation(record.observations, observation, record);
  return observations ? writeProjectMethodLearning(projectId, fence, record, observations, stillAuthorized) : { status: 'invalid' };
}

/** An index belongs to the issued snapshot; null clears comparable sidecars, including bounded malformed data. */
export async function removeProjectMethodLearning(projectId: string, fence: GeneralImageMethodFence, record: GeneralImageProjectMethodLearning,
  index: number | null, stillAuthorized: () => boolean): Promise<GeneralImageMethodLearningWrite> {
  if (!record || !issuedLearning.has(record)) return { status: 'invalid' };
  if (index !== null && (!Number.isSafeInteger(index) || index < 0 || index >= record.observations.length || record.warning)) return { status: 'invalid' };
  const remaining = index === null ? null : record.observations.filter((_observation, current) => current !== index);
  return writeProjectMethodLearning(projectId, fence, record, remaining?.length ? remaining : null, stillAuthorized);
}
