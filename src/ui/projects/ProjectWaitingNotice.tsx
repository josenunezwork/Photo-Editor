import { useId, useRef, type ReactElement } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import type { ProjectWaiting, ProjectWaitingDestination, ProjectWaitingReviewBatch } from './projectWaitingModel';
import { TINTED } from './projectButtonStyles';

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
        className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[var(--radix-dropdown-menu-content-available-width)] overflow-auto rounded-floating border border-border bg-elevated p-1 text-[12px] text-secondary [box-shadow:var(--shadow-dialog)]"
        sideOffset={4}
        onCloseAutoFocus={event => {
          if (openingReview.current) event.preventDefault();
          openingReview.current = false;
        }}>
        {batches.map(({ label, destination }) => <DropdownMenu.Item key={destination.jobId}
          className="focus-ring flex min-h-7 cursor-default select-none items-center rounded px-2 py-1.5 outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary [@media(pointer:coarse)]:min-h-11"
          onSelect={() => {
            if (!trigger.current) return;
            openingReview.current = true;
            onOpen(destination, trigger.current);
          }}>{label}</DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

/**
 * One dot rule for the project strip and the hub cards: yellow needs a check (or a stopped run or an
 * outdated Look), accent blue is ready or running, grey is everything quiet. Coral stays Ask's own.
 */
export function projectWaitingDotClass(destination: ProjectWaitingDestination): string {
  if (destination.kind === 'stale-look') return 'bg-warn';
  if (destination.kind !== 'review') return 'bg-muted';
  return destination.section === 'checks' || destination.section === 'stopped' ? 'bg-warn' : 'bg-accent';
}

function waitingAppearance(destination: ProjectWaitingDestination, resumable = false) {
  const isNew = destination.kind === 'new-photos';
  const isReview = destination.kind === 'review';
  const section = isReview ? destination.section : null;
  const isStale = destination.kind === 'stale-look';
  const tone = projectWaitingDotClass(destination);
  const action = isNew ? (destination.arrivals ? COPY.applyToNewPhotos : COPY.applyToPhotos)(destination.photoIds.length)
    : isStale ? COPY.retryStaleLook : resumable ? COPY.resumeOrReview : section === 'progress' ? COPY.viewWaiting : COPY.reviewWaiting;
  return { isNew, isReview, tone, action };
}

/** The strip's per-state forward action: a Tinted button, because the toolbar already holds the screen's one primary. */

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
    className={TINTED}
    data-project-method-review-open={isReview ? 'true' : undefined}
    onClick={reviewBatches ? undefined : event => onOpen(destination, event.currentTarget)} type="button">{action}</button>;
  return reviewBatches ? <ProjectWaitingReviewMenu batches={reviewBatches} onOpen={onOpen}>{button}</ProjectWaitingReviewMenu> : button;
}

/**
 * The status strip above a project's photos: one raised row, each state a dot and a sentence with its
 * action at the right; a second state shares the row after a hairline.
 */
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
  return <div aria-labelledby={labelId} className="mt-1 flex min-h-9 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-panel bg-panel px-3 py-1 text-[13px] text-primary"
    data-project-waiting data-project-new-photos={primary.isNew ? '' : undefined}
    data-project-job-outcome={primary.isReview || secondary?.isReview ? '' : undefined} role="group">
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${primary.tone}`} data-project-waiting-dot />
      <span className="min-w-0" id={labelId}>{waiting.label}</span>
      {waiting.leftToProcess ? <span className="numeric shrink-0 text-[11px] text-secondary">{COPY.leftToProcess(waiting.leftToProcess)}</span> : null}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <WaitingAction waiting={waiting} labelId={labelId} distinguishReview={distinguishReview} onOpen={onOpen} />
        {primary.isNew ? <Tooltip content={isArrival ? COPY.dismissNewPhotos : COPY.dismissPhotosToTry} side="bottom"><button aria-label={isArrival ? COPY.dismissNewPhotos : COPY.dismissPhotosToTry}
          className="focus-ring grid size-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:size-11"
          onClick={onDismissNewPhotos} type="button"><X aria-hidden="true" className="size-3.5" /></button></Tooltip> : null}
      </span>
    </span>
    {secondaryWaiting && secondary ? <>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
      <span className="flex min-w-0 flex-1 items-center gap-2" data-project-waiting-secondary>
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${secondary.tone}`} data-project-waiting-dot />
        <span className="min-w-0" id={secondaryLabelId}>{secondaryWaiting.label}</span>
        <span className="ml-auto flex shrink-0 items-center">
          <WaitingAction waiting={secondaryWaiting} labelId={secondaryLabelId} distinguishReview={distinguishReview} onOpen={onOpen} />
        </span>
      </span>
    </> : null}
  </div>;
}
