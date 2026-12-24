import { DraftNumberInput } from '@/ui/primitives';
import { Dial } from '@/ui/primitives/Dial';

/** The tip's own turn. A tool setting, so nothing here writes History; Escape puts a drag back. */
export function BrushTipAngleDial({ labelClassName, onChange, value }: { labelClassName: string; onChange: (value: number) => void; value: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className={'shrink-0 text-[11px] text-secondary ' + labelClassName}>Angle</span>
      <Dial
        createGesture={() => ({ preview: (next) => { onChange(next); return true; }, commit: () => undefined, cancel: () => { onChange(value); } })}
        defaultValue={0} label="Brush tip angle" max={360} min={0} size="row" turns="clockwise" value={value}
      />
      <div className="w-14"><DraftNumberInput aria-label="Brush tip angle in degrees" label="" max={360} min={0} onCommit={onChange} step={1} unit="°" value={value} /></div>
    </div>
  );
}
