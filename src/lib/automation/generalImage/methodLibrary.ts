import { isRecord } from '@/lib/guards';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { readProjectIncarnationV1, runImageMethodTransaction } from '@/lib/library/libraryDb';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from './methodTypes';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion } from './methodProtocol';

export interface GeneralImageMethodEvidence { readonly basis: 'model' | 'human'; readonly requirementCount: number }
export interface GeneralImageMethodFence { readonly incarnation: string; readonly epoch: string }
type LibraryFailure = 'stale' | 'invalid' | 'project-missing' | 'quota' | 'corrupt' | 'unavailable';
export type GeneralImageMethodList = Readonly<{ status: 'ready'; methods: readonly GeneralImageMethodVersion[]; evidence: readonly Readonly<{ methodId: string; contentDigest: string; summary: GeneralImageMethodEvidence }>[]; fence: GeneralImageMethodFence }> | Readonly<{ status: 'unavailable' | 'project-missing' | 'corrupt' }>;
export type GeneralImageMethodSave = Readonly<{ status: 'saved' | 'existing' | LibraryFailure }>;
export type GeneralImageMethodDelete = Readonly<{ status: 'deleted' | 'missing' | 'invalid' | 'stale' | 'project-missing' | 'unavailable' }>;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const key = (projectId: string, methodId: string, contentDigest: string) => JSON.stringify(['image-method', projectId, methodId, contentDigest]);
const fenceKey = (projectId: string) => JSON.stringify(['image-method-fence', projectId]);
const epochOf = (rows: readonly unknown[], projectId: string): string | null => {
  const matches = rows.filter(row => readExactDataRecord(row, { required: ['id', 'epoch'] })?.id === fenceKey(projectId));
  if (matches.length !== 1) return null;
  const row = readExactDataRecord(matches[0], { required: ['id', 'epoch'] });
  return row && validId(row.epoch) ? row.epoch : null;
};
const methodRows = (rows: readonly unknown[], projectId: string) => rows.filter(row => readExactDataRecord(row, { required: ['id', 'epoch'] })?.id !== fenceKey(projectId));

function parseEvidence(value: unknown): GeneralImageMethodEvidence | null {
  const record = readExactDataRecord(value, { required: ['basis', 'requirementCount'] });
  return record && (record.basis === 'model' || record.basis === 'human') && typeof record.requirementCount === 'number' && Number.isSafeInteger(record.requirementCount) && record.requirementCount > 0 && record.requirementCount <= 6 ? { basis: record.basis, requirementCount: record.requirementCount } : null;
}
function parseRow(value: unknown, projectId: string): Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence }> | null {
  const row = readExactDataRecord(value, { required: ['id', 'projectId', 'version', 'evidence'] });
  const version = row ? parseGeneralImageMethodVersion(row.version) : null;
  const evidence = row ? parseEvidence(row.evidence) : null;
  return row && row.projectId === projectId && version && evidence && row.id === key(projectId, version.methodId, version.contentDigest) ? { version, evidence } : null;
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
    const checked = parsed as Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence }>[];
    const methods = checked.map(row => row.version);
    if ((await Promise.all(methods.map(async item => await digestGeneralImageMethodDefinition(item.definition) === item.contentDigest))).some(valid => !valid)) return { status: 'corrupt' };
    return { status: 'ready', methods: Object.freeze(methods), evidence: Object.freeze(checked.map(row => ({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, summary: row.evidence }))), fence: result.fence };
  } catch { return { status: 'unavailable' }; }
}

/** Caller admits only a method with a host-owned successful trial. */
export async function saveProjectMethod(projectId: string, fence: GeneralImageMethodFence, value: GeneralImageMethodVersion, stillAuthorized: () => boolean, valueEvidence: GeneralImageMethodEvidence): Promise<GeneralImageMethodSave> {
  if (!validId(projectId) || !validId(fence?.incarnation) || !validId(fence?.epoch)) return { status: 'invalid' };
  const version = parseGeneralImageMethodVersion(value);
  const evidence = parseEvidence(valueEvidence);
  if (!version || !evidence || typeof stillAuthorized !== 'function') return { status: 'invalid' };
  try {
    if (await digestGeneralImageMethodDefinition(version.definition) !== version.contentDigest) return { status: 'invalid' };
    // Check digests before the transaction and compare the exact snapshot inside it.
    const snapshot = await listProjectMethods(projectId);
    if (snapshot.status !== 'ready') return { status: snapshot.status };
    if (snapshot.fence.incarnation !== fence.incarnation || snapshot.fence.epoch !== fence.epoch) return { status: 'stale' };
    const snapshotBytes = snapshot.methods.map(item => JSON.stringify(item)).sort().join('\n');
    const snapshotEvidence = snapshot.evidence.map(item => JSON.stringify(item)).sort().join('\n');
    return await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): GeneralImageMethodSave => {
      if (!incarnation) return { status: 'project-missing' };
      if (incarnation !== fence.incarnation || epochOf(rows, projectId) !== fence.epoch || !stillAuthorized()) return { status: 'stale' };
      const current = methodRows(rows, projectId).map(row => parseRow(row, projectId));
      if (current.some(item => !item)) return { status: 'corrupt' };
      const checked = current as Readonly<{ version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence }>[];
      const methods = checked.map(row => row.version);
      if (checked.map(row => JSON.stringify({ methodId: row.version.methodId, contentDigest: row.version.contentDigest, summary: row.evidence })).sort().join('\n') !== snapshotEvidence) return { status: 'corrupt' };
      if (methods.map(item => JSON.stringify(item)).sort().join('\n') !== snapshotBytes) return { status: 'corrupt' };
      if (methods.some(item => item.methodId === version.methodId && item.contentDigest === version.contentDigest)) return { status: 'existing' };
      if (methods.some(item => item.methodId === version.methodId && item.version === version.version)) return { status: 'corrupt' };
      const uniqueMethods = new Set(methods.map(item => item.methodId));
      if ((!uniqueMethods.has(version.methodId) && uniqueMethods.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) || methods.filter(item => item.methodId === version.methodId).length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions) return { status: 'quota' };
      store.put({ id: key(projectId, version.methodId, version.contentDigest), projectId, version, evidence });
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
      if (!rows.some(row => readExactDataRecord(row, { required: ['id', 'projectId', 'version', 'evidence'] })?.id === rowKey)) return { status: 'missing' };
      store.delete(rowKey);
      return { status: 'deleted' };
    });
  } catch { return { status: 'unavailable' }; }
}
