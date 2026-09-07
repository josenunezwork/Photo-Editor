import { useEffect, useRef } from 'react';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

/** Incidental mask UI only. CP19 places this plane in the document viewport transform. */
export function RegionMaskOverlay({ alpha8, width, height }: {
  readonly alpha8: Uint8Array | null;
  readonly width: number;
  readonly height: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, element.width, element.height);
    if (!alpha8 || !regionGridIsAdmittedV1(width, height) || alpha8.length !== width * height) return;
    element.width = width; element.height = height;
    const image = context.createImageData(width, height);
    for (let pixel = 0; pixel < alpha8.length; pixel += 1) {
      const offset = pixel * 4;
      image.data[offset] = 255; image.data[offset + 1] = 255; image.data[offset + 2] = 255;
      image.data[offset + 3] = Math.round(alpha8[pixel]! * 0.35);
    }
    context.putImageData(image, 0, 0);
  }, [alpha8, width, height]);
  return <canvas ref={canvas} role="img" aria-label={COPY.overlay} className="pointer-events-none absolute inset-0 h-full w-full" />;
}
