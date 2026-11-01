import { isRecord } from '@/lib/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { readProjectIncarnationV1, runImageMethodTransaction } from '@/lib/library/libraryDb';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageMethodEvidence, type GeneralImageSelectedMethodEvidence } from './methodTypes';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion } from './methodProtocol';
import { isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification, parseGeneralImageMethodQualification } from './methodQualification';

export type { GeneralImageMethodEvidence } from './methodTypes';
export interface GeneralImageMethodFence { readonly incarnation: string; readonly epoch: string }
type LibraryFailure = 'stale' | 'invalid' | 'project-missing' | 'quota' | 'corrupt' | 'unavailable';
export type GeneralImageMethodList = Readonly<{ status: 'ready'; methods: readonly GeneralImageMethodVersion[]; evidence: readonly Readonly<{ methodId: string; contentDigest: string; summary: GeneralImageMethodEvidence }>[]; selectedEvidence: readonly GeneralImageSelectedMethodEvidence[]; fence: GeneralImageMethodFence }> | Readonly<{ status: 'unavailable' | 'project-missing' | 'corrupt' }>;
export type GeneralImageMethodSave = Readonly<{ status: 'saved' | 'existing' | LibraryFailure }>;
export type GeneralImageMethodDelete = Readonly<{ status: 'deleted' | 'missing' | 'invalid' | 'stale' | 'project-missing' | 'unavailable' }>;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// The host's project selection binds intent; this registry only verifies that the prior-trial token came from a checked local record.
const issuedEvidence = new WeakMap<object, string>();
const EVIDENCE_CANONICAL_BUDGET = { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 };
const evidenceIdentity = (item: GeneralImageSelectedMethodEvidence) => canonicalStableJson({ methodId: item.methodId, contentDigest: item.contentDigest,
  sourceDigest: item.sourceDigest, serviceContextDigest: item.serviceContextDigest ?? null, qualification: item.qualification ?? null }, EVIDENCE_CANONICAL_BUDGET);
export function verifyProjectMethodEvidence(items: readonly GeneralImageSelectedMethodEvidence[]): boolean {
  try {
    return Array.isArray(items) && items.every(item => {
      if (typeof item !== 'object' || item === null) return false;
      const issued = issuedEvidence.get(item);
      return issued !== undefined && issued === evidenceIdentity(item)
        && (item.qualification === undefined || isIssuedGeneralImageMethodQualification(item.qualification));
    });
  } catch { return false; }
}
const evidenceDigest = (version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence) => evidence.qualification !== undefined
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
function parseEvidence(value: unknown): GeneralImageMethodEvidence | null {
  const record = readExactDataRecord(value, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification'] });
  const qualification = record?.qualification === undefined ? undefined : parseGeneralImageMethodQualification(record.qualification);
  if (!record || qualification === null || (record.basis !== 'model' && record.basis !== 'human')
    || typeof record.requirementCount !== 'number' || !Number.isSafeInteger(record.requirementCount) || record.requirementCount < 1 || record.requirementCount > 6
    || !(record.sourceDigest === undefined || digest(record.sourceDigest))
    || !(record.serviceContextDigest === undefined || digest(record.serviceContextDigest) && digest(record.sourceDigest))
    || qualification && (!digest(record.sourceDigest) || qualification.serviceContextDigest !== (record.serviceContextDigest ?? null)
      || record.basis === 'human' && qualification.basis !== 'human')) return null;
  return { basis: record.basis, requirementCount: record.requirementCount,
    ...(typeof record.sourceDigest === 'string' ? { sourceDigest: record.sourceDigest } : {}),
    ...(typeof record.serviceContextDigest === 'string' ? { serviceContextDigest: record.serviceContextDigest } : {}),
    ...(qualification ? { qualification } : {}) };
}
function parseRow(value: unknown, projectId: string): Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence; evidenceDigest: string | null }> | null {
  const row = readExactDataRecord(value, { required: ['id', 'projectId', 'version', 'evidence'], optional: ['evidenceDigest'] });
  const version = row ? parseGeneralImageMethodVersion(row.version) : null;
  const evidence = row ? parseEvidence(row.evidence) : null;
  return row && row.projectId === projectId && version && evidence && (version.definition.artifact.kind === 'image-service' || evidence.serviceContextDigest === undefined)
    && (!evidence.qualification || evidence.qualification.methodContentDigest === version.contentDigest
      && (version.definition.artifact.kind !== 'image-service' || evidence.serviceContextDigest !== undefined)) && (row.evidenceDigest === undefined || digest(row.evidenceDigest)) && (!evidence.sourceDigest || digest(row.evidenceDigest)) && row.id === key(projectId, version.methodId, version.contentDigest) ? { version, evidence, evidenceDigest: typeof row.evidenceDigest === 'string' ? row.evidenceDigest : null } : null;
}

