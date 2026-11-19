import { isIssuedMethodSampleProof, parseStoredMethodSampleProof, verifyMethodSampleProof, type MethodProofContext, type MethodSampleProof } from './methodSampleProof';
import { readUnavailableMethodRow, verifyUnavailableMethodRow, type GeneralImageUnavailableMethod, type GeneralImageUnavailableMethodRow } from './methodUnavailable';
import { isRecord } from '@/lib/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord, type ExactDataRecord } from '@/lib/automation/core/exactData';
import { readProjectIncarnationV1, runImageMethodTransaction } from '@/lib/library/libraryDb';
import { publishLibraryChange } from '@/lib/library/libraryNotifications';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageMethodEvidence, type GeneralImageSelectedMethodEvidence, type GeneralImageSelectedMethodLearning } from './methodTypes';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { GENERAL_IMAGE_METHOD_LEARNING_LIMITS, parseGeneralImageMethodLearningObservations, retainGeneralImageMethodLearningObservation, type GeneralImageMethodLearningObservation } from './methodLearning';
import { methodLibraryBaseBytes, readMethodLibrarySidecar, type GeneralImageMethodLearningSidecar } from './methodLibrarySidecar';
import { isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodRegionPreparationSummary, parseStoredGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodPreparedReferenceCapability, matchesGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { matchesGeneralImageMethodSupportSetSummary, parseGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import { isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification, parseGeneralImageMethodQualification, parseStoredGeneralImageMethodQualification } from './methodQualification';

export type { GeneralImageMethodEvidence } from './methodTypes';
export interface GeneralImageMethodFence { readonly incarnation: string; readonly epoch: string }
type LibraryFailure = 'stale' | 'invalid' | 'project-missing' | 'quota' | 'corrupt' | 'unavailable';
export interface GeneralImageReadOnlyMethodHistory { readonly version: GeneralImageMethodVersion; readonly evidence: GeneralImageMethodEvidence; readonly reason: 'requires-prepared-reference-support' | 'requires-support-set-support' }
export interface GeneralImageRecipeMethodMeta {
  readonly methodId: string;
  readonly contentDigest: string;
  readonly sourceProjectName?: string;
  readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
}
export interface GeneralImageRecipeSaveOptions {
  readonly sourceProjectName?: string;
  readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
}
export type GeneralImageMethodList = Readonly<{ status: 'ready'; unavailableMethods?: readonly GeneralImageUnavailableMethod[]; readOnlyHistory?: readonly GeneralImageReadOnlyMethodHistory[]; learning: readonly GeneralImageProjectMethodLearning[]; selectedLearning: readonly GeneralImageSelectedMethodLearning[]; methods: readonly GeneralImageMethodVersion[]; evidence: readonly Readonly<{ methodId: string; contentDigest: string; summary: GeneralImageMethodEvidence }>[]; recipeMeta?: readonly GeneralImageRecipeMethodMeta[]; selectedEvidence: readonly GeneralImageSelectedMethodEvidence[]; fence: GeneralImageMethodFence }> | Readonly<{ status: 'unavailable' | 'project-missing' | 'corrupt' }>;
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
const issuedLearning = new WeakMap<object, IssuedLearningSnapshot>();
interface ParsedMethodRow {
  readonly version: GeneralImageMethodVersion; readonly evidence: GeneralImageMethodEvidence; readonly evidenceDigest: string | null;
  readonly sourceProjectName?: string; readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[]; readonly provedWithLearnedMarks?: true;
  readonly record: ExactDataRecord; readonly baseBytes: string; readonly learning: GeneralImageMethodLearningSidecar;
}
const OPTIONAL_METHOD_ROW_KEYS = ['evidenceDigest', 'learningObservations', 'sourceProjectName', 'samplePreviewDataUrl', 'markLearningDocumentIds', 'provedWithLearnedMarks'] as const;
const MAX_MARK_LEARNING_IDS = 256;
const validDocumentRefId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value);
function parseMarkLearningDocumentIds(value: unknown): readonly string[] | null {
  const arr = readDenseDataArray(value, MAX_MARK_LEARNING_IDS);
  if (!arr?.length || arr.some(entry => !validDocumentRefId(entry))) return null;
  const ids = arr as string[];
  return new Set(ids).size === ids.length ? ids : null;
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
  ? sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sampleProof], EVIDENCE_CANONICAL_BUDGET), { domain: 'general-image-method-evidence-v5' })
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
  const record = readExactDataRecord(value, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification', 'preparation', 'sampleProof'] });
  if (record?.sampleProof !== undefined) {
    const sampleProof = parseStoredMethodSampleProof(record.sampleProof);
    return sampleProof && record.basis === 'human' && record.requirementCount === sampleProof.trials.length
      && Object.keys(record).length === 3 ? { basis: 'human', requirementCount: sampleProof.trials.length, sampleProof } : null;
  }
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
  const validRecipeMeta = row !== null
    && (row.sourceProjectName === undefined || validSourceProjectName(row.sourceProjectName))
    && (row.samplePreviewDataUrl === undefined || isBoundedLocalLibraryThumbnail(row.samplePreviewDataUrl))
    && (row.markLearningDocumentIds === undefined || markLearningDocumentIds !== null)
    && (row.provedWithLearnedMarks === undefined || row.provedWithLearnedMarks === true);
  return row && validRecipeMeta && row.projectId === projectId && version && evidence && (evidence.sampleProof ? version.definition.schema === 'general-image-method-v6' && evidence.sampleProof.methodContentDigest === version.contentDigest && digest(row.evidenceDigest) : row.sourceProjectName === undefined && row.samplePreviewDataUrl === undefined && row.markLearningDocumentIds === undefined && row.provedWithLearnedMarks === undefined && validPreparationEvidence(version, evidence)) && (version.definition.artifact.kind === 'image-service' || evidence.serviceContextDigest === undefined)
    && (!evidence.qualification || evidence.qualification.methodContentDigest === version.contentDigest
      && (version.definition.artifact.kind !== 'image-service' || evidence.serviceContextDigest !== undefined)) && (row.evidenceDigest === undefined || digest(row.evidenceDigest)) && (!evidence.sourceDigest || digest(row.evidenceDigest)) && row.id === key(projectId, version.methodId, version.contentDigest) ? { version, evidence, evidenceDigest: typeof row.evidenceDigest === 'string' ? row.evidenceDigest : null,
      ...(typeof row.sourceProjectName === 'string' ? { sourceProjectName: row.sourceProjectName } : {}),
      ...(typeof row.samplePreviewDataUrl === 'string' ? { samplePreviewDataUrl: row.samplePreviewDataUrl } : {}),
      ...(markLearningDocumentIds ? { markLearningDocumentIds } : {}),
      ...(provedWithLearnedMarks ? { provedWithLearnedMarks } : {}),
      record: row, baseBytes: methodLibraryBaseBytes(row), learning: readMethodLibrarySidecar(row, version) } : null;
}

