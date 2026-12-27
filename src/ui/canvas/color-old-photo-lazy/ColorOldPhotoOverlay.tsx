import { useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { HandCover } from '@/lib/hand/shape';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasBox, usePhotoPress } from '@/ui/dialogs/photoPress';

interface ColorOldPhotoOverlayProps {
  /** Active touched thing's mask in working photo coordinates, drawn as a subtle crisp outline on the canvas. */
  readonly activeCover: HandCover | null;
  readonly workWidth: number;
  readonly workHeight: number;
  readonly isBusy: boolean;
  /** Where the question about the object finder's download is shown. */
  readonly questionSeat: RefObject<HTMLDivElement>;
  readonly onTouch: (at: Point, mode: 'replace' | 'add' | 'subtract') => void;
}

/** Traces a lightweight display polyline around `cover`'s boundary on a small grid so even 24 MP outlines stay instant. */
function outlinePoints(cover: HandCover | null, workWidth: number, workHeight: number, docWidth: number, docHeight: number): readonly { readonly x: number; readonly y: number }[] {
  if (!cover || !workWidth || !workHeight) return [];
  const { rect, data } = cover;
  const step = Math.max(1, Math.round(Math.max(rect.w, rect.h) / 96));
  const sx = docWidth / workWidth, sy = docHeight / workHeight;
  const pts: { x: number; y: number }[] = [];
  for (let y = 0; y < rect.h; y += step) {
    for (let x = 0; x < rect.w; x += step) {
      if (data[y * rect.w + x]! < 0.5) continue;
      const edge = x < step || y < step || x + step >= rect.w || y + step >= rect.h
        || data[y * rect.w + x - step]! < 0.5 || data[y * rect.w + x + step]! < 0.5
        || data[(y - step) * rect.w + x]! < 0.5 || data[(y + step) * rect.w + x]! < 0.5;
      if (edge) pts.push({ x: (rect.x + x + 0.5) * sx, y: (rect.y + y + 0.5) * sy });
    }
  }
  return pts;
}

/**
 * Captures clicks on the open photo while Color an Old Photo is open. Plain click touches a thing;
 * Shift-click adds another part to the active thing; Alt-click leaves a part out.
 */
export function ColorOldPhotoOverlay({ activeCover, isBusy, onTouch, questionSeat, workHeight, workWidth }: ColorOldPhotoOverlayProps) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const doc = useEditorStore((state) => state.document);
  const box = useCanvasBox();
  const surface = useRef<HTMLDivElement>(null);
  const downPoint = useRef<Point | null>(null);
  const mods = useRef<{ shift: boolean; alt: boolean }>({ shift: false, alt: false });
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);

  usePhotoPress(surface, {
    onHover: (at, isHere) => setHoverPoint(isHere ? at : null),
    onDown: (at) => { downPoint.current = at; },
    onMove: () => undefined,
    onUp: (isDrag) => {
      const at = downPoint.current;
      downPoint.current = null;
      if (!at || isDrag || isBusy) return;
      const mode = mods.current.alt ? 'subtract' : mods.current.shift ? 'add' : 'replace';
      onTouch(at, mode);
    },
    onCancel: () => { downPoint.current = null; },
  });

  const dots = useMemo(
    () => (doc ? outlinePoints(activeCover, workWidth, workHeight, doc.width, doc.height) : []),
    [activeCover, doc, workHeight, workWidth],
  );

  if (!box || box.width <= 0 || box.height <= 0) return null;
  return createPortal(
    <div
      aria-hidden="true"
      className={`pointer-events-auto fixed z-dialog touch-none select-none overflow-hidden ${isBusy ? 'cursor-progress' : 'cursor-crosshair'}`}
      data-color-old-photo-canvas=""
      onPointerDownCapture={(event) => { mods.current = { shift: event.shiftKey, alt: event.altKey }; }}
      ref={surface}
      style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
    >
      <div ref={questionSeat} />
      <svg className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
        {dots.length ? (
          <g data-color-old-photo-outline="" opacity={0.85}>
            {dots.map((pt, idx) => (
              <circle cx={pt.x * zoom + panX} cy={pt.y * zoom + panY} fill="var(--canvas-ink)" key={idx} r={1.4} stroke="var(--canvas-ink-casing)" strokeWidth={0.75} />
            ))}
          </g>
        ) : null}
        {hoverPoint ? (
          <g opacity={0.65}>
            <circle cx={hoverPoint.x * zoom + panX} cy={hoverPoint.y * zoom + panY} r={6} stroke="var(--canvas-ink-casing)" strokeWidth={2.5} />
            <circle cx={hoverPoint.x * zoom + panX} cy={hoverPoint.y * zoom + panY} r={6} stroke="var(--canvas-ink)" strokeWidth={1.25} />
          </g>
        ) : null}
      </svg>
    </div>,
    globalThis.document.body,
  );
}
