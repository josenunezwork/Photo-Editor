import { useState } from 'react';

import { DraftNumberInput } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Dial } from '@/ui/primitives/Dial';

/** The tip's own turn. A tool setting, so nothing here writes History; Escape puts a drag back. */
export function BrushTipAngleDial({ labelClassName, onChange, value }: { labelClassName: string; onChange: (value: number) => void; value: number }) {
  const [clampNotice, setClampNotice] = useState(null as string | null);
  return (
    <div className="flex flex-wrap items-center gap-2" onInput={() => { setClampNotice(null); }}>
      <span className={'shrink-0 text-[11px] text-secondary ' + labelClassName}>Angle</span>
      <Dial
        createGesture={() => ({ preview: (next) => { onChange(next); return true; }, commit: () => undefined, cancel: () => { onChange(value); } })}
        defaultValue={0} label="Brush tip angle" max={360} min={0} size="row" turns="clockwise" value={value}
      />
      <div className="w-14"><DraftNumberInput aria-label="Brush tip angle in degrees" label="" max={360} min={0}
        onClamp={(typed, committed) => setClampNotice(clampNoticeText('Angle', typed, committed, '°'))} onCommit={onChange} step={1} unit="°" value={value} /></div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}
