import { programMemoryStorageKeyForProject } from './programMemoryStorage';
import { parseProgramMemorySnapshot } from './roleProgramMemory';
import type { ProgramMemoryEntry } from './roleProgramTypes';
import { projectRoleProgram } from './projectMethodSynthesis';

/** Promotion reads the creation-scoped Keep receipts without reinforcing or reviving an automatic replay entry. */
export function listRememberedProjectEdits(project: Readonly<{ id: string; createdAt: number }>,
  storage?: Pick<Storage, 'getItem'>): readonly ProgramMemoryEntry[] {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(programMemoryStorageKeyForProject(project.id, project.createdAt));
    const snapshot = raw === null ? null : parseProgramMemorySnapshot(JSON.parse(raw));
    return snapshot?.entries.filter(entry => entry.sourceKind === 'kept-program' && !entry.retired && projectRoleProgram(entry.roleProgram))
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt) ?? [];
  } catch {
    return [];
  }
}
