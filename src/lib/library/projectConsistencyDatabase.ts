/** The database behind Check Consistency (`projectConsistencyStore`) and its deletion, which the installed app runs offline when a project goes. */
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

export const CONSISTENCY_DATABASE = 'gimpshop-project-consistency';
export const CONSISTENCY_PHOTOS = 'photos';
export const CONSISTENCY_SETTINGS = 'settings';
export const CONSISTENCY_FAILED = 'Consistency results are unavailable.';

export interface ConsistencyProjectKey { readonly id: string; readonly createdAt: number }

export const consistencyDatabase = createIndexedDbEnvelope({
  databaseName: CONSISTENCY_DATABASE,
  version: 1,
  messages: { unavailable: CONSISTENCY_FAILED, openFailed: CONSISTENCY_FAILED, blocked: CONSISTENCY_FAILED, timeout: CONSISTENCY_FAILED, transactionAborted: CONSISTENCY_FAILED, transactionFailed: CONSISTENCY_FAILED },
  upgrade(db) {
    const photos = db.createObjectStore(CONSISTENCY_PHOTOS, { keyPath: ['projectId', 'projectCreatedAt', 'refId'] });
    photos.createIndex('byMeasuredAt', 'measuredAt');
    db.createObjectStore(CONSISTENCY_SETTINGS, { keyPath: ['projectId', 'projectCreatedAt'] });
  },
});
export const consistencyRequest = <T>(value: IDBRequest<T>) => idbRequestResult(value, CONSISTENCY_FAILED);
export const consistencyRowsOf = ({ id, createdAt }: ConsistencyProjectKey) => IDBKeyRange.bound([id, createdAt], [id, createdAt, []]);

/** Everything kept here for one project, when the project is deleted for good. */
export async function deleteProjectConsistency(project: ConsistencyProjectKey): Promise<void> {
  await consistencyDatabase.transact([CONSISTENCY_PHOTOS, CONSISTENCY_SETTINGS], 'readwrite', async tx => {
    tx.objectStore(CONSISTENCY_PHOTOS).delete(consistencyRowsOf(project));
    tx.objectStore(CONSISTENCY_SETTINGS).delete([project.id, project.createdAt]);
  });
}
