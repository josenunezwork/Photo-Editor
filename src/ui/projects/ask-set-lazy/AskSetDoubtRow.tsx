import { ASK, CHIP, GHOST } from '@/ui/projects/projectButtonStyles';
import { ASK_SET_DOUBT_COPY as COPY, askSetSays, type AskSetDoubtGroup, type AskSetShow } from '@/ui/projects/askSetDoubts';

/**
 * Under the bar of a set that has photos to look at: the reasons as chips, each with its count, and one button that
 * hands the photos shown to Ask's next sentence. A chip shows only its photos; pressing it again shows all of them.
 */
export function AskSetDoubtRow({ groups, total, show, busy, onShow, onSay, onReview }: {
  readonly groups: readonly AskSetDoubtGroup[];
  readonly total: number;
  readonly show: AskSetShow;
  readonly busy: boolean;
  readonly onShow: (show: AskSetShow) => void;
  readonly onSay: (refIds: readonly string[]) => void;
  readonly onReview?: () => void;
}) {
  const doubts = groups.filter(group => group.kind !== 'set-aside'), toCheck = doubts.reduce((sum, group) => sum + group.refIds.length, 0);
  const said = askSetSays(groups, show);
  const chip = (to: AskSetShow, label: string) => <button key={to} type="button" className={`${CHIP} shrink-0 tabular-nums`} aria-current={show === to} data-ask-set-show={to}
    onClick={() => onShow(show === to ? 'all' : to)}>{label}</button>;
  return <div role="group" aria-label={COPY.row} data-ask-set-doubt-row="true" className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
    {chip('all', COPY.all(total))}
    {doubts.length > 1 ? chip('check', COPY.check(toCheck)) : null}
    {groups.map(group => chip(group.kind, COPY.reason(group.label, group.refIds.length)))}
    <span className="ml-auto flex shrink-0 items-center gap-1">
      {onReview ? <button type="button" className={GHOST} disabled={busy} title={COPY.reviewMeaning} data-ask-set-review="true" onClick={onReview}>{COPY.review}</button> : null}
      {said.length > 0 ? <button type="button" className={`${ASK} h-7 rounded text-[12px]`} disabled={busy} title={COPY.sayMeaning} data-ask-set-say={said.length} onClick={() => onSay(said)}>{COPY.say(said.length)}</button> : null}
    </span>
  </div>;
}
