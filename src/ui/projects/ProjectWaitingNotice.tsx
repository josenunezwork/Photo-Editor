import { useId, useRef, type ReactElement } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { X } from 'lucide-react';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import type { ProjectWaiting, ProjectWaitingDestination, ProjectWaitingReviewBatch } from './projectWaitingModel';

type OpenWaiting = (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => void;

export function ProjectWaitingReviewMenu({ batches, children, onOpen }: {
  readonly batches: readonly ProjectWaitingReviewBatch[];
  readonly children: ReactElement;
  readonly onOpen: OpenWaiting;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const openingReview = useRef(false);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild ref={trigger}>{children}</DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="start"
        className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[var(--radix-dropdown-menu-content-available-width)] overflow-auto rounded border border-border bg-panel-raised p-1 text-[12px] text-secondary shadow-xl"
        sideOffset={4}
        onCloseAutoFocus={event => {
          if (openingReview.current) event.preventDefault();
          openingReview.current = false;
        }}>
        {batches.map(({ label, destination }) => <DropdownMenu.Item key={destination.jobId}
          className="focus-ring flex min-h-7 cursor-default select-none items-center rounded px-2 py-1 outline-none data-[highlighted]:bg-hover data-[highlighted]:text-primary [@media(pointer:coarse)]:min-h-11"
          onSelect={() => {
            if (!trigger.current) return;
            openingReview.current = true;
            onOpen(destination, trigger.current);
          }}>{label}</DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function waitingAppearance(destination: ProjectWaitingDestination, resumable = false) {
  const isNew = destination.kind === 'new-photos';
  const isReview = destination.kind === 'review';
  const section = isReview ? destination.section : null;
  const isStale = destination.kind === 'stale-look';
  const tone = isStale || section === 'checks' || section === 'stopped' ? 'bg-warn' : isReview ? 'bg-ask' : 'bg-muted';
  const action = isNew ? COPY.applyToPhotos(destination.photoIds.length)
    
    : isStale ? COPY.retryStaleLook : resumable ? COPY.resumeOrReview : section === 'progress' ? COPY.viewWaiting : COPY.reviewWaiting;
  return { isNew, isReview, tone, action };
}

function WaitingAction({ waiting, labelId, distinguishReview, onOpen }: {
  readonly waiting: ProjectWaiting;
  readonly labelId: string;
  readonly distinguishReview: boolean;
  readonly onOpen: OpenWaiting;
}) {
  const { destination, reviewBatches } = waiting;
  const { isReview, action } = waitingAppearance(destination, waiting.resumable);
  const button = <button aria-describedby={distinguishReview ? undefined : labelId}
    aria-label={distinguishReview ? COPY.reviewWaitingFor(waiting.label) : undefined}
    className="focus-ring min-h-7 shrink-0 rounded px-1 font-medium text-primary underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-11"
    data-project-method-review-open={isReview ? 'true' : undefined}
    onClick={reviewBatches ? undefined : event => onOpen(destination, event.currentTarget)} type="button">{action}</button>;
  return reviewBatches ? <ProjectWaitingReviewMenu batches={reviewBatches} onOpen={onOpen}>{button}</ProjectWaitingReviewMenu> : button;
}

export function ProjectWaitingNotice({ waiting, secondaryWaiting = null, onOpen, onDismissNewPhotos }: {
  readonly waiting: ProjectWaiting;
  readonly secondaryWaiting?: ProjectWaiting | null;
  readonly onOpen: OpenWaiting;
  readonly onDismissNewPhotos: () => void;
}) {
  const labelId = useId();
  const secondaryLabelId = useId();
  const { destination } = waiting;
  const primary = waitingAppearance(destination, waiting.resumable);
  const secondary = secondaryWaiting ? waitingAppearance(secondaryWaiting.destination, secondaryWaiting.resumable) : null;
  const distinguishReview = primary.isReview && secondary?.isReview === true;
  const isArrival = destination.kind === 'new-photos' && destination.arrivals;
  return <div aria-labelledby={labelId} className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-secondary"
    data-project-waiting data-project-new-photos={primary.isNew ? '' : undefined}
    data-project-job-outcome={primary.isReview || secondary?.isReview ? '' : undefined} role="group">
    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${primary.tone}`} />
    <span id={labelId}>{waiting.label}</span>
    <span aria-hidden="true">·</span>
    <WaitingAction waiting={waiting} labelId={labelId} distinguishReview={distinguishReview} onOpen={onOpen} />
    {primary.isNew ? <button aria-label={isArrival ? COPY.dismissNewPhotos : COPY.dismissPhotosToTry}
      className="focus-ring grid size-7 place-items-center rounded text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:size-11"
      onClick={onDismissNewPhotos} type="button"><X aria-hidden="true" className="size-3.5" /></button> : null}
    {secondaryWaiting && secondary ? <span className="inline-flex items-center gap-1.5" data-project-waiting-secondary>
      <span aria-hidden="true">·</span>
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${secondary.tone}`} />
      <span id={secondaryLabelId}>{secondaryWaiting.label}</span>
      <WaitingAction waiting={secondaryWaiting} labelId={secondaryLabelId} distinguishReview={distinguishReview} onOpen={onOpen} />
    </span> : null}
    {waiting.leftToProcess ? <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true">·</span>
      <span>{COPY.leftToProcess(waiting.leftToProcess)}</span>
    </span> : null}
  </div>;
}
