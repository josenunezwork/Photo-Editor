import type { KeyboardEvent } from 'react';

import { clsx } from 'clsx';

import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import { TooltipIconButton } from '@/ui/primitives';
import { Slider } from '@/ui/primitives/Slider';
import { LOOK_LIST_COPY, lookEffectsLabel } from './lookListCopy';

/** Below this a look adds effects nobody can see. */
export const LOOK_STRENGTH_MIN_PERCENT = 5;

interface LookStrengthRowProps {
  readonly disabled: boolean;
  readonly onApply: () => void;
  readonly onCancel: () => boolean;
  readonly onChange: (percent: number) => void;
  /** A finished drag, key press or reset. */
  readonly onCommit: (percent: number) => void;
  readonly onLeave: () => void;
  readonly percent: number;
  /** The Look on the photo and whether its effects are listed; null when there is none. */
  readonly look: { readonly label: string; readonly open: boolean; readonly onToggle: () => void } | null;
}

/** How strong the look on the photo is. With none on, how strongly the next one lands: moving it shows the last look tried, Enter applies it, Esc puts the photo back. */
export function LookStrengthRow({ disabled, look, onApply, onCancel, onChange, onCommit, onLeave, percent }: LookStrengthRowProps) {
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
          max={100} min={LOOK_STRENGTH_MIN_PERCENT} onChange={onChange} onCommit={onCommit}
          step={1} value={percent} valueText={percent.toString() + '%'} />
      </div>
      <span aria-hidden="true" className="numeric w-9 shrink-0 text-right">{percent}%</span>
      {/* Its place is kept while no look is on, so the slider never changes length. */}
      <TooltipIconButton active={look?.open ?? false} aria-expanded={look?.open ?? false}
        className={clsx('-mr-1.5 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11', !look && 'invisible')}
        label={lookEffectsLabel(look)} onClick={look?.onToggle} side="bottom" size="sm" tooltip={lookEffectsLabel(look)}>
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton>
    </div>
  );
}
