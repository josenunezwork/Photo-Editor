import { useId } from 'react';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { GHOST, SECONDARY_LIFTED } from '@/ui/projects/projectButtonStyles';
import { REMEMBER_COPY as COPY, type AskAgainOutcome } from './rememberCopy';

export interface AskAgainLineProps {
  /** The answer the person gave before for photos held for this reason. */
  readonly outcome: AskAgainOutcome;
  /** Photos of this run the button would act on. */
  readonly photos: number;
  /** True while another choice is being applied; the button stays focusable and refuses the press. */
  readonly disabled: boolean;
  readonly onAgain: () => void;
}

/** `BAND_LINE` without `justify-between`: the line is packed from the left, its button right after the question. */
const LINE = 'flex min-h-7 min-w-0 items-center gap-x-3 text-[12px] leading-4 text-secondary';

/**
 * Asks whether to use the originals, or leave the photos out, as the person did before. The app never repeats either
 * answer by itself: the button is the row's own action and nothing happens without the press. One 28 px row.
 */
export function AskAgainLine({ outcome, photos, disabled, onAgain }: AskAgainLineProps) {
  const question = useId();
  if (photos <= 0) return null;
  return <div className={LINE} data-ask-again-line={outcome}>
    <p className="min-w-0 truncate tabular-nums" id={question}>{COPY.askAgain(outcome, photos)}</p>
    {/* The same style each action wears in the row above, so the pair reads as the one action offered twice. */}
    <button aria-describedby={question} className={outcome === 'original' ? SECONDARY_LIFTED : GHOST} data-ask-again-control={outcome}
      type="button" {...busyRefusal(disabled, () => { onAgain(); })}>{COPY.askAgainAction(outcome, photos)}</button>
  </div>;
}
