import { clsx } from 'clsx';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';

import { scrubValue, isScrubGesture } from '@/lib/shell/scrub';
import { DraftNumberInput } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Dial } from '@/ui/primitives/Dial';

import { EffectParameterLabel } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface AngleDialProps {
  /** One drag, one held key press or one reset opens one gesture, so it is one Undo step. */
  createGesture: EffectGestureFactory<number>;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** An amount of turning, not a direction: the ring fills from 0. */
  amount?: boolean;
  /** A typed readout entry (Enter or blur commits once). */
  onSet: (value: number) => void;
  className?: string;
}

/** An effect's angle: its name, and the shared dial with the figure in the middle. 0 points right and the angle grows counter-clockwise. */
export function AngleDial({ amount, createGesture, label, value, min, max, step, defaultValue, onSet, className }: AngleDialProps) {
  const [clampNotice, setClampNotice] = useState(null as string | null);
  return (
    <div className={clsx('space-y-1', className)} data-angle-dial={label}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={createGesture} defaultValue={defaultValue} label={label} value={value} />
      </div>
      <div className="relative mx-auto w-fit">
        <Dial amount={amount} createGesture={createGesture} defaultValue={defaultValue} label={label} max={max} min={min} step={step} value={value} />
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[12px] text-primary" style={{ '--figure': String(Number(value.toFixed(3))).length + 0.4 + 'ch' } as CSSProperties}>
          <AngleReadout createGesture={createGesture} label={label} max={max} min={min} onSet={next => { setClampNotice(null); onSet(next); }}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(label, typed, committed, '°'))} step={step} value={value} />
          <span aria-hidden="true" className="absolute left-full top-1/2 -translate-y-1/2">°</span>
        </span>
      </div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}

/** The centre figure: click to type (arithmetic allowed), drag sideways to scrub; Escape mid-scrub puts the start back. */
function AngleReadout({ createGesture, label, max, min, onClamp, onSet, step, value }: Pick<AngleDialProps, 'createGesture' | 'label' | 'max' | 'min' | 'onSet' | 'step' | 'value'> & { onClamp: (typed: number, committed: number) => void }) {
  const drag = useRef(null as { pointerId: number; x: number; value: number; handle: EffectGesture<number> | null } | null);
  const finish = (cancel = false) => {
    const current = drag.current;
    drag.current = null;
    if (current?.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };
  useEffect(() => () => { const handle = drag.current?.handle; drag.current = null; handle?.cancel(); }, []);
  const end = (event: PointerEvent<HTMLInputElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    finish();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return <DraftNumberInput aria-label={label + ' value'} className="!w-[var(--figure)] !min-w-0 cursor-ew-resize !px-0 !text-center focus:!w-[5ch] [@media(pointer:coarse)]:min-h-11" label="" math max={max} min={min} step={step}
    variant="inline" value={Number(value.toFixed(3))} onClamp={onClamp} onCommit={onSet}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !drag.current?.handle || event.nativeEvent.isComposing) return;
      event.preventDefault(); event.stopPropagation();
      finish(true);
    }}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current || event.currentTarget.dataset.draftActive) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { pointerId: event.pointerId, x: event.clientX, value, handle: null };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId || !(event.buttons & 1)) return;
      const dx = event.clientX - current.x;
      if (!current.handle) {
        if (!isScrubGesture(dx, 0)) return;
        current.handle = createGesture();
        if (!current.handle) { drag.current = null; return; }
      }
      event.preventDefault();
      if (!current.handle.preview(scrubValue(current.value, dx, { min, max, step }, { shift: event.shiftKey, alt: event.altKey }))) drag.current = null;
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} />;
}
