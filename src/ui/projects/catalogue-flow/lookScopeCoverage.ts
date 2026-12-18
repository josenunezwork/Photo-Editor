/**
 * Keeps photos the person left alone out of a look's waiting photos (ADR draft-ps-m3-scope), the twin of
 * `withoutFixedPhotos`. The two places that build a look's waiting photos (`useProjectMethodCoverage`,
 * `useProjectWaiting`) both pass through here, so no run scope and no "new photos" offer takes a left-alone photo.
 * The record code is loaded with `import()`: hub cards and the page import this file statically.
 */
import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';

const NOTHING_LEFT_ALONE: ReadonlyMap<string, ReadonlySet<string>> = new Map();

async function importLookScopeRecord() {
  const [scope, handle] = await Promise.all([
    import('@/lib/automation/project/record/lookScope'),
    import('@/lib/automation/project/record/projectRecordHandle'),
  ]);
  return { readLeftAlone: scope.readLeftAlone, writeLeftAlone: scope.writeLeftAlone, projectRecord: handle.projectRecord };
}
let loading: ReturnType<typeof importLookScopeRecord> | null = null;

/** The left-alone reader and writer with the page's record handle, loaded once; a failed load is tried again next time. */
export function loadLookScopeRecord(): ReturnType<typeof importLookScopeRecord> {
  loading ??= importLookScopeRecord().catch(error => { loading = null; throw error; });
  return loading;
}

/** Removes each look's left-alone photos from that look's `newPhotoIds`. Returns `coverage` itself when nothing changes. */
export function withoutLeftAlone(
  coverage: ReadonlyMap<string, ProjectMethodCoverage>,
  byLook: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ProjectMethodCoverage> {
  const touches = (id: string, entry: ProjectMethodCoverage) => {
    const left = byLook.get(id);
    return left !== undefined && entry.newPhotoIds.some(photo => left.has(photo));
  };
  if (!byLook.size || ![...coverage].some(([id, entry]) => touches(id, entry))) return coverage;
  return new Map([...coverage].map(([id, entry]) => [id, touches(id, entry)
    ? { ...entry, newPhotoIds: entry.newPhotoIds.filter(photo => !byLook.get(id)!.has(photo)) }
    : entry]));
}

/**
 * Every look's left-alone photos in this project, from the page's one record handle. A failed or partial read gives
 * what was read: a photo then shows as waiting, which is safe because a run only makes drafts.
 */
export async function readLeftAloneByLook(project: LibraryProject): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  try {
    const { readLeftAlone, projectRecord } = await loadLookScopeRecord();
    return (await readLeftAlone(projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt })).byLook;
  } catch {
    return NOTHING_LEFT_ALONE;
  }
}

// The record has no change feed, so a choice written on this page tells the waiting readers itself.
const listeners = new Set<(projectId: string) => void>();

export function subscribeLeftAlone(listener: (projectId: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyLeftAloneChanged(projectId: string): void {
  for (const listener of [...listeners]) listener(projectId);
}
