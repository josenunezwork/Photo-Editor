import { create, type StoreApi, type UseBoundStore } from 'zustand';

import {
  automationJobsDatabase,
  type AutomationJobControlAction,
  type AutomationJobMutationResult,
  type AutomationJobRecord,
  type AutomationJobSubmission,
  type AutomationJobSubmitResult,
  type AutomationJobsDatabase,
  type AutomationJobListResult,
} from '@/lib/automation/project/jobs/index';

export type AutomationJobsHydrationState = 'idle' | 'loading' | 'ready' | 'error';

export interface AutomationJobsState {
  hydrationState: AutomationJobsHydrationState;
  jobs: AutomationJobRecord[];
  corruptCount: number;
  /** Fatal only when there is no usable local snapshot to render. */
  error: string | null;
  /** A refresh failed after a usable snapshot was already retained. */
  refreshError: string | null;
  /** A local control write failed; cached Jobs remain safe to operate on. */
  mutationError: string | null;
  hydrate: () => Promise<void>;
  refresh: () => Promise<void>;
  submit: (submission: AutomationJobSubmission) => Promise<AutomationJobSubmitResult>;
  requestControl: (jobId: string, action: AutomationJobControlAction, requestedBy: string) => Promise<AutomationJobMutationResult>;
  setPinned: (jobId: string, pinned: boolean) => Promise<AutomationJobMutationResult>;
  setNotBefore: (jobId: string, notBeforeAt: number | null) => Promise<AutomationJobMutationResult>;
  markReviewed: (jobId: string) => Promise<AutomationJobMutationResult>;
}

function sorted(records: readonly AutomationJobRecord[]): AutomationJobRecord[] {
  return [...records].sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
}

function upsert(records: readonly AutomationJobRecord[], job: AutomationJobRecord): AutomationJobRecord[] {
  return sorted([...records.filter((candidate) => candidate.id !== job.id), job]);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message || 'Automation jobs could not be loaded.';
}

/**
 * Creates the hydrated in-memory cache around a supplied durable jobs database.
 * The injection seam keeps tests isolated and lets future workers own separate
 * database instances without adding Zustand persistence middleware.
 */
