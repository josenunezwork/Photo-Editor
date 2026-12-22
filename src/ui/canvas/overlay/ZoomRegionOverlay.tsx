import { useEffect, useState } from 'react';

import type { Viewport } from '@/model/EditorValueTypes';
import type { ZoomRegionPreview } from '@/ui/canvas/hooks/useZoomRegionGesture';
import { zoomRegionCopy as COPY, zoomRegionPercent } from '@/ui/canvas/hooks/zoomRegionCopy';

/** How long the confirmed zoom stays visible, matching the click and wheel readout. */
export const ZOOM_REGION_DONE_VISIBLE_MS = 700;

const CHIP_CLASS = 'numeric pointer-events-none absolute z-[7] rounded border border-border bg-panel px-2 py-0.5 text-[12px] leading-5 text-primary shadow-lg shadow-black/25';

export function ZoomRegionOverlay({ preview, viewport, instructionsVisible }: {
  preview: ZoomRegionPreview;
  viewport: Viewport;
  instructionsVisible: boolean;
}) {
  const rect = preview.rect;
  const done = !rect && preview.zoom !== undefined && preview.message !== '';
  const [expired, setExpired] = useState<ZoomRegionPreview | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setExpired(preview), ZOOM_REGION_DONE_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [done, preview]);
  const left = rect ? rect.x * viewport.zoom + viewport.panX : 0;
  const top = rect ? rect.y * viewport.zoom + viewport.panY : 0;
  const width = rect ? rect.w * viewport.zoom : 0;
  const height = rect ? rect.h * viewport.zoom : 0;
  return <>
    <p className="sr-only" id="canvas-zoom-region-instructions">{instructionsVisible ? COPY.instructions : ''}</p>
    <div className="sr-only" role="status">{instructionsVisible ? preview.message : ''}</div>
    {rect ? <div
      aria-hidden="true"
      className="pointer-events-none absolute z-[7] border border-canvas-ink bg-accent-veil shadow-[0_0_0_1px_var(--canvas-ink-casing)]"
      data-zoom-region-overlay="true"
      style={{ left, top, width, height }}
    /> : null}
    {rect && preview.zoom !== undefined ? <div
      aria-hidden="true"
      className={CHIP_CLASS}
      data-zoom-region-chip="true"
      style={{ left: left + width, top: top + height + 4, transform: 'translateX(-100%)' }}
    >{zoomRegionPercent(preview.zoom)}</div> : null}
    {done && instructionsVisible && expired !== preview ? <div
      aria-hidden="true"
      className={CHIP_CLASS + ' left-1/2 top-3 -translate-x-1/2'}
      data-zoom-region-done="true"
    >{preview.message}</div> : null}
  </>;
}
