import type { KeyboardEvent } from 'react';

import { Slider } from '@/ui/primitives/Slider';
import { LOOK_LIST_COPY } from './lookListCopy';

/** Below this a look adds effects nobody can see. */
export const LOOK_STRENGTH_MIN_PERCENT = 5;

interface LookStrengthRowProps {
  readonly disabled: boolean;
  readonly onApply: () => void;
  readonly onCancel: () => boolean;
  readonly onChange: (percent: number) => void;
  readonly onLeave: () => void;
  readonly percent: number;
}

/** How strongly the next look lands. Moving it shows the last look tried; Enter applies that look, Esc puts the photo back. */
export function LookStrengthRow({ disabled, onApply, onCancel, onChange, onLeave, percent }: LookStrengthRowProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      onApply();
    } else if (event.key === 'Escape' && onCancel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className="mt-1.5 flex h-7 items-center gap-2 text-[11px] text-secondary [@media(pointer:coarse)]:h-11"
      data-look-strength="true" onBlur={onLeave} onKeyDown={handleKeyDown}>
      <span aria-hidden="true" className="shrink-0">{LOOK_LIST_COPY.strength}</span>
      <div className="min-w-0 flex-1">
        <Slider ariaLabel={LOOK_LIST_COPY.strengthLabel} disabled={disabled} defaultValue={100} label={LOOK_LIST_COPY.strengthLabel}
          max={100} min={LOOK_STRENGTH_MIN_PERCENT} onChange={onChange} onThumbDoubleClick={() => onChange(100)}
          step={1} value={percent} valueText={percent.toString() + '%'} />
      </div>
      <span aria-hidden="true" className="numeric w-9 shrink-0 text-right">{percent}%</span>
    </div>
  );
}
