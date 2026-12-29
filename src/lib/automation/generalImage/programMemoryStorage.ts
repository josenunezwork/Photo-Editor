import { storeText } from '@/lib/platform/storedList';
export const DEFAULT_PROGRAM_MEMORY_STORAGE_KEY = 'gimpshop.generalImage.programMemory.v1' as const;

const standaloneKey = `${DEFAULT_PROGRAM_MEMORY_STORAGE_KEY}.standalone`;
const projectPrefix = `${DEFAULT_PROGRAM_MEMORY_STORAGE_KEY}.project:`;
const projectStores = new Map<string, () => void>();
const deletedScopes = new Set<string>();

export function programMemoryStorageKeyForProject(projectId: string | null, createdAt?: number): string {
  if (!projectId) return standaloneKey;
  const escaped = projectId.replace(/[^A-Za-z0-9_.:-]/g, character => `%${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return createdAt === undefined ? `${projectPrefix}${escaped}`
    : `${DEFAULT_PROGRAM_MEMORY_STORAGE_KEY}.project-created:${createdAt}:${escaped}`;
}

function legacyProjectKey(projectId: string): string | null {
  const legacyId = projectId.trim().replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 128);
  return legacyId ? `${projectPrefix}${legacyId}` : null;
}

function projectAliases(projectId: string, projectIds: readonly string[]) {
  const canonical = programMemoryStorageKeyForProject(projectId);
  const legacy = legacyProjectKey(projectId);
  return [...new Set([canonical, ...(legacy ? [legacy] : [])])].map(key => ({
    key,
    ambiguous: projectIds.some(other => other !== projectId
      && (legacyProjectKey(other) === key || programMemoryStorageKeyForProject(other) === key)),
  }));
}

function quarantineAmbiguousKey(key: string): void {
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  // Old keys collapsed distinct ids. Keep the snapshot out of any live scope when its owner is unknowable.
  if (storeText(`${DEFAULT_PROGRAM_MEMORY_STORAGE_KEY}.unassigned:${key}`, raw, true)) storeText(key, null, true);
}

/** Moves existing snapshots into the current project's creation scope, which a replacement does not inherit. */
export function resolveProjectProgramMemoryStorage(projectId: string | null, createdAt: number | undefined, projectIds: readonly string[]): string | undefined {
  const key = programMemoryStorageKeyForProject(projectId, createdAt);
  if (deletedScopes.has(key)) return undefined;
  if (!projectId) return key;
  const aliases = projectAliases(projectId, projectIds);
  if (aliases.some(alias => alias.key === key && alias.ambiguous)) return undefined;
  try {
    for (const alias of aliases) {
      if (alias.ambiguous) { quarantineAmbiguousKey(alias.key); continue; }
      if (alias.key === key) continue;
      const raw = localStorage.getItem(alias.key);
      if (raw === null) continue;
      if (localStorage.getItem(key) !== null || storeText(key, raw, true)) storeText(alias.key, null, true);
    }
  } catch { /* Memory stays on-device when storage is unavailable. */ }
  return key;
}

export function registerProjectProgramMemory(storageKey: string, revoke: () => void): void {
  projectStores.set(storageKey, revoke);
}

/** Only a committed project deletion revokes loaded writers and removes saved recipes. */
export function clearDeletedProjectProgramMemory(projectId: string, createdAt: number, projectIds: readonly string[]): void {
  const storageKey = programMemoryStorageKeyForProject(projectId, createdAt);
  deletedScopes.add(storageKey);
  for (const alias of [{ key: storageKey, ambiguous: false }, ...projectAliases(projectId, projectIds)]) {
    if (!alias.ambiguous) {
      projectStores.get(alias.key)?.();
      projectStores.delete(alias.key);
    }
    try {
      if (alias.ambiguous) quarantineAmbiguousKey(alias.key);
      else localStorage.removeItem(alias.key);
    } catch { /* The project was already deleted. */ }
  }
}
