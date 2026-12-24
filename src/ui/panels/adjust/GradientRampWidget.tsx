import { Trash2 } from '@/ui/icons/startupIcons';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientRamp } from '@/model/AdjustmentNode';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { EffectNumberInput } from './ParameterSliderControls';
import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import {
  gradientStopAddLimitReason,
  gradientStopColumnHeaders,
  gradientStopRemoveLabel,
  gradientStopRemoveMinimumReason,
} from './gradientRampWidgetCopy';

const MAX_GRADIENT_STOPS = 32;
/** Dragging a stop this many pixels off the ramp (vertically) marks it for removal on release. */
const REMOVE_DISTANCE_PX = 28;
type RampStop = GradientRamp['stops'][number];
interface StopDrag {
  readonly id: string;
  readonly pointerId: number;
  readonly grabPx: number;
  readonly startOffset: number;
  offset: number;
  removing: boolean;
  gesture: EffectGesture<GradientRamp> | null;
  began: boolean;
}
const ROW_GRID = 'grid grid-cols-[30px_minmax(0,1fr)_minmax(0,1fr)_28px] items-center gap-2';

/** Stored offset and opacity are 0-1; the fields show 0-100, like the tool's own gradient editor. */
function toPercent(value: number, digits: number): number {
  return Number((value * 100).toFixed(digits));
}

interface GradientRampWidgetProps {
  createGesture: EffectGestureFactory<GradientRamp>;
  ramp: GradientRamp;
  onSet: (ramp: GradientRamp) => void;
}

