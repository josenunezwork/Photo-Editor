import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

import type { GradientStop } from '@/model/EditorValueTypes';

import { toolOptionsBarCopy } from './toolOptionsBarCopy';

const HANDLE_CLASS = 'focus-ring group/stop absolute top-0 grid h-6 w-6 -translate-x-1/2 cursor-ew-resize touch-none place-items-center rounded-full';
const DOT_CLASS = 'block h-3.5 w-3.5 rounded-full border-2 border-white [box-shadow:var(--thumb-shadow)]';
const KEY_STEP = 0.01;
const PAGE_STEP = 0.1;

/** One handle per stop under the ramp. `stops` is in ramp order; a handle keeps its place in the page while it passes another. */
export function GradientStopHandles({ onMove, onRemove, stops }: {
  onMove: (id: string, offset: number) => void;
  onRemove: (id: string) => void;
  stops: readonly GradientStop[];
}) {
  const laneRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ grab: number; id: string; pointerId: number; start: number } | null>(null);

  const offsetAt = (clientX: number) => {
    const bounds = laneRef.current!.getBoundingClientRect();
    return bounds.width > 0 ? (clientX - bounds.left) / bounds.width : 0;
  };
  const move = (id: string, offset: number) => { onMove(id, Math.round(Math.min(1, Math.max(0, offset)) * 100) / 100); };
  const end = (event: PointerEvent, restore: boolean) => {
    const held = drag.current;
    if (!held || held.pointerId !== event.pointerId) return;
    drag.current = null;
    if (restore) onMove(held.id, held.start);
  };
  const onKeyDown = (event: KeyboardEvent, stop: GradientStop) => {
    const step = event.shiftKey ? PAGE_STEP : KEY_STEP;
    const next = {
      ArrowDown: stop.offset - step, ArrowLeft: stop.offset - step, ArrowRight: stop.offset + step, ArrowUp: stop.offset + step,
      End: 1, Home: 0, PageDown: stop.offset - PAGE_STEP, PageUp: stop.offset + PAGE_STEP,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      move(stop.id, next);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onRemove(stop.id);
    }
  };

  return (
    <div className="relative h-6" ref={laneRef}>
      {stops.map((stop, index) => ({ index, stop })).sort((a, b) => (a.stop.id < b.stop.id ? -1 : 1)).map(({ index, stop }) => (
        <button
          aria-label={toolOptionsBarCopy.gradientStopPosition(index + 1)}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(stop.offset * 100)}
          aria-valuetext={`${Math.round(stop.offset * 100)}%`}
          className={HANDLE_CLASS}
          key={stop.id}
          onKeyDown={(event) => onKeyDown(event, stop)}
          onLostPointerCapture={(event) => end(event, false)}
          onPointerCancel={(event) => end(event, true)}
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { grab: offsetAt(event.clientX) - stop.offset, id: stop.id, pointerId: event.pointerId, start: stop.offset };
          }}
          onPointerMove={(event) => {
            const held = drag.current;
            if (held?.pointerId === event.pointerId) move(held.id, offsetAt(event.clientX) - held.grab);
          }}
          onPointerUp={(event) => end(event, false)}
          role="slider"
          style={{ left: `${stop.offset * 100}%` }}
          type="button"
        >
          <span aria-hidden="true" className={DOT_CLASS} style={{ backgroundColor: stop.color }} />
        </button>
      ))}
    </div>
  );
}
