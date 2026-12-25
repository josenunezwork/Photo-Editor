import { useEffect, useState } from 'react';

/** A box in the thumbnail's own pixels, with the size of the whole thumbnail. */
export interface LayerPictureCrop { x: number; y: number; w: number; h: number; wholeW: number; wholeH: number }

/** Content longer than this share of the picture is already easy to see whole. */
const SMALL_SHARE = 0.6;
/** Fewer pixels than this across a tile are a blur, so a speck keeps some empty room around it. */
const MIN_CROP_PX = 16;
const MARGIN_PX = 2;
/** Below this a pixel is invisible over the checker. */
const VISIBLE_ALPHA = 8;

/** Where a small layer's content sits in its thumbnail, or null when the whole picture serves: full, large or empty. */
export function layerPictureCropOf(alphaAt: (x: number, y: number) => number, wholeW: number, wholeH: number): LayerPictureCrop | null {
  let left = wholeW, top = wholeH, right = -1, bottom = -1;
  for (let y = 0; y < wholeH; y += 1) {
    for (let x = 0; x < wholeW; x += 1) {
      if (alphaAt(x, y) < VISIBLE_ALPHA) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  const contentW = right - left + 1, contentH = bottom - top + 1;
  if (right < 0 || Math.max(contentW, contentH) > SMALL_SHARE * Math.max(wholeW, wholeH)) return null;
  const spare = Math.max(0, MIN_CROP_PX - Math.max(contentW, contentH) - 2 * MARGIN_PX) / 2;
  const fit = (start: number, length: number, whole: number) => {
    const size = Math.min(whole, length + 2 * (MARGIN_PX + spare));
    return { size, start: Math.min(whole - size, Math.max(0, start + (length - size) / 2)) };
  };
  const across = fit(left, contentW, wholeW), down = fit(top, contentH, wholeH);
  return { x: across.start, y: down.start, w: across.size, h: down.size, wholeW, wholeH };
}

const KEPT = 64;
/** By image, so rows that mount again (a tab, a filter, a fold) start on the cropped picture. */
const known = new Map<string, LayerPictureCrop | null>();

async function readCrop(url: string): Promise<LayerPictureCrop | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalHeight: height, naturalWidth: width } = image;
  // Not a <canvas>: on a Mac the first one made for reading can hold the whole window still for seconds.
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  return layerPictureCropOf((x, y) => data[(y * width + x) * 4 + 3]!, width, height);
}

/** The picture to draw now. A new image waits for its crop behind the last one, so a stroke never flashes the whole layer. */
export function useLayerPictureCrop(url: string): { crop: LayerPictureCrop | null; url: string } {
  const [shown, setShown] = useState(() => ({ crop: known.get(url) ?? null, url }));
  useEffect(() => {
    let live = true;
    const show = (crop: LayerPictureCrop | null) => {
      if (live) setShown((current) => (current.url === url && current.crop === crop ? current : { crop, url }));
    };
    const ready = known.get(url);
    if (ready !== undefined) show(ready);
    else {
      void readCrop(url).catch(() => null).then((crop) => {
        known.set(url, crop);
        if (known.size > KEPT) known.delete(known.keys().next().value!);
        show(crop);
      });
    }
    return () => { live = false; };
  }, [url]);
  return shown;
}
