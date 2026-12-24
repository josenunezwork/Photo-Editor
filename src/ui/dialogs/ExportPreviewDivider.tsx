import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clsx } from 'clsx';
import { ChevronsLeftRight } from 'lucide-react';

import { EXPORT_FLOW_COPY as COPY } from './exportFlowCopy';
import { PREVIEW_PLATE_CLASS } from './exportPreviewStatus';
import { exportDividerKey, type PreviewRect } from './exportPreviewView';

/** The line's grab width and the disc on it, px. */
const GRAB = 20, DISC = 28;
/** A side's name leaves once the line comes this close to its corner. */
const PLATE_CLEARANCE = 96;

/** The line between the original (left) and the export (right). `span` is the part of the picture inside the frame. */
export function ExportPreviewDivider({ span, x, exportName, onFraction }: {
  span: PreviewRect; x: number; exportName: string; onFraction: (update: (fraction: number) => number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  // Where on the line it was taken, so it does not jump to the pointer.
  const grab = useRef(0);
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // The frame under it would pan.
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    grab.current = event.clientX - x;
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const at = event.clientX - grab.current;
    onFraction(() => Math.min(1, Math.max(0, (at - span.left) / span.width)));
  };
  const end = () => setDragging(false);
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || exportDividerKey(0, event.key, false) === null) return;
    event.preventDefault();
    event.stopPropagation();
    onFraction((fraction) => exportDividerKey(fraction, event.key, event.shiftKey) ?? fraction);
  };
  const percent = Math.round((x - span.left) / span.width * 100);
  const right = span.left + span.width;
  const disc = Math.min(right - DISC - 2, Math.max(span.left + 2, x - DISC / 2));
  const plate = (near: boolean) => clsx(PREVIEW_PLATE_CLASS, 'bottom-3 transition-opacity duration-[var(--motion-fast)] ease-pro', near && 'opacity-0');
  return <>
    <span aria-hidden="true" className={clsx(plate(x < PLATE_CLEARANCE), 'left-3')}>{COPY.original}</span>
    <span aria-hidden="true" className={clsx(plate(span.left + span.width - x < PLATE_CLEARANCE), 'right-3')}>{exportName}</span>
    <div
      aria-label={COPY.compareHandle}
      aria-orientation="horizontal"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      aria-valuetext={COPY.compareValue(percent)}
      className="group absolute cursor-ew-resize touch-none select-none outline-none"
      data-export-compare-divider={dragging ? 'dragging' : 'idle'}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={key}
      onLostPointerCapture={end}
      onPointerCancel={end}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      role="slider"
      style={{ left: x - GRAB / 2, top: span.top, width: GRAB, height: span.height }}
      tabIndex={0}
    >
      <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]" style={{ left: GRAB / 2 - 1 }} />
      <span
        aria-hidden="true"
        className={clsx('absolute grid place-items-center rounded-full bg-elevated text-primary shadow-raised transition-transform duration-[var(--motion-fast)] ease-pro group-focus-visible:ring-2 group-focus-visible:ring-white',
          dragging ? 'scale-110' : 'group-hover:scale-105')}
        style={{ width: DISC, height: DISC, left: disc - (x - GRAB / 2), top: `calc(50% - ${(DISC / 2).toString()}px)` }}
      ><ChevronsLeftRight className="h-4 w-4" /></span>
    </div>
  </>;
}
