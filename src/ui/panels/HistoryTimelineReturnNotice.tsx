import { X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import {
  HISTORY_TIMELINE_RETURN_DISMISS,
  HISTORY_TIMELINE_RETURN_REVEAL_FAILED,
  HISTORY_TIMELINE_RETURN_REPEAT_MARK,
  HISTORY_TIMELINE_RETURN_SHOW,
  HISTORY_TIMELINE_RETURN_SHOW_FILTERED,
  historyTimelineRequestedState,
} from './historyPanelCopy';
import type { HistoryTimelineReturnOutcome } from './useHistoryTimelineReturn';

interface Props {
  outcome: HistoryTimelineReturnOutcome | null;
  clearsFilters: boolean;
  onShow: (outcome: HistoryTimelineReturnOutcome, origin: HTMLButtonElement, clearsFilters: boolean) => void;
  onDismiss: (outcome: HistoryTimelineReturnOutcome, origin: HTMLButtonElement) => void;
}

/**
 * A jump that landed is already on the canvas and on the marked row, so it is only announced. A box here would also
 * push the timeline down under the pointer, and a second click would hit a different step.
 */
export function historyTimelineReturnNeedsAttention(outcome: HistoryTimelineReturnOutcome | null): boolean {
  return outcome !== null && (outcome.status !== 'confirmed' || outcome.revealFailed);
}

export function HistoryTimelineReturnNotice({ outcome, clearsFilters, onShow, onDismiss }: Props) {
  const attention = historyTimelineReturnNeedsAttention(outcome);
  return (
    <div>
      <div aria-atomic="true" aria-live="polite" role="status">
        {outcome ? (
          <div className={attention ? 'mt-2 space-y-1 break-words text-[11px] leading-4 text-secondary' : 'sr-only'}>
            <p>{historyTimelineRequestedState(outcome.index, outcome.label)}</p>
            <p>{outcome.message}{outcome.repeatAnnouncement ? HISTORY_TIMELINE_RETURN_REPEAT_MARK : ''}</p>
            {outcome.revealFailed ? <p>{HISTORY_TIMELINE_RETURN_REVEAL_FAILED}</p> : null}
          </div>
        ) : null}
      </div>
      {outcome && attention ? (
        <div className="mt-2 flex items-start gap-1" data-history-timeline-return-notice="true">
          <button
            className="btn btn-quiet focus-ring mo-press min-h-7 flex-1 rounded bg-button-fill px-2.5 py-1 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            onClick={(event) => onShow(outcome, event.currentTarget, clearsFilters)}
            type="button"
          >
            {clearsFilters ? HISTORY_TIMELINE_RETURN_SHOW_FILTERED : HISTORY_TIMELINE_RETURN_SHOW}
          </button>
          <Tooltip content="Dismiss" side="bottom">
            <button
              aria-label={HISTORY_TIMELINE_RETURN_DISMISS}
              className="btn btn-ghost focus-ring mo-press flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
              onClick={(event) => onDismiss(outcome, event.currentTarget)}
              type="button"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      ) : null}
    </div>
  );
}
