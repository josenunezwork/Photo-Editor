import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import { isRecord } from '@/lib/guards';
import { readMethodReviewQueue, type MethodReviewQueue } from './methodEscalation';
import { isApprovedProjectRoleMethod, readProjectRoleMethod, type ProjectRoleMethod } from './projectMethodSynthesis';

type Scope = Readonly<{ id: string; createdAt: number }>;
const methodPrefix = (id: string) => `["image-role-method",${JSON.stringify(id)},`;
const queuePrefix = (id: string) => `["image-role-queue",${JSON.stringify(id)},`;
const methodKey = (id: string, method: ProjectRoleMethod) =>
  JSON.stringify(['image-role-method', id, method.methodId, method.contentDigest]);
const queueKey = (id: string, method: ProjectRoleMethod) =>
  JSON.stringify(['image-role-queue', id, method.methodId, method.contentDigest]);

function scopedRows(rows: readonly unknown[], prefix: string): Record<string, unknown>[] {
  return rows.filter(row => isRecord(row) && typeof row.id === 'string' && row.id.startsWith(prefix)) as Record<string, unknown>[];
}

export async function listProjectRoleMethods(scope: Scope): Promise<Readonly<{
  incarnation: string; methods: readonly ProjectRoleMethod[]; queues: ReadonlyMap<string, MethodReviewQueue>;
}> | null> {
  const expectedIncarnation = await readProjectIncarnationV1(scope.id, scope.createdAt);
  if (!expectedIncarnation) return null;
  const snapshot = await runImageMethodTransaction(scope.id, 'readonly', (incarnation, rows, _store, project) =>
    incarnation === expectedIncarnation && project?.createdAt === scope.createdAt ? { incarnation, rows } : null, 'role');
  if (!snapshot) return null;
  const methods = new Map<string, ProjectRoleMethod>();
  for (const row of scopedRows(snapshot.rows, methodPrefix(scope.id))) {
    if (row.incarnation !== snapshot.incarnation) continue;
    const method = await readProjectRoleMethod(row.method);
    if (!method || row.id !== methodKey(scope.id, method)) continue;
    const previous = methods.get(method.methodId);
    if (!previous || previous.version < method.version) methods.set(method.methodId, method);
  }
  const queues = new Map<string, MethodReviewQueue>();
  for (const row of scopedRows(snapshot.rows, queuePrefix(scope.id))) {
    if (row.incarnation !== snapshot.incarnation) continue;
    const queue = readMethodReviewQueue(row.queue);
    const method = [...methods.values()].find(candidate => candidate.contentDigest === queue?.methodDigest);
    if (queue && method && row.id === queueKey(scope.id, method)) queues.set(method.contentDigest, queue);
  }
  return { incarnation: snapshot.incarnation, methods: [...methods.values()], queues };
}

export async function saveProjectRoleMethod(scope: Scope, expectedIncarnation: string, method: ProjectRoleMethod,
  stillAuthorized: () => boolean): Promise<boolean> {
  if (!isApprovedProjectRoleMethod(method)) return false;
  return runImageMethodTransaction(scope.id, 'readwrite', (incarnation, rows, store, project) => {
    if (!incarnation || incarnation !== expectedIncarnation || project?.createdAt !== scope.createdAt || !stillAuthorized()) return false;
    if (method.proof.samples.some(sample => project.documents.filter(doc => doc.id === sample.photoId).length !== 1)) return false;
    const versions = scopedRows(rows, methodPrefix(scope.id)).filter(row => row.incarnation === incarnation && isRecord(row.method)
      && row.method.methodId === method.methodId);
    const id = methodKey(scope.id, method);
    if (versions.some(row => row.id === id)) return true;
    const parent = versions.find(row => isRecord(row.method) && row.method.version === method.version - 1
      && row.method.contentDigest === method.parentDigest);
    if (versions.length !== method.version - 1 || (method.version > 1 && !parent)) return false;
    store.add({ id, incarnation, method });
    return true;
  }, 'role');
}

export async function saveProjectRoleQueue(scope: Scope, expectedIncarnation: string, method: ProjectRoleMethod,
  input: MethodReviewQueue, stillAuthorized: () => boolean): Promise<boolean> {
  const queue = readMethodReviewQueue(input);
  if (!isApprovedProjectRoleMethod(method) || !queue || queue.methodDigest !== method.contentDigest) return false;
  return runImageMethodTransaction(scope.id, 'readwrite', (incarnation, rows, store, project) => {
    if (!incarnation || incarnation !== expectedIncarnation || project?.createdAt !== scope.createdAt || !stillAuthorized()
      || !rows.some(row => isRecord(row) && row.id === methodKey(scope.id, method) && row.incarnation === incarnation)
      || queue.requests.some(request => project.documents.filter(doc => doc.id === request.photo).length !== 1)) return false;
    store.put({ id: queueKey(scope.id, method), incarnation, queue });
    return true;
  }, 'role');
}