/** Local project records contain definitions only; loading never authorizes execution. */
export async function listProjectMethods(projectId: string): Promise<GeneralImageMethodList> {
  if (!validId(projectId)) return { status: 'project-missing' };
  try {
    const identity = await readProjectIncarnationV1(projectId);
    if (!identity) return { status: 'project-missing' };
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store) => {
      if (incarnation !== identity) return null;
      let epoch = epochOf(rows, projectId);
      if (!epoch && !rows.some(row => isRecord(row) && row.id === fenceKey(projectId))) { epoch = crypto.randomUUID(); store.put({ id: fenceKey(projectId), epoch }); }
      return epoch ? { rows: methodRows(rows, projectId), fence: { incarnation, epoch } } : null;
    });
    if (!result) return { status: 'corrupt' };
    if (result.rows.length > GENERAL_IMAGE_METHOD_LIMITS.projectMethods * GENERAL_IMAGE_METHOD_LIMITS.projectVersions) return { status: 'corrupt' };
    const parsed = result.rows.map(row => parseRow(row, projectId));
    if (parsed.some(item => item === null)) return { status: 'corrupt' };
    const checked = parsed as Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence; evidenceDigest: string | null }>[];
    const methods = checked.map(row => row.version);
    if ((await Promise.all(methods.map(async item => await digestGeneralImageMethodDefinition(item.definition) === item.contentDigest))).some(valid => !valid)) return { status: 'corrupt' };
    if ((await Promise.all(checked.map(async row => row.evidenceDigest === null || await evidenceDigest(row.version, row.evidence) === row.evidenceDigest))).some(valid => !valid)) return { status: 'corrupt' };
    const snapshotRows = result.rows.map(row => JSON.stringify(row)).sort().join('\n');
    const stillCurrent = await runImageMethodTransaction(projectId, 'readonly', (incarnation, rows) => incarnation === result.fence.incarnation && epochOf(rows, projectId) === result.fence.epoch && methodRows(rows, projectId).map(row => JSON.stringify(row)).sort().join('\n') === snapshotRows);
    if (!stillCurrent) return { status: 'corrupt' };
    const hydrated = checked.map(row => {
      const qualification = row.evidence.qualification ? issueGeneralImageMethodQualification(row.evidence.qualification) : undefined;
      if (qualification === null) throw new Error('Invalid stored method qualification.');
      return { ...row, evidence: Object.freeze({ ...row.evidence, ...(qualification ? { qualification } : {}) }) };
    });
    const selectedEvidence = hydrated.flatMap(row => {
      if (!row.evidence.sourceDigest) return [];
      const item = Object.freeze({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, sourceDigest: row.evidence.sourceDigest,
        ...(row.evidence.serviceContextDigest ? { serviceContextDigest: row.evidence.serviceContextDigest } : {}),
        ...(row.evidence.qualification ? { qualification: row.evidence.qualification } : {}) });
      issuedEvidence.set(item, evidenceIdentity(item)); return [item];
    });
    return { status: 'ready', methods: Object.freeze(methods), evidence: Object.freeze(hydrated.map(row => ({ methodId: row.version.methodId,
      contentDigest: row.version.contentDigest, summary: row.evidence }))), selectedEvidence: Object.freeze(selectedEvidence), fence: result.fence };
  } catch { return { status: 'unavailable' }; }
}

