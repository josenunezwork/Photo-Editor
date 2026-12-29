import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { localThumbnailDataUrls } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { glanceAtPixels, likelyFirstOrder, type PhotoGlance } from './likelyFirstOrder';
import { methodSize, thumbnailPixels } from './useProjectLookAuthoring';

/** At most this many small pictures are read (about 1 ms each); a larger project is read evenly spread. */
const MAX_GLANCES = 600;
const READ_AT_ONCE = 24;
/** A photo this much smaller than the look's frame is usually held as too small, so it does not go first. */
const LARGE_ENOUGH = 0.9;

/**
 * The photos of a look run in the order it should take them (`likelyFirstOrder`), read from their small pictures at
 * the press. A picture that cannot be read only leaves its photo in the place it had. The order is a convenience: if
 * anything here fails the run still starts, with every photo, in the order given.
 */
export async function orderLookRun(photos: readonly LibraryDocumentRef[], ids: readonly string[], version: GeneralImageMethodVersion): Promise<readonly string[]> {
  try {
    const byId = new Map(photos.map(photo => [photo.id, photo]));
    const step = Math.max(1, ids.length / MAX_GLANCES);
    const read = Array.from({ length: Math.min(ids.length, MAX_GLANCES) }, (_, index) => byId.get(ids[Math.floor(index * step)]!)).filter(photo => photo !== undefined);
    const glances = new Map<string, PhotoGlance>();
    const urls = await localThumbnailDataUrls(read);
    for (let start = 0; start < read.length; start += READ_AT_ONCE) {
      await Promise.all(read.slice(start, start + READ_AT_ONCE).map(async (photo, offset) => {
        const pixels = await thumbnailPixels(urls[start + offset] ?? null);
        const glance = pixels && glanceAtPixels(pixels);
        if (glance) glances.set(photo.id, glance);
      }));
    }
    const size = methodSize(version);
    const longSide = size ? Math.max(size.width, size.height) * LARGE_ENOUGH : 0;
    return likelyFirstOrder(ids, glances, id => { const photo = byId.get(id); return photo !== undefined && Math.max(photo.width, photo.height) >= longSide; });
  } catch { return ids; }
}
