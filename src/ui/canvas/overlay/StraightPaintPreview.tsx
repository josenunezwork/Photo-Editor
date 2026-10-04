import type { Viewport } from '@/model/EditorValueTypes';
import type { StraightPaintPreview as Preview } from '@/ui/canvas/hooks/useStraightPaintGesture';

import { straightPaintCopy as COPY } from './straightPaintCopy';

export function StraightPaintPreview({ preview, viewport, instructionsVisible }: {
  preview: Preview;
  viewport: Viewport;
  instructionsVisible: boolean;
}) {
  const { anchor, endpoint } = preview;
  const screen = (point: { x: number; y: number }) => ({
    x: point.x * viewport.zoom + viewport.panX, y: point.y * viewport.zoom + viewport.panY,
  });
  const start = anchor ? screen(anchor) : null;
  const end = endpoint ? screen(endpoint) : null;
  return <>
    <p className="sr-only" id="canvas-straight-paint-instructions">{instructionsVisible ? COPY.instructions : ''}</p>
    <div className="sr-only" role="status">{instructionsVisible && anchor
      ? endpoint ? COPY.previewReady : COPY.anchorReady : ''}</div>
    {instructionsVisible && start && end ? <svg aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[7] h-full w-full"
      data-straight-paint-preview="true">
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--border-strong)" strokeWidth={3} />
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--text-primary)" strokeWidth={1} strokeDasharray="5 3" />
      <circle cx={start.x} cy={start.y} r={3} fill="var(--bg-canvas)" stroke="var(--text-primary)" />
    </svg> : null}
  </>;
}
