import { useId } from 'react';
import type { DemonstrationHistoryListV1, DemonstrationRangeV1, DemonstrationWorkspaceViewV1 } from './demonstrationWorkspaceController';
import { DEMONSTRATION_RANGE_COPY as COPY } from './demonstrationRangeCopy';

const control = 'focus-ring min-h-11 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45';
const rowsFor = (list: DemonstrationHistoryListV1 | null, range: DemonstrationRangeV1) => {
  if (!list || list.listId !== range.listId) return [];
  const rows = list.rows.filter(row => row.count <= range.count);
  return rows.length === range.commandIds.length && rows.every((row, index) => row.commandId === range.commandIds[index])
    ? rows.reverse() : [];
};

/** Chronological metadata and authored words only; no History command or proof object enters this view. */
export function DemonstrationRangeReview({ view, disabled, onCheck, onReturn, onUseNote }: Readonly<{
  view: DemonstrationWorkspaceViewV1;
  disabled: boolean;
  onCheck: (range: DemonstrationRangeV1, origin: HTMLButtonElement) => void;
  onReturn: (origin: HTMLButtonElement) => void;
  onUseNote: (reviewId: string, origin: HTMLButtonElement) => void;
}>) {
  const id = useId();
  const range = view.stagedRange;
  const note = view.noteRecovery;
  const attempted = range !== null && view.checkedRange !== null && view.rangeMatches;
  const checked = attempted && view.review.example !== null && view.review.phase === 'review';
  return <div className="grid min-w-0 gap-3">
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-2 rounded border border-border bg-panel-raised p-3">
      <h4 id={`${id}-title`} className="text-[12px] font-medium text-primary">{COPY.title}</h4>
      {range ? <>
        <p className="text-[12px] text-secondary">{COPY.count(range.count)}</p>
        <ol tabIndex={0} aria-labelledby={`${id}-title`} className="focus-ring grid max-h-48 list-decimal gap-1 overflow-auto pl-5 text-[12px] leading-5 text-primary">
          {rowsFor(view.history, range).map(row => <li key={row.commandId} className="break-words">{row.label}</li>)}
        </ol>
        <p role="status" className="text-[12px] leading-5 text-secondary">{view.checking ? COPY.checking : checked ? COPY.checked : attempted ? COPY.attempted
          : view.review.example ? COPY.unchecked : COPY.uncheckedFirst}</p>
        {!attempted ? <button type="button" className={control} disabled={disabled}
          onClick={event => onCheck(range, event.currentTarget)}>{COPY.check}</button> : null}
      </> : <p className="text-[12px] leading-5 text-secondary">{COPY.choose}</p>}
      {view.checkedRange && !view.rangeMatches ? <>
        <p className="text-[12px] leading-5 text-secondary">{view.review.example ? COPY.different : COPY.differentAttempt}</p>
        <button type="button" className={control} disabled={disabled} onClick={event => onReturn(event.currentTarget)}>{COPY.return}</button>
      </> : null}
    </section>
    {note ? <section aria-labelledby={`${id}-note`} className="grid min-w-0 gap-2 rounded border border-border bg-panel-raised p-3">
      <h4 id={`${id}-note`} className="text-[12px] font-medium text-primary">{COPY.noteTitle}</h4>
      <p className="text-[12px] text-secondary">{COPY.noteSource(note.source.count)}</p>
      <ol tabIndex={0} aria-labelledby={`${id}-note`} className="focus-ring grid max-h-48 list-decimal gap-1 overflow-auto pl-5 text-[12px] leading-5 text-primary">
        {rowsFor(view.history, note.source).map(row => <li key={row.commandId} className="break-words">{row.label}</li>)}
      </ol>
      <blockquote tabIndex={0} aria-labelledby={`${id}-note`} className="focus-ring max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-input p-2 text-[12px] leading-5 text-primary">{note.text}</blockquote>
      <p id={`${id}-note-availability`} className="text-[12px] leading-5 text-secondary">{note.reviewId ? COPY.noteMeaning : COPY.noteWaiting}</p>
      <button type="button" className={control} disabled={disabled || note.reviewId === null} aria-describedby={`${id}-note-availability`}
        onClick={event => { if (note.reviewId) onUseNote(note.reviewId, event.currentTarget); }}>{COPY.useNote}</button>
    </section> : null}
  </div>;
}
