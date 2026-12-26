import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasBox, usePhotoPress } from '@/ui/dialogs/photoPress';
import { PHOTO_TOOL_SURFACE_CLASS } from '@/ui/dialogs/photoSheet';

import type { Spot } from './portraitSpots';

interface PortraitCanvasOverlayProps {
  readonly spots: readonly Spot[];
  readonly leftOut: ReadonlySet<string>;
  /** The lines drawn under the eyes so far. */
  readonly lines: readonly (readonly Point[])[];
  /** Half the width of what a line under an eye covers, in the photo's pixels. */
  readonly lineReach: number;
  readonly onPress: (at: Point, spot: Spot | null) => void;
  readonly onLine: (line: readonly Point[]) => void;
}

/** A ring is never smaller than this on screen, and a press this far beside it still means it. */
const LEAST_RING_PX = 9, BESIDE_PX = 4;

const ringOf = ({ radius }: Spot, zoom: number): number => Math.max(LEAST_RING_PX, radius * zoom + 2);

/**
 * The spots as rings on the photo, there while the pointer is over it, so that beside it the photo is seen as it will be.
 * A press on the photo is a click on a spot or, once it moves, a line under an eye.
 */
export function PortraitCanvasOverlay({ leftOut, lineReach, lines, onLine, onPress, spots }: PortraitCanvasOverlayProps) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport), size = useEditorStore((state) => state.document);
  const [isOver, setIsOver] = useState(false);
  const [pointed, setPointed] = useState<string | null>(null);
  const [line, setLine] = useState<readonly Point[] | null>(null);
  const box = useCanvasBox(), surface = useRef<HTMLDivElement>(null), drawn = useRef<Point[]>([]);

  const spotAt = (at: Point): Spot | null => {
    const [near] = spots.map((spot) => ({ away: Math.hypot(spot.x - at.x, spot.y - at.y) * zoom - ringOf(spot, zoom), spot }))
      .filter(({ away }) => away <= BESIDE_PX).sort((a, b) => a.away - b.away);
    return near?.spot ?? null;
  };
  usePhotoPress(surface, {
    onHover: (at, isHere) => { setIsOver(isHere); setPointed(at ? spotAt(at)?.id ?? null : null); },
    onDown: (at) => { drawn.current = [at]; },
    onMove: (at, isDrag) => {
      setIsOver(true);
      if (!isDrag) return;
      if (size && at.x >= 0 && at.y >= 0 && at.x < size.width && at.y < size.height) drawn.current.push(at);
      setLine([...drawn.current]);
    },
    onUp: (isDrag) => {
      const [first] = drawn.current as [Point];
      setLine(null);
      if (!isDrag) onPress(first, spotAt(first)); else if (drawn.current.length > 1) onLine(drawn.current);
    },
    onCancel: () => setLine(null),
  });

  const strokeOf = (points: readonly Point[]) => ({
    points: points.map(({ x, y }) => `${(x * zoom + panX).toFixed(1)},${(y * zoom + panY).toFixed(1)}`).join(' '),
    stroke: 'var(--canvas-ink)', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: Math.max(6, 2 * lineReach * zoom),
  } as const);

  if (!box || box.width <= 0 || box.height <= 0) return null;
  return createPortal(
    <div
      aria-hidden="true"
      className={`${PHOTO_TOOL_SURFACE_CLASS} pointer-events-auto touch-none select-none ${pointed ? 'cursor-pointer' : 'cursor-crosshair'}`}
      data-touch-up-canvas=""
      ref={surface}
      style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
    >
      <svg className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
        {isOver && !line ? spots.map((spot) => {
          const isOut = leftOut.has(spot.id), isPointed = spot.id === pointed, ring = { cx: spot.x * zoom + panX, cy: spot.y * zoom + panY, r: ringOf(spot, zoom) };
          return <g data-touch-up-ring={isOut ? 'left-out' : 'kept'} key={spot.id} opacity={isOut ? 0.7 : 1}>
            <circle {...ring} stroke="var(--canvas-ink-casing)" strokeWidth={isPointed ? 3.5 : 2.5} />
            <circle {...ring} stroke="var(--canvas-ink)" strokeDasharray={isOut ? '2 3' : undefined} strokeWidth={isPointed ? 2 : 1.25} />
          </g>;
        }) : null}
        {isOver ? lines.map((drawn, at) => <polyline {...strokeOf(drawn)} data-touch-up-line="drawn" key={at} strokeOpacity={0.18} />) : null}
        {line ? <polyline {...strokeOf(line)} strokeOpacity={0.4} /> : null}
      </svg>
    </div>,
    globalThis.document.body,
  );
}