export function createAutomationJobsStore(
  database: AutomationJobsDatabase = automationJobsDatabase,
): UseBoundStore<StoreApi<AutomationJobsState>> {
  return create<AutomationJobsState>((set) => {
    // A database list is a point-in-time snapshot.  Keep an in-memory fence as
    // well as the durable job fences so an older IndexedDB request cannot put
    // the UI back in time after a newer refresh or local mutation completes.
    let snapshotGeneration = 0;
    let snapshotEpoch = 0;
    let lastGoodSnapshot: AutomationJobListResult | null = null;
    let lastGoodSnapshotEpoch = -1;
    let lastGoodSnapshotGeneration = -1;
    let lastAppliedSnapshotGeneration = -1;
    let latestSnapshotErrorGeneration = -1;
    let latestSnapshotErrorMessage: string | null = null;
    // A list started before a failed local control write cannot confirm that
    // write's eventual state. Capture this fence with each list so only a
    // subsequently-started, current snapshot can clear mutation health.
    let mutationErrorGeneration = 0;
    let hasUsableSnapshot = false;
    let hydrationPromise: Promise<void> | null = null;
    let mutationReconciliationPromise: Promise<void> | null = null;

    const invalidateSnapshots = (): void => {
      snapshotGeneration += 1;
      snapshotEpoch += 1;
      latestSnapshotErrorGeneration = -1;
      latestSnapshotErrorMessage = null;
    };

    const publishSnapshot = (
      result: AutomationJobListResult,
      generation: number,
      refreshError: string | null,
      confirmsMutationHealth = false,
    ): void => {
      if (generation < lastAppliedSnapshotGeneration) return;
      lastAppliedSnapshotGeneration = generation;
      hasUsableSnapshot = true;
      set((state) => ({
        hydrationState: 'ready',
        jobs: result.jobs,
        corruptCount: result.corruptCount,
        error: null,
        refreshError,
        mutationError: confirmsMutationHealth ? null : state.mutationError,
      }));
    };

    const refreshSnapshot = async (): Promise<boolean> => {
      const generation = ++snapshotGeneration;
      const epoch = snapshotEpoch;
      const startingMutationErrorGeneration = mutationErrorGeneration;
      try {
        const result = await database.list();
        // Retain only the newest successful list in an epoch. This includes
        // empty lists: they are valid, usable snapshots rather than absence.
        if (epoch === snapshotEpoch && generation > lastGoodSnapshotGeneration) {
          lastGoodSnapshot = result;
          lastGoodSnapshotEpoch = epoch;
          lastGoodSnapshotGeneration = generation;
        }
        if (generation === snapshotGeneration) {
          latestSnapshotErrorGeneration = -1;
          latestSnapshotErrorMessage = null;
          publishSnapshot(result, generation, null, startingMutationErrorGeneration === mutationErrorGeneration);
          return true;
        }
        // A stale list can recover a failed current list only when it is the
        // newest same-epoch candidate. It otherwise stays invisible.
        if (epoch === snapshotEpoch && latestSnapshotErrorGeneration === snapshotGeneration && lastGoodSnapshotGeneration === generation) {
          publishSnapshot(result, generation, latestSnapshotErrorMessage);
        }
        return false;
      } catch (error) {
        if (generation === snapshotGeneration) {
          latestSnapshotErrorGeneration = generation;
          const message = errorMessage(error);
          latestSnapshotErrorMessage = message;
          const fallback = lastGoodSnapshotEpoch === epoch ? lastGoodSnapshot : null;
          if (fallback) publishSnapshot(fallback, lastGoodSnapshotGeneration, message);
          else if (hasUsableSnapshot) set({ hydrationState: 'ready', error: null, refreshError: message });
          else set({ hydrationState: 'error', error: message, refreshError: null });
        }
        throw error;
      }
    };

    const reconcileAfterMutation = (): void => {
      // The durable mutation is already reflected optimistically. A fresh list
      // completes any interrupted initial hydration without risking an
      // unhandled background rejection or erasing that local authority.
      const reconciliation = refreshSnapshot().then(() => undefined, () => undefined);
      mutationReconciliationPromise = reconciliation;
      void reconciliation.finally(() => {
        if (mutationReconciliationPromise === reconciliation) mutationReconciliationPromise = null;
      });
    };

    return {
      hydrationState: 'idle',
      jobs: [],
      corruptCount: 0,
      error: null,
      refreshError: null,
      mutationError: null,

      hydrate: async () => {
        if (hydrationPromise) return hydrationPromise;
        set({ hydrationState: 'loading', error: null });
        const operation = (async (): Promise<void> => {
          try {
            const current = await refreshSnapshot();
            // A mutation launched a newer list while initial hydration was in
            // flight. Do not report hydration complete until that durable
            // reconciliation has finished filling the cache.
            if (!current && mutationReconciliationPromise) await mutationReconciliationPromise;
          } catch {
            // refreshSnapshot settles only its current generation. An obsolete
            // hydrate rejection must remain a caller-local concern.
          }
        })();
        hydrationPromise = operation;
        try {
          await operation;
        } finally {
          if (hydrationPromise === operation) hydrationPromise = null;
        }
      },

      refresh: async () => {
        await refreshSnapshot();
      },

      submit: async (submission) => {
        try {
          const result = await database.submit(submission);
          invalidateSnapshots();
          hasUsableSnapshot = true;
          set((state) => ({ jobs: upsert(state.jobs, result.job), error: null, mutationError: null }));
          reconcileAfterMutation();
          return result;
        } catch (error) {
          mutationErrorGeneration += 1;
          set({ mutationError: errorMessage(error) });
          throw error;
        }
      },

      requestControl: async (jobId, action, requestedBy) => {
        try {
          const result = await database.requestControl(jobId, action, requestedBy);
          if (result.status === 'updated') {
            invalidateSnapshots();
            hasUsableSnapshot = true;
            set((state) => ({ jobs: upsert(state.jobs, result.job), error: null, mutationError: null }));
            reconcileAfterMutation();
          }
          return result;
        } catch (error) {
          mutationErrorGeneration += 1;
          set({ mutationError: errorMessage(error) });
          throw error;
        }
      },

      setPinned: async (jobId, pinned) => {
        try {
          const result = await database.setPinned(jobId, pinned);
          if (result.status === 'updated') {
            invalidateSnapshots();
            hasUsableSnapshot = true;
            set((state) => ({ jobs: upsert(state.jobs, result.job), error: null, mutationError: null }));
            reconcileAfterMutation();
          }
          return result;
        } catch (error) {
          mutationErrorGeneration += 1;
          set({ mutationError: errorMessage(error) });
          throw error;
        }
      },

      setNotBefore: async (jobId, notBeforeAt) => {
        try {
          const result = await database.setNotBefore(jobId, notBeforeAt);
          if (result.status === 'updated') {
            invalidateSnapshots();
            hasUsableSnapshot = true;
            set((state) => ({ jobs: upsert(state.jobs, result.job), error: null, mutationError: null }));
            reconcileAfterMutation();
          }
          return result;
        } catch (error) {
          mutationErrorGeneration += 1;
          set({ mutationError: errorMessage(error) });
          throw error;
        }
      },

      markReviewed: async (jobId) => {
        try {
          const result = await database.markAttentionReviewed(jobId);
          if (result.status === 'updated') {
            invalidateSnapshots();
            hasUsableSnapshot = true;
            set((state) => ({ jobs: upsert(state.jobs, result.job), error: null, mutationError: null }));
            reconcileAfterMutation();
          }
          return result;
        } catch (error) {
          mutationErrorGeneration += 1;
          set({ mutationError: errorMessage(error) });
          throw error;
        }
      },
    };
  });
}

export const useAutomationJobsStore = createAutomationJobsStore();
