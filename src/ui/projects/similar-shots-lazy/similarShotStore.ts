/**
 * Local per-project IndexedDB cache for similar-shot fingerprints and quality
 * measurements (`gimpshop-project-similar-shots`).
 *
 * Uses its own dedicated database beside the library so older builds never open
 * it, upgrades never touch `gimpshop-library`, and nothing here is synced or
 * uploaded. Each photo row is keyed by `[projectId, projectCreatedAt, photoId]`
 * and validated against its exact `thumbnailKey` and `featureVersion` so edited
 * or replaced photos re-analyze automatically while unchanged photos load at once.
 */

import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import {
  SIMILAR_COLOR_SUMMARY_LEN,
  SIMILAR_GRID_LEN,
  SIMILAR_HOG_LEN,
  SIMILAR_SHOT_FEATURE_VERSION,
  type SimilarShotFeature,
} from './similarShotFeatures';

export const SIMILAR_SHOTS_DB_NAME = 'gimpshop-project-similar-shots';
export const SIMILAR_SHOTS_DB_VERSION = 1;

const FEATURES_STORE = 'features';
const FAILED_MESSAGE = 'Similar-shot analysis cache could not be accessed.';

export interface SimilarShotProjectKey {
  readonly projectId: string;
  readonly projectCreatedAt: number;
}

export interface StoredSimilarShotFeatureRow {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly photoId: string;
  readonly thumbnailKey: string;
  readonly featureVersion: number;
  readonly feature: SimilarShotFeature;
  readonly savedAt: number;
}

function createEnvelope(factory?: IDBFactory): IndexedDbEnvelope {
  return createIndexedDbEnvelope({
    databaseName: SIMILAR_SHOTS_DB_NAME,
    version: SIMILAR_SHOTS_DB_VERSION,
    ...(factory ? { indexedDb: factory } : {}),
    syncOpenFailureFallback: FAILED_MESSAGE,
    upgrade: db => {
      if (!db.objectStoreNames.contains(FEATURES_STORE)) {
        db.createObjectStore(FEATURES_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'photoId'] });
      }
    },
    messages: {
      unavailable: FAILED_MESSAGE,
      openFailed: FAILED_MESSAGE,
      blocked: FAILED_MESSAGE,
      timeout: FAILED_MESSAGE,
      transactionAborted: FAILED_MESSAGE,
      transactionFailed: FAILED_MESSAGE,
    },
  });
}

let defaultEnvelope: IndexedDbEnvelope | null = null;
function sharedEnvelope(): IndexedDbEnvelope {
  if (!defaultEnvelope) defaultEnvelope = createEnvelope();
  return defaultEnvelope;
}

function isNumberArrayOfLength(value: unknown, length: number): value is readonly number[] {
  return Array.isArray(value) && value.length === length && typeof value[0] === 'number';
}

function isValidFeature(value: unknown): value is SimilarShotFeature {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return f.version === SIMILAR_SHOT_FEATURE_VERSION
    && typeof f.aspectRatio === 'number' && Number.isFinite(f.aspectRatio)
    && isNumberArrayOfLength(f.lumaGrid, SIMILAR_GRID_LEN)
    && isNumberArrayOfLength(f.chromaA, SIMILAR_GRID_LEN)
    && isNumberArrayOfLength(f.chromaB, SIMILAR_GRID_LEN)
    && isNumberArrayOfLength(f.edgeGrid, SIMILAR_GRID_LEN)
    && isNumberArrayOfLength(f.fgWeight, SIMILAR_GRID_LEN)
    && isNumberArrayOfLength(f.hog, SIMILAR_HOG_LEN)
    && isNumberArrayOfLength(f.colorSummary, SIMILAR_COLOR_SUMMARY_LEN)
    && typeof f.subjectSharpness === 'number' && Number.isFinite(f.subjectSharpness)
    && typeof f.borderCutScore === 'number' && Number.isFinite(f.borderCutScore)
    && Array.isArray(f.borderEdges) && f.borderEdges.length === 4;
}

function parseRow(raw: unknown): StoredSimilarShotFeatureRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (
    typeof row.projectId !== 'string'
    || typeof row.projectCreatedAt !== 'number'
    || typeof row.photoId !== 'string'
    || typeof row.thumbnailKey !== 'string'
    || row.featureVersion !== SIMILAR_SHOT_FEATURE_VERSION
    || typeof row.savedAt !== 'number'
    || !isValidFeature(row.feature)
  ) {
    return null;
  }
  return {
    projectId: row.projectId,
    projectCreatedAt: row.projectCreatedAt,
    photoId: row.photoId,
    thumbnailKey: row.thumbnailKey,
    featureVersion: row.featureVersion,
    feature: row.feature,
    savedAt: row.savedAt,
  };
}

const projectRange = (key: SimilarShotProjectKey) =>
  IDBKeyRange.bound([key.projectId, key.projectCreatedAt], [key.projectId, key.projectCreatedAt, []]);

export interface SimilarShotCacheStore {
  readonly readProjectFeatures: (key: SimilarShotProjectKey) => Promise<Map<string, StoredSimilarShotFeatureRow>>;
  readonly writeProjectFeatures: (rows: readonly StoredSimilarShotFeatureRow[]) => Promise<void>;
  readonly pruneProjectFeatures: (key: SimilarShotProjectKey, keepPhotoIds: ReadonlySet<string>) => Promise<void>;
}

export function createSimilarShotCacheStore(factory?: IDBFactory): SimilarShotCacheStore {
  const env = factory ? createEnvelope(factory) : sharedEnvelope();

  return {
    async readProjectFeatures(key) {
      const result = new Map<string, StoredSimilarShotFeatureRow>();
      try {
        await env.transact([FEATURES_STORE], 'readonly', async tx => {
          const store = tx.objectStore(FEATURES_STORE);
          const rawRows = await idbRequestResult<unknown[]>(store.getAll(projectRange(key)), FAILED_MESSAGE);
          for (const raw of rawRows) {
            const parsed = parseRow(raw);
            if (parsed) result.set(parsed.photoId, parsed);
          }
        });
      } catch {
        // Cache read failure is non-fatal; caller recomputes on demand.
      }
      return result;
    },

    async writeProjectFeatures(rows) {
      if (rows.length === 0) return;
      try {
        await env.transact([FEATURES_STORE], 'readwrite', async tx => {
          const store = tx.objectStore(FEATURES_STORE);
          for (const row of rows) {
            store.put(row);
          }
        });
      } catch {
        // Best-effort local cache; analysis results remain in memory for the session.
      }
    },

    async pruneProjectFeatures(key, keepPhotoIds) {
      try {
        await env.transact([FEATURES_STORE], 'readwrite', async tx => {
          const store = tx.objectStore(FEATURES_STORE);
          const keys = await idbRequestResult<IDBValidKey[]>(store.getAllKeys(projectRange(key)), FAILED_MESSAGE);
          for (const fullKey of keys) {
            if (Array.isArray(fullKey) && typeof fullKey[2] === 'string' && !keepPhotoIds.has(fullKey[2])) {
              store.delete(fullKey);
            }
          }
        });
      } catch {
        // Best-effort pruning.
      }
    },
  };
}

let defaultStore: SimilarShotCacheStore | null = null;
export function similarShotCacheStore(): SimilarShotCacheStore {
  if (!defaultStore) defaultStore = createSimilarShotCacheStore();
  return defaultStore;
}
