import type { LibraryDocumentRef } from '@/lib/library/types';
import { localThumbnailDataUrls, type ThumbnailPixels } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { glanceAtPixels, likelyFirstOrder, type PhotoGlance } from './likelyFirstOrder';

/** At most this many small pictures are read (about 1 ms each); a larger project is read evenly spread. */
const MAX_GLANCES = 600;
const READ_AT_ONCE = 24;
const SAMPLE_PREVIEW_EDGE = 96;
/** A product does not fill its photo, so a photo no longer than the look's frame is usually held as too small. */
const ROOMY = 1.1;

export async function thumbnailPixels(dataUrl: string | null): Promise<ThumbnailPixels | null> {
  if (!dataUrl) return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const scale = Math.min(1, SAMPLE_PREVIEW_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(2, Math.round(image.naturalWidth * scale)), height = Math.max(2, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } catch { return null; }
}

/**
 * The photos in the order a look should take them (`likelyFirstOrder`), read from their small
 * pictures. A picture that cannot be read only leaves its photo in the place it had. The order is a convenience: if
 * anything here fails the run still starts, with every photo, in the order given.
 */
export async function orderLookPhotos(photos: readonly LibraryDocumentRef[], ids: readonly string[],
  frame: { readonly width: number; readonly height: number } | undefined): Promise<readonly string[]> {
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
    const roomy = frame ? Math.max(frame.width, frame.height) * ROOMY : 0;
    return likelyFirstOrder(ids.map(id => {
      const { width = 0, height = 0 } = byId.get(id) ?? {};
      return { id, glance: glances.get(id) ?? null, pixels: width * height, roomy: Math.max(width, height) >= roomy };
    }));
  } catch { return ids; }
}