/** Caller admits only a method with a host-owned successful trial. */
export async function saveProjectMethod(projectId: string, fence: GeneralImageMethodFence, value: GeneralImageMethodVersion, stillAuthorized: () => boolean, valueEvidence: GeneralImageMethodEvidence): Promise<GeneralImageMethodSave> {
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch)) return { status: 'invalid' };
  // Parsing clones the qualification, so the original object must carry host-issued identity first.
  const originalEvidence = readExactDataRecord(valueEvidence, { required: ['basis', 'requirementCount'], optional: ['sourceDigest', 'serviceContextDigest', 'qualification'] });
  if (!originalEvidence || !isIssuedGeneralImageMethodQualification(originalEvidence.qualification)) return { status: 'invalid' };
  const version = parseGeneralImageMethodVersion(value);
  const evidence = parseEvidence(valueEvidence);
  if (!version || !evidence?.sourceDigest || !evidence.qualification || typeof stillAuthorized !== 'function') return { status: 'invalid' };
  if (evidence.qualification.methodContentDigest !== version.contentDigest
    || version.definition.artifact.kind === 'image-service' && !evidence.serviceContextDigest
    || version.definition.artifact.kind !== 'image-service' && evidence.serviceContextDigest !== undefined) return { status: 'invalid' };
  try {
    if (await digestGeneralImageMethodDefinition(version.definition) !== version.contentDigest) return { status: 'invalid' };
    // Check digests before the transaction and compare the exact snapshot inside it.
    const snapshot = await listProjectMethods(projectId);
    if (snapshot.status !== 'ready') return { status: snapshot.status };
    if (snapshot.fence.incarnation !== fence.incarnation || snapshot.fence.epoch !== fence.epoch) return { status: 'stale' };
    const evidenceHash = await evidenceDigest(version, evidence);
    const snapshotHashes = await Promise.all(snapshot.evidence.map(async item => item.summary.sourceDigest ? `${item.methodId}:${item.contentDigest}:${await evidenceDigest(snapshot.methods.find(method => method.methodId === item.methodId && method.contentDigest === item.contentDigest)!, item.summary)}` : `${item.methodId}:${item.contentDigest}:legacy`));
    const snapshotBytes = snapshot.methods.map(item => JSON.stringify(item)).sort().join('\n');
    const snapshotEvidence = snapshot.evidence.map(item => JSON.stringify(item)).sort().join('\n');
    return await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodSave => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch || !stillAuthorized()) return { status: 'stale' };
      const current = methodRows(rows, projectId).map(row => parseRow(row, projectId));
      if (current.some(item => !item)) return { status: 'corrupt' };
      const checked = current as Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence; evidenceDigest: string | null }>[];
      const methods = checked.map(row => row.version);
      if (checked.map(row => `${row.version.methodId}:${row.version.contentDigest}:${row.evidenceDigest ?? 'legacy'}`).sort().join('\n') !== snapshotHashes.sort().join('\n')) return { status: 'corrupt' };
      if (checked.map(row => JSON.stringify({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, summary: row.evidence })).sort().join('\n') !== snapshotEvidence) return { status: 'corrupt' };
      if (methods.map(item => JSON.stringify(item)).sort().join('\n') !== snapshotBytes) return { status: 'corrupt' };
      const existing = checked.find(item => item.version.methodId === version.methodId && item.version.contentDigest === version.contentDigest);
      if (existing) {
        // A stored version keeps its metadata when only accepted evidence changes.
        store.put({ id: key(projectId, version.methodId, version.contentDigest), projectId, version: existing.version, evidence, evidenceDigest: evidenceHash });
        return { status: 'existing' };
      }
      if (methods.some(item => item.methodId === version.methodId && item.version === version.version)) return { status: 'corrupt' };
      const uniqueMethods = new Set(methods.map(item => item.methodId));
      if ((!uniqueMethods.has(version.methodId) && uniqueMethods.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) || methods.filter(item => item.methodId === version.methodId).length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions) return { status: 'quota' };
      store.put({ id: key(projectId, version.methodId, version.contentDigest), projectId, version, evidence, evidenceDigest: evidenceHash });
      return { status: 'saved' };
    });
  } catch { return { status: 'unavailable' }; }
}

export async function deleteProjectMethod(projectId: string, fence: GeneralImageMethodFence, methodId: string, contentDigest: string): Promise<GeneralImageMethodDelete> {
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch) || !validId(methodId) || !digest(contentDigest)) return { status: 'invalid' };
  try {
    return await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodDelete => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch) return { status: 'stale' };
      const rowKey = key(projectId, methodId, contentDigest);
      if (!rows.some(row => readExactDataRecord(row, { required: ['id', 'projectId', 'version', 'evidence'], optional: ['evidenceDigest'] })?.id === rowKey)) return { status: 'missing' };
      store.delete(rowKey);
      return { status: 'deleted' };
    });
  } catch { return { status: 'unavailable' }; }
}
