import { ASK, CHIP, GHOST } from '@/ui/projects/projectButtonStyles';
import { ASK_SET_DOUBT_COPY as COPY, askSetSays, type AskSetDoubtGroup, type AskSetShow } from '@/ui/projects/askSetDoubts';

/**
 * Under the bar of a set that has photos to look at: the reasons as chips, each with its count, and, once nothing is
 * being made, one button that hands the photos shown to Ask's next sentence. A chip shows only its photos; pressing it
 * again shows all of them.
 */
export function AskSetDoubtRow({ groups, show, busy, onShow, onSay, onReview }: {
  readonly groups: readonly AskSetDoubtGroup[];
  readonly show: AskSetShow;
  readonly busy: boolean;
  readonly onShow: (show: AskSetShow) => void;
  readonly onSay: (refIds: readonly string[]) => void;
  readonly onReview?: () => void;
}) {
  const said = askSetSays(groups, show);
  return <div role="group" aria-label={COPY.row} data-ask-set-doubt-row="true" className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1.5">
    {groups.map(({ kind, label, refIds }) => <button key={kind} type="button" className={`${CHIP} shrink-0 tabular-nums`} aria-pressed={show === kind} aria-current={show === kind} data-ask-set-show={kind}
      title={show === kind ? COPY.showAll : COPY.showOnly} onClick={() => onShow(show === kind ? 'all' : kind)}>{COPY.reason(label, refIds.length)}</button>)}
    {busy ? null : <span className="ml-auto flex shrink-0 items-center">
      {onReview ? <button type="button" className={GHOST} title={COPY.reviewMeaning} data-ask-set-review="true" onClick={onReview}>{COPY.review}</button> : null}
      {said.length > 0 ? <button type="button" className={`${ASK} h-7 rounded text-[12px]`} title={COPY.sayMeaning} data-ask-set-say={said.length} onClick={() => onSay(said)}>{COPY.say(said.length)}</button> : null}
    </span>}
  </div>;
}