export function GradientRampWidget({ createGesture, ramp, onSet }: GradientRampWidgetProps) {
  const stops = normalizeGradientStops(ramp.stops);
  const setStop = (id: string, patch: Partial<GradientRamp['stops'][number]>) => {
    onSet({ stops: normalizeGradientStops(stops.map((stop) => stop.id === id ? { ...stop, ...patch } : stop)) });
  };
  const atLimit = stops.length >= MAX_GRADIENT_STOPS;
  const container = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // What the ramp strip shows mid-drag: the held stop's live offset, and whether it is off the ramp.
  const [dragView, setDragView] = useState<{ id: string; offset: number; removing: boolean; dy: number } | null>(null);
  const previewStops = dragView
    ? normalizeGradientStops(stops.filter((stop) => !(dragView.removing && stop.id === dragView.id)).map((stop) => stop.id === dragView.id ? { ...stop, offset: dragView.offset } : stop))
    : stops;
  const drag = useRef<StopDrag | null>(null);
  const keyGesture = useRef<EffectGesture<GradientRamp> | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // Removing a stop unmounts the row that holds the focused Remove button. Note where focus should
  // land (the previous stop, else the next) and move it there once the shorter list has rendered.
  const pendingFocus = useRef<{ removed: string; neighbour: string | undefined } | null>(null);
  const stopIdsKey = stops.map((stop) => stop.id).join('\n');
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    const root = container.current;
    if (!pending || !root || stops.some((stop) => stop.id === pending.removed)) return;
    const active = document.activeElement;
    // Only recover focus the removal dropped; never pull it from a control the person moved to.
    if (active && active !== document.body && !root.contains(active)) return;
    // The enabled Remove carries the attribute; below three stops it is the unavailable stand-in, which does not.
    const neighbour = pending.neighbour === undefined ? null : Array.from(root.querySelectorAll<HTMLElement>('[data-gradient-stop-id]'))
      .find((element) => element.dataset.gradientStopId === pending.neighbour) ?? null;
    (neighbour ?? addButton.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the stop list changes, which the key captures
  }, [stopIdsKey]);
  const rampWith = (id: string, offset: number): GradientRamp => ({
    stops: normalizeGradientStops(stops.map((stop) => stop.id === id ? { ...stop, offset } : stop)),
  });
  const offsetAt = (clientX: number): number | null => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    return Math.round(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * 1000) / 1000;
  };
  const addStopAt = (offset: number) => {
    if (atLimit) return;
    const id = crypto.randomUUID();
    const { color, opacity } = colorAt(stops, offset);
    setSelectedId(id);
    onSet({ stops: normalizeGradientStops([...stops, { id, offset, color, opacity }]) });
  };
  const endDrag = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragView(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled) {
      current.gesture?.cancel();
    } else if (current.removing) {
      // Cancel the live preview first so the removal is the gesture's only history entry.
      current.gesture?.cancel();
      const index = stops.findIndex((stop) => stop.id === current.id);
      if (index >= 0) removeStop(index);
    } else if (current.offset !== current.startOffset) {
      if (current.gesture) current.gesture.commit();
      else onSet(rampWith(current.id, current.offset));
    } else {
      // Released where it started: the preview draft is not an edit, so close it with no History entry.
      current.gesture?.cancel();
    }
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const offset = offsetAt(event.clientX - current.grabPx);
    const rect = track.current?.getBoundingClientRect();
    if (offset === null || !rect) return;
    const dy = Math.abs(event.clientY - (rect.top + rect.height / 2));
    current.removing = stops.length > 2 && dy > REMOVE_DISTANCE_PX;
    current.offset = offset;
    setDragView({ id: current.id, offset, removing: current.removing, dy: current.removing ? Math.min(dy, 64) : 0 });
    if (current.removing || offset === current.startOffset && !current.began) return;
    if (!current.began) {
      current.began = true;
      current.gesture = createGesture();
    }
    if (current.gesture && !current.gesture.preview(rampWith(current.id, offset))) current.gesture = null;
  };
  const stopKeyDown = (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
    const stop = stops[index]!;
    if (event.key === 'Escape' && drag.current) {
      // Abandon a held drag: the stop snaps back and nothing is written.
      event.preventDefault();
      event.stopPropagation();
      drag.current.gesture?.cancel();
      drag.current = null;
      setDragView(null);
      return;
    }
    if (event.key === 'Escape' && keyGesture.current) {
      // Abandon a held arrow key: the stop returns to where the key run began.
      event.preventDefault();
      event.stopPropagation();
      const gesture = keyGesture.current;
      keyGesture.current = null;
      gesture.cancel();
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && stops.length > 2) {
      event.preventDefault();
      removeStop(index);
      return;
    }
    const step = event.shiftKey ? 0.1 : 0.01;
    const target = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? stop.offset - step
      : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? stop.offset + step
        : event.key === 'Home' ? 0 : event.key === 'End' ? 1 : null;
    if (target === null) return;
    event.preventDefault();
    const offset = Math.round(Math.min(1, Math.max(0, target)) * 1000) / 1000;
    if (offset === stop.offset) return;
    // A held arrow key is one gesture: start a draft on the first press, commit on key up.
    if (!keyGesture.current) keyGesture.current = createGesture();
    if (keyGesture.current && keyGesture.current.preview(rampWith(stop.id, offset))) return;
    keyGesture.current = null;
    onSet(rampWith(stop.id, offset));
  };
  const stopKeyUp = () => {
    const gesture = keyGesture.current;
    keyGesture.current = null;
    gesture?.commit();
  };
  // Hiding the panel mid-drag or mid-key-hold must not leave the draft open and the document locked.
  useEffect(() => () => {
    const held = drag.current?.gesture;
    const keyed = keyGesture.current;
    drag.current = null;
    keyGesture.current = null;
    held?.cancel();
    keyed?.cancel();
  }, []);
  const removeStop = (index: number) => {
    const removed = stops[index]!;
    pendingFocus.current = { removed: removed.id, neighbour: (stops[index - 1] ?? stops[index + 1])?.id };
    onSet({ stops: stops.filter((entry) => entry.id !== removed.id) });
  };

  return (
    <div className="space-y-2 rounded bg-inset p-2" ref={container}>
      {/* The strip is decorative (a roleless div is role=generic, where ARIA 1.2 prohibits naming);
          every stop on it is a labelled slider below it and a labelled row underneath. Double-click adds. */}
      <div
        className="relative mx-1.5 pb-4"
        data-gradient-track=""
        onDoubleClick={(event) => {
          if (event.target !== event.currentTarget && !(event.target as HTMLElement).hasAttribute('data-gradient-strip')) return;
          const offset = offsetAt(event.clientX);
          if (offset !== null) addStopAt(offset);
        }}
        ref={track}
      >
        <div
          aria-hidden="true"
          className="h-5 rounded border border-border"
          data-gradient-strip=""
          style={{
            // The checkerboard is intentionally below the alpha-bearing ramp so
            // this preview communicates the same coverage the shader produces.
            backgroundColor: 'var(--bg-input)',
            backgroundImage: `linear-gradient(90deg, ${previewStops.map((stop) => `${hexWithAlpha(stop.color, stop.opacity)} ${Math.round(stop.offset * 100)}%`).join(', ')}), linear-gradient(45deg, var(--checker-tint) 25%, transparent 25%, transparent 75%, var(--checker-tint) 75%), linear-gradient(45deg, var(--checker-tint) 25%, transparent 25%, transparent 75%, var(--checker-tint) 75%)`,
            backgroundPosition: '0 0, 0 0, 6px 6px',
            backgroundSize: 'auto, 12px 12px, 12px 12px',
          }}
        />
        {stops.map((stop, index) => {
          const held = dragView?.id === stop.id ? dragView : null;
          const offset = held ? held.offset : stop.offset;
          const selected = selectedId === stop.id;
          return (
            <button
              aria-label={`Gradient stop ${index + 1} handle`}
              aria-orientation="horizontal"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={toPercent(offset, 1)}
              aria-valuetext={`${toPercent(offset, 1)}%`}
              className={`focus-ring absolute top-4 z-[1] h-4 w-3 touch-none rounded-[4px] border border-[var(--control-edge)] ring-2 transition-transform duration-150 ease-pro hover:scale-110 motion-reduce:transition-none ${selected ? 'z-[2] scale-110 ring-accent' : 'ring-[color:var(--bg-inset)]'} ${held?.removing ? 'opacity-40' : ''} ${held ? 'cursor-grabbing' : 'cursor-grab'}`}
              data-gradient-handle={stop.id}
              data-removing={held?.removing ? '' : undefined}
              data-selected={selected ? '' : undefined}
              key={stop.id}
              onDoubleClick={(event) => event.stopPropagation()}
              onFocus={() => setSelectedId(stop.id)}
              onKeyDown={(event) => stopKeyDown(event, index)}
              onBlur={stopKeyUp}
              onKeyUp={stopKeyUp}
              onLostPointerCapture={(event) => endDrag(event, true)}
              onPointerCancel={(event) => endDrag(event, true)}
              onPointerDown={(event) => {
                if (event.button > 0 || drag.current) return;
                setSelectedId(stop.id);
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture?.(event.pointerId);
                const ramp = track.current?.getBoundingClientRect();
                // Pointer px from the stop's centre, so an off-centre grab does not move it.
                const grabPx = ramp ? event.clientX - ramp.left - stop.offset * ramp.width : 0;
                drag.current = { id: stop.id, pointerId: event.pointerId, grabPx, startOffset: stop.offset, offset: stop.offset, removing: false, gesture: null, began: false };
              }}
              onPointerMove={moveDrag}
              onPointerUp={(event) => endDrag(event, false)}
              role="slider"
              style={{
                backgroundColor: stop.color,
                left: `${offset * 100}%`,
                transform: `translateX(-50%) translateY(${held?.removing ? held.dy : 0}px)${selected ? ' scale(1.1)' : ''}`,
              }}
              type="button"
            />
          );
        })}
      </div>
      <p className="text-[11px] text-muted" data-gradient-hint="">
        {dragView?.removing ? 'Release to remove this stop' : 'Double-click the ramp to add a stop. Drag a stop away from it to remove it.'}
      </p>
      <div className={`${ROW_GRID} text-[11px] text-muted`}>
        <span>{gradientStopColumnHeaders.color}</span>
        <span>{gradientStopColumnHeaders.position}</span>
        <span>{gradientStopColumnHeaders.opacity}</span>
        <span />
      </div>
      {stops.map((stop, index) => (
        <div className={`${ROW_GRID} rounded ${selectedId === stop.id ? 'bg-accent-surface' : ''}`} data-gradient-row={stop.id} key={stop.id} onFocusCapture={() => setSelectedId(stop.id)}>
          <EffectColorInput label={`Gradient stop ${index + 1} color`}
            createGesture={mapEffectGesture(createGesture, (color: string) => ({ stops: normalizeGradientStops(stops.map(entry => entry.id === stop.id ? { ...entry, color } : entry)) }))}
            onSet={(color) => setStop(stop.id, { color })} value={stop.color} />
          <span className="flex min-w-0 items-center gap-1">
            <EffectNumberInput createGesture={mapEffectGesture(createGesture, (percent: number) => ({ stops: normalizeGradientStops(stops.map(entry => entry.id === stop.id ? { ...entry, offset: percent / 100 } : entry)) }))}
              label={`Gradient stop ${index + 1} position`} max={100} min={0} onSet={(percent) => setStop(stop.id, { offset: percent / 100 })} step={0.1} value={toPercent(stop.offset, 1)} />
            <span aria-hidden="true" className="text-[11px] text-muted">%</span>
          </span>
          <span className="flex min-w-0 items-center gap-1">
            <EffectNumberInput createGesture={mapEffectGesture(createGesture, (percent: number) => ({ stops: stops.map(entry => entry.id === stop.id ? { ...entry, opacity: percent / 100 } : entry) }))}
              label={`Gradient stop ${index + 1} opacity`} max={100} min={0} onSet={(percent) => setStop(stop.id, { opacity: percent / 100 })} step={1} value={toPercent(stop.opacity, 0)} />
            <span aria-hidden="true" className="text-[11px] text-muted">%</span>
          </span>
          <TooltipIconButton
            data-gradient-stop-id={stop.id}
            disabled={stops.length <= 2}
            label={gradientStopRemoveLabel(index + 1)}
            onClick={() => removeStop(index)}
            side="left"
            size="sm"
            tooltip={stops.length <= 2 ? gradientStopRemoveMinimumReason : gradientStopRemoveLabel(index + 1)}
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      ))}
      {/* One element at and below the limit, so reaching 32 keeps focus on it while its reason becomes the
          thing to read. aria-disabled, not disabled: a disabled button takes no focus, so its reason would be
          unreachable. The tooltip stays closed below the limit, where the label says it all. */}
      <Tooltip content={gradientStopAddLimitReason} open={atLimit ? undefined : false} side="top">
        <button
          aria-disabled={atLimit ? 'true' : undefined}
          className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          onClick={() => {
            if (atLimit) return;
            addStopAt(0.5);
          }}
          ref={addButton}
          type="button"
        >Add Stop</button>
      </Tooltip>
    </div>
  );
}

