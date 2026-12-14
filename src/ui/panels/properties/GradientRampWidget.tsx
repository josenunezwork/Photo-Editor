import { Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ChangeEvent } from 'react';

import { normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientRamp } from '@/model/AdjustmentNode';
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
const ROW_GRID = 'grid grid-cols-[30px_1fr_1fr_28px] items-center gap-2';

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
  const removeStop = (index: number) => {
    const removed = stops[index]!;
    pendingFocus.current = { removed: removed.id, neighbour: (stops[index - 1] ?? stops[index + 1])?.id };
    onSet({ stops: stops.filter((entry) => entry.id !== removed.id) });
  };

  return (
    <div className="space-y-2 rounded border border-border bg-inset p-2" ref={container}>
      {/* Decorative: a roleless div is role=generic, where ARIA 1.2 prohibits naming,
          and every stop this strip previews is a labelled control in the rows below. */}
      <div
        aria-hidden="true"
        className="h-5 rounded border border-border"
        style={{
          // The checkerboard is intentionally below the alpha-bearing ramp so
          // this preview communicates the same coverage the shader produces.
          backgroundColor: 'var(--bg-input)',
          backgroundImage: `linear-gradient(90deg, ${stops.map((stop) => `${hexWithAlpha(stop.color, stop.opacity)} ${Math.round(stop.offset * 100)}%`).join(', ')}), linear-gradient(45deg, var(--checker-tint) 25%, transparent 25%, transparent 75%, var(--checker-tint) 75%), linear-gradient(45deg, var(--checker-tint) 25%, transparent 25%, transparent 75%, var(--checker-tint) 75%)`,
          backgroundPosition: '0 0, 0 0, 6px 6px',
          backgroundSize: 'auto, 12px 12px, 12px 12px',
        }}
      />
      <div className={`${ROW_GRID} text-[10px] text-muted`}>
        <span>{gradientStopColumnHeaders.color}</span>
        <span>{gradientStopColumnHeaders.position}</span>
        <span>{gradientStopColumnHeaders.opacity}</span>
        <span />
      </div>
      {stops.map((stop, index) => (
        <div className={ROW_GRID} key={stop.id}>
          <EffectColorInput className="h-6 w-7 rounded border border-border bg-transparent p-0" label={`Gradient stop ${index + 1} color`}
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
          className={atLimit
            ? 'focus-ring h-7 cursor-not-allowed rounded border border-border bg-input px-2 text-[11px] text-secondary opacity-50'
            : 'focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary'}
          onClick={() => {
            if (atLimit) return;
            onSet({ stops: normalizeGradientStops([...stops, { id: crypto.randomUUID(), offset: 0.5, color: '#ffffff', opacity: 1 }]) });
          }}
          ref={addButton}
          type="button"
        >Add Stop</button>
      </Tooltip>
    </div>
  );
}

/**
 * A native colour picker fires `input` on every drag tick and `change` once when the pick
 * settles. Ticks preview one draft gesture; `change`, blur or unmount commit it, so a whole
 * pick is one History entry. React's `onChange` also fires for `change` (and skips it when the
 * value already matches), so the commit listens to the native event instead. If no gesture can
 * start, the settled value is written once through `onSet`.
 */
export function EffectColorInput({ className, createGesture, label, onSet, value }: {
  className: string;
  createGesture: EffectGestureFactory<string>;
  label: string;
  onSet: (value: string) => void;
  value: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const gesture = useRef<{ handle: EffectGesture<string> | null; latest: string } | null>(null);
  const latest = useRef({ createGesture, onSet });
  latest.current = { createGesture, onSet };
  const tick = (next: string) => {
    if (!gesture.current) gesture.current = { handle: latest.current.createGesture(), latest: next };
    const current = gesture.current;
    current.latest = next;
    if (current.handle && !current.handle.preview(next)) current.handle = null;
  };
  const settle = (next?: string) => {
    if (next !== undefined) tick(next);
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;
    if (current.handle) current.handle.commit();
    else latest.current.onSet(current.latest);
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => {
    const element = input.current;
    if (!element) return undefined;
    const onNativeChange = () => settleRef.current(element.value);
    element.addEventListener('change', onNativeChange);
    return () => {
      element.removeEventListener('change', onNativeChange);
      settleRef.current();
    };
  }, []);
  return <input aria-label={label} className={className} ref={input} type="color" value={value}
    onBlur={() => settle()}
    onChange={(event: ChangeEvent<HTMLInputElement>) => {
      if (event.nativeEvent.type === 'change') return;
      tick(event.currentTarget.value);
    }} />;
}

function hexWithAlpha(color: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? 'ffffff';
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, opacity)).toFixed(3)})`;
}
