import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { isRenderableQuad } from '@/lib/homography';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasBox, usePhotoPress } from '@/ui/dialogs/photoPress';
import { PHOTO_TOOL_SURFACE_CLASS } from '@/ui/dialogs/photoSheet';

import {
  cylinderArtworkCorners, cylinderArtworkOutline, moveOnCylinder, pointInQuad, projectTrimmedQuadToSourceQuad, scaleOnCylinder,
  type CylinderPlacement, type SurfaceArtworkCrop, type SurfaceCylinder, type SurfacePoint, type SurfaceQuad,
} from './surfaceMath';

const HANDLE_REACH_PX = 14, HANDLE_R = 6;
type Drag = { readonly kind: 'corner'; readonly index: number; readonly start: SurfaceQuad } | { readonly kind: 'moveQuad'; readonly from: SurfacePoint; readonly start: SurfaceQuad } | { readonly kind: 'scaleCyl' | 'moveCyl'; readonly from: SurfacePoint; readonly start: CylinderPlacement; last: CylinderPlacement };

export function SurfaceCanvasOverlay({ artAspect, corners, crop, cylinder, mode, onCorners, onCylinder, onPick, placement, stage }: Readonly<{
  stage: 'pick' | 'editing'; mode: 'cylinder' | 'quad'; cylinder: SurfaceCylinder | null; placement: CylinderPlacement; corners: SurfaceQuad | null;
  artAspect: number; crop: SurfaceArtworkCrop | null; onPick: (at: SurfacePoint) => void; onCorners: (corners: SurfaceQuad) => void; onCylinder: (placement: CylinderPlacement, isFinal: boolean) => void;
}>) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport), box = useCanvasBox(), surface = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null);
  const [hover, setHover] = useState<'none' | 'inside' | number>('none');
  const activeCorners = mode === 'cylinder' && cylinder ? cylinderArtworkCorners(cylinder, placement, artAspect) : corners;
  const hitCorner = (at: SurfacePoint): number => {
    if (!activeCorners) return -1;
    let best = -1, bestD = HANDLE_REACH_PX;
    for (let i = 0; i < 4; i += 1) { const d = Math.hypot((activeCorners[i]!.x - at.x) * zoom, (activeCorners[i]!.y - at.y) * zoom); if (d <= bestD) { bestD = d; best = i; } }
    return best;
  };
  const isInside = (at: SurfacePoint) => activeCorners !== null && pointInQuad(at, activeCorners);

  usePhotoPress(surface, {
    onHover: (at) => { if (stage !== 'editing' || !at) { setHover('none'); return; } const c = hitCorner(at); setHover(c >= 0 ? c : isInside(at) ? 'inside' : 'none'); },
    onDown: (at) => {
      if (stage === 'pick') { onPick(at); return; }
      const c = hitCorner(at);
      if (mode === 'quad' && corners) { if (c >= 0) drag.current = { kind: 'corner', index: c, start: corners }; else if (isInside(at)) drag.current = { kind: 'moveQuad', from: at, start: corners }; }
      else if (mode === 'cylinder' && cylinder) { if (c >= 0) drag.current = { kind: 'scaleCyl', from: at, start: placement, last: placement }; else if (isInside(at)) drag.current = { kind: 'moveCyl', from: at, start: placement, last: placement }; }
    },
    onMove: (at) => {
      const d = drag.current;
      if (!d) return;
      if (d.kind === 'corner') { const next = d.start.map((p, i) => (i === d.index ? at : p)); if (isRenderableQuad(next)) { const q: SurfaceQuad = [next[0]!, next[1]!, next[2]!, next[3]!]; if (projectTrimmedQuadToSourceQuad(crop, q)) onCorners(q); } }
      else if (d.kind === 'moveQuad') { const s = d.start.map((p) => ({ x: p.x + at.x - d.from.x, y: p.y + at.y - d.from.y })); if (isRenderableQuad(s)) onCorners([s[0]!, s[1]!, s[2]!, s[3]!]); }
      else if (cylinder) { d.last = d.kind === 'scaleCyl' ? scaleOnCylinder(cylinder, d.start, artAspect, d.from, at) : moveOnCylinder(cylinder, d.start, d.from, at); onCylinder(d.last, false); }
    },
    onUp: () => { const d = drag.current; drag.current = null; if (d && (d.kind === 'scaleCyl' || d.kind === 'moveCyl')) onCylinder(d.last, true); },
    onCancel: () => { const d = drag.current; drag.current = null; if (!d) return; if (d.kind === 'corner' || d.kind === 'moveQuad') onCorners(d.start); else onCylinder(d.start, true); },
  });

  if (!box || box.width <= 0 || box.height <= 0) return null;
  const toScreen = (p: SurfacePoint) => `${(p.x * zoom + panX).toFixed(1)},${(p.y * zoom + panY).toFixed(1)}`;
  const outline = stage === 'editing' ? (mode === 'cylinder' && cylinder ? cylinderArtworkOutline(cylinder, placement, artAspect, 16) : activeCorners ? [...activeCorners] : []) : [];
  const cursor = stage === 'pick' ? 'cursor-crosshair' : typeof hover === 'number' ? 'cursor-grab' : hover === 'inside' ? 'cursor-move' : 'cursor-default';
  return createPortal(
    <div aria-hidden="true" className={`${PHOTO_TOOL_SURFACE_CLASS} pointer-events-auto touch-none select-none ${cursor}`}
      data-put-on-surface-canvas="" ref={surface} style={{ height: box.height, left: box.left, top: box.top, width: box.width }}>
      {outline.length >= 3 ? (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
          <polygon points={outline.map(toScreen).join(' ')} stroke="var(--canvas-ink-casing)" strokeLinejoin="round" strokeWidth={3} />
          <polygon points={outline.map(toScreen).join(' ')} stroke="var(--canvas-ink)" strokeLinejoin="round" strokeWidth={1.25} />
          {activeCorners?.map((pt, i) => <circle cx={pt.x * zoom + panX} cy={pt.y * zoom + panY} fill={hover === i ? 'var(--door)' : 'var(--canvas-ink)'} key={i} r={hover === i ? HANDLE_R + 1 : HANDLE_R} stroke="var(--canvas-ink-casing)" strokeWidth={1.5} />)}
        </svg>
      ) : null}
    </div>,
    globalThis.document.body,
  );
}
