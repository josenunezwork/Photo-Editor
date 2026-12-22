import { HISTORY_BOOKMARK_RETURN_REVIEW_COPY } from '@/ui/panels/historyBookmarkReturnReviewCopy';
import type { BookmarkReturnReviewProps } from '@/ui/panels/useHistoryBookmarkReturnReview';
import {
  BOOKMARK_RETURN_REVIEW_COPY as COPY, returnReviewCount, returnReviewDestination, returnReviewPage, returnReviewState,
} from './bookmarkReturnReviewCopy';
import { RETURN_REVIEW_PAGE_SIZE } from './bookmarkReturnReviewModel';
import { useBookmarkReturnReview } from './useBookmarkReturnReview';

// The one filled button on the card is the return itself; everything else is quiet.
const CONTROL = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-2 py-1 text-left text-[11px] font-medium text-secondary transition-colors hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';
const SUBMIT = 'btn btn-solid focus-ring mo-press min-h-8 rounded border border-action-border bg-action px-2 py-1 text-left text-[11px] font-medium text-on-action transition-colors hover:bg-action-hover [@media(pointer:coarse)]:min-h-11';

export function HistoryBookmarkReturnReview(props: BookmarkReturnReviewProps) {
  const controller = useBookmarkReturnReview(props);
  const { interval, result, pending, revealFailed, revealRepeatAnnouncement } = controller.display;
  const phase = props.workflow.visit?.phase;
  const ready = phase === 'reviewed' && !!interval && !result;
  const missing = phase === 'missing' || (phase === 'reviewed' && !interval);
  const message = result?.status === 'confirmed' ? COPY.confirmed : result?.status === 'missing' ? COPY.missing
    : result?.status === 'unconfirmed' ? COPY.unconfirmed : result ? COPY.refused : pending ? COPY.pending : missing ? COPY.missing : phase === 'stale' ? COPY.stale : '';
  return (
    <div className="space-y-2 text-[11px] text-secondary">
      <h3 className="font-medium text-primary">{HISTORY_BOOKMARK_RETURN_REVIEW_COPY.title}</h3>
      <p>{COPY.boundary}</p>
      {interval ? <dl className="space-y-1 break-words">
        <dt>{COPY.current}</dt><dd className="text-primary">{returnReviewState(interval.from, interval.fromLabel)}</dd>
        <dt>{COPY.destination}</dt><dd className="text-primary">{returnReviewDestination(interval.name, returnReviewState(interval.to, interval.toLabel))}</dd>
      </dl> : null}
      <div aria-atomic="true" aria-live="polite" role="status">
        {message ? <p className="text-primary">{message}</p> : null}
        {result && (result.status === 'refused' || result.status === 'unconfirmed') && result.notice !== message ? <p>{result.notice}</p> : null}
        {revealFailed ? <p>{COPY.inspectFailed}{revealRepeatAnnouncement ? COPY.inspectRepeatMark : ''}</p> : null}
      </div>
      {result ? <p>{COPY.historical}</p> : null}
      {interval && !result ? <>
        <p>{interval.direction === 'current' ? COPY.already : returnReviewCount(interval.direction, interval.count)}</p>
        {interval.rows.length ? <>
          <ol aria-label={COPY.commands} className="numeric max-h-52 list-decimal space-y-1 overflow-y-auto pb-1 pl-6" start={interval.offset + 1}>
            {interval.rows.map(row => <li className="break-words" key={row.ordinal}>{row.label}</li>)}
          </ol>
          <p aria-live="polite" className="numeric">{returnReviewPage(interval.offset, interval.offset + interval.rows.length, interval.count)}</p>
          <div className="flex flex-wrap gap-1">
            <button aria-disabled={!ready || interval.offset === 0} className={CONTROL} onClick={() => {
              if (ready && interval.offset > 0) controller.page(interval.offset - RETURN_REVIEW_PAGE_SIZE);
            }} type="button">{COPY.previous}</button>
            <button aria-disabled={!ready || interval.offset + interval.rows.length >= interval.count} className={CONTROL} onClick={() => {
              if (ready && interval.offset + interval.rows.length < interval.count) controller.page(interval.offset + RETURN_REVIEW_PAGE_SIZE);
            }} type="button">{COPY.next}</button>
          </div>
        </> : null}
      </> : null}
      <div className="flex flex-col gap-1">
        <button aria-disabled={!ready} className={SUBMIT} onClick={() => { if (ready) controller.submit(); }} type="button">{COPY.submit}</button>
        <button aria-disabled={!!pending} className={CONTROL} onClick={controller.refresh} type="button">{COPY.refresh}</button>
        <button className={CONTROL} onClick={event => controller.showCurrent(event.currentTarget)} type="button">
          {props.filtering ? COPY.inspectFiltered : COPY.inspect}
        </button>
      </div>
    </div>
  );
}
