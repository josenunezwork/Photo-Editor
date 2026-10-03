import type { Viewport } from '@/model/EditorValueTypes';
import type { ZoomRegionPreview } from '@/ui/canvas/hooks/useZoomRegionGesture';
import { zoomRegionCopy as COPY } from '@/ui/canvas/hooks/zoomRegionCopy';

export function ZoomRegionOverlay({ preview, viewport, instructionsVisible }: {
  preview: ZoomRegionPreview;
  viewport: Viewport;
  instructionsVisible: boolean;
}) {
  const rect = preview.rect;
  return <>
    <p className="sr-only" id="canvas-zoom-region-instructions">{instructionsVisible ? COPY.instructions : ''}</p>
    <div className="sr-only" role="status">{instructionsVisible ? preview.message : ''}</div>
    {rect ? <div
      aria-hidden="true"
      className="pointer-events-none absolute z-[7] border border-accent bg-accent-veil"
      data-zoom-region-overlay="true"
      style={{ left: rect.x * viewport.zoom + viewport.panX, top: rect.y * viewport.zoom + viewport.panY,
        width: rect.w * viewport.zoom, height: rect.h * viewport.zoom }}
    /> : null}
  </>;
}
