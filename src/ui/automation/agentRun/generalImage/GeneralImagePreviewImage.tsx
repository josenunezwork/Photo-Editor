import { useEffect, useState } from 'react';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';

export function generalImagePreviewStyle(pixels: GeneralImagePixels) {
  return { aspectRatio: `${pixels.width} / ${pixels.height}`, width: `min(100%, calc(clamp(96px, 34svh, 360px) * ${pixels.width / pixels.height}))` };
}

export interface GeneralImagePreviewImageProps {
  readonly pixels: GeneralImagePixels;
  readonly assetId: string;
  readonly role: 'source' | 'reference' | 'candidate';
  readonly className?: string;
  readonly alt?: string;
}

/** Renders the browser-created preview, never an unbounded source data URL. */
export function GeneralImagePreviewImage({ pixels, assetId, role, className = 'h-10 w-10', alt = '' }: Readonly<GeneralImagePreviewImageProps>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void createGeneralImagePreview(pixels, assetId, role).then(preview => { if (current) setUrl(preview.dataUrl); }, () => { if (current) setUrl(null); });
    return () => { current = false; };
  }, [assetId, pixels, role]);
  return url ? <img className={`${className} rounded object-contain`} src={url} alt={alt} /> : <div className={`${className} rounded border border-border`} aria-hidden="true" />;
}
