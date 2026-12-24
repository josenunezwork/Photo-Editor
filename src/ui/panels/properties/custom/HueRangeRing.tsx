import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import { HUE_RANGE_LABELS } from '@/engine/ops/registry';
import { clampFinite } from '@/lib/mathUtils';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

import { EffectNumberInput } from '@/ui/panels/properties/ParameterSliderControls';
import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

/** Stored hue shifts run -1..1 and read as degrees, the same x180 the entry sliders use. */
const DEGREES = 180;
/** Where each range sits on the ring (degrees clockwise from the top); "All colors" has no hue and rides the inner ring at the top. */
const BASE_HUE = [0, 0, 60, 120, 180, 240, 300] as const;
const SIZE = 200;
const CENTER = SIZE / 2;
const OUTER = 74;
const INNER = 44;
/** The thin track outside the ring that carries the shift arcs. */
const ARC_R = OUTER + 17;
const SHIFT_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

export interface HueRangeRingProps {
  label: string;
  /** Seven stored shifts in -1..1, one per HUE_RANGE_LABELS entry. */
  value: number[];
  min: number;
  max: number;
  /** Step in degrees. */
  step: number;
  defaultValue?: number[];
  createGesture: EffectGestureFactory<number[]>;
  /** Live tick with the whole array while a gesture previews; the gesture owns history. */
  onChange?: (value: number[]) => void;
  /** Controlled selection (a range index). Leave out and the ring keeps its own. Selection is view state, never history. */
  selected?: number;
  /** Called when a node is picked (press, focus or double-click). */
  onSelect?: (index: number) => void;
}

/** A press that travels less than this is a click or a double-click, not a drag. */
const DRAG_SLACK_PX = 2;

const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
const radians = (degrees: number) => (degrees - 90) * Math.PI / 180;
const radiusOf = (index: number) => (index === 0 ? INNER : OUTER);
function pointAt(index: number, hue: number, radius = radiusOf(index)): { x: number; y: number } {
  const r = radius;
  return { x: r * Math.cos(radians(hue)), y: r * Math.sin(radians(hue)) };
}
const hueColor = (hue: number) => 'hsl(' + String(((hue % 360) + 360) % 360) + ' 85% 55%)';

/** The arc from the base position to the shifted one, on the outer track so it never covers a node. */
function arcPath(index: number, shiftDegrees: number): string {
  const r = ARC_R;
  const base = pointAt(index, BASE_HUE[index]!, r);
  const end = pointAt(index, BASE_HUE[index]! + shiftDegrees, r);
  const large = Math.abs(shiftDegrees) > 180 ? 1 : 0;
  const sweep = shiftDegrees >= 0 ? 1 : 0;
  const f = (n: number) => (CENTER + n).toFixed(2);
  return 'M ' + f(base.x) + ' ' + f(base.y) + ' A ' + String(r) + ' ' + String(r) + ' 0 ' + String(large) + ' ' + String(sweep) + ' ' + f(end.x) + ' ' + f(end.y);
}

/**
 * A hue ring for the seven hue-shift ranges. Each node sits at its range's base hue; dragging it around the ring
 * shifts that range and draws the arc travelled. Every change goes through one gesture, so a drag is one Undo step.
 */
