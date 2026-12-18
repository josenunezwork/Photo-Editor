import { useEffect, useId, useRef } from 'react';
import { ROW_HOVER_CLASS } from '@/ui/primitives/Checkbox';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import { ProjectLineGlyph } from '@/ui/projects/projectHoldGlyphs';
import { REMEMBER_COPY as COPY, type RememberChoice } from './rememberCopy';

export interface RememberLineProps {
  readonly choice: RememberChoice;
  /** Photos the person made this choice for themselves. */
  readonly photos: number;
  /** Runs those photos were in. */
  readonly runs: number;
  /** `offered` until the tick, `saving` while it is written, `on` once it is, `failed` when it could not be written. */
  readonly state: 'offered' | 'saving' | 'on' | 'failed';
  readonly onRemember: () => void;
  readonly onForget: () => void;
}

/** `BAND_LINE` without `justify-between`: the line is packed from the left, its control right after the sentence. */
const LINE = 'flex min-h-7 min-w-0 items-center gap-x-3 text-[12px] leading-4 text-secondary';

/**
 * The offer to repeat a choice the person keeps making, as one 28 px row: a sentence that counts their own choices and
 * a box to tick. Nothing is remembered without the tick. Once it is, the row says so and offers Forget in the box's place.
 * It reads and writes nothing: the page gives it the counts and does the work.
 */
export function RememberLine({ choice, photos, runs, state, onRemember, onForget }: RememberLineProps) {
  const sentence = useId();
  const forget = useRef<HTMLButtonElement>(null);
  const boxHasFocus = useRef(false);
  // The ticked box is replaced by Forget. Without this, a person who ticked it from the keyboard is left on the page
  // body and has to find the row again.
  useEffect(() => {
    if (state !== 'on' || !boxHasFocus.current) return;
    boxHasFocus.current = false;
    forget.current?.focus();
  }, [state]);
  const saving = state === 'saving';
  const text = state === 'on' ? COPY.remembered : state === 'failed' ? COPY.failed : COPY.offer(choice, photos, runs);
  return <div className={LINE} data-remember-line={state}>
    {/* Only the sentence gives way in a narrow row; the box and Forget keep their width. */}
    <div className="flex min-w-0 items-center gap-1.5">
      {state === 'on' ? <ProjectLineGlyph className="text-success" enter kind="tick" />
        : state === 'failed' ? <ProjectLineGlyph className="text-danger" kind="alert" /> : null}
      <p className="min-w-0 truncate tabular-nums" id={sentence} role="status">{text}</p>
    </div>
    {/* One seat with a floor as wide as the box and its label (16 px box, 8 px gap, the 85 px words: 110 px measured), so
        Forget lands on the right edge the box had and no spare room opens between the sentence and the box. */}
    <div className="flex min-w-[6.875rem] shrink-0 justify-end">
      {state === 'on'
        // Not described by the sentence: it has just been announced, and focus arriving here would read it a second time.
        ? <button className={`${GHOST} mo-reveal`} data-remember-control="forget" onClick={onForget} ref={forget} type="button">{COPY.forget}</button>
        // The shared Checkbox remounts its input when a refusal reason arrives, which drops focus at the tick; this row is
        // its markup with one input that stays. `aria-disabled`, not `disabled`: ticked while it saves, clear again if it
        // could not be saved, and the keyboard keeps its place either way.
        : <label className={`inline-flex min-h-7 shrink-0 items-center gap-2 text-primary [@media(pointer:coarse)]:min-h-11 ${saving ? 'cursor-not-allowed' : `cursor-pointer ${ROW_HOVER_CLASS}`}`}>
          <input aria-describedby={sentence} aria-disabled={saving ? 'true' : undefined} checked={saving} data-remember-control="remember"
            onBlur={() => { boxHasFocus.current = false; }} onChange={() => { if (!saving) onRemember(); }}
            onFocus={() => { boxHasFocus.current = true; }} type="checkbox" />
          <span className={saving ? 'leading-tight opacity-40' : 'leading-tight'}>{COPY.rememberThis}</span>
        </label>}
    </div>
  </div>;
}
