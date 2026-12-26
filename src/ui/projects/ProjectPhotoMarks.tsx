import { Check, Star, X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

const FLAG = 'btn btn-ghost focus-ring mo-press inline-flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors duration-150 ease-pro ';
const OFF = 'text-secondary hover:bg-control-fill-hover hover:text-primary';

/** A photo's rating and flag as buttons that both show and set them. Pressing what is already set clears it. */
export function ProjectPhotoMarks({ rating, flag, onRate, onFlag }: {
  rating: number | null;
  flag: 'pick' | 'reject' | null;
  onRate: (value: number | null) => void;
  onFlag: (value: 'pick' | 'reject' | null) => void;
}) {
  // A pointer press leaves focus where it was, so Space still closes Quick Look instead of pressing the mark again.
  return <div className="flex shrink-0 items-center gap-1" data-project-photo-marks="true" onMouseDown={event => event.preventDefault()}>
    <div aria-label={COPY.menu.rating} className="flex items-center" role="group">
      {[1, 2, 3, 4, 5].map(star => {
        const filled = rating !== null && star <= rating;
        return <Tooltip content={COPY.menu.stars(star)} key={star} shortcut={star.toString()} side="top">
          <button aria-keyshortcuts={star.toString()} aria-label={COPY.menu.stars(star)} aria-pressed={rating === star}
            className="btn btn-ghost focus-ring mo-press inline-flex h-7 w-6 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
            onClick={() => onRate(rating === star ? null : star)} type="button">
            <Star aria-hidden="true" className={'h-3.5 w-3.5 ' + (filled ? 'fill-primary text-primary' : '')} />
          </button>
        </Tooltip>;
      })}
    </div>
    <Tooltip content={COPY.menu.pick} shortcut="P" side="top">
      <button aria-keyshortcuts="P" aria-pressed={flag === 'pick'} className={FLAG + (flag === 'pick' ? 'bg-accent-surface-strong text-primary' : OFF)}
        onClick={() => onFlag(flag === 'pick' ? null : 'pick')} type="button">
        <Check aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'pick' ? 'text-accent' : '')} />{COPY.menu.pick}
      </button>
    </Tooltip>
    <Tooltip content={COPY.menu.reject} shortcut="X" side="top">
      <button aria-keyshortcuts="X" aria-pressed={flag === 'reject'} className={FLAG + (flag === 'reject' ? 'bg-danger-surface-strong text-primary' : OFF)}
        onClick={() => onFlag(flag === 'reject' ? null : 'reject')} type="button">
        <X aria-hidden="true" className={'h-3.5 w-3.5 ' + (flag === 'reject' ? 'text-danger' : '')} />{COPY.menu.reject}
      </button>
    </Tooltip>
  </div>;
}
