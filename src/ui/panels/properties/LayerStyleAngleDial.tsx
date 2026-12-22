import { useEffect, useRef, type PointerEvent } from 'react';

import { layerStyleParamCoalesceKey } from '@/lib/layer/layerStylePicker';
import type { Document } from '@/model/Document';
import { createId, type LayerStyleType } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerStyleCommitOptions } from '@/state/slices/layerStyleSlice';

import { LAYER_STYLE_EDITOR_COPY as COPY } from './layerStyleEditorCopy';

const SNAP_DEGREES = 15;

/**
 * Which way a growing angle turns on screen. Shadows and the bevel's light run clockwise from the right (the renderer
 * negates sine in a y-up texture space); the gradient shader does not negate it, so its angle runs the other way.
 */
export function layerStyleAngleTurn(type: LayerStyleType): 1 | -1 {
  return type === 'gradient-overlay' ? -1 : 1;
}

/** The style angle, in whole degrees from -180 to 180, that points from the dial's centre to (dx, dy), y down. */
export function dialAngle(dx: number, dy: number, turn: 1 | -1, snap: boolean): number {
  const degrees = Math.atan2(dy * turn, dx) * 180 / Math.PI;
  const step = snap ? SNAP_DEGREES : 1;
  // Adding 0 turns the -0 of a leftward or rightward pointer into 0.
  return Math.round(degrees / step) * step + 0;
}

interface DialDrag {
  pointerId: number;
  start: number;
  last: number;
  run: { key: string; undoDocument: Document; written: Document | null } | null;
}

interface LayerStyleAngleDialProps {
  /** Asked once when a drag begins; false refuses it, having told the person why. */
  admitEdit: () => boolean;
  onSet: (value: number, options: LayerStyleCommitOptions) => void;
  param: string;
  styleId: string;
  type: LayerStyleType;
  value: number;
}

/**
 * Points where the shadow falls, the highlight sits or the second gradient color ends. Pointer only: the slider and the
 * number beside it hold the keyboard and the accessible name, so the dial is not a second control for the same angle.
 */
export function LayerStyleAngleDial({ admitEdit, onSet, param, styleId, type, value }: LayerStyleAngleDialProps) {
  const turn = layerStyleAngleTurn(type);
  const drag = useRef<DialDrag | null>(null);
  const instanceId = useRef('');
  const runCount = useRef(0);
  const retireKeys = useRef<(() => void) | null>(null);
  useEffect(() => () => { retireKeys.current?.(); }, []);

  /** A drag joins its History entry only while that entry is on top and the document is the one it last wrote. */
  const ownsTop = (run: DialDrag['run']) => {
    const state = useEditorStore.getState();
    return run !== null && state.document === run.written && state.history.undoStack.at(-1)?.coalesceKey === run.key;
  };
  const write = (active: DialDrag, next: number) => {
    if (next === active.last) return;
    const document = useEditorStore.getState().document;
    if (!document) return;
    if (!active.run || !ownsTop(active.run)) {
      runCount.current += 1;
      instanceId.current ||= createId('style-dial');
      active.run = { key: layerStyleParamCoalesceKey(styleId, param, runCount.current) + ':' + instanceId.current, undoDocument: document, written: null };
    }
    onSet(next, { coalesceKey: active.run.key, undoDocument: active.run.undoDocument });
    active.run.written = useEditorStore.getState().document;
    active.last = next;
  };
  const end = (keep: boolean) => {
    const active = drag.current;
    drag.current = null;
    retireKeys.current?.();
    retireKeys.current = null;
    // Ending where it began is not an edit, so it leaves no entry.
    if (active && (!keep || active.last === active.start) && ownsTop(active.run)) useEditorStore.getState().undo();
  };
  const angleAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return dialAngle(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2, turn, event.shiftKey);
  };

  return (
    <span
      aria-hidden="true"
      className="relative block h-9 w-9 shrink-0 cursor-pointer touch-none rounded-full border border-border bg-control-fill transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
      data-layer-style-dial={param}
      onLostPointerCapture={() => { if (drag.current) end(true); }}
      onPointerCancel={() => end(false)}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current || !admitEdit()) return;
        // Keeps the press from starting a card drag or a text selection.
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { pointerId: event.pointerId, start: value, last: value, run: null };
        const escape = (key: KeyboardEvent) => {
          if (key.key !== 'Escape' || key.isComposing) return;
          key.preventDefault();
          key.stopImmediatePropagation();
          end(false);
        };
        window.addEventListener('keydown', escape, true);
        retireKeys.current = () => window.removeEventListener('keydown', escape, true);
        write(drag.current, angleAt(event));
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId === event.pointerId) write(drag.current, angleAt(event));
      }}
      onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) end(true); }}
      title={COPY.dialHelp}
    >
      <span className="pointer-events-none absolute inset-0" style={{ transform: `rotate(${(value * turn).toString()}deg)` }}>
        <span className="absolute left-1/2 right-1 top-1/2 h-px -translate-y-1/2 bg-current text-secondary" />
        <span className="absolute right-0.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-accent" />
      </span>
    </span>
  );
}
