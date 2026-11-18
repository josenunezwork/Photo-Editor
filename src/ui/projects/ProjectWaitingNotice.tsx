import { X } from 'lucide-react';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import type { ProjectWaiting, ProjectWaitingDestination } from './projectWaitingModel';

export function ProjectWaitingNotice({ waiting, onOpen, onDismissNewPhotos }: {
  readonly waiting: ProjectWaiting;
  readonly onOpen: (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => void;
  readonly onDismissNewPhotos: () => void;
}) {
  const isNew = waiting.destination.kind === 'new-photos';
  const isReview = waiting.destination.kind === 'review';
  return <div className="mb-3 flex items-center gap-2 rounded border border-border bg-panel-raised px-2 py-1"
    data-project-waiting data-project-new-photos={isNew ? '' : undefined} data-project-job-outcome={isReview ? '' : undefined}>
    <button className="focus-ring min-h-8 rounded px-2 text-left text-[12px] font-medium text-primary hover:bg-hover"
      data-project-method-review-open={isReview ? 'true' : undefined}
      onClick={event => onOpen(waiting.destination, event.currentTarget)} type="button">{waiting.label}</button>
    {isNew ? <button aria-label={COPY.dismissNewPhotos} className="focus-ring grid size-8 place-items-center rounded text-secondary hover:bg-hover hover:text-primary"
      onClick={onDismissNewPhotos} type="button"><X aria-hidden="true" className="size-3.5" /></button> : null}
  </div>;
}
