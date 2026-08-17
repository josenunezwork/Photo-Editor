import { normalizeGradientStops } from '@/tools/paint/gradient';
import type { GradientRamp } from '@/model/AdjustmentNode';

interface GradientRampWidgetProps {
  begin: () => void;
  commit: () => void;
  ramp: GradientRamp;
  onPreview: (ramp: GradientRamp) => void;
  onSet: (ramp: GradientRamp) => void;
}

export function GradientRampWidget({ begin, commit, ramp, onPreview, onSet }: GradientRampWidgetProps) {
  const stops = normalizeGradientStops(ramp.stops);
  const update = (next: GradientRamp, live: boolean) => live ? onPreview(next) : onSet(next);
  const setStop = (id: string, patch: Partial<GradientRamp['stops'][number]>, live: boolean) => {
    update({ stops: normalizeGradientStops(stops.map((stop) => stop.id === id ? { ...stop, ...patch } : stop)) }, live);
  };

  return (
    <div className="space-y-2 rounded border border-border bg-canvas p-2">
      <div aria-label="Gradient ramp preview" className="h-5 rounded border border-border" style={{ background: `linear-gradient(90deg, ${stops.map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`).join(', ')})` }} />
      {stops.map((stop, index) => (
        <div className="grid grid-cols-[30px_1fr_54px_44px] items-center gap-2" key={stop.id}>
          <input aria-label={`Gradient stop ${index + 1} color`} className="h-6 w-7 rounded border border-border bg-transparent p-0" onChange={(event) => setStop(stop.id, { color: event.currentTarget.value }, false)} type="color" value={stop.color} />
          <input aria-label={`Gradient stop ${index + 1} position`} className="numeric h-7 rounded border border-control bg-input px-2 text-[11px] text-primary" max="1" min="0" onFocus={begin} onChange={(event) => setStop(stop.id, { offset: Number(event.currentTarget.value) }, true)} onBlur={commit} step="0.001" type="number" value={stop.offset.toFixed(3)} />
          <input aria-label={`Gradient stop ${index + 1} opacity`} className="numeric h-7 rounded border border-control bg-input px-2 text-[11px] text-primary" max="1" min="0" onFocus={begin} onChange={(event) => setStop(stop.id, { opacity: Number(event.currentTarget.value) }, true)} onBlur={commit} step="0.01" type="number" value={stop.opacity.toFixed(2)} />
          <button className="focus-ring h-7 rounded border border-border bg-input text-[11px] text-secondary disabled:opacity-50 hover:bg-hover hover:text-primary" disabled={stops.length <= 2} onClick={() => update({ stops: stops.filter((entry) => entry.id !== stop.id) }, false)} type="button">Remove</button>
        </div>
      ))}
      <button className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary" onClick={() => update({ stops: normalizeGradientStops([...stops, { id: `ramp-${Date.now().toString(36)}`, offset: 0.5, color: '#ffffff', opacity: 1 }]) }, false)} type="button">Add Stop</button>
    </div>
  );
}
