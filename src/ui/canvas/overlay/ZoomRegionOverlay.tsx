import { useEffect, useState } from 'react';

import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import type { ZoomRegionPreview } from '@/ui/canvas/hooks/useZoomRegionGesture';
import { LazyMeasureOverlay } from '@/ui/canvas/measure/lazyMeasureOverlay';
import { PhotoPlate } from '@/ui/canvas/overlay/PhotoPlate';
import { zoomRegionCopy as COPY, zoomRegionPercent } from '@/ui/canvas/hooks/zoomRegionCopy';

/** How long the confirmed zoom stays visible, matching the click and wheel readout. */
export const ZOOM_REGION_DONE_VISIBLE_MS = 700;

export function ZoomRegionOverlay({ preview, viewport, instructionsVisible }: {
  preview: ZoomRegionPreview;
  viewport: Viewport;
  instructionsVisible: boolean;
}) {
  const measureActive = useEditorStore((s) => Boolean(s.document && s.activeTool === 'measure' && !s.hubOpen));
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
    {measureActive ? <LazyMeasureOverlay viewport={viewport} /> : null}
    <p className="sr-only" id="canvas-zoom-region-instructions">{instructionsVisible ? COPY.instructions : ''}</p>
    <div className="sr-only" role="status">{instructionsVisible ? preview.message : ''}</div>
    {rect ? <div
      aria-hidden="true"
      className="pointer-events-none absolute z-[7] border border-canvas-ink bg-accent-veil shadow-[0_0_0_1px_var(--canvas-ink-casing)]"
      data-zoom-region-overlay="true"
      style={{ left, top, width, height }}
    /> : null}
    {rect && preview.zoom !== undefined ? <PhotoPlate
      className="absolute z-[7]"
      data-zoom-region-chip="true"
      style={{ left: left + width, top: top + height + 8, transform: 'translateX(-100%)' }}
      text={zoomRegionPercent(preview.zoom)}
    /> : null}
    {done && instructionsVisible && expired !== preview && preview.zoom !== undefined ? <PhotoPlate
      className="absolute left-1/2 top-9 z-[7] -translate-x-1/2"
      data-zoom-region-done="true"
      text={zoomRegionPercent(preview.zoom)}
    /> : null}
  </>;
}
