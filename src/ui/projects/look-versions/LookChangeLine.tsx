import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BAND_LINE, GHOST } from '@/ui/projects/projectButtonStyles';
import { LOOK_CHANGE_COPY as COPY } from './lookVersionCopy';

export interface LookChangeLineProps {
  /** Kept photos made with a version of the look other than the newest saved one. */
  readonly kept: number;
  /** Of `kept`, those later changed by hand (whose hand corrections stay). */
  readonly handEdited?: number;
  /** Makes the previous version current again. The button is drawn only when the page gives this. */
  readonly onGoBack?: () => void;
  readonly disabled?: boolean;
}

/**
 * The one 28 px row under a look after it changes: how many kept photos would be redone. It fetches nothing and holds
 * no state; the page gives it the count and, when it has one, the way back.
 */
export function LookChangeLine({ kept, handEdited = 0, onGoBack, disabled }: LookChangeLineProps) {
  const text = COPY.line(kept, handEdited);
  if (!text) return null;
  return <div className={`${BAND_LINE} flex-wrap`} data-look-change-line="">
    <p className="min-w-0 tabular-nums" role="status">{text}</p>
    {/* Refused, not natively disabled: a person who pressed it from the keyboard keeps their place while the page works. */}
    {onGoBack ? <button className={GHOST} data-look-change-control="go-back" type="button"
      {...busyRefusal(disabled === true, () => { onGoBack(); })}>{COPY.goBack}</button> : null}
  </div>;
}

export default LookChangeLine;
