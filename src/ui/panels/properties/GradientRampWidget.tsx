import { normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientRamp } from '@/model/AdjustmentNode';
import { EffectNumberInput } from './ParameterSliderControls';
import { mapEffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { gradientStopRemoveLabel } from './gradientRampWidgetCopy';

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
    <div className="space-y-2 rounded border border-border bg-canvas p-2">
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
      {stops.map((stop, index) => (
        <div className="grid grid-cols-[30px_1fr_54px_44px] items-center gap-2" key={stop.id}>
          <input aria-label={`Gradient stop ${index + 1} color`} className="h-6 w-7 rounded border border-border bg-transparent p-0" onChange={(event) => setStop(stop.id, { color: event.currentTarget.value })} type="color" value={stop.color} />
          <EffectNumberInput createGesture={mapEffectGesture(createGesture, (offset: number) => ({ stops: normalizeGradientStops(stops.map(entry => entry.id === stop.id ? { ...entry, offset } : entry)) }))}
            label={`Gradient stop ${index + 1} position`} max={1} min={0} onSet={(offset) => setStop(stop.id, { offset })} step={0.001} value={Number(stop.offset.toFixed(3))} />
          <EffectNumberInput createGesture={mapEffectGesture(createGesture, (opacity: number) => ({ stops: stops.map(entry => entry.id === stop.id ? { ...entry, opacity } : entry) }))}
            label={`Gradient stop ${index + 1} opacity`} max={1} min={0} onSet={(opacity) => setStop(stop.id, { opacity })} step={0.01} value={Number(stop.opacity.toFixed(2))} />
          <button aria-label={gradientStopRemoveLabel(index + 1)} className="focus-ring h-7 rounded border border-border bg-input text-[11px] text-secondary disabled:opacity-50 hover:bg-hover hover:text-primary" disabled={stops.length <= 2} onClick={() => onSet({ stops: stops.filter((entry) => entry.id !== stop.id) })} type="button">Remove</button>
        </div>
      ))}
      <button className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50" disabled={stops.length >= 32} onClick={() => onSet({ stops: normalizeGradientStops([...stops, { id: crypto.randomUUID(), offset: 0.5, color: '#ffffff', opacity: 1 }]) })} type="button">Add Stop</button>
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
