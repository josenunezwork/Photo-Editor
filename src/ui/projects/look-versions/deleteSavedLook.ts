import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

/**
 * Deletes the given versions of one saved look, each in its own library write, oldest first: a write that fails part
 * way leaves the newest version, so the look stays in the list and still applies. A version already gone counts as
 * deleted. A version saved after the person was asked is not among them and stays.
 */
export async function deleteSavedLook(projectId: string, versions: readonly GeneralImageMethodVersion[]): Promise<boolean> {
  const { deleteProjectMethod, listProjectMethods } = await import('@/lib/automation/generalImage/methodLibrary');
  for (const version of [...versions].sort((a, b) => a.version - b.version)) {
    // Every delete renews the fence, so each one reads its own.
    const list = await listProjectMethods(projectId);
    if (list.status !== 'ready') return false;
    const { status } = await deleteProjectMethod(projectId, list.fence, version.methodId, version.contentDigest);
    if (status !== 'deleted' && status !== 'missing') return false;
  }
  return true;
}
