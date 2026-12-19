import { useId, useState } from 'react';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BAND_LINE, GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { REMEMBER_COPY as COPY, type RememberChoice } from './rememberCopy';

export interface RememberedBandLineProps {
  readonly choice: RememberChoice;
  /** Results of the shown run that a remembered choice made. */
  readonly photos: number;
  /** Drafts still being made; while any are, the line says only that. */
  readonly making: number | null;
  /** Photos the person changed after the choice was used on them; two or more turn the line into a question. */
  readonly changedSince: number;
  /** The grid is narrowed to these photos. */
  readonly showing: boolean;
  readonly onShow: () => void;
  readonly onShowAll: () => void;
  readonly onForget: () => void;
}

interface LineControl {
  readonly id: 'show' | 'show-all' | 'forget' | 'not-now';
  readonly label: string;
  /** The line's one action reads as a button; the rest are quiet. */
  readonly quiet: boolean;
  readonly run: () => void;
}

/** The fewest changed photos that make the line ask. One changed photo is an ordinary edit, not a doubt about the choice. */
const ASKS_FROM = 2;

/**
 * One 28 px row under the band for one remembered choice: how many of the shown results it made, with a way to see
 * them and to forget the choice. It only counts. What it made are drafts until Keep, so it never says they are right.
 * It reads and writes nothing; "Not Now" is the one thing it keeps, and only until the page is left.
 */
export function RememberedBandLine(props: RememberedBandLineProps) {
  const { choice, photos, making, changedSince, showing, onShow, onShowAll, onForget } = props;
  const sentence = useId();
  const [notNow, setNotNow] = useState(false);
  const stillMaking = making !== null && making > 0;
  if (!stillMaking && photos <= 0) return null;

  const asking = !stillMaking && changedSince >= ASKS_FROM && !notNow;
  const showAll: LineControl = { id: 'show-all', label: COPY.showAll, quiet: true, run: onShowAll };
  const text = stillMaking ? COPY.bandMaking(making) : asking ? COPY.bandChanged(changedSince) : COPY.bandUsed(choice, photos);
  // While drafts are still being made there is nothing whole to show or forget. A question asked over a narrowed grid
  // keeps Show All: the person is most likely changing those photos right there, and it is their only way back.
  const controls: readonly LineControl[] = stillMaking ? []
    : asking ? [
      { id: 'forget', label: COPY.forget, quiet: false, run: onForget },
      { id: 'not-now', label: COPY.notNow, quiet: true, run: () => { setNotNow(true); } },
      ...(showing ? [showAll] : []),
    ]
    : [
      showing ? showAll : { id: 'show', label: COPY.bandShow(photos), quiet: true, run: onShow },
      { id: 'forget', label: COPY.forget, quiet: true, run: onForget },
    ];
  return <div className={BAND_LINE}
    data-remembered-band-line={choice} data-remembered-band-state={stillMaking ? 'making' : asking ? 'asking' : 'used'}>
    <div className="flex min-w-0 items-center gap-1.5">
      {stillMaking ? <BusyMark size={12} /> : null}
      <p className="min-w-0 truncate tabular-nums" id={sentence} role="status">{text}</p>
    </div>
    {/* Two choices can be on at once, so two rows can each hold a Forget: the sentence beside it says which. */}
    {/* The group stays mounted from the count to the question, so the class arriving is what plays the reveal. */}
    {controls.length ? <span className={`flex shrink-0 items-center gap-2${asking ? ' mo-reveal' : ''}`}>
      {controls.map(control => <button aria-describedby={sentence} className={control.quiet ? GHOST : SECONDARY}
        data-remembered-control={control.id} key={control.id} onClick={control.run} type="button">{control.label}</button>)}
    </span> : null}
  </div>;
}