export function HueRangeRing({ label, value, min, max, step, defaultValue, createGesture, onChange, selected: controlledSelected, onSelect }: HueRangeRingProps) {
  const [ownSelected, setOwnSelected] = useState(0);
  const selected = controlledSelected ?? ownSelected;
  const setSelected = (index: number) => {
    if (controlledSelected === undefined) setOwnSelected(index);
    onSelect?.(index);
  };
  const [dragging, setDragging] = useState(null as number | null);
  const reduced = usePrefersReducedMotion();
  const ring = useRef<HTMLDivElement>(null);
  const drag = useRef(null as { index: number; pointerId: number; x: number; y: number; moved: boolean; grab: number; last: number; handle: EffectGesture<number[]> | null; failed: boolean } | null);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => () => { const handle = drag.current?.handle; drag.current = null; handle?.cancel(); }, []);

  const minDeg = min * DEGREES;
  const maxDeg = max * DEGREES;
  const withEntry = (index: number, degrees: number): number[] => {
    const copy = [...latest.current];
    copy[index] = clampFinite(degrees / DEGREES, min, max);
    return copy;
  };
  const preview = (handle: EffectGesture<number[]>, next: number[]): boolean => {
    const ok = handle.preview(next);
    if (ok) onChange?.(next);
    return ok;
  };
  const oneShot = (index: number, degrees: number) => {
    const clamped = clampFinite(degrees, minDeg, maxDeg);
    if (clamped / DEGREES === latest.current[index]) return;
    const handle = createGesture();
    if (handle && preview(handle, withEntry(index, clamped))) handle.commit();
  };
  const defaultDegrees = (index: number) => (defaultValue?.[index] ?? 0) * DEGREES;
  const entryGesture = (index: number) => mapEffectGesture(createGesture, (next: number) => withEntry(index, next));

  /** Degrees clockwise from the top, or null before the ring has a box. */
  const pointerHue = (event: PointerEvent<HTMLElement>): number | null => {
    const box = ring.current?.getBoundingClientRect();
    if (!box) return null;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    return Math.atan2(event.clientX - cx, -(event.clientY - cy)) * 180 / Math.PI;
  };
  const pointerShift = (event: PointerEvent<HTMLElement>, index: number, last: number, grab: number): number => {
    const hue = pointerHue(event);
    if (hue === null) return last;
    let delta = wrap(hue - grab - BASE_HUE[index]!);
    // Crossing the opposite seam would flip the sign in one move: stay at the extreme instead.
    if (Math.abs(delta - last) > 270) delta = last < 0 ? minDeg : maxDeg;
    if (event.shiftKey) delta = Math.round(delta / 15) * 15;
    else if (!event.altKey) delta = Math.round(delta / step) * step;
    else delta = Math.round(delta * 10) / 10;
    return clampFinite(delta, minDeg, maxDeg);
  };

  const finishDrag = (cancel: boolean) => {
    const current = drag.current;
    drag.current = null;
    setDragging(null);
    if (current?.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };

  const onNodeKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.key === 'Escape' && drag.current?.handle) { event.preventDefault(); event.stopPropagation(); finishDrag(true); return; }
    if (!SHIFT_KEYS.has(event.key) || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    const unit = step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
    const now = latest.current[index]! * DEGREES;
    const target = event.key === 'Home' ? minDeg : event.key === 'End' ? maxDeg
      : event.key === 'PageUp' ? now + step * 10 : event.key === 'PageDown' ? now - step * 10
        : event.key === 'ArrowUp' || event.key === 'ArrowRight' ? now + unit : now - unit;
    event.preventDefault();
    oneShot(index, Number(target.toFixed(6)));
  };

  const selectedShift = (value[selected] ?? 0) * DEGREES;
  const selectedName = HUE_RANGE_LABELS[selected] ?? 'Range ' + String(selected + 1);

  return (
    <div className="space-y-2 rounded-floating bg-inset p-2" data-hue-range-ring="" data-motion={reduced ? 'still' : 'eased'}>
      <div className="text-[11px] font-medium text-secondary">{label}</div>
      <div ref={ring} className="relative mx-auto select-none touch-none" style={{ width: SIZE, height: SIZE }}>
        <div aria-hidden="true" className="absolute inset-0 rounded-full opacity-90"
          style={{
            background: 'conic-gradient(from 0deg, hsl(0 85% 55%), hsl(60 85% 55%), hsl(120 85% 55%), hsl(180 85% 55%), hsl(240 85% 55%), hsl(300 85% 55%), hsl(360 85% 55%))',
            mask: 'radial-gradient(circle, transparent ' + String(OUTER - 12) + 'px, #000 ' + String(OUTER - 11) + 'px, #000 ' + String(OUTER + 11) + 'px, transparent ' + String(OUTER + 12) + 'px)',
            WebkitMask: 'radial-gradient(circle, transparent ' + String(OUTER - 12) + 'px, #000 ' + String(OUTER - 11) + 'px, #000 ' + String(OUTER + 11) + 'px, transparent ' + String(OUTER + 12) + 'px)',
          } as CSSProperties} />
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0" height={SIZE} viewBox={'0 0 ' + String(SIZE) + ' ' + String(SIZE)} width={SIZE}>
          <circle className="stroke-border" cx={CENTER} cy={CENTER} fill="none" r={INNER} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <circle className="stroke-border" cx={CENTER} cy={CENTER} fill="none" r={ARC_R} strokeDasharray="2 3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {value.map((entry, index) => {
            const shift = entry * DEGREES;
            if (Math.abs(shift) < 0.5) return null;
            return <path d={arcPath(index, shift)} data-hue-arc={index} fill="none" key={index} stroke={hueColor(BASE_HUE[index]! + shift)}
              strokeLinecap="round" strokeWidth={3} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        {value.map((entry, index) => {
          const shift = entry * DEGREES;
          const hue = BASE_HUE[index]! + shift;
          const { x, y } = pointAt(index, hue);
          const name = HUE_RANGE_LABELS[index] ?? 'Range ' + String(index + 1);
          const active = dragging === index;
          const text = (Math.round(shift * 10) / 10 || 0).toString().replace('-', '−') + '°';
          return (
            <div key={index} role="slider" tabIndex={0}
              aria-label={label + ' ' + name} aria-orientation="horizontal"
              aria-valuemax={maxDeg} aria-valuemin={minDeg} aria-valuenow={Math.round(shift * 10) / 10 || 0} aria-valuetext={text}
              data-hue-node={index} data-selected={selected === index ? 'true' : undefined}
              className={clsx(
                'focus-ring absolute left-1/2 top-1/2 -ml-3 -mt-3 h-6 w-6 cursor-grab rounded-full border-2 shadow-sm',
                'after:absolute after:-inset-2.5 after:rounded-full after:content-[""]',
                selected === index ? 'z-10 border-accent' : 'border-panel-raised',
                active && 'cursor-grabbing',
                !reduced && !active && 'transition-[transform,box-shadow] duration-[var(--mo-hover)] ease-pro hover:shadow-[0_0_0_4px_var(--accent-veil)] motion-reduce:transition-none',
                !reduced && active && 'shadow-[0_0_0_6px_var(--accent-veil)]',
              )}
              style={{ transform: 'translate(' + x.toFixed(2) + 'px, ' + y.toFixed(2) + 'px)', background: index === 0 ? 'conic-gradient(from 0deg, hsl(0 85% 55%), hsl(60 85% 55%), hsl(120 85% 55%), hsl(180 85% 55%), hsl(240 85% 55%), hsl(300 85% 55%), hsl(360 85% 55%))' : hueColor(BASE_HUE[index]!) }}
              onDoubleClick={() => { setSelected(index); oneShot(index, defaultDegrees(index)); }}
              onFocus={() => setSelected(index)}
              onKeyDown={event => onNodeKeyDown(event, index)}
              onPointerDown={event => {
                if (event.button !== 0 || drag.current) return;
                event.preventDefault();
                event.currentTarget.focus();
                setSelected(index);
                event.currentTarget.setPointerCapture(event.pointerId);
                // Where on the node it was taken, so the first move does not pull its centre under the pointer.
                const taken = pointerHue(event);
                drag.current = { index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false,
                  grab: taken === null ? 0 : wrap(taken - hue), last: shift, handle: null, failed: false };
                setDragging(index);
              }}
              onPointerMove={event => {
                const current = drag.current;
                if (!current || current.pointerId !== event.pointerId || current.index !== index || current.failed) return;
                if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_SLACK_PX) return;
                current.moved = true;
                const next = pointerShift(event, index, current.last, current.grab);
                if (next === current.last && !current.handle) return;
                current.last = next;
                if (!current.handle) {
                  current.handle = createGesture();
                  if (!current.handle) { current.failed = true; return; }
                }
                if (!preview(current.handle, withEntry(index, next))) { current.handle = null; current.failed = true; }
              }}
              onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) { finishDrag(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } }}
              onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) finishDrag(true); }}
              onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) finishDrag(false); }}
            />
          );
        })}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center" style={{ padding: 54 }}>
          <span className="pointer-events-auto max-w-full truncate text-[11px] text-muted" data-hue-name="" title={selectedName}>{selectedName}</span>
          <span className="pointer-events-auto flex items-center text-[13px] text-primary">
            <EffectNumberInput createGesture={entryGesture(selected)} inline label={label + ' ' + selectedName + ' value'}
              max={maxDeg} min={minDeg} onSet={next => oneShot(selected, next)} step={step} value={Math.round(selectedShift * 10) / 10 || 0} />
            <span aria-hidden="true" className="-ml-1.5 text-muted">°</span>
          </span>
        </div>
      </div>
    </div>
  );
}
