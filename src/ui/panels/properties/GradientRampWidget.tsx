import { Trash2 } from 'lucide-react';

import { normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientRamp } from '@/model/AdjustmentNode';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { EffectNumberInput } from './ParameterSliderControls';
import { mapEffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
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

  return (
    <div className="space-y-2 rounded border border-border bg-inset p-2">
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
          <input aria-label={`Gradient stop ${index + 1} color`} className="h-6 w-7 rounded border border-border bg-transparent p-0" onChange={(event) => setStop(stop.id, { color: event.currentTarget.value })} type="color" value={stop.color} />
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
            disabled={stops.length <= 2}
            label={gradientStopRemoveLabel(index + 1)}
            onClick={() => onSet({ stops: stops.filter((entry) => entry.id !== stop.id) })}
            side="left"
            size="sm"
            tooltip={stops.length <= 2 ? gradientStopRemoveMinimumReason : gradientStopRemoveLabel(index + 1)}
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      ))}
      {stops.length >= MAX_GRADIENT_STOPS ? (
        <Tooltip content={gradientStopAddLimitReason} side="top">
          {/* aria-disabled, not disabled: a disabled button takes no focus, so its reason would be unreachable. */}
          <button aria-disabled="true" className="focus-ring h-7 cursor-not-allowed rounded border border-border bg-input px-2 text-[11px] text-secondary opacity-50" type="button">Add Stop</button>
        </Tooltip>
      ) : (
        <button className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary" onClick={() => onSet({ stops: normalizeGradientStops([...stops, { id: crypto.randomUUID(), offset: 0.5, color: '#ffffff', opacity: 1 }]) })} type="button">Add Stop</button>
      )}
    </div>
  );
}

function hexWithAlpha(color: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? 'ffffff';
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, opacity)).toFixed(3)})`;
}
