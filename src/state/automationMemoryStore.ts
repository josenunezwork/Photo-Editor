import { create, type StoreApi, type UseBoundStore } from 'zustand';

import {
  AutomationMemoryDatabase,
  type DeleteProcedureSkillVersionResult,
  type ProcedureSkillNextVersionDraftV1,
  type ProcedureSkillVersionV1,
  type SaveNextProcedureSkillVersionResult,
  type SaveProcedureSkillVersionResult,
} from '@/lib/automation/project/memory';
import type { ProcedureSkillVersionDraftV1 } from '@/lib/automation/project/memory';

export type AutomationMemoryHydrationState = 'idle' | 'loading' | 'ready' | 'error';

export interface AutomationMemoryState {
  readonly hydrationState: AutomationMemoryHydrationState;
  readonly skills: readonly ProcedureSkillVersionV1[];
  readonly corruptCount: number;
  readonly overflowCount: number;
  readonly error: string | null;
  hydrate(): Promise<void>;
  refresh(): Promise<void>;
  saveSkill(draft: ProcedureSkillVersionDraftV1): Promise<SaveProcedureSkillVersionResult>;
  saveNextSkill(draft: ProcedureSkillNextVersionDraftV1): Promise<SaveNextProcedureSkillVersionResult>;
  deleteSkill(skillId: string, version: number): Promise<DeleteProcedureSkillVersionResult>;
}

function message(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message.trim()
    : 'Local procedure skills could not be loaded.';
}

/** A read-through local cache; no automation authority is persisted in Zustand. */
export function createAutomationMemoryStore(
  database = new AutomationMemoryDatabase(),
): UseBoundStore<StoreApi<AutomationMemoryState>> {
  return create<AutomationMemoryState>((set) => {
    let snapshotGeneration = 0;
    let hydration: Promise<void> | null = null;
    const refresh = async (): Promise<void> => {
      const generation = ++snapshotGeneration;
      try {
        const listed = await database.listProcedureSkillVersions();
        if (generation !== snapshotGeneration) return;
        set({
          hydrationState: 'ready',
          skills: listed.skills,
          corruptCount: listed.corruptCount,
          overflowCount: listed.overflowCount,
          error: null,
        });
      } catch (error) {
        if (generation === snapshotGeneration)
          set((state) => ({
            hydrationState: state.skills.length ? 'ready' : 'error',
            error: message(error),
          }));
      }
    };
    return {
      hydrationState: 'idle',
      skills: Object.freeze([]),
      corruptCount: 0,
      overflowCount: 0,
      error: null,
      hydrate: async () => {
        if (hydration) return hydration;
        set((state) => ({ hydrationState: 'loading', error: state.skills.length ? state.error : null }));
        hydration = refresh();
        try {
          await hydration;
        } finally {
          hydration = null;
        }
      },
      refresh,
      saveSkill: async (draft) => {
        const result = await database.saveProcedureSkillVersion(draft);
        if (result.status === 'created') await refresh();
        return result;
      },
      saveNextSkill: async (draft) => {
        const result = await database.saveNextProcedureSkillVersion(draft);
        if (result.status === 'created' || result.status === 'existing')
          await refresh();
        return result;
      },
      deleteSkill: async (skillId, version) => {
        const result = await database.deleteProcedureSkillVersion(skillId, version);
        if (result.status === 'deleted') await refresh();
        return result;
      },
    };
  });
}

export const useAutomationMemoryStore = createAutomationMemoryStore();
