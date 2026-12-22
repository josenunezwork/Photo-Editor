import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

const ATTEMPTS = 6;

/**
 * Deletes the given versions of one saved look, each in its own library write, oldest first: a write that fails part
 * way leaves the newest version, so the look stays in the list and still applies. A version already gone counts as
 * deleted. A version saved after the person was asked is not among them and stays.
 *
 * Another tab's save or delete landing between the read and the write refuses that write; it is then tried again, so
 * two tabs deleting one look both finish.
 */
export async function deleteSavedLook(projectId: string, versions: readonly GeneralImageMethodVersion[]): Promise<boolean> {
  const { deleteProjectMethod, listProjectMethods } = await import('@/lib/automation/generalImage/methodLibrary');
  for (const version of [...versions].sort((a, b) => a.version - b.version)) {
    let gone = false;
    for (let attempt = 0; attempt < ATTEMPTS && !gone; attempt++) {
      // Every delete renews the fence, so each one reads its own. A read another tab's write crossed answers `corrupt`.
      const list = await listProjectMethods(projectId);
      if (list.status === 'corrupt') continue;
      if (list.status !== 'ready') return false;
      const { status } = await deleteProjectMethod(projectId, list.fence, version.methodId, version.contentDigest);
      gone = status === 'deleted' || status === 'missing';
      if (!gone && status !== 'stale') return false;
    }
    if (!gone) return false;
  }
  return true;
}