/**
 * The in-app picker reports every drag tick through `onChange` and is closed once when the pick
 * settles. Ticks preview one draft gesture; closing the picker (or unmounting) commits it, so a
 * whole pick is one History entry, or none when Escape cancels it or it ends on its starting
 * color. If no gesture can start, the settled value is written once through `onSet`.
 */
export function EffectColorInput({ createGesture, label, onSet, value }: {
  createGesture: EffectGestureFactory<string>;
  label: string;
  onSet: (value: string) => void;
  value: string;
}) {
  const gesture = useRef<{ handle: EffectGesture<string> | null; latest: string; start: string } | null>(null);
  const latest = useRef({ createGesture, onSet });
  latest.current = { createGesture, onSet };
  const tick = (next: string) => {
    if (!gesture.current) gesture.current = { handle: latest.current.createGesture(), latest: next, start: value };
    const current = gesture.current;
    current.latest = next;
    if (current.handle && !current.handle.preview(next)) current.handle = null;
  };
  const settle = () => {
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;
    if (current.latest.toLowerCase() === current.start.toLowerCase()) current.handle?.cancel();
    else if (current.handle) current.handle.commit();
    else latest.current.onSet(current.latest);
  };
  const cancel = () => {
    const current = gesture.current;
    gesture.current = null;
    current?.handle?.cancel();
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => () => settleRef.current(), []);
  return <ColorSwatch hideLabel label={label} onCancel={cancel} onChange={tick} onOpenChange={(open) => { if (!open) settle(); }} value={value} />;
}

/** The ramp's own colour and opacity at an offset (straight sRGB mix of the neighbours), for a new stop. */
function colorAt(stops: readonly RampStop[], offset: number): { color: string; opacity: number } {
  const after = stops.findIndex((stop) => stop.offset >= offset);
  const right = stops[after < 0 ? stops.length - 1 : after]!;
  const left = stops[after <= 0 ? 0 : after - 1]!;
  const span = right.offset - left.offset;
  const t = span <= 0 ? 0 : Math.min(1, Math.max(0, (offset - left.offset) / span));
  const channel = (hex: string, at: number) => Number.parseInt(/^#([0-9a-f]{6})$/i.exec(hex)?.[1]?.slice(at, at + 2) ?? 'ff', 16);
  const mix = (at: number) => Math.round(channel(left.color, at) + (channel(right.color, at) - channel(left.color, at)) * t);
  const hex = [0, 2, 4].map((at) => mix(at).toString(16).padStart(2, '0')).join('');
  return { color: `#${hex}`, opacity: Math.round((left.opacity + (right.opacity - left.opacity) * t) * 1000) / 1000 };
}

function hexWithAlpha(color: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? 'ffffff';
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, opacity)).toFixed(3)})`;
}
