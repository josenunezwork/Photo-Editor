import type { IngestSource } from '@/lib/library/bulkIngest';
import { ObjectUrlApi, DropPreviews, DropProjectRequest, dropProjectName } from '@/ui/hub/hubDropProject';


export function createDropPreviews(
  files: readonly File[],
  urlApi: ObjectUrlApi | null = typeof URL.createObjectURL === 'function' ? URL : null,
  limit = DROP_PREVIEW_LIMIT
): DropPreviews {
  const urls = files.map((file, index) => {
    if (!urlApi || index >= limit || !canPreviewDroppedPhoto(file)) return null;
    try { return urlApi.createObjectURL(file); } catch { return null; }
  });
  const live = new Set(urls.flatMap((url, index) => (url === null ? [] : [index])));
  const claimed = new Set<number>();
  const release = (index: number) => {
    if (!live.delete(index)) return;
    urlApi?.revokeObjectURL(urls[index]!);
  };
  return {
    urls,
    release,
    releaseAll: () => { for (const index of [...live]) release(index); },
    claim: (fileName) => {
      const index = files.findIndex((file, position) => file.name === fileName && !claimed.has(position));
      if (index >= 0) claimed.add(index);
      return index;
    },
  };
}
/** Extensions every desktop browser draws in an `<img>`; other photos (HEIC, TIFF, raw) wait as a grey tile. */
const BROWSER_PREVIEW_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp'];

export function canPreviewDroppedPhoto(file: Pick<File, 'name'>): boolean {
  const lower = file.name.toLowerCase();
  return BROWSER_PREVIEW_EXTENSIONS.some((extension) => lower.endsWith(extension));
}
/**
 * Tiles the landing draws: about two screens of the project grid. A folder drop can carry thousands of
 * photos, and each drawn tile decodes its whole file while the import is decoding the same files.
 */

export const DROP_PREVIEW_LIMIT = 48;
/**
 * Stands in for the project id while a drop's photos are read: the project is saved only once they are,
 * so the import writes into a list in memory and never into a stored project.
 */

export const DROP_STAGING_PROJECT_ID = 'hub-drop-staging';
/**
 * What the import reads for each dropped photo: a granted folder's file by grant and path, a browser
 * file with its handle when it has one, otherwise the file alone (its pixels are then copied).
 */

export function dropIngestSources(drop: Pick<DropProjectRequest, 'files' | 'handles' | 'folderSource' | 'paths' | 'sizes'>): IngestSource[] {
  const grant = drop.folderSource && drop.paths ? { grantId: drop.folderSource.grantId, paths: drop.paths, sizes: drop.sizes } : null;
  return drop.files.map((file, index) => {
    const path = grant?.paths[index];
    if (grant && path !== undefined) {
      const size = grant.sizes?.[index];
      return { file, folder: { grantId: grant.grantId, path, ...(size !== undefined ? { size } : {}) } };
    }
    const handle = drop.handles[index];
    return handle ? { file, handle } : { file };
  });
}
export function dropProjectBaseName(input: Pick<Parameters<typeof dropProjectName>[0], 'folderName' | 'now' | 'locale'>): string {
  const folder = input.folderName?.trim() ?? '';
  return folder || new Intl.DateTimeFormat(input.locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(input.now);
}
