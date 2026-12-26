import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { SIMILAR_GRID_LEN, SIMILAR_SHOT_FEATURE_VERSION, type SimilarShotFeature } from './similarShotFeatures';

export const SIMILAR_SHOTS_DB_NAME = 'gimpshop-project-similar-shots';
const STORE = 'features';
const FAILED = 'Similar-shot analysis cache could not be accessed.';

export interface SimilarShotProjectKey { readonly projectId: string; readonly projectCreatedAt: number }
export interface StoredSimilarShotFeatureRow {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly photoId: string;
  readonly thumbnailKey: string;
  readonly featureVersion: number;
  readonly feature: SimilarShotFeature;
  readonly savedAt: number;
}

const range = (k: SimilarShotProjectKey) => IDBKeyRange.bound([k.projectId, k.projectCreatedAt], [k.projectId, k.projectCreatedAt, []]);
const makeEnv = (factory?: IDBFactory): IndexedDbEnvelope => createIndexedDbEnvelope({
  databaseName: SIMILAR_SHOTS_DB_NAME, version: 1, ...(factory ? { indexedDb: factory } : {}), syncOpenFailureFallback: FAILED,
  upgrade: db => { if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: ['projectId', 'projectCreatedAt', 'photoId'] }); },
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
});

let defaultEnv: IndexedDbEnvelope | null = null;

export function createSimilarShotCacheStore(factory?: IDBFactory) {
  const env = factory ? makeEnv(factory) : (defaultEnv ??= makeEnv());
  return {
    async readProjectFeatures(key: SimilarShotProjectKey): Promise<Map<string, StoredSimilarShotFeatureRow>> {
      const out = new Map<string, StoredSimilarShotFeatureRow>();
      try {
        await env.transact([STORE], 'readonly', async tx => {
          for (const raw of await idbRequestResult<unknown[]>(tx.objectStore(STORE).getAll(range(key)), FAILED)) {
            const r = raw as Partial<StoredSimilarShotFeatureRow> | null;
            if (r?.photoId && r.thumbnailKey && r.featureVersion === SIMILAR_SHOT_FEATURE_VERSION
              && r.feature?.version === SIMILAR_SHOT_FEATURE_VERSION && r.feature.lumaGrid?.length === SIMILAR_GRID_LEN) {
              out.set(r.photoId, r as StoredSimilarShotFeatureRow);
            }
          }
        });
      } catch { /* Non-fatal; caller recomputes. */ }
      return out;
    },
    async writeProjectFeatures(rows: readonly StoredSimilarShotFeatureRow[]): Promise<void> {
      if (!rows.length) return;
      try { await env.transact([STORE], 'readwrite', async tx => { const s = tx.objectStore(STORE); for (const row of rows) s.put(row); }); }
      catch { /* Best-effort local cache. */ }
    },
    async pruneProjectFeatures(key: SimilarShotProjectKey, keepIds: ReadonlySet<string>): Promise<void> {
      try {
        await env.transact([STORE], 'readwrite', async tx => {
          const s = tx.objectStore(STORE);
          for (const k of await idbRequestResult<IDBValidKey[]>(s.getAllKeys(range(key)), FAILED)) {
            if (Array.isArray(k) && typeof k[2] === 'string' && !keepIds.has(k[2])) s.delete(k);
          }
        });
      } catch { /* Best-effort pruning. */ }
    },
  };
}

let sharedStore: ReturnType<typeof createSimilarShotCacheStore> | null = null;
export const similarShotCacheStore = () => (sharedStore ??= createSimilarShotCacheStore());
