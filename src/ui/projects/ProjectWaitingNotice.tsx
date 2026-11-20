import { useId } from 'react';
import { X } from 'lucide-react';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import type { ProjectWaiting, ProjectWaitingDestination } from './projectWaitingModel';

function waitingAppearance(destination: ProjectWaitingDestination) {
  const isNew = destination.kind === 'new-photos';
  const isReview = destination.kind === 'review';
  const section = isReview ? destination.section : null;
  const isStale = destination.kind === 'stale-look';
  const tone = isStale || section === 'checks' || section === 'stopped' ? 'bg-warn' : isReview ? 'bg-ask' : 'bg-muted';
  const action = isNew ? COPY.applyToPhotos(destination.photoIds.length)
    : isStale ? COPY.retryStaleLook : section === 'progress' ? COPY.viewWaiting : COPY.reviewWaiting;
  return { isNew, isReview, tone, action };
}

export function ProjectWaitingNotice({ waiting, secondaryWaiting = null, onOpen, onDismissNewPhotos }: {
  readonly waiting: ProjectWaiting;
  readonly secondaryWaiting?: ProjectWaiting | null;
  readonly onOpen: (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => void;
  readonly onDismissNewPhotos: () => void;
}) {
  const labelId = useId();
  const secondaryLabelId = useId();
  const { destination } = waiting;
  const primary = waitingAppearance(destination);
  const secondary = secondaryWaiting ? waitingAppearance(secondaryWaiting.destination) : null;
  return <div aria-labelledby={labelId} className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-secondary"
    data-project-waiting data-project-new-photos={primary.isNew ? '' : undefined}
    data-project-job-outcome={primary.isReview || secondary?.isReview ? '' : undefined} role="group">
    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${primary.tone}`} />
    <span id={labelId}>{waiting.label}</span>
    <span aria-hidden="true">·</span>
    <button aria-describedby={labelId} className="focus-ring min-h-7 shrink-0 rounded px-1 font-medium text-primary underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-11"
      data-project-method-review-open={primary.isReview ? 'true' : undefined}
      onClick={event => onOpen(destination, event.currentTarget)} type="button">{primary.action}</button>
    {primary.isNew ? <button aria-label={COPY.dismissNewPhotos} className="focus-ring grid size-7 place-items-center rounded text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:size-11"
      onClick={onDismissNewPhotos} type="button"><X aria-hidden="true" className="size-3.5" /></button> : null}
    {secondaryWaiting && secondary ? <span className="inline-flex items-center gap-1.5" data-project-waiting-secondary>
      <span aria-hidden="true">·</span>
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${secondary.tone}`} />
      <span id={secondaryLabelId}>{secondaryWaiting.label}</span>
      <button aria-describedby={secondaryLabelId}
        className="focus-ring min-h-7 shrink-0 rounded px-1 font-medium text-primary underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-11"
        data-project-method-review-open={secondary.isReview ? 'true' : undefined}
        onClick={event => onOpen(secondaryWaiting.destination, event.currentTarget)} type="button">{secondary.action}</button>
    </span> : null}
  </div>;
}
