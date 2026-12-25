import type { Viewport } from '@/model/EditorValueTypes';
import type { StraightPaintPreview as Preview } from '@/ui/canvas/hooks/useStraightPaintGesture';

import { HANDLE_FILL } from './canvasInk';
import { straightPaintCopy as COPY } from './straightPaintCopy';

export function StraightPaintPreview({ band, preview, viewport, instructionsVisible }: {
  /** Half the stroke's width on screen, and its paint; a tool that lays none shows a light band. */
  band: { readonly radius: number; readonly color: string | null } | null;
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
      {band ? <line x1={start.x} y1={start.y} x2={end.x} y2={end.y}
        stroke={band.color ?? HANDLE_FILL} strokeLinecap="round" strokeOpacity={band.color ? 0.4 : 0.2} strokeWidth={band.radius * 2} /> : null}
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--canvas-ink-casing)" strokeWidth={3} />
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--canvas-ink)" strokeWidth={1} strokeDasharray="4 4" />
      <circle cx={start.x} cy={start.y} r={4} fill="none" stroke="var(--canvas-ink-casing)" strokeWidth={3} />
      <circle cx={start.x} cy={start.y} r={4} fill={HANDLE_FILL} stroke="var(--canvas-ink)" />
    </svg> : null}
  </>;
}
