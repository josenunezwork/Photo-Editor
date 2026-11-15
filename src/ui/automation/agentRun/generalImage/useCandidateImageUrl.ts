import { useEffect, useState } from 'react';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

const urls = new Map<GeneralImagePixels, { url: string; owners: number }>();
/** Mounted thumbnails own full-size URLs so switching never re-encodes the selected image. */
export function useCandidateImageUrl(pixels: GeneralImagePixels | null): string | null {
  const [loaded, setLoaded] = useState<{ pixels: GeneralImagePixels; url: string } | null>(null);
  useEffect(() => {
    if (!pixels) return undefined;
    let cached = urls.get(pixels);
    if (!cached) {
      const data = decodeGeneralImagePixels(pixels);
      if (!data) return undefined;
      const url = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' }));
      cached = { url, owners: 0 }; urls.set(pixels, cached);
    }
    cached.owners++; setLoaded({ pixels, url: cached.url });
    return () => { if (--cached.owners === 0) { URL.revokeObjectURL(cached.url); urls.delete(pixels); } };
  }, [pixels]);
  return pixels ? urls.get(pixels)?.url ?? (loaded?.pixels === pixels ? loaded.url : null) : null;
}
