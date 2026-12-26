import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEditorStore } from '@/state/editorStore';
import { useCanvasBox, usePhotoPress } from '@/ui/dialogs/photoPress';
import { PHOTO_TOOL_SURFACE_CLASS } from '@/ui/dialogs/photoSheet';

/** A press this far from the line still means it. */
const REACH_PX = 14;
const GRIP_PX = 6;

/** The line on the photo where the thing touches the ground. It can be dragged up and down; the photo under it stays as it is. */
export function GroundLineOverlay({ line, middle, onChange }: Readonly<{
  /** Share of the height from the top. */ line: number; /** Where its grip lies, as a share of the width. */ middle: number; onChange: (line: number) => void;
}>) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport), photo = useEditorStore((state) => state.document);
  const box = useCanvasBox(), surface = useRef<HTMLDivElement>(null), held = useRef<{ readonly from: number; readonly start: number } | null>(null);
  const [isNear, setIsNear] = useState(false);
  const height = photo?.height ?? 1, width = photo?.width ?? 1;

  usePhotoPress(surface, {
    onHover: (at) => setIsNear(at !== null && Math.abs(at.y - line * height) * zoom <= REACH_PX),
    onDown: ({ y }) => { held.current = Math.abs(y - line * height) * zoom <= REACH_PX ? { from: y, start: line } : null; },
    onMove: ({ y }) => { if (held.current) onChange(Math.min(1, Math.max(0, held.current.start + (y - held.current.from) / height))); },
    onUp: () => { held.current = null; },
    onCancel: () => { if (held.current) onChange(held.current.start); held.current = null; },
  });

  if (!box || box.width <= 0 || box.height <= 0) return null;
  const y = line * height * zoom + panY, left = panX, right = width * zoom + panX, grip = { cx: middle * width * zoom + panX, cy: y, r: GRIP_PX };
  return createPortal(
    <div aria-hidden="true" className={`${PHOTO_TOOL_SURFACE_CLASS} pointer-events-auto touch-none select-none ${isNear ? 'cursor-ns-resize' : 'cursor-default'}`}
      data-ground-line="" ref={surface} style={{ height: box.height, left: box.left, top: box.top, width: box.width }}>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
        <line stroke="var(--canvas-ink-casing)" strokeWidth={isNear ? 3.5 : 2.5} x1={left} x2={right} y1={y} y2={y} />
        <line stroke="var(--canvas-ink)" strokeWidth={isNear ? 2 : 1.25} x1={left} x2={right} y1={y} y2={y} />
        <circle {...grip} fill="var(--canvas-ink)" stroke="var(--canvas-ink-casing)" strokeWidth={1.25} />
      </svg>
    </div>,
    globalThis.document.body,
  );
}