type ReadProjectMethodsResult = GeneralImageMethodList | Readonly<{ status: 'empty' }>;

/** Read-only views must work even before the first Save initializes the write fence. */
export function readProjectMethods(projectId: string): Promise<ReadProjectMethodsResult> {
  return loadProjectMethods(projectId, false);
}

/** Prepares the project fence used by Save, Delete, and learning mutations. */
export async function listProjectMethods(projectId: string, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<GeneralImageMethodList> {
  const result = await loadProjectMethods(projectId, true, preparedReferenceCapability, supportSetCapability);
  return result.status === 'empty' ? { status: 'corrupt' } : result;
}

async function loadProjectMethods(projectId: string, initializeFence: boolean, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<ReadProjectMethodsResult> {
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
    const unavailable = result.rows.map(row => readUnavailableMethodRow(row, projectId)).filter((row): row is GeneralImageUnavailableMethodRow => row !== null);
    if ((await Promise.all(unavailable.map(async row => {
      const evidence = parseEvidence(row.record.evidence, true);
      return evidence !== null && (!evidence.qualification || evidence.qualification.methodContentDigest === row.summary.contentDigest)
        && (!evidence.preparation || evidence.preparation.methodContentDigest === row.summary.contentDigest) && (row.record.evidenceDigest === undefined ? !evidence.sourceDigest : digest(row.record.evidenceDigest) && await evidenceDigest(row.summary, evidence) === row.record.evidenceDigest)
        && await verifyUnavailableMethodRow(row);
    }))).some(valid => !valid)) return { status: 'corrupt' };
    const parsed = result.rows.filter(row => !unavailable.some(item => item.record.id === (row as { id?: unknown }).id)).map(row => parseRow(row, projectId));
    if (parsed.some(item => item === null)) return { status: 'corrupt' };
    const checked = parsed as readonly ParsedMethodRow[];
    const storedMethods = checked.map(row => row.version);
    const readable = checked.filter(row => row.version.definition.schema === 'general-image-method-v5'
      ? matchesGeneralImageMethodSupportSetCapability(row.version.definition, supportSet)
      : row.version.definition.schema !== 'general-image-method-v4' || matchesGeneralImageMethodPreparedReferenceCapability(row.version.definition, preparedReference));
    const methods = readable.map(row => row.version);
    if ((await Promise.all(storedMethods.map(async item => await digestGeneralImageMethodDefinition(item.definition) === item.contentDigest))).some(valid => !valid)) return { status: 'corrupt' };
    if ((await Promise.all(checked.map(async row => !row.evidence.sampleProof || await verifyMethodSampleProof(row.version, row.evidence.sampleProof)))).some(valid => !valid)) return { status: 'corrupt' };
    if ((await Promise.all(checked.map(async row => row.evidenceDigest === null || await evidenceDigest(row.version, row.evidence) === row.evidenceDigest))).some(valid => !valid)) return { status: 'corrupt' };
    if ((await Promise.all(checked.flatMap(row => [row.evidence.preparation, row.evidence.qualification?.preparation]).map(async preparation => preparation?.proofRevision !== 'sam-source-reference-v1' || await digestGeneralImageMethodReferenceWitness(preparation.referenceWitness) === preparation.referenceWitnessDigest))).some(valid => !valid)) return { status: 'corrupt' };
    const snapshotRows = [...checked.map(row => `${row.baseBytes}\n${row.learning.signature ?? 'invalid-unreadable'}`), ...unavailable.map(row => row.bytes)].sort().join('\n');
    const stillCurrent = await runImageMethodTransaction(projectId, 'readonly', (incarnation, rows) => incarnation === result.fence.incarnation && epochOf(rows, projectId) === result.fence.epoch && methodRows(rows, projectId).map(value => { const unavailable = readUnavailableMethodRow(value, projectId); if (unavailable) return unavailable.bytes; const row = parseRow(value, projectId); return row ? `${row.baseBytes}\n${row.learning.signature ?? 'invalid-unreadable'}` : 'corrupt'; }).sort().join('\n') === snapshotRows);
    if (!stillCurrent) return { status: 'corrupt' };
    // Versions without an exact ready capability stay outside live lists and qualification issuance.
    const readOnlyHistory = checked.filter(row => !readable.includes(row)).map(row => Object.freeze({ version: row.version, evidence: row.evidence, reason: row.version.definition.schema === 'general-image-method-v5' ? 'requires-support-set-support' as const : 'requires-prepared-reference-support' as const }));
    const hydrated = readable.map(row => {
      const qualification = row.evidence.qualification ? issueGeneralImageMethodQualification(row.evidence.qualification, preparedReference, supportSet) : undefined;
      // A checked storage snapshot proves prior evidence, never a current preparation execution.
      const preparation = row.evidence.preparation ? parseGeneralImageMethodRegionPreparationSummary(row.evidence.preparation, preparedReference, supportSet) : undefined;
      if (qualification === null || preparation === null) throw new Error('Invalid stored method qualification.');
      return { ...row, evidence: Object.freeze({ ...row.evidence, ...(qualification ? { qualification } : {}), ...(preparation ? { preparation } : {}) }) };
    });
    const selectedEvidence = hydrated.flatMap(row => {
      if (!row.evidence.sourceDigest) return [];
      const item = Object.freeze({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, sourceDigest: row.evidence.sourceDigest,
        ...(row.evidence.serviceContextDigest ? { serviceContextDigest: row.evidence.serviceContextDigest } : {}),
        ...(row.evidence.qualification ? { qualification: row.evidence.qualification } : {}),
        ...(row.evidence.preparation ? { preparation: row.evidence.preparation } : {}) });
      issuedEvidence.set(item, evidenceIdentity(item)); return [item];
    });
    const learning = readable.map(row => {
      const item = Object.freeze({ methodId: row.version.methodId, contentDigest: row.version.contentDigest,
        observations: row.learning.observations, warning: row.learning.warning, qualified: row.evidence.qualification !== undefined }) as GeneralImageProjectMethodLearning;
      issuedLearning.set(item, { projectId, fence: Object.freeze({ ...result.fence }), baseBytes: row.baseBytes, signature: row.learning.signature });
      return item;
    });
    const selectedLearning = learning.flatMap(item => item.qualified && !item.warning && item.observations.length
      ? [Object.freeze({ methodId: item.methodId, contentDigest: item.contentDigest, observations: item.observations })] : []);
    const recipeMeta = hydrated.flatMap(row => row.sourceProjectName || row.samplePreviewDataUrl || row.markLearningDocumentIds || row.provedWithLearnedMarks ? [Object.freeze({
      methodId: row.version.methodId,
      contentDigest: row.version.contentDigest,
      ...(row.sourceProjectName ? { sourceProjectName: row.sourceProjectName } : {}),
      ...(row.samplePreviewDataUrl ? { samplePreviewDataUrl: row.samplePreviewDataUrl } : {}),
      ...(row.markLearningDocumentIds ? { markLearningDocumentIds: Object.freeze([...row.markLearningDocumentIds]) } : {}),
      ...(row.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
    })] : []);
    const list: GeneralImageMethodList = { status: 'ready', ...(unavailable.length ? { unavailableMethods: Object.freeze(unavailable.map(row => row.summary)) } : {}), readOnlyHistory: Object.freeze(readOnlyHistory), learning: Object.freeze(learning), selectedLearning: Object.freeze(selectedLearning), methods: Object.freeze(methods), evidence: Object.freeze(hydrated.map(row => ({ methodId: row.version.methodId,
      contentDigest: row.version.contentDigest, summary: row.evidence }))), ...(recipeMeta.length ? { recipeMeta: Object.freeze(recipeMeta) } : {}), selectedEvidence: Object.freeze(selectedEvidence), fence: result.fence };
    unavailableSnapshots.set(list, unavailable);
    return list;
  } catch { return { status: 'unavailable' }; }
}

/** Caller admits only a method with a host-owned successful trial. */
export async function saveProjectMethod(projectId: string, fenceInput: GeneralImageMethodFence, value: GeneralImageMethodVersion, stillAuthorized: () => boolean, valueEvidence: GeneralImageMethodEvidence, preparedReferenceCapability?: unknown, supportSetCapability?: unknown, recipeContext?: MethodProofContext, recipeSaveOptions?: GeneralImageRecipeSaveOptions): Promise<GeneralImageMethodSave> {
  const fence = { ...fenceInput };
  const preparedReference = parseGeneralImageMethodPreparedReferenceCapability(preparedReferenceCapability);
  const supportSet = parseGeneralImageMethodSupportSetCapability(supportSetCapability);
  if (value?.definition?.schema === 'general-image-method-v5' && !matchesGeneralImageMethodSupportSetCapability(value.definition, supportSet)) return { status: 'invalid' };
  if (value?.definition?.schema === 'general-image-method-v4' && !matchesGeneralImageMethodPreparedReferenceCapability(value.definition, preparedReference)) return { status: 'invalid' };
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch)) return { status: 'invalid' };
  // Parsing clones the qualification, so the original object must carry host-issued identity first.
  const originalEvidence = readExactDataRecord(valueEvidence, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification', 'preparation', 'sampleProof'] });
  const localRecipe = value?.definition?.schema === 'general-image-method-v6';
  const parsedOptions = recipeSaveOptions === undefined ? null : readExactDataRecord(recipeSaveOptions, { required: [], optional: ['sourceProjectName', 'samplePreviewDataUrl', 'markLearningDocumentIds', 'provedWithLearnedMarks'] });
  const parsedMarkLearningIds = parsedOptions?.markLearningDocumentIds === undefined ? undefined : parseMarkLearningDocumentIds(parsedOptions.markLearningDocumentIds);
  if (recipeSaveOptions !== undefined && (!localRecipe || !parsedOptions
    || (parsedOptions.sourceProjectName !== undefined && !validSourceProjectName(parsedOptions.sourceProjectName))
    || (parsedOptions.samplePreviewDataUrl !== undefined && !isBoundedLocalLibraryThumbnail(parsedOptions.samplePreviewDataUrl))
    || (parsedOptions.markLearningDocumentIds !== undefined && parsedMarkLearningIds === null)
    || (parsedOptions.provedWithLearnedMarks !== undefined && parsedOptions.provedWithLearnedMarks !== true))) return { status: 'invalid' };
  const sourceProjectName = typeof parsedOptions?.sourceProjectName === 'string' ? parsedOptions.sourceProjectName : undefined;
  const samplePreviewDataUrl = typeof parsedOptions?.samplePreviewDataUrl === 'string' ? parsedOptions.samplePreviewDataUrl : undefined;
  const markLearningDocumentIds = parsedMarkLearningIds ?? undefined;
  const provedWithLearnedMarks = parsedOptions?.provedWithLearnedMarks === true ? true as const : undefined;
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
    const recipeContextBytes = recipeContext ? canonicalStableJson(recipeContext, { ...EVIDENCE_CANONICAL_BUDGET, maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 }) : null;
    if (localRecipe && (!evidence.sampleProof || !recipeContextBytes
      || !await verifyMethodSampleProof(version, evidence.sampleProof, JSON.parse(recipeContextBytes) as MethodProofContext))) return { status: 'invalid' };
    if (await digestGeneralImageMethodDefinition(version.definition) !== version.contentDigest) return { status: 'invalid' };
    if ((await Promise.all([evidence.preparation, evidence.qualification?.preparation].map(async preparation => preparation?.proofRevision !== 'sam-source-reference-v1' || await digestGeneralImageMethodReferenceWitness(preparation.referenceWitness) === preparation.referenceWitnessDigest))).some(valid => !valid)) return { status: 'invalid' };
    // Check digests before the transaction and compare the exact snapshot inside it.
    const snapshot = await listProjectMethods(projectId, preparedReference, supportSet);
    if (snapshot.status !== 'ready') return { status: snapshot.status };
    if (snapshot.fence.incarnation !== fence.incarnation || snapshot.fence.epoch !== fence.epoch) return { status: 'stale' };
    const evidenceHash = await evidenceDigest(version, evidence);
    const snapshotVersions = [...snapshot.methods, ...(snapshot.readOnlyHistory ?? []).map(item => item.version)];
    const snapshotEvidenceRows = [...snapshot.evidence, ...(snapshot.readOnlyHistory ?? []).map(item => ({ methodId: item.version.methodId, contentDigest: item.version.contentDigest, summary: item.evidence }))];
    const snapshotHashes = await Promise.all(snapshotEvidenceRows.map(async item => item.summary.sourceDigest || item.summary.sampleProof ? `${item.methodId}:${item.contentDigest}:${await evidenceDigest(snapshotVersions.find(method => method.methodId === item.methodId && method.contentDigest === item.contentDigest)!, item.summary)}` : `${item.methodId}:${item.contentDigest}:legacy`));
    const snapshotBytes = snapshotVersions.map(item => JSON.stringify(item)).sort().join('\n');
    const snapshotEvidence = snapshotEvidenceRows.map(item => JSON.stringify(item)).sort().join('\n');
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodSave => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch || !stillAuthorized()) return { status: 'stale' };
      if (recipeContext && canonicalStableJson(recipeContext, { ...EVIDENCE_CANONICAL_BUDGET, maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 }) !== recipeContextBytes) return { status: 'stale' };
      const retained = methodRows(rows, projectId).map(row => readUnavailableMethodRow(row, projectId)).filter((row): row is GeneralImageUnavailableMethodRow => row !== null);
      if (retained.map(row => row.bytes).sort().join('\n') !== (unavailableSnapshots.get(snapshot) ?? []).map(row => row.bytes).sort().join('\n')) return { status: 'stale' };
      const current = methodRows(rows, projectId).filter(row => !retained.some(item => item.record.id === (row as { id?: unknown }).id)).map(row => parseRow(row, projectId));
      if (current.some(item => !item)) return { status: 'corrupt' };
      const checked = current as readonly ParsedMethodRow[];
      const methods = checked.map(row => row.version);
      if (checked.map(row => `${row.version.methodId}:${row.version.contentDigest}:${row.evidenceDigest ?? 'legacy'}`).sort().join('\n') !== snapshotHashes.sort().join('\n')) return { status: 'corrupt' };
      if (checked.map(row => JSON.stringify({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, summary: row.evidence })).sort().join('\n') !== snapshotEvidence) return { status: 'corrupt' };
      if (methods.map(item => JSON.stringify(item)).sort().join('\n') !== snapshotBytes) return { status: 'corrupt' };
      const existing = checked.find(item => item.version.methodId === version.methodId && item.version.contentDigest === version.contentDigest);
      if (existing) {
        if (localRecipe) return { status: canonicalStableJson(existing.version, { ...EVIDENCE_CANONICAL_BUDGET, maxDepth: 24 }) === canonicalStableJson(version, { ...EVIDENCE_CANONICAL_BUDGET, maxDepth: 24 }) ? 'existing' : 'invalid' };
        // A stored version keeps its metadata when only accepted evidence changes.
        store.put({ ...existing.record, evidence, evidenceDigest: evidenceHash });
        return { status: 'existing' };
      }
      if (localRecipe && (version.version === 1 ? version.parentDigest !== null
        : !methods.some(item => item.methodId === version.methodId && item.contentDigest === version.parentDigest)
          || version.version !== Math.max(0, ...methods.filter(item => item.methodId === version.methodId).map(item => item.version)) + 1)) return { status: 'invalid' };
      if ([...methods, ...retained.map(row => row.summary)].some(item => item.methodId === version.methodId && item.version === version.version)) return { status: 'corrupt' };
      const identities = [...methods, ...retained.map(row => row.summary)];
      const uniqueMethods = new Set(identities.map(item => item.methodId));
      if ((!uniqueMethods.has(version.methodId) && uniqueMethods.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) || identities.filter(item => item.methodId === version.methodId).length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions) return { status: 'quota' };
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
      });
      return { status: 'saved' };
    });
    if (result.status === 'saved' || result.status === 'existing' && !localRecipe) publishLibraryChange({ kind: 'looks-changed', projectId });
    return result;
  } catch { return { status: 'unavailable' }; }
}

/** The selection is rechecked inside the storage transaction; acceptance alone never writes a method. */
export async function saveProjectRecipeMethod(projectId: string, fence: GeneralImageMethodFence, context: MethodProofContext, proof: MethodSampleProof, stillAuthorized: () => boolean, options?: GeneralImageRecipeSaveOptions): Promise<GeneralImageMethodSave> {
  return saveProjectMethod(projectId, fence, context.version, stillAuthorized, { basis: 'human', requirementCount: proof.trials.length, sampleProof: proof }, undefined, undefined, context, options);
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
