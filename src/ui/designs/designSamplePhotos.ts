import { layerThumbnailSize } from '@/engine/layerThumbnailRetention';
import { derivePhotoColorSet, type DesignColorSet } from '@/lib/design/designColorSets';
import type { DesignSamplePhotoKey } from '@/lib/design/designCatalog';
import lakeUrl from '@/lib/image/sample-lake.jpg';
import { readSampleFile } from '@/lib/image/sampleFile';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import dogUrl from '@/ui/hub/samples/sample-photo-dog.jpg';
import backpackUrl from '@/ui/hub/samples/sample-product-backpack.jpg';
import bowlUrl from '@/ui/hub/samples/sample-product-bowl.jpg';
import lampUrl from '@/ui/hub/samples/sample-product-lamp.jpg';
import mugUrl from '@/ui/hub/samples/sample-product-mug.jpg';
import shoeUrl from '@/ui/hub/samples/sample-product-shoe.jpg';
import vaseUrl from '@/ui/hub/samples/sample-product-vase.jpg';

const SAMPLES: Readonly<Record<DesignSamplePhotoKey, readonly [string, string]>> = {
  dog: ['Dog on the beach.jpg', dogUrl], lake: ['Mountain lake.jpg', lakeUrl], bowl: ['Terracotta bowl.jpg', bowlUrl], mug: ['Stoneware mug.jpg', mugUrl],
  vase: ['Ceramic vase.jpg', vaseUrl], lamp: ['Table lamp.jpg', lampUrl], backpack: ['Canvas backpack.jpg', backpackUrl], shoe: ['Coral runner.jpg', shoeUrl],
};

export const designSamplePhotoUrl = (key: DesignSamplePhotoKey): string => SAMPLES[key][1];
export const readDesignSamplePhotoBlob = async (key: DesignSamplePhotoKey) => ({ blob: await readSampleFile(SAMPLES[key][1]), name: SAMPLES[key][0] });

async function sampleMainColors(url: string): Promise<readonly string[]> {
  let small: ImageBitmap | null = null;
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = Math.max(1, img.naturalWidth), h = Math.max(1, img.naturalHeight);
    const { height, width } = Math.max(w, h) <= 128 ? { width: w, height: h } : layerThumbnailSize({ w, h });
    if (typeof createImageBitmap === 'function' && (width < w || height < h)) small = await createImageBitmap(img, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return [];
    ctx.drawImage(small ?? img, 0, 0, width, height);
    return await pictureMainColors(ctx.getImageData(0, 0, width, height));
  } catch { return []; }
  finally { small?.close(); }
}

const staticColorSetCache = new Map<string, Promise<DesignColorSet>>();

/** Extracts `From Photo` at normalized thumbnail resolution (<= 128 px); caches static asset URLs only. */
export function readPhotoColorSet(url: string): Promise<DesignColorSet> {
  const cacheable = !url.startsWith('blob:') && !url.startsWith('data:');
  if (cacheable && staticColorSetCache.has(url)) return staticColorSetCache.get(url)!;
  const pending = sampleMainColors(url).then(derivePhotoColorSet).catch(() => derivePhotoColorSet([]));
  if (cacheable) staticColorSetCache.set(url, pending);
  return pending;
}
