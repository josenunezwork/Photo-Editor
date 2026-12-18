import { GHOST } from '@/ui/projects/projectButtonStyles';
import { LOOK_CHANGE_COPY as COPY } from './lookVersionCopy';

export interface LookChangeLineProps {
  /** Kept photos made with a version of the look other than the newest saved one. */
  readonly kept: number;
  /** Makes the previous version current again. The button is drawn only when the page gives this. */
  readonly onGoBack?: () => void;
  readonly disabled?: boolean;
}

/**
 * The one 28 px row under a look after it changes: how many kept photos would be redone. It fetches nothing and holds
 * no state; the page gives it the count and, when it has one, the way back.
 */
export function LookChangeLine({ kept, onGoBack, disabled }: LookChangeLineProps) {
  const text = COPY.line(kept);
  if (!text) return null;
  return <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 text-[12px] text-secondary" data-look-change-line=""
    style={{ minHeight: 28 }}>
    <p className="min-w-0 tabular-nums" role="status">{text}</p>
    {onGoBack ? <button className={`${GHOST} -mr-3 shrink-0`} data-look-change-control="go-back" disabled={disabled} onClick={onGoBack}
      type="button">{COPY.goBack}</button> : null}
  </div>;
}

export default LookChangeLine;
