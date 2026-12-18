import { useId, useMemo } from 'react';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import { REMEMBER_COPY as COPY, type RememberChoice } from './rememberCopy';

export interface RememberedListRow {
  /** The remembered choice's own id, handed back by Show and Forget. */
  readonly fixId: string;
  readonly choice: RememberChoice;
  /** Photos the choice has been used on. */
  readonly usedOn: number;
}

export interface RememberedListProps {
  readonly rows: readonly RememberedListRow[];
  readonly onShow: (fixId: string) => void;
  readonly onForget: (fixId: string) => void;
}

/** The section heading Details' other sections wear (`RunDetails.tsx`). */
const HEADING = 'mb-1 text-[11px] font-medium uppercase tracking-wide text-secondary';
/** Keep Own Size is listed first wherever both choices show. */
const ORDER: Readonly<Record<RememberChoice, number>> = { 'keep-size': 0, 'smaller-result': 1 };

/**
 * Details' "Remembered" section: every choice that is on, how many photos it was used on, and the one place besides
 * the line under the band to forget it. With nothing on, the section draws nothing, heading included.
 */
export function RememberedList({ rows, onShow, onForget }: RememberedListProps) {
  const heading = useId();
  const ordered = useMemo(() => [...rows].sort((a, b) => ORDER[a.choice] - ORDER[b.choice]), [rows]);
  if (ordered.length === 0) return null;
  return <section aria-labelledby={heading} data-remembered-list="true">
    <h3 className={HEADING} id={heading}>{COPY.rememberedHeading}</h3>
    <ul role="list">
      {ordered.map((row, index) => {
        const sentence = `${heading}-${index.toString()}`;
        return <li className="flex min-h-7 items-center gap-1" data-remembered-row={row.fixId} key={row.fixId}>
          <span className="min-w-0 flex-1 truncate tabular-nums" id={sentence}>{COPY.listRow(row.choice, row.usedOn)}</span>
          {/* Every row has a Forget and most a Show: the sentence beside each says which choice it acts on. */}
          {row.usedOn > 0 ? <button aria-describedby={sentence} className={GHOST} data-remembered-control="show"
            onClick={() => { onShow(row.fixId); }} type="button">{COPY.show}</button> : null}
          <button aria-describedby={sentence} className={GHOST} data-remembered-control="forget"
            onClick={() => { onForget(row.fixId); }} type="button">{COPY.forget}</button>
        </li>;
      })}
    </ul>
  </section>;
}

export default RememberedList;
