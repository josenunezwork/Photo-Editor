import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { useEffect, useState } from 'react';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import {
  createGeneralImagePreview,
  decodeGeneralImagePixels,
  encodeGeneralImagePng,
  getQuickGeneralImagePreviewUrl,
} from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

interface Entry { url: string | null; owners: number; ready: Promise<string | null> }
const urls = new Map<GeneralImagePixels, Entry>();
/** Mounted thumbnails share one asynchronous exact PNG; the last owner releases its URL, including late encodes. */
export function useCandidateImageUrl(pixels: GeneralImagePixels | null): string | null {
  const [loaded, setLoaded] = useState<{ pixels: GeneralImagePixels; url: string } | null>(null);
  useEffect(() => {
    if (!pixels) return undefined;
    let cached = urls.get(pixels);
    if (!cached) {
      const data = decodeGeneralImagePixels(pixels);
      if (!data) return undefined;
      const entry: Entry = { url: null, owners: 0, ready: Promise.resolve(null) };
      if (data.length <= 262_144) {
        entry.url = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ width: pixels.width, height: pixels.height, data }))], { type: 'image/png' }));
        entry.ready = Promise.resolve(entry.url);
      } else entry.ready = encodeGeneralImagePng(pixels.width, pixels.height, data).then(png => {
        if (entry.owners === 0) return null;
        entry.url = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }));
        return entry.url;
      }, () => null);
      cached = entry; urls.set(pixels, entry);
    }
    const held = cached;
    let current = true;
    held.owners++;
    if (held.url) setLoaded({ pixels, url: held.url });
    void held.ready.then(url => { if (current && url) setLoaded({ pixels, url }); });
    return () => {
      current = false;
      if (--held.owners === 0) {
        if (held.url) URL.revokeObjectURL(held.url);
        if (urls.get(pixels) === held) urls.delete(pixels);
      }
    };
  }, [pixels]);
  return pixels ? urls.get(pixels)?.url ?? (loaded?.pixels === pixels ? loaded.url : null) : null;
}

/** A bounded first look can draw while the detailed scaled composition is still being prepared. */
export function useCandidatePreviewUrl(pixels: GeneralImagePixels | null): string | null {
  const quickUrl = pixels ? getQuickGeneralImagePreviewUrl(pixels) : null;
  const [loaded, setLoaded] = useState<{ pixels: GeneralImagePixels; url: string } | null>(null);
  useEffect(() => {
    if (!pixels || quickUrl) return undefined;
    let current = true;
    void createGeneralImagePreview(pixels, 'candidate', 'candidate').then(preview => {
      if (current) setLoaded({ pixels, url: preview.dataUrl });
    }, () => { if (current) setLoaded(null); });
    return () => { current = false; };
  }, [pixels, quickUrl]);
  return quickUrl ?? (loaded?.pixels === pixels ? loaded.url : null);
}
